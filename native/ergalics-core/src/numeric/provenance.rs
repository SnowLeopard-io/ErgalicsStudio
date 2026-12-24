//! Reproducible execution ledger (RS-10.7).
//!
//! Every compute step records the kernel manifest hash, precision contract,
//! seed, selected backend, thread count and source fingerprint. Records are
//! hash-chained so tampering with any field can be detected by `verify`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const KERNEL_IDS: &[&str] = &[
    "ergalics.core.cg",
    "ergalics.core.pcg",
    "ergalics.core.gmres",
    "ergalics.core.cholesky",
    "ergalics.core.lu",
    "ergalics.core.lanczos",
    "ergalics.core.matmul",
    "ergalics.core.fft",
    "ergalics.core.kmeans",
    "ergalics.core.stats",
    "ergalics.core.io.csv",
    "ergalics.core.io.json",
    "ergalics.core.dag",
    "ergalics.core.newton",
    "ergalics.core.amg",
    "ergalics.core.newmark",
    "ergalics.core.hht",
];

/// Stable BLAKE3 digest over the kernel inventory and crate version.
pub fn kernel_manifest_hash() -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(env!("CARGO_PKG_VERSION").as_bytes());
    hasher.update(b"\0");
    for id in KERNEL_IDS {
        hasher.update(id.as_bytes());
        hasher.update(b"\0");
    }
    hasher.finalize().to_hex().to_string()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct NodeRecord {
    pub node: String,
    pub kind: String,
    pub hash: String,
    pub backend: String,
    pub precision: String,
    pub threads: usize,
    pub cache_hit: bool,
    pub elapsed_ns: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExecutionRecord {
    pub schema: u32,
    pub kernel_manifest_hash: String,
    pub engine_version: String,
    pub seed: u64,
    pub backend: String,
    pub precision: String,
    pub threads: usize,
    pub source_hash: String,
    pub params: BTreeMap<String, String>,
    pub nodes: Vec<NodeRecord>,
    pub chain_hash: String,
}

impl ExecutionRecord {
    pub fn new(
        seed: u64,
        backend: &str,
        precision: &str,
        threads: usize,
        source_hash: &str,
    ) -> Self {
        Self {
            schema: 1,
            kernel_manifest_hash: kernel_manifest_hash(),
            engine_version: env!("CARGO_PKG_VERSION").to_string(),
            seed,
            backend: backend.to_string(),
            precision: precision.to_string(),
            threads,
            source_hash: source_hash.to_string(),
            params: BTreeMap::new(),
            nodes: Vec::new(),
            chain_hash: String::new(),
        }
    }

    pub fn set_param(&mut self, key: impl Into<String>, value: impl Into<String>) {
        self.params.insert(key.into(), value.into());
    }

    pub fn push_node(&mut self, node: NodeRecord) {
        self.nodes.push(node);
    }

    /// Compute the hash chain over all fields except `chain_hash`.
    pub fn compute_chain_hash(&self) -> String {
        let mut hasher = blake3::Hasher::new();
        hasher.update(self.schema.to_string().as_bytes());
        hasher.update(self.kernel_manifest_hash.as_bytes());
        hasher.update(self.engine_version.as_bytes());
        hasher.update(self.seed.to_string().as_bytes());
        hasher.update(self.backend.as_bytes());
        hasher.update(self.precision.as_bytes());
        hasher.update(self.threads.to_string().as_bytes());
        hasher.update(self.source_hash.as_bytes());
        for (k, v) in &self.params {
            hasher.update(k.as_bytes());
            hasher.update(b"=");
            hasher.update(v.as_bytes());
            hasher.update(b"\0");
        }
        for n in &self.nodes {
            hasher.update(n.node.as_bytes());
            hasher.update(b"\0");
            hasher.update(n.kind.as_bytes());
            hasher.update(b"\0");
            hasher.update(n.hash.as_bytes());
            hasher.update(b"\0");
            hasher.update(n.backend.as_bytes());
            hasher.update(b"\0");
            hasher.update(n.precision.as_bytes());
            hasher.update(b"\0");
            hasher.update(n.threads.to_string().as_bytes());
            hasher.update(b"\0");
            hasher.update(if n.cache_hit { b"1" } else { b"0" });
            hasher.update(n.elapsed_ns.to_string().as_bytes());
            hasher.update(b"\0");
        }
        hasher.finalize().to_hex().to_string()
    }

    pub fn seal(mut self) -> Self {
        self.chain_hash = self.compute_chain_hash();
        self
    }

    pub fn verify(&self) -> bool {
        self.schema == 1 && self.chain_hash == self.compute_chain_hash()
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ExecutionLedger {
    pub records: Vec<ExecutionRecord>,
}

impl ExecutionLedger {
    pub fn append(&mut self, record: ExecutionRecord) {
        self.records.push(record.seal());
    }

    pub fn verify(&self) -> bool {
        self.records.iter().all(|r| r.verify())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_hash_is_stable_and_ledger_detects_tampering() {
        let hash = kernel_manifest_hash();
        assert_eq!(hash.len(), 64);
        assert_eq!(hash, kernel_manifest_hash());
        let mut ledger = ExecutionLedger::default();
        let mut rec = ExecutionRecord::new(7, "wasm", "f64", 1, "abc123");
        rec.push_node(NodeRecord {
            node: "n1".into(),
            kind: "normalize-table".into(),
            hash: "deadbeef".into(),
            backend: "wasm".into(),
            precision: "f64".into(),
            threads: 1,
            cache_hit: false,
            elapsed_ns: 42,
        });
        ledger.append(rec);
        assert!(ledger.verify());
        ledger.records[0].seed = 8;
        assert!(!ledger.verify());
    }
}
