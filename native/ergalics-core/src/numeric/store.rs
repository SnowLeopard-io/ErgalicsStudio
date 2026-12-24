//! Local-first experiment store: content-addressed artifact store plus an
//! append-only, hash-chained experiment log with integrity verification.

use super::NumericError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ExperimentRecord {
    pub id: String,
    pub timestamp_ms: u64,
    pub spec_hash: String,
    pub artifacts: BTreeMap<String, String>,
    #[serde(default)]
    pub metadata: serde_json::Value,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct LogLine {
    prev_hash: String,
    entry_hash: String,
    record: ExperimentRecord,
}

pub struct ArtifactStore {
    root: PathBuf,
}

impl ArtifactStore {
    pub fn open(root: &Path) -> Result<Self, NumericError> {
        std::fs::create_dir_all(root.join("objects"))
            .map_err(|_| NumericError::DimensionMismatch)?;
        Ok(Self {
            root: root.to_path_buf(),
        })
    }

    fn object_path(&self, hash: &str) -> PathBuf {
        self.root.join("objects").join(&hash[..2]).join(hash)
    }

    /// Store bytes under their BLAKE3 digest; identical content is stored once.
    pub fn put(&self, bytes: &[u8]) -> Result<String, NumericError> {
        let hash = blake3::hash(bytes).to_hex().to_string();
        let path = self.object_path(&hash);
        if path.exists() {
            return Ok(hash);
        }
        let dir = path.parent().ok_or(NumericError::DimensionMismatch)?;
        std::fs::create_dir_all(dir).map_err(|_| NumericError::DimensionMismatch)?;
        std::fs::write(&path, bytes).map_err(|_| NumericError::DimensionMismatch)?;
        Ok(hash)
    }

    pub fn get(&self, hash: &str) -> Result<Option<Vec<u8>>, NumericError> {
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(NumericError::DimensionMismatch);
        }
        let path = self.object_path(hash);
        if !path.exists() {
            return Ok(None);
        }
        let bytes = std::fs::read(&path).map_err(|_| NumericError::DimensionMismatch)?;
        if blake3::hash(&bytes).to_hex().as_str() != hash {
            return Err(NumericError::NotPositiveDefinite);
        }
        Ok(Some(bytes))
    }

    fn log_path(&self) -> PathBuf {
        self.root.join("experiments.jsonl")
    }

    /// Append an experiment record with hash-chain linkage to the prior entry.
    pub fn record(&self, record: ExperimentRecord) -> Result<String, NumericError> {
        let prev_hash = self.last_hash()?.unwrap_or_else(|| "0".repeat(64));
        let payload = serde_json::to_vec(&record).map_err(|_| NumericError::DimensionMismatch)?;
        let entry_hash = blake3::hash([prev_hash.as_bytes(), b"\0", &payload].concat().as_slice())
            .to_hex()
            .to_string();
        let line = LogLine {
            prev_hash,
            entry_hash: entry_hash.clone(),
            record,
        };
        let json = serde_json::to_vec(&line).map_err(|_| NumericError::DimensionMismatch)?;
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.log_path())
            .map_err(|_| NumericError::DimensionMismatch)?;
        file.write_all(&json)
            .and_then(|_| file.write_all(b"\n"))
            .map_err(|_| NumericError::DimensionMismatch)?;
        Ok(entry_hash)
    }

    fn last_hash(&self) -> Result<Option<String>, NumericError> {
        let raw = std::fs::read(self.log_path()).unwrap_or_default();
        raw.split(|&b| b == b'\n')
            .rfind(|l| !l.is_empty())
            .map(|line| {
                let parsed: LogLine =
                    serde_json::from_slice(line).map_err(|_| NumericError::DimensionMismatch)?;
                Ok(parsed.entry_hash)
            })
            .transpose()
    }

    /// Verify every artifact and the full experiment hash chain.
    /// Returns the number of verified experiment records.
    pub fn verify(&self) -> Result<usize, NumericError> {
        let raw = std::fs::read(self.log_path()).unwrap_or_default();
        let mut prev = "0".repeat(64);
        let mut count = 0;
        for line in raw.split(|&b| b == b'\n').filter(|l| !l.is_empty()) {
            let parsed: LogLine =
                serde_json::from_slice(line).map_err(|_| NumericError::DimensionMismatch)?;
            if parsed.prev_hash != prev {
                return Err(NumericError::NotPositiveDefinite);
            }
            let payload =
                serde_json::to_vec(&parsed.record).map_err(|_| NumericError::DimensionMismatch)?;
            let expected = blake3::hash([prev.as_bytes(), b"\0", &payload].concat().as_slice())
                .to_hex()
                .to_string();
            if expected != parsed.entry_hash {
                return Err(NumericError::NotPositiveDefinite);
            }
            for artifact_hash in parsed.record.artifacts.values() {
                if self.get(artifact_hash)?.is_none() {
                    return Err(NumericError::EmptyMatrix);
                }
            }
            prev = parsed.entry_hash;
            count += 1;
        }
        Ok(count)
    }

    pub fn list_records(&self) -> Result<Vec<ExperimentRecord>, NumericError> {
        let raw = std::fs::read(self.log_path()).unwrap_or_default();
        raw.split(|&b| b == b'\n')
            .filter(|l| !l.is_empty())
            .map(|line| {
                let parsed: LogLine =
                    serde_json::from_slice(line).map_err(|_| NumericError::DimensionMismatch)?;
                Ok(parsed.record)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deduplicates_artifacts_and_verifies_hash_chain() {
        let root = std::env::temp_dir().join(format!("ergalics-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let store = ArtifactStore::open(&root).unwrap();
        let h1 = store.put(b"experiment-artifact").unwrap();
        let h2 = store.put(b"experiment-artifact").unwrap();
        assert_eq!(h1, h2);
        assert_eq!(
            store.get(&h1).unwrap(),
            Some(b"experiment-artifact".to_vec())
        );
        let mut artifacts = BTreeMap::new();
        artifacts.insert("out".into(), h1.clone());
        for i in 0..10 {
            store
                .record(ExperimentRecord {
                    id: format!("run-{i}"),
                    timestamp_ms: i,
                    spec_hash: h1.clone(),
                    artifacts: artifacts.clone(),
                    metadata: serde_json::json!({}),
                })
                .unwrap();
        }
        assert_eq!(store.verify().unwrap(), 10);
        assert_eq!(store.list_records().unwrap().len(), 10);
        // Corrupt one artifact and confirm integrity check rejects it.
        let path = store.object_path(&h1);
        std::fs::write(&path, b"tampered").unwrap();
        assert_eq!(store.verify(), Err(NumericError::NotPositiveDefinite));
        let _ = std::fs::remove_dir_all(&root);
    }
}
