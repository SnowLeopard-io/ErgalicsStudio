//! Wasmtime-based hard sandbox for third-party plugins.
//!
//! Plugins receive no filesystem, network or clock access by default. CPU is
//! bounded by fuel and epoch interruption, memory by a hard linear-memory cap,
//! and data access is granted explicitly via host functions.

use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::{Duration, Instant};
use wasmtime::{Config, Engine, Linker, Module, ResourceLimiter, Store};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SandboxError {
    InvalidModule,
    InvalidPolicy,
    FuelExhausted,
    Timeout,
    MemoryLimitExceeded,
    CapabilityDenied(String),
    Trap(String),
}

impl std::fmt::Display for SandboxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidModule => f.write_str("invalid WASM module"),
            Self::InvalidPolicy => f.write_str("invalid sandbox policy"),
            Self::FuelExhausted => f.write_str("CPU fuel limit exceeded"),
            Self::Timeout => f.write_str("execution timeout"),
            Self::MemoryLimitExceeded => f.write_str("memory limit exceeded"),
            Self::CapabilityDenied(cap) => write!(f, "capability not granted: {cap}"),
            Self::Trap(msg) => write!(f, "plugin trapped: {msg}"),
        }
    }
}

impl std::error::Error for SandboxError {}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct CapabilityGrants {
    /// Allow reading named datasets passed through `grant_data`.
    pub data_read: bool,
    /// Allow reading a UTF-8 JSON config string via `grant_config`.
    pub config_read: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SandboxPolicy {
    pub fuel_limit: u64,
    pub memory_limit_bytes: usize,
    pub timeout_ms: u64,
    pub grants: CapabilityGrants,
}

impl Default for SandboxPolicy {
    fn default() -> Self {
        Self {
            fuel_limit: 50_000_000,
            memory_limit_bytes: 64 * 1024 * 1024,
            timeout_ms: 5_000,
            grants: CapabilityGrants::default(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SandboxResult {
    pub wasm_sha256: String,
    pub fuel_consumed: u64,
    pub elapsed_ms: u64,
    pub return_value: Option<i64>,
    pub logs: Vec<String>,
}

fn make_engine(policy: &SandboxPolicy) -> Result<Engine, SandboxError> {
    if policy.fuel_limit == 0 || policy.memory_limit_bytes == 0 || policy.timeout_ms == 0 {
        return Err(SandboxError::InvalidPolicy);
    }
    let mut config = Config::new();
    config.consume_fuel(true);
    config.epoch_interruption(true);
    config.wasm_component_model(false);
    Engine::new(&config).map_err(|_| SandboxError::InvalidPolicy)
}

struct PolicyLimiter {
    max_bytes: usize,
}

impl ResourceLimiter for PolicyLimiter {
    fn memory_growing(
        &mut self,
        _current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> Result<bool, wasmtime::Error> {
        Ok(desired <= self.max_bytes)
    }

    fn table_growing(
        &mut self,
        _current: usize,
        desired: usize,
        _maximum: Option<usize>,
    ) -> Result<bool, wasmtime::Error> {
        Ok(desired <= 10_000)
    }
}

fn classify_trap(err: &wasmtime::Error) -> SandboxError {
    let msg = format!("{err:?}");
    if msg.contains("all fuel consumed") {
        SandboxError::FuelExhausted
    } else if msg.contains("epoch") || msg.contains("interrupted") {
        SandboxError::Timeout
    } else if msg.contains("memory limit") || msg.contains("out of memory") {
        SandboxError::MemoryLimitExceeded
    } else {
        SandboxError::Trap(msg)
    }
}

/// Execute a plugin exporting `fn run() -> i64` (or `fn run()`) under the
/// given policy, returning resource accounting and capability logs.
pub fn run_plugin(
    wasm: &[u8],
    policy: &SandboxPolicy,
    data: Option<&str>,
    config: Option<&str>,
) -> Result<SandboxResult, SandboxError> {
    let engine = make_engine(policy)?;
    let module = Module::new(&engine, wasm).map_err(|_| SandboxError::InvalidModule)?;
    let mut linker: Linker<PolicyLimiter> = Linker::new(&engine);

    let logs = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let logs_host = Arc::clone(&logs);
    linker
        .func_wrap(
            "env",
            "log",
            move |mut caller: wasmtime::Caller<'_, PolicyLimiter>, ptr: u32, len: u32| {
                let memory = caller
                    .get_export("memory")
                    .and_then(|m| m.into_memory())
                    .ok_or_else(|| wasmtime::Error::msg("missing memory export"))?;
                let bytes = memory
                    .data(&caller)
                    .get(ptr as usize..(ptr + len) as usize)
                    .ok_or_else(|| wasmtime::Error::msg("log buffer out of bounds"))?;
                let text = String::from_utf8_lossy(bytes).to_string();
                logs_host.lock().unwrap().push(text);
                Ok(())
            },
        )
        .map_err(|_| SandboxError::InvalidPolicy)?;

    let data_value = data.map(|s| s.to_string());
    let data_granted = policy.grants.data_read;
    linker
        .func_wrap(
            "env",
            "data_len",
            move |_caller: wasmtime::Caller<'_, PolicyLimiter>| -> Result<u32, wasmtime::Error> {
                if !data_granted {
                    return Err(wasmtime::Error::msg("capability not granted: data_read"));
                }
                Ok(data_value.as_ref().map_or(0, |s| s.len() as u32))
            },
        )
        .map_err(|_| SandboxError::InvalidPolicy)?;

    let config_value = config.map(|s| s.to_string());
    let config_granted = policy.grants.config_read;
    linker
        .func_wrap(
            "env",
            "config_len",
            move |_caller: wasmtime::Caller<'_, PolicyLimiter>| -> Result<u32, wasmtime::Error> {
                if !config_granted {
                    return Err(wasmtime::Error::msg("capability not granted: config_read"));
                }
                Ok(config_value.as_ref().map_or(0, |s| s.len() as u32))
            },
        )
        .map_err(|_| SandboxError::InvalidPolicy)?;

    let mut store = Store::new(
        &engine,
        PolicyLimiter {
            max_bytes: policy.memory_limit_bytes,
        },
    );
    store.limiter(|state| state as &mut dyn ResourceLimiter);
    store
        .set_fuel(policy.fuel_limit)
        .map_err(|_| SandboxError::InvalidPolicy)?;
    let deadline = Instant::now() + Duration::from_millis(policy.timeout_ms);
    store.set_epoch_deadline(1);

    let epoch_engine = engine.clone();
    let finished = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let finished_wd = Arc::clone(&finished);
    let watchdog = std::thread::spawn(move || {
        use std::sync::atomic::Ordering;
        while !finished_wd.load(Ordering::Relaxed) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(1));
        }
        if !finished_wd.load(Ordering::Relaxed) {
            epoch_engine.increment_epoch();
        }
    });

    let instance = match linker.instantiate(&mut store, &module) {
        Ok(i) => i,
        Err(err) => {
            finished.store(true, std::sync::atomic::Ordering::Relaxed);
            watchdog.join().ok();
            return Err(classify_trap(&err));
        }
    };
    let result = if let Ok(func) = instance.get_typed_func::<(), i64>(&mut store, "run") {
        func.call(&mut store, ()).map(Some)
    } else {
        instance
            .get_typed_func::<(), ()>(&mut store, "run")
            .and_then(|func| func.call(&mut store, ()))
            .map(|()| None)
    };
    finished.store(true, std::sync::atomic::Ordering::Relaxed);
    watchdog.join().ok();
    let fuel_consumed = policy
        .fuel_limit
        .saturating_sub(store.get_fuel().unwrap_or(0));
    let value = result.map_err(|err| classify_trap(&err))?;
    let collected_logs = logs.lock().unwrap().clone();
    Ok(SandboxResult {
        wasm_sha256: blake3::hash(wasm).to_hex().to_string(),
        fuel_consumed,
        elapsed_ms: deadline
            .checked_duration_since(Instant::now())
            .map(|rem| policy.timeout_ms.saturating_sub(rem.as_millis() as u64))
            .unwrap_or(policy.timeout_ms),
        return_value: value,
        logs: collected_logs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_well_behaved_plugin_and_accounts_fuel() {
        let wat = r#"(module
          (import "env" "log" (func $log (param i32 i32)))
          (memory (export "memory") 1)
          (data (i32.const 0) "ok")
          (func (export "run") (result i64)
            i32.const 0 i32.const 2 call $log
            i64.const 42)
        )"#;
        let res = run_plugin(wat.as_bytes(), &SandboxPolicy::default(), None, None).unwrap();
        assert_eq!(res.return_value, Some(42));
        assert_eq!(res.logs, vec!["ok"]);
        assert!(res.fuel_consumed > 0);
        assert_eq!(res.wasm_sha256.len(), 64);
    }

    #[test]
    fn stops_infinite_loop_by_fuel() {
        let wat = r#"(module (func (export "run") (loop br 0)))"#;
        let policy = SandboxPolicy {
            fuel_limit: 10_000,
            ..Default::default()
        };
        assert_eq!(
            run_plugin(wat.as_bytes(), &policy, None, None).err(),
            Some(SandboxError::FuelExhausted)
        );
    }

    #[test]
    fn enforces_capability_grants() {
        let wat = r#"(module (import "env" "data_len" (func $f (result i32))) (func (export "run") call $f drop))"#;
        let err = run_plugin(
            wat.as_bytes(),
            &SandboxPolicy::default(),
            Some("data"),
            None,
        )
        .err();
        assert!(
            matches!(err, Some(SandboxError::Trap(msg)) if msg.contains("capability not granted: data_read"))
        );
        let policy = SandboxPolicy {
            grants: CapabilityGrants {
                data_read: true,
                ..Default::default()
            },
            ..Default::default()
        };
        assert!(run_plugin(wat.as_bytes(), &policy, Some("data"), None).is_ok());
    }

    #[test]
    fn rejects_invalid_module_and_policy() {
        assert_eq!(
            run_plugin(b"not-wasm", &SandboxPolicy::default(), None, None).err(),
            Some(SandboxError::InvalidModule)
        );
        let bad = SandboxPolicy {
            fuel_limit: 0,
            ..Default::default()
        };
        assert_eq!(
            run_plugin(b"(module)", &bad, None, None).err(),
            Some(SandboxError::InvalidPolicy)
        );
    }
}
