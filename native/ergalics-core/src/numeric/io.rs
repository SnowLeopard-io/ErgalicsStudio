//! Streaming format detection and columnar (Arrow-compatible) import kernels.
//!
//! Produces contiguous `Vec<f64>` / `Vec<String>` column buffers that map
//! directly onto JS `Float64Array` views in WASM linear memory, avoiding
//! row-of-objects allocations in the JS heap.

use super::NumericError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataFormat {
    Csv,
    Json,
    Arrow,
    Parquet,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParseOptions {
    pub delimiter: u8,
    pub has_header: bool,
    pub chunk_rows: usize,
}

impl Default for ParseOptions {
    fn default() -> Self {
        Self {
            delimiter: b',',
            has_header: true,
            chunk_rows: 65_536,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnKind {
    Float,
    Text,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Column {
    pub name: String,
    pub kind: ColumnKind,
    pub numeric: Vec<f64>,
    pub text: Vec<String>,
}

impl Column {
    fn new(name: String, rows: usize) -> Self {
        Self {
            name,
            kind: ColumnKind::Float,
            numeric: vec![f64::NAN; rows],
            text: Vec::new(),
        }
    }

    fn promote_to_text(&mut self, rows: usize) {
        if self.kind == ColumnKind::Text {
            return;
        }
        self.kind = ColumnKind::Text;
        self.text = self
            .numeric
            .iter()
            .take(rows)
            .map(|v| {
                if v.is_nan() {
                    String::new()
                } else {
                    v.to_string()
                }
            })
            .collect();
        self.numeric.clear();
    }

    fn push_cell(&mut self, row: usize, cell: &str, rows: usize) {
        if cell.is_empty() {
            return;
        }
        if self.kind == ColumnKind::Float {
            match cell.trim().parse::<f64>() {
                Ok(v) if v.is_nan() => return, // "NaN" denotes a missing numeric cell
                Ok(v) if v.is_finite() => {
                    self.numeric[row] = v;
                    return;
                }
                _ => self.promote_to_text(rows),
            }
        }
        self.text[row] = cell.to_string();
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ColumnarTable {
    pub columns: Vec<Column>,
    pub rows: usize,
    /// BLAKE3 hex digest of the raw source bytes (for repro.lock).
    pub source_hash: String,
    pub diagnostics: Vec<String>,
}

/// Detect format by magic header, matching `apps/studio/src/core/fileFormat.ts`.
pub fn detect_format(prefix: &[u8]) -> DataFormat {
    if prefix.starts_with(b"PAR1") {
        return DataFormat::Parquet;
    }
    if prefix.starts_with(b"ARROW1") {
        return DataFormat::Arrow;
    }
    let trimmed = prefix
        .iter()
        .copied()
        .skip_while(|b| b.is_ascii_whitespace())
        .collect::<Vec<_>>();
    if trimmed.first() == Some(&b'{') || trimmed.first() == Some(&b'[') {
        return DataFormat::Json;
    }
    if !trimmed.is_empty()
        && (trimmed.contains(&b',') || trimmed.contains(&b'\t') || trimmed.contains(&b';'))
    {
        return DataFormat::Csv;
    }
    DataFormat::Unknown
}

/// Parse CSV/TSV into columnar buffers, calling `on_progress(rows_done, total_bytes)`
/// every `chunk_rows` rows.
pub fn parse_csv_columnar(
    input: &[u8],
    opts: &ParseOptions,
    mut on_progress: Option<&mut dyn FnMut(usize, usize)>,
) -> Result<ColumnarTable, NumericError> {
    if opts.delimiter == 0 || opts.chunk_rows == 0 {
        return Err(NumericError::DimensionMismatch);
    }
    let source_hash = blake3::hash(input).to_hex().to_string();
    let mut diagnostics = Vec::new();
    let text = std::str::from_utf8(input).map_err(|_| NumericError::DimensionMismatch)?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);

    let mut records: Vec<Vec<String>> = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();
    let delim = opts.delimiter as char;

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        match ch {
            '"' if field.is_empty() => in_quotes = true,
            c if c == delim => {
                row.push(std::mem::take(&mut field));
            }
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                row.push(std::mem::take(&mut field));
                records.push(std::mem::take(&mut row));
                if let Some(cb) = on_progress.as_deref_mut() {
                    if records.len().is_multiple_of(opts.chunk_rows) {
                        cb(records.len(), input.len());
                    }
                }
            }
            '\n' => {
                row.push(std::mem::take(&mut field));
                records.push(std::mem::take(&mut row));
                if let Some(cb) = on_progress.as_deref_mut() {
                    if records.len().is_multiple_of(opts.chunk_rows) {
                        cb(records.len(), input.len());
                    }
                }
            }
            c => field.push(c),
        }
    }
    if in_quotes {
        return Err(NumericError::DimensionMismatch);
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        records.push(row);
    }
    if records.is_empty() {
        return Err(NumericError::EmptyMatrix);
    }

    let header = if opts.has_header {
        let h = records.remove(0);
        h.into_iter()
            .enumerate()
            .map(|(i, name)| {
                if name.trim().is_empty() {
                    format!("col_{i}")
                } else {
                    name.trim().to_string()
                }
            })
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    let width = records[0].len();
    if width == 0 {
        return Err(NumericError::EmptyMatrix);
    }
    let mut col_names = header;
    if col_names.len() != width {
        if !col_names.is_empty() {
            diagnostics.push("header width differs from data width; using generated names".into());
        }
        col_names = (0..width).map(|i| format!("col_{i}")).collect();
    }
    let rows = records.len();
    let mut columns: Vec<Column> = col_names
        .into_iter()
        .map(|name| Column::new(name, rows))
        .collect();
    for (r, record) in records.iter().enumerate() {
        if record.len() != width {
            diagnostics.push(format!(
                "row {r} has {} fields, expected {width}",
                record.len()
            ));
        }
        for (c, col) in columns.iter_mut().enumerate() {
            if let Some(cell) = record.get(c) {
                col.push_cell(r, cell, rows);
            }
        }
    }
    if let Some(cb) = on_progress {
        cb(rows, input.len());
    }
    Ok(ColumnarTable {
        columns,
        rows,
        source_hash,
        diagnostics,
    })
}

/// Parse a JSON array of homogeneous objects into columnar buffers.
/// Nested values are serialized as JSON text in a Text column.
pub fn parse_json_columnar(
    input: &[u8],
    mut on_progress: Option<&mut dyn FnMut(usize, usize)>,
) -> Result<ColumnarTable, NumericError> {
    let source_hash = blake3::hash(input).to_hex().to_string();
    let root: serde_json::Value =
        serde_json::from_slice(input).map_err(|_| NumericError::DimensionMismatch)?;
    let items: Vec<serde_json::Map<String, serde_json::Value>> = match root {
        serde_json::Value::Array(arr) => arr
            .into_iter()
            .map(|v| match v {
                serde_json::Value::Object(m) => Ok(m),
                _ => Err(NumericError::DimensionMismatch),
            })
            .collect::<Result<Vec<_>, _>>()?,
        serde_json::Value::Object(m) => vec![m],
        _ => return Err(NumericError::DimensionMismatch),
    };
    if items.is_empty() {
        return Err(NumericError::EmptyMatrix);
    }
    let rows = items.len();
    let mut names: Vec<String> = Vec::new();
    for item in &items {
        for key in item.keys() {
            if !names.contains(key) {
                names.push(key.clone());
            }
        }
    }
    let mut columns: Vec<Column> = names
        .iter()
        .map(|name| Column::new(name.clone(), rows))
        .collect();
    for (r, item) in items.iter().enumerate() {
        for (c, col) in columns.iter_mut().enumerate() {
            let cell = match item.get(&names[c]) {
                None | Some(serde_json::Value::Null) => String::new(),
                Some(serde_json::Value::String(s)) => s.clone(),
                Some(serde_json::Value::Number(n)) => n.to_string(),
                Some(v) => v.to_string(),
            };
            col.push_cell(r, &cell, rows);
        }
        if let Some(cb) = on_progress.as_deref_mut() {
            if (r + 1).is_multiple_of(65_536) {
                cb(r + 1, input.len());
            }
        }
    }
    if let Some(cb) = on_progress {
        cb(rows, input.len());
    }
    Ok(ColumnarTable {
        columns,
        rows,
        source_hash,
        diagnostics: Vec::new(),
    })
}

/// Dispatch by magic-header detection. Arrow IPC and Parquet are detected but
/// require their dedicated readers; CSV and JSON are parsed in-process.
pub fn parse_columnar(
    input: &[u8],
    opts: &ParseOptions,
    on_progress: Option<&mut dyn FnMut(usize, usize)>,
) -> Result<ColumnarTable, NumericError> {
    match detect_format(input) {
        DataFormat::Csv => parse_csv_columnar(input, opts, on_progress),
        DataFormat::Json => parse_json_columnar(input, on_progress),
        DataFormat::Arrow | DataFormat::Parquet => Err(NumericError::DimensionMismatch),
        DataFormat::Unknown => Err(NumericError::DimensionMismatch),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_formats() {
        assert_eq!(detect_format(b"PAR1xxx"), DataFormat::Parquet);
        assert_eq!(detect_format(b"ARROW1xxx"), DataFormat::Arrow);
        assert_eq!(detect_format(b"  {\"a\":1}"), DataFormat::Json);
        assert_eq!(detect_format(b"a,b,c\n1,2,3"), DataFormat::Csv);
        assert_eq!(detect_format(b"plain text"), DataFormat::Unknown);
    }

    #[test]
    fn parses_csv_with_quotes_bom_and_mixed_types() {
        let csv = "\u{feff}x,y,label\r\n1.5,2,\"a,b\"\r\n,4.25,\"say \"\"hi\"\"\"\r\n3,NaN,ok\r\n";
        let mut progress = Vec::new();
        let table = parse_csv_columnar(
            csv.as_bytes(),
            &ParseOptions {
                chunk_rows: 1,
                ..Default::default()
            },
            Some(&mut |rows, _| progress.push(rows)),
        )
        .unwrap();
        assert_eq!(table.rows, 3);
        assert_eq!(table.columns.len(), 3);
        assert_eq!(table.columns[0].kind, ColumnKind::Float);
        assert!(table.columns[0].numeric[1].is_nan());
        assert_eq!(table.columns[1].numeric[1], 4.25);
        assert_eq!(table.columns[2].kind, ColumnKind::Text);
        assert_eq!(table.columns[2].text[0], "a,b");
        assert_eq!(table.columns[2].text[1], "say \"hi\"");
        assert_eq!(progress.last().copied(), Some(3));
        assert_eq!(table.source_hash.len(), 64);
    }

    #[test]
    fn parses_json_objects_to_columns() {
        let json = r#"[{"x":1,"tag":"a"},{"x":2.5,"tag":"b","extra":true}]"#;
        let table = parse_json_columnar(json.as_bytes(), None).unwrap();
        assert_eq!(table.rows, 2);
        assert_eq!(table.columns.len(), 3);
        let col = |name: &str| table.columns.iter().find(|c| c.name == name).unwrap();
        assert_eq!(col("x").numeric, vec![1.0, 2.5]);
        assert_eq!(col("tag").text, vec!["a", "b"]);
        assert_eq!(col("extra").text[1], "true");
    }

    #[test]
    fn rejects_invalid_inputs() {
        assert_eq!(
            parse_csv_columnar(b"", &ParseOptions::default(), None),
            Err(NumericError::EmptyMatrix)
        );
        assert!(parse_csv_columnar(b"a,b\n1", &ParseOptions::default(), None).is_ok());
        assert_eq!(
            parse_csv_columnar(b"a,\"unclosed", &ParseOptions::default(), None).err(),
            Some(NumericError::DimensionMismatch)
        );
        assert_eq!(
            parse_columnar(b"PAR1not-implemented", &ParseOptions::default(), None).err(),
            Some(NumericError::DimensionMismatch)
        );
    }
}
