//! Handle-based table / tensor arena (RS-10.1).
//!
//! Large columnar buffers stay owned by Rust (WASM linear memory or native
//! heap). JavaScript holds only an opaque `handleId` and requests bounded
//! slices or zero-copy `ColumnView`s, instead of serializing whole columns
//! across the JS value boundary.

use super::io::{Column, ColumnKind, ColumnarTable};
use super::NumericError;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{OnceLock, RwLock};

#[derive(Clone, Debug, Serialize)]
pub struct ColumnDescriptor {
    pub name: String,
    pub kind: &'static str,
    pub rows: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct TableHandleInfo {
    pub handle_id: u64,
    pub rows: usize,
    pub columns: Vec<ColumnDescriptor>,
    pub source_hash: String,
    pub diagnostics: Vec<String>,
}

/// A zero-copy view into a contiguous `f64` column or a strided tensor column.
/// `ptr` is the address of the first `f64` element of the backing buffer in
/// WASM linear memory (or native address space); `offset` and `stride` locate
/// the requested column (`ptr + (offset + i * stride) * 8`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct ColumnView {
    pub ptr: usize,
    pub len: usize,
    pub offset: usize,
    pub stride: usize,
    pub dtype: &'static str,
}

#[derive(Clone, Debug)]
pub struct TableData {
    pub columns: Vec<Column>,
    pub rows: usize,
    pub source_hash: String,
    pub diagnostics: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct TensorData {
    pub shape: Vec<usize>,
    pub data: Vec<f64>,
}

#[derive(Clone, Debug)]
pub enum HandleEntry {
    Table(TableData),
    TensorF64(TensorData),
}

#[derive(Default)]
pub struct HandleArena {
    next: u64,
    entries: HashMap<u64, HandleEntry>,
}

impl HandleArena {
    fn insert(&mut self, entry: HandleEntry) -> u64 {
        self.next = self.next.wrapping_add(1).max(1);
        let id = self.next;
        self.entries.insert(id, entry);
        id
    }

    pub fn get(&self, handle: u64) -> Option<&HandleEntry> {
        self.entries.get(&handle)
    }

    pub fn get_mut(&mut self, handle: u64) -> Option<&mut HandleEntry> {
        self.entries.get_mut(&handle)
    }

    pub fn remove(&mut self, handle: u64) -> bool {
        self.entries.remove(&handle).is_some()
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

static ARENA: OnceLock<RwLock<HandleArena>> = OnceLock::new();

pub fn arena() -> &'static RwLock<HandleArena> {
    ARENA.get_or_init(|| RwLock::new(HandleArena::default()))
}

/// Register a parsed columnar table and return its descriptor.
pub fn register_table(table: ColumnarTable) -> TableHandleInfo {
    let columns = table
        .columns
        .iter()
        .map(|c| ColumnDescriptor {
            name: c.name.clone(),
            kind: match c.kind {
                ColumnKind::Float => "f64",
                ColumnKind::Text => "text",
            },
            rows: table.rows,
        })
        .collect();
    let info = TableHandleInfo {
        handle_id: 0,
        rows: table.rows,
        columns,
        source_hash: table.source_hash.clone(),
        diagnostics: table.diagnostics.clone(),
    };
    let data = TableData {
        columns: table.columns,
        rows: table.rows,
        source_hash: table.source_hash,
        diagnostics: table.diagnostics,
    };
    let mut guard = arena().write().unwrap_or_else(|e| e.into_inner());
    let handle_id = guard.insert(HandleEntry::Table(data));
    TableHandleInfo { handle_id, ..info }
}

/// Register a row-major `f64` tensor.
pub fn register_tensor_f64(data: Vec<f64>, shape: Vec<usize>) -> Result<u64, NumericError> {
    let expected: usize = shape.iter().product();
    if expected != data.len() || shape.is_empty() {
        return Err(NumericError::DimensionMismatch);
    }
    let mut guard = arena().write().unwrap_or_else(|e| e.into_inner());
    Ok(guard.insert(HandleEntry::TensorF64(TensorData { shape, data })))
}

/// Zero-copy view of one numeric column or one row-major tensor column.
pub fn column_view(handle: u64, column: usize) -> Result<ColumnView, NumericError> {
    let guard = arena().read().unwrap_or_else(|e| e.into_inner());
    match guard.get(handle).ok_or(NumericError::DimensionMismatch)? {
        HandleEntry::Table(table) => {
            let col = table
                .columns
                .get(column)
                .ok_or(NumericError::DimensionMismatch)?;
            if col.kind != ColumnKind::Float {
                return Err(NumericError::DimensionMismatch);
            }
            Ok(ColumnView {
                ptr: col.numeric.as_ptr() as usize,
                len: col.numeric.len(),
                offset: 0,
                stride: 1,
                dtype: "f64",
            })
        }
        HandleEntry::TensorF64(tensor) => {
            let width = *tensor.shape.last().unwrap_or(&0);
            if width == 0 || column >= width || tensor.shape.len() < 2 {
                return Err(NumericError::DimensionMismatch);
            }
            let rows = tensor.shape[..tensor.shape.len() - 1]
                .iter()
                .product::<usize>();
            if column + (rows - 1) * width >= tensor.data.len() {
                return Err(NumericError::DimensionMismatch);
            }
            Ok(ColumnView {
                ptr: tensor.data.as_ptr() as usize,
                len: rows,
                offset: column,
                stride: width,
                dtype: "f64",
            })
        }
    }
}

/// Bounded numeric column slice; `limit = None` means "to the end".
pub fn column_slice_f64(
    handle: u64,
    column: usize,
    offset: usize,
    limit: Option<usize>,
) -> Result<Vec<f64>, NumericError> {
    let guard = arena().read().unwrap_or_else(|e| e.into_inner());
    match guard.get(handle).ok_or(NumericError::DimensionMismatch)? {
        HandleEntry::Table(table) => {
            let col = table
                .columns
                .get(column)
                .ok_or(NumericError::DimensionMismatch)?;
            if col.kind != ColumnKind::Float {
                return Err(NumericError::DimensionMismatch);
            }
            let end = limit
                .map(|n| offset.saturating_add(n).min(col.numeric.len()))
                .unwrap_or(col.numeric.len());
            Ok(col.numeric[offset.min(col.numeric.len())..end].to_vec())
        }
        HandleEntry::TensorF64(tensor) => {
            let view = column_view(handle, column)?;
            let _ = view;
            let width = *tensor.shape.last().unwrap_or(&0);
            let rows = tensor.shape[..tensor.shape.len() - 1]
                .iter()
                .product::<usize>();
            let start = offset.min(rows);
            let end = limit
                .map(|n| start.saturating_add(n).min(rows))
                .unwrap_or(rows);
            Ok((start..end)
                .map(|r| tensor.data[r * width + column])
                .collect())
        }
    }
}

/// Bounded text column slice.
pub fn column_slice_text(
    handle: u64,
    column: usize,
    offset: usize,
    limit: Option<usize>,
) -> Result<Vec<String>, NumericError> {
    let guard = arena().read().unwrap_or_else(|e| e.into_inner());
    match guard.get(handle).ok_or(NumericError::DimensionMismatch)? {
        HandleEntry::Table(table) => {
            let col = table
                .columns
                .get(column)
                .ok_or(NumericError::DimensionMismatch)?;
            if col.kind != ColumnKind::Text {
                return Err(NumericError::DimensionMismatch);
            }
            let end = limit
                .map(|n| offset.saturating_add(n).min(col.text.len()))
                .unwrap_or(col.text.len());
            Ok(col.text[offset.min(col.text.len())..end].to_vec())
        }
        HandleEntry::TensorF64(_) => Err(NumericError::DimensionMismatch),
    }
}

/// Shape of a tensor handle (empty for tables).
pub fn tensor_shape(handle: u64) -> Result<Vec<usize>, NumericError> {
    let guard = arena().read().unwrap_or_else(|e| e.into_inner());
    match guard.get(handle).ok_or(NumericError::DimensionMismatch)? {
        HandleEntry::TensorF64(t) => Ok(t.shape.clone()),
        HandleEntry::Table(_) => Err(NumericError::DimensionMismatch),
    }
}

/// Explicitly release a handle. Returns false for unknown or already freed ids.
pub fn drop_handle(handle: u64) -> bool {
    let mut guard = arena().write().unwrap_or_else(|e| e.into_inner());
    guard.remove(handle)
}

pub fn handle_count() -> usize {
    arena().read().unwrap_or_else(|e| e.into_inner()).len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::numeric::io::{parse_csv_columnar, ParseOptions};

    #[test]
    fn handle_roundtrip_and_bounded_slices() {
        let table =
            parse_csv_columnar(b"x,y\n1,2\n3,4\n5,6\n", &ParseOptions::default(), None).unwrap();
        let info = register_table(table);
        assert_eq!(info.rows, 3);
        assert_eq!(info.columns.len(), 2);
        let view = column_view(info.handle_id, 0).unwrap();
        assert_eq!(view.dtype, "f64");
        assert_eq!(view.len, 3);
        assert_eq!(
            column_slice_f64(info.handle_id, 0, 1, Some(1)).unwrap(),
            vec![3.0]
        );
        assert!(drop_handle(info.handle_id));
        assert!(!drop_handle(info.handle_id));
        assert!(column_view(info.handle_id, 0).is_err());
    }

    #[test]
    fn tensor_view_exposes_strided_columns() {
        let id = register_tensor_f64(vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0], vec![3, 2]).unwrap();
        assert_eq!(tensor_shape(id).unwrap(), vec![3, 2]);
        assert_eq!(
            column_slice_f64(id, 1, 0, None).unwrap(),
            vec![2.0, 4.0, 6.0]
        );
        let view = column_view(id, 1).unwrap();
        assert_eq!(view.len, 3);
        assert_eq!(view.offset, 1);
        assert_eq!(view.stride, 2);
        assert!(drop_handle(id));
    }
}
