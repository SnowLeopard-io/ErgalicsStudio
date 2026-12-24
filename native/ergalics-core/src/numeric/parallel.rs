//! Deterministic multi-core execution (RS-10.5).
//!
//! Uses `rayon` only when the `parallel` feature is enabled (native hosts).
//! Every parallel kernel partitions work by output row or DAG level so results
//! are bit-for-bit identical to the single-threaded path regardless of thread
//! count.

use super::dag::{
    node_hash, validate_dag, CacheEntry, DagCheckpoint, DagExecutionReport, DagNode, DagSpec,
    NodeTrace,
};
use super::provenance::{ExecutionRecord, NodeRecord};
use super::NumericError;
use rayon::prelude::*;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Minimum matrix dimension before parallel matmul is worth scheduling.
pub const MIN_PARALLEL_N: usize = 128;

type PortMap = BTreeMap<String, String>;
type LevelInputs = Vec<(String, PortMap, PortMap)>;
type LevelResult = Result<(String, String, String, PortMap, u64, bool), NumericError>;

pub fn parallel_threads() -> usize {
    rayon::current_num_threads()
}

/// Deterministic blocked dense matmul with row-parallel output chunks.
pub fn matmul_dense_parallel_f64(a: &[f64], b: &[f64], n: usize) -> Result<Vec<f64>, NumericError> {
    if a.len() != n * n || b.len() != n * n {
        return Err(NumericError::DimensionMismatch);
    }
    if n < MIN_PARALLEL_N {
        return super::dense::matmul_dense_f64(a, b, n);
    }
    let block = 32;
    let mut out = vec![0.0_f64; n * n];
    out.par_chunks_mut(n * block)
        .enumerate()
        .for_each(|(chunk_idx, out_rows)| {
            let row_start = chunk_idx * block;
            let rows = out_rows.len() / n;
            for i in 0..rows {
                let r = row_start + i;
                for k in 0..n {
                    let aik = a[r * n + k];
                    if aik == 0.0 {
                        continue;
                    }
                    for j in 0..n {
                        out_rows[i * n + j] += aik * b[k * n + j];
                    }
                }
            }
        });
    Ok(out)
}

/// Row-parallel CSR matvec; each row owns its accumulation.
pub fn csr_matvec_parallel_f64(
    csr: &super::CsrMatrix<f64>,
    x: &[f64],
) -> Result<Vec<f64>, NumericError> {
    if csr.rows == 0 || csr.row_ptr.len() != csr.rows + 1 || x.len() != csr.cols {
        return Err(NumericError::DimensionMismatch);
    }
    if csr.rows < 4_096 || csr.col_idx.len() != csr.values.len() {
        return csr.matvec(x);
    }
    let mut y = vec![0.0_f64; csr.rows];
    y.par_iter_mut().enumerate().for_each(|(row, cell)| {
        let mut sum = 0.0_f64;
        for k in csr.row_ptr[row]..csr.row_ptr[row + 1] {
            sum += csr.values[k] * x[csr.col_idx[k]];
        }
        *cell = sum;
    });
    Ok(y)
}

/// Level-synchronous deterministic DAG execution: nodes at the same
/// topological depth run in parallel, but their outputs are collected in
/// deterministic node order before downstream nodes start.
pub fn execute_dag_parallel_ports<F, C>(
    spec: &DagSpec,
    checkpoint: &mut DagCheckpoint,
    kernel: F,
    cancelled: C,
    record: ExecutionRecord,
) -> Result<DagExecutionReport, NumericError>
where
    F: Fn(&DagNode, &BTreeMap<String, String>) -> Result<BTreeMap<String, String>, NumericError>
        + Sync,
    C: Fn() -> bool + Sync,
{
    let order = validate_dag(spec)?;
    let by_id: BTreeMap<&str, &DagNode> = spec.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut depth: BTreeMap<String, usize> = BTreeMap::new();
    for id in &order {
        let d = by_id[id.as_str()]
            .inputs
            .iter()
            .map(|inp| depth.get(&inp.from_node).copied().unwrap_or(0) + 1)
            .max()
            .unwrap_or(0);
        depth.insert(id.clone(), d);
    }
    let mut levels: BTreeMap<usize, Vec<String>> = BTreeMap::new();
    for id in order {
        levels.entry(depth[&id]).or_default().push(id);
    }
    let cancel_flag = AtomicBool::new(false);
    let checkpoint_guard = Mutex::new(checkpoint);
    let mut hashes: BTreeMap<String, String> = BTreeMap::new();
    let mut artifacts: BTreeMap<String, String> = BTreeMap::new();
    let mut trace = Vec::with_capacity(spec.nodes.len());
    let mut resumed = 0;
    let mut record = record;

    for (_, level) in levels {
        let inputs_for: LevelInputs = level
            .iter()
            .map(|id| {
                let node = by_id[id.as_str()];
                let mut ih = BTreeMap::new();
                let mut ia = BTreeMap::new();
                for input in &node.inputs {
                    let key = format!("{}:{}", input.from_node, input.from_port);
                    ih.insert(key.clone(), hashes[&key].clone());
                    ia.insert(input.port.clone(), artifacts[&key].clone());
                }
                (id.clone(), ih, ia)
            })
            .collect();
        let results: Vec<LevelResult> = inputs_for
            .into_par_iter()
            .map(|(id, ih, ia)| {
                if cancelled() || cancel_flag.load(Ordering::Relaxed) {
                    cancel_flag.store(true, Ordering::Relaxed);
                    return Err(NumericError::Cancelled);
                }
                let node = by_id[id.as_str()];
                let hash = node_hash(node, &ih);
                let cache_key = format!("{id}@{}", &hash[..16]);
                let cp = checkpoint_guard.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(entry) = cp.completed.get(&cache_key) {
                    let decoded: BTreeMap<String, String> =
                        serde_json::from_str(&entry.artifact)
                            .map_err(|_| NumericError::DimensionMismatch)?;
                    return Ok((id, hash, cache_key, decoded, entry.elapsed_ns, true));
                }
                drop(cp);
                let start = std::time::Instant::now();
                let produced = if node.kind == "source" {
                    BTreeMap::from([(
                        "out".to_string(),
                        node.payload.clone().unwrap_or_else(|| "null".into()),
                    )])
                } else {
                    kernel(node, &ia)?
                };
                let elapsed = start.elapsed().as_nanos() as u64;
                let serialized = serde_json::to_string(&produced)
                    .map_err(|_| NumericError::DimensionMismatch)?;
                let mut cp = checkpoint_guard.lock().unwrap_or_else(|e| e.into_inner());
                cp.completed.insert(
                    cache_key.clone(),
                    CacheEntry {
                        hash: hash.clone(),
                        artifact: serialized,
                        elapsed_ns: elapsed,
                    },
                );
                Ok((id, hash, cache_key, produced, elapsed, false))
            })
            .collect();
        for result in results {
            let (id, hash, _, produced, elapsed_ns, cache_hit) = result?;
            if cache_hit {
                resumed += 1;
            }
            let node = by_id[id.as_str()];
            let ports = if node.outputs.is_empty() {
                vec!["out".to_string()]
            } else {
                node.outputs.clone()
            };
            for port in &ports {
                let key = format!("{id}:{port}");
                let value = produced
                    .get(port)
                    .or_else(|| produced.get("out"))
                    .ok_or(NumericError::DimensionMismatch)?;
                hashes.insert(key.clone(), hash.clone());
                artifacts.insert(key, value.clone());
            }
            record.push_node(NodeRecord {
                node: id.clone(),
                kind: node.kind.clone(),
                hash: hash.clone(),
                backend: "rust-rayon".into(),
                precision: "f64".into(),
                threads: parallel_threads(),
                cache_hit,
                elapsed_ns,
            });
            trace.push(NodeTrace {
                node: id,
                hash,
                cache_hit,
                elapsed_ns,
            });
        }
    }
    let final_checkpoint = (*checkpoint_guard.lock().unwrap_or_else(|e| e.into_inner())).clone();
    Ok(DagExecutionReport {
        artifacts,
        trace,
        resumed,
        checkpoint: final_checkpoint,
        record: record.seal(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::dense::matmul_dense_f64;

    #[test]
    fn parallel_matmul_matches_serial() {
        let n = 128;
        let a: Vec<f64> = (0..n * n).map(|i| ((i * 7) % 97) as f64 / 97.0).collect();
        let b: Vec<f64> = (0..n * n).map(|i| ((i * 11) % 89) as f64 / 89.0).collect();
        let serial = matmul_dense_f64(&a, &b, n).unwrap();
        let par = matmul_dense_parallel_f64(&a, &b, n).unwrap();
        assert_eq!(serial, par);
    }
}
