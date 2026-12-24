//! Deterministic DAG validation, content-addressed caching, incremental
//! recompute and checkpoint resume for research pipelines.

use super::provenance::{ExecutionRecord, NodeRecord};
use super::NumericError;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct DagInput {
    pub port: String,
    pub from_node: String,
    pub from_port: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DagNode {
    pub id: String,
    pub kind: String,
    #[serde(default)]
    pub params: serde_json::Value,
    #[serde(default)]
    pub inputs: Vec<DagInput>,
    /// Declared output port names; defaults to `["out"]` for legacy callers.
    #[serde(default)]
    pub outputs: Vec<String>,
    /// Serialized artifact payload for `kind == "source"` nodes.
    #[serde(default)]
    pub payload: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DagSpec {
    pub nodes: Vec<DagNode>,
    #[serde(default)]
    pub outputs: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CacheEntry {
    pub hash: String,
    pub artifact: String,
    pub elapsed_ns: u64,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct DagCheckpoint {
    pub completed: BTreeMap<String, CacheEntry>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct NodeTrace {
    pub node: String,
    pub hash: String,
    pub cache_hit: bool,
    pub elapsed_ns: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DagExecution {
    pub artifacts: BTreeMap<String, String>,
    pub trace: Vec<NodeTrace>,
    pub resumed: usize,
}

/// Validate the DAG and return a deterministic topological order.
pub fn validate_dag(spec: &DagSpec) -> Result<Vec<String>, NumericError> {
    let mut by_id: BTreeMap<&str, &DagNode> = BTreeMap::new();
    for node in &spec.nodes {
        if by_id.insert(node.id.as_str(), node).is_some() {
            return Err(NumericError::DimensionMismatch);
        }
    }
    let mut indegree: BTreeMap<&str, usize> = by_id.keys().map(|&id| (id, 0)).collect();
    let mut edges: HashMap<&str, Vec<&str>> = HashMap::new();
    for node in &spec.nodes {
        for input in &node.inputs {
            if !by_id.contains_key(input.from_node.as_str()) {
                return Err(NumericError::DimensionMismatch);
            }
            if input.from_port.is_empty() || input.port.is_empty() {
                return Err(NumericError::DimensionMismatch);
            }
            edges
                .entry(input.from_node.as_str())
                .or_default()
                .push(node.id.as_str());
            *indegree.get_mut(node.id.as_str()).unwrap() += 1;
        }
    }
    let mut ready: VecDeque<&str> = indegree
        .iter()
        .filter(|(_, &deg)| deg == 0)
        .map(|(&id, _)| id)
        .collect();
    let mut order = Vec::with_capacity(spec.nodes.len());
    while let Some(id) = ready.pop_front() {
        order.push(id.to_string());
        if let Some(next) = edges.get(id) {
            for &dst in next {
                let deg = indegree.get_mut(dst).unwrap();
                *deg -= 1;
                if *deg == 0 {
                    ready.push_back(dst);
                }
            }
        }
    }
    if order.len() != spec.nodes.len() {
        return Err(NumericError::NotPositiveDefinite); // cycle
    }
    for out in &spec.outputs {
        if !by_id.contains_key(out.as_str()) {
            return Err(NumericError::DimensionMismatch);
        }
    }
    Ok(order)
}

/// Normalize numeric JSON so `2` and `2.0` hash identically.
fn canonicalize_params(value: &serde_json::Value) -> serde_json::Value {
    match value {
        serde_json::Value::Number(n) => serde_json::Number::from_f64(n.as_f64().unwrap_or(0.0))
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        serde_json::Value::Array(arr) => {
            serde_json::Value::Array(arr.iter().map(canonicalize_params).collect())
        }
        serde_json::Value::Object(map) => serde_json::Value::Object(
            map.iter()
                .map(|(k, v)| (k.clone(), canonicalize_params(v)))
                .collect(),
        ),
        other => other.clone(),
    }
}

/// Content hash of a node: kind, canonical params, and all input port hashes.
pub fn node_hash(node: &DagNode, input_hashes: &BTreeMap<String, String>) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(node.kind.as_bytes());
    hasher.update(b"\0params\0");
    let params =
        serde_json::to_string(&canonicalize_params(&node.params)).unwrap_or_else(|_| "null".into());
    hasher.update(params.as_bytes());
    hasher.update(b"\0inputs\0");
    let mut inputs = node.inputs.clone();
    inputs.sort_by(|a, b| {
        (&a.port, &a.from_node, &a.from_port).cmp(&(&b.port, &b.from_node, &b.from_port))
    });
    for input in inputs {
        hasher.update(input.port.as_bytes());
        hasher.update(b"\0");
        hasher.update(input.from_node.as_bytes());
        hasher.update(b".");
        hasher.update(input.from_port.as_bytes());
        hasher.update(b"\0");
        let src_key = format!("{}:{}", input.from_node, input.from_port);
        if let Some(h) = input_hashes
            .get(&src_key)
            .or_else(|| input_hashes.get(&input.port))
        {
            hasher.update(h.as_bytes());
        }
        hasher.update(b"\0");
    }
    hasher.finalize().to_hex().to_string()
}

/// Execute a validated DAG with content-addressed caching.
///
/// `kernel(node, input_artifacts_by_port)` returns the serialized artifact for
/// `node.id`. A cache hit occurs when `node_hash` already exists in
/// `checkpoint.completed`, skipping the kernel entirely (incremental recompute).
pub fn execute_dag<F>(
    spec: &DagSpec,
    checkpoint: &mut DagCheckpoint,
    kernel: F,
) -> Result<DagExecution, NumericError>
where
    F: Fn(&DagNode, &BTreeMap<String, String>) -> Result<String, NumericError>,
{
    let order = validate_dag(spec)?;
    let by_id: BTreeMap<&str, &DagNode> = spec.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut hashes: BTreeMap<String, String> = BTreeMap::new();
    let mut artifacts: BTreeMap<String, String> = BTreeMap::new();
    let mut trace = Vec::with_capacity(order.len());
    let mut resumed = 0;

    for id in order {
        let node = by_id[id.as_str()];
        let mut input_hashes = BTreeMap::new();
        let mut input_artifacts = BTreeMap::new();
        for input in &node.inputs {
            let src_key = format!("{}:{}", input.from_node, input.from_port);
            let src_hash = hashes
                .get(&src_key)
                .ok_or(NumericError::DimensionMismatch)?;
            let src_artifact = artifacts
                .get(&src_key)
                .ok_or(NumericError::DimensionMismatch)?;
            input_hashes.insert(src_key, src_hash.clone());
            input_artifacts.insert(input.port.clone(), src_artifact.clone());
        }
        let hash = node_hash(node, &input_hashes);
        let cache_key = format!("{id}@{}", &hash[..16]);
        let (artifact, elapsed_ns, cache_hit) =
            if let Some(entry) = checkpoint.completed.get(&cache_key) {
                resumed += 1;
                (entry.artifact.clone(), entry.elapsed_ns, true)
            } else {
                let start = std::time::Instant::now();
                let value = kernel(node, &input_artifacts)?;
                let elapsed = start.elapsed().as_nanos() as u64;
                checkpoint.completed.insert(
                    cache_key,
                    CacheEntry {
                        hash: hash.clone(),
                        artifact: value.clone(),
                        elapsed_ns: elapsed,
                    },
                );
                (value, elapsed, false)
            };
        for port in output_ports(node) {
            let key = format!("{id}:{port}");
            hashes.insert(key.clone(), hash.clone());
            artifacts.insert(key, artifact.clone());
        }
        trace.push(NodeTrace {
            node: id.clone(),
            hash,
            cache_hit,
            elapsed_ns,
        });
    }
    Ok(DagExecution {
        artifacts,
        trace,
        resumed,
    })
}

fn output_ports(node: &DagNode) -> Vec<String> {
    if !node.outputs.is_empty() {
        return node.outputs.clone();
    }
    let mut ports = BTreeSet::new();
    ports.insert("out".to_string());
    for input in &node.inputs {
        ports.insert(input.port.clone());
    }
    ports.into_iter().collect()
}

/// Full execution report with per-port artifacts, checkpoint and provenance.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DagExecutionReport {
    pub artifacts: BTreeMap<String, String>,
    pub trace: Vec<NodeTrace>,
    pub resumed: usize,
    pub checkpoint: DagCheckpoint,
    pub record: ExecutionRecord,
}

/// Execute a DAG whose kernel returns artifacts keyed by output port name.
/// `should_cancel` is polled before each node; returning true aborts cleanly
/// with `NumericError::Cancelled` while preserving the checkpoint.
pub fn execute_dag_ports<F, C>(
    spec: &DagSpec,
    checkpoint: &mut DagCheckpoint,
    kernel: F,
    should_cancel: C,
    mut record: ExecutionRecord,
) -> Result<DagExecutionReport, NumericError>
where
    F: Fn(&DagNode, &BTreeMap<String, String>) -> Result<BTreeMap<String, String>, NumericError>,
    C: Fn() -> bool,
{
    let order = validate_dag(spec)?;
    let by_id: BTreeMap<&str, &DagNode> = spec.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut hashes: BTreeMap<String, String> = BTreeMap::new();
    let mut artifacts: BTreeMap<String, String> = BTreeMap::new();
    let mut trace = Vec::with_capacity(order.len());
    let mut resumed = 0;

    for id in order {
        if should_cancel() {
            return Err(NumericError::Cancelled);
        }
        let node = by_id[id.as_str()];
        let mut input_hashes = BTreeMap::new();
        let mut input_artifacts = BTreeMap::new();
        for input in &node.inputs {
            let src_key = format!("{}:{}", input.from_node, input.from_port);
            let src_hash = hashes
                .get(&src_key)
                .ok_or(NumericError::DimensionMismatch)?;
            let src_artifact = artifacts
                .get(&src_key)
                .ok_or(NumericError::DimensionMismatch)?;
            input_hashes.insert(src_key.clone(), src_hash.clone());
            input_artifacts.insert(input.port.clone(), src_artifact.clone());
        }
        let hash = node_hash(node, &input_hashes);
        let ports = output_ports(node);
        let cache_key = format!("{id}@{}", &hash[..16]);
        let (node_outputs, elapsed_ns, cache_hit) =
            if let Some(entry) = checkpoint.completed.get(&cache_key) {
                resumed += 1;
                let decoded: BTreeMap<String, String> = serde_json::from_str(&entry.artifact)
                    .map_err(|_| NumericError::DimensionMismatch)?;
                (decoded, entry.elapsed_ns, true)
            } else {
                let start = std::time::Instant::now();
                let produced = if node.kind == "source" {
                    let payload = node.payload.clone().unwrap_or_else(|| "null".to_string());
                    BTreeMap::from([("out".to_string(), payload)])
                } else {
                    kernel(node, &input_artifacts)?
                };
                let elapsed = start.elapsed().as_nanos() as u64;
                let serialized = serde_json::to_string(&produced)
                    .map_err(|_| NumericError::DimensionMismatch)?;
                checkpoint.completed.insert(
                    cache_key,
                    CacheEntry {
                        hash: hash.clone(),
                        artifact: serialized,
                        elapsed_ns: elapsed,
                    },
                );
                (produced, elapsed, false)
            };
        for port in &ports {
            let key = format!("{id}:{port}");
            let value = node_outputs
                .get(port)
                .or_else(|| node_outputs.get("out"))
                .ok_or(NumericError::DimensionMismatch)?;
            hashes.insert(key.clone(), hash.clone());
            artifacts.insert(key, value.clone());
        }
        record.push_node(NodeRecord {
            node: id.clone(),
            kind: node.kind.clone(),
            hash: hash.clone(),
            backend: "rust".into(),
            precision: "f64".into(),
            threads: 1,
            cache_hit,
            elapsed_ns,
        });
        trace.push(NodeTrace {
            node: id.clone(),
            hash,
            cache_hit,
            elapsed_ns,
        });
    }
    Ok(DagExecutionReport {
        artifacts,
        trace,
        resumed,
        checkpoint: checkpoint.clone(),
        record: record.seal(),
    })
}

pub fn save_checkpoint(path: &Path, checkpoint: &DagCheckpoint) -> Result<(), NumericError> {
    let json =
        serde_json::to_vec_pretty(checkpoint).map_err(|_| NumericError::DimensionMismatch)?;
    std::fs::write(path, json).map_err(|_| NumericError::DimensionMismatch)
}

pub fn load_checkpoint(path: &Path) -> Result<DagCheckpoint, NumericError> {
    if !path.exists() {
        return Ok(DagCheckpoint::default());
    }
    let raw = std::fs::read(path).map_err(|_| NumericError::DimensionMismatch)?;
    serde_json::from_slice(&raw).map_err(|_| NumericError::DimensionMismatch)
}

/// Parameter sweep over a single numeric parameter of one node, reusing the
/// content-addressed checkpoint across runs for incremental recomputation.
pub fn run_sweep<F>(
    spec: &DagSpec,
    node_id: &str,
    param_key: &str,
    values: &[f64],
    checkpoint: &mut DagCheckpoint,
    kernel: F,
) -> Result<Vec<DagExecution>, NumericError>
where
    F: Fn(&DagNode, &BTreeMap<String, String>) -> Result<String, NumericError> + Copy,
{
    let mut results = Vec::with_capacity(values.len());
    for &value in values {
        let mut run_spec = spec.clone();
        let target = run_spec
            .nodes
            .iter_mut()
            .find(|n| n.id == node_id)
            .ok_or(NumericError::DimensionMismatch)?;
        if !target.params.is_object() {
            target.params = serde_json::json!({});
        }
        target.params[param_key] = serde_json::json!(value);
        results.push(execute_dag(&run_spec, checkpoint, kernel)?);
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_spec() -> DagSpec {
        DagSpec {
            nodes: vec![
                DagNode {
                    id: "a".into(),
                    kind: "const".into(),
                    params: serde_json::json!({"v": 2}),
                    inputs: vec![],
                    outputs: vec![],
                    payload: None,
                },
                DagNode {
                    id: "b".into(),
                    kind: "add".into(),
                    params: serde_json::json!({"k": 3}),
                    inputs: vec![DagInput {
                        port: "x".into(),
                        from_node: "a".into(),
                        from_port: "out".into(),
                    }],
                    outputs: vec![],
                    payload: None,
                },
                DagNode {
                    id: "c".into(),
                    kind: "scale".into(),
                    params: serde_json::json!({"f": 4}),
                    inputs: vec![DagInput {
                        port: "x".into(),
                        from_node: "b".into(),
                        from_port: "out".into(),
                    }],
                    outputs: vec![],
                    payload: None,
                },
            ],
            outputs: vec!["c".into()],
        }
    }

    fn kernel(node: &DagNode, inputs: &BTreeMap<String, String>) -> Result<String, NumericError> {
        let val = |key: &str| -> Result<f64, NumericError> {
            inputs
                .get(key)
                .ok_or(NumericError::DimensionMismatch)?
                .parse()
                .map_err(|_| NumericError::DimensionMismatch)
        };
        let out = match node.kind.as_str() {
            "const" => node.params["v"].as_f64().unwrap_or(0.0),
            "add" => val("x")? + node.params["k"].as_f64().unwrap_or(0.0),
            "scale" => val("x")? * node.params["f"].as_f64().unwrap_or(1.0),
            "fail" => return Err(NumericError::MaxIterationsExceeded),
            _ => return Err(NumericError::DimensionMismatch),
        };
        Ok(out.to_string())
    }

    #[test]
    fn validates_order_and_detects_cycle_and_missing_nodes() {
        let spec = sample_spec();
        assert_eq!(validate_dag(&spec).unwrap(), vec!["a", "b", "c"]);
        let mut cyclic = spec.clone();
        cyclic.nodes[0].inputs.push(DagInput {
            port: "x".into(),
            from_node: "c".into(),
            from_port: "out".into(),
        });
        assert_eq!(
            validate_dag(&cyclic),
            Err(NumericError::NotPositiveDefinite)
        );
        let mut missing = spec;
        missing.nodes[2].inputs[0].from_node = "ghost".into();
        assert_eq!(validate_dag(&missing), Err(NumericError::DimensionMismatch));
    }

    #[test]
    fn caches_unchanged_downstream_and_recomputes_on_change() {
        let spec = sample_spec();
        let mut cp = DagCheckpoint::default();
        let first = execute_dag(&spec, &mut cp, kernel).unwrap();
        assert_eq!(first.artifacts["c:out"], "20");
        assert_eq!(first.resumed, 0);
        let second = execute_dag(&spec, &mut cp, kernel).unwrap();
        assert_eq!(second.resumed, 3);
        assert_eq!(second.trace.iter().filter(|t| t.cache_hit).count(), 3);
        let mut changed = spec.clone();
        changed.nodes[1].params = serde_json::json!({"k": 4});
        let third = execute_dag(&changed, &mut cp, kernel).unwrap();
        assert_eq!(third.artifacts["c:out"], "24");
        assert_eq!(third.resumed, 1); // only 'a' hit cache
    }

    #[test]
    fn sweep_reuses_checkpoint_and_checkpoint_round_trips() {
        let spec = sample_spec();
        let mut cp = DagCheckpoint::default();
        let results = run_sweep(&spec, "a", "v", &[1.0, 2.0, 3.0], &mut cp, kernel).unwrap();
        assert_eq!(results.len(), 3);
        assert_eq!(results[0].artifacts["c:out"], "16");
        assert_eq!(results[1].artifacts["c:out"], "20");
        assert_eq!(results[2].artifacts["c:out"], "24");
        assert_eq!(cp.completed.len(), 9); // 3 sweep values × 3 nodes, each content-addressed
        let path = std::env::temp_dir().join("ergalics-dag-checkpoint-test.json");
        save_checkpoint(&path, &cp).unwrap();
        let loaded = load_checkpoint(&path).unwrap();
        assert_eq!(loaded.completed.len(), cp.completed.len());
        let replay = execute_dag(&spec, &mut loaded.clone(), kernel).unwrap();
        assert_eq!(replay.resumed, 3);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn node_hash_is_deterministic_and_failure_preserves_checkpoint() {
        let spec = sample_spec();
        let mut cp = DagCheckpoint::default();
        let mut failing = spec.clone();
        failing.nodes.push(DagNode {
            id: "bad".into(),
            kind: "fail".into(),
            params: serde_json::json!({}),
            inputs: vec![DagInput {
                port: "x".into(),
                from_node: "c".into(),
                from_port: "out".into(),
            }],
            outputs: vec![],
            payload: None,
        });
        assert_eq!(
            execute_dag(&failing, &mut cp, kernel),
            Err(NumericError::MaxIterationsExceeded)
        );
        assert_eq!(cp.completed.len(), 3); // a, b, c checkpointed before failing node
        let h1 = node_hash(&spec.nodes[0], &BTreeMap::new());
        let h2 = node_hash(&spec.nodes[0], &BTreeMap::new());
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 64);
    }
}
