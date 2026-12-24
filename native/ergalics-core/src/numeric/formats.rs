//! Dedicated scientific format readers (RS-10.8).
//!
//! Pure-Rust readers for FITS, EDF, NetCDF3 classic and mzML, all producing
//! the same `ColumnarTable` used by CSV/JSON. HDF5/NWB (via `hdf5-metno`),
//! Arrow IPC and Parquet are exposed under the `native-formats` feature for
//! native hosts so the browser WASM bundle stays lean.

use super::io::{parse_csv_columnar, Column, ColumnKind, ColumnarTable, ParseOptions};
use super::NumericError;
#[cfg(feature = "formats")]
use std::io::Read;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScientificFormat {
    Fits,
    Edf,
    NetCdf3,
    MzMl,
    Arrow,
    Parquet,
    Hdf5,
    Unknown,
}

/// Detect scientific formats by magic header / root element.
pub fn detect_scientific_format(prefix: &[u8]) -> ScientificFormat {
    if prefix.starts_with(b"SIMPLE  =") {
        return ScientificFormat::Fits;
    }
    if prefix.starts_with(b"CDF\x01") || prefix.starts_with(b"CDF\x02") {
        return ScientificFormat::NetCdf3;
    }
    if prefix.starts_with(b"PAR1") {
        return ScientificFormat::Parquet;
    }
    if prefix.starts_with(b"ARROW1") {
        return ScientificFormat::Arrow;
    }
    if prefix.starts_with(b"\x89HDF\r\n\x1a\n") {
        return ScientificFormat::Hdf5;
    }
    if prefix.len() >= 256
        && prefix[0..8]
            .iter()
            .all(|b| b.is_ascii_digit() || *b == b' ')
    {
        return ScientificFormat::Edf;
    }
    let head = String::from_utf8_lossy(&prefix[..prefix.len().min(512)]);
    if head.contains("<mzML") {
        return ScientificFormat::MzMl;
    }
    ScientificFormat::Unknown
}

fn finish_table(
    columns: Vec<Column>,
    rows: usize,
    source_hash: String,
    format: &str,
) -> ColumnarTable {
    ColumnarTable {
        columns,
        rows,
        source_hash,
        diagnostics: vec![format!("format={format}")],
    }
}

fn numeric_column(name: String, values: Vec<f64>) -> Column {
    Column {
        name,
        kind: ColumnKind::Float,
        numeric: values,
        text: Vec::new(),
    }
}

fn read_fits_i32(bytes: &[u8]) -> i32 {
    i32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

fn read_fits_i64(bytes: &[u8]) -> i64 {
    i64::from_be_bytes([
        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
    ])
}

/// FITS primary HDU image reader (BITPIX 8/16/32/64/-32/-64).
pub fn parse_fits(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    const BLOCK: usize = 2880;
    if input.len() < BLOCK * 2 || !input.starts_with(b"SIMPLE  =") {
        return Err(NumericError::DimensionMismatch);
    }
    let mut bitpix = 0_i32;
    let mut naxis = 0_i32;
    let mut dims = Vec::new();
    for block in input.as_chunks::<BLOCK>().0 {
        let mut done = false;
        for line in block.as_chunks::<80>().0.iter().take(36) {
            let key = std::str::from_utf8(&line[0..8]).unwrap_or("").trim();
            let value = std::str::from_utf8(&line[10..]).unwrap_or("").trim();
            if key == "END" {
                done = true;
                break;
            }
            match key {
                "BITPIX" => bitpix = value.parse().unwrap_or(0),
                "NAXIS" => naxis = value.parse().unwrap_or(0),
                k if k.starts_with("NAXIS") => {
                    if let Ok(idx) = k[5..].parse::<usize>() {
                        if (1..=9).contains(&idx) {
                            let v = value.parse().unwrap_or(0);
                            if dims.len() < idx {
                                dims.resize(idx, 1);
                            }
                            dims[idx - 1] = v;
                        }
                    }
                }
                _ => {}
            }
        }
        if done {
            let header_end =
                (input.as_ptr() as usize - block.as_ptr() as usize) / BLOCK * BLOCK + BLOCK;
            let payload = input
                .get(header_end..)
                .ok_or(NumericError::DimensionMismatch)?;
            let bytes_per_value = bitpix.unsigned_abs() as usize / 8;
            if bytes_per_value == 0 || bytes_per_value > 8 || naxis < 1 || dims.is_empty() {
                return Err(NumericError::DimensionMismatch);
            }
            let count: usize = dims.iter().product();
            let mut values = Vec::with_capacity(count);
            for i in 0..count {
                let off = i * bytes_per_value;
                let b = payload
                    .get(off..off + bytes_per_value)
                    .ok_or(NumericError::DimensionMismatch)?;
                let v = match bitpix {
                    8 => b[0] as f64,
                    16 => i16::from_be_bytes([b[0], b[1]]) as f64,
                    32 => read_fits_i32(b) as f64,
                    64 => read_fits_i64(b) as f64,
                    -32 => f32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f64,
                    -64 => f64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]),
                    _ => return Err(NumericError::DimensionMismatch),
                };
                values.push(v);
            }
            let hash = blake3::hash(input).to_hex().to_string();
            return Ok(finish_table(
                vec![numeric_column("flux".into(), values)],
                count,
                hash,
                "fits",
            ));
        }
    }
    Err(NumericError::DimensionMismatch)
}

/// EDF (European Data Format) signal reader.
pub fn parse_edf(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    if input.len() < 256 {
        return Err(NumericError::DimensionMismatch);
    }
    let header =
        std::str::from_utf8(&input[0..256]).map_err(|_| NumericError::DimensionMismatch)?;
    let signals: usize = header[210..214]
        .trim()
        .parse()
        .map_err(|_| NumericError::DimensionMismatch)?;
    let records: usize = header[208..216]
        .trim()
        .parse()
        .map_err(|_| NumericError::DimensionMismatch)?;
    let declared_len: usize = header[184..192]
        .trim()
        .parse()
        .map_err(|_| NumericError::DimensionMismatch)?;
    if signals == 0
        || signals > 256
        || records == 0
        || declared_len < 256
        || !declared_len.is_multiple_of(256)
    {
        return Err(NumericError::DimensionMismatch);
    }
    let header_len = declared_len.min(input.len());
    let rest = std::str::from_utf8(&input[256..header_len]).unwrap_or("");
    let tokens: Vec<&str> = rest.split_whitespace().collect();
    if tokens.len() < signals * 9 {
        return Err(NumericError::DimensionMismatch);
    }
    let data = &input[header_len..];
    let mut cols = Vec::with_capacity(signals);
    let mut signal_offsets = Vec::with_capacity(signals);
    let mut sample_counts = Vec::with_capacity(signals);
    let mut offset = 0usize;
    for s in 0..signals {
        let base = s * 9;
        let name = tokens[base].to_string();
        let per_record: usize = tokens[base + 8]
            .parse()
            .map_err(|_| NumericError::DimensionMismatch)?;
        if per_record == 0 {
            return Err(NumericError::DimensionMismatch);
        }
        sample_counts.push(per_record * records);
        signal_offsets.push(offset);
        offset += per_record;
        cols.push(numeric_column(
            if name.is_empty() {
                format!("signal_{s}")
            } else {
                name
            },
            Vec::new(),
        ));
    }
    let record_bytes = offset * 2;
    for s in 0..signals {
        let start = signal_offsets[s];
        let count = sample_counts[s];
        let mut values = Vec::with_capacity(count);
        for r in 0..records {
            for k in 0..sample_counts[s] / records {
                let pos = r * record_bytes + (start + k) * 2;
                let b = data
                    .get(pos..pos + 2)
                    .ok_or(NumericError::DimensionMismatch)?;
                values.push(i16::from_le_bytes([b[0], b[1]]) as f64);
            }
        }
        cols[s].numeric = values;
    }
    let hash = blake3::hash(input).to_hex().to_string();
    Ok(finish_table(
        cols,
        sample_counts.into_iter().max().unwrap_or(0),
        hash,
        "edf",
    ))
}

fn read_nc3_name(bytes: &[u8], offset: usize) -> Result<(String, usize), NumericError> {
    let len = u32::from_be_bytes(
        bytes
            .get(offset..offset + 4)
            .ok_or(NumericError::DimensionMismatch)?
            .try_into()
            .map_err(|_| NumericError::DimensionMismatch)?,
    ) as usize;
    let end = offset + 4 + len;
    let name = std::str::from_utf8(
        bytes
            .get(offset + 4..end)
            .ok_or(NumericError::DimensionMismatch)?,
    )
    .unwrap_or("")
    .trim_end_matches('\0')
    .to_string();
    Ok((name, end + ((4 - len % 4) % 4)))
}

/// NetCDF3 classic binary reader (contiguous non-record numeric variables).
pub fn parse_netcdf3(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    if !input.starts_with(b"CDF\x01") {
        return Err(NumericError::DimensionMismatch);
    }
    let mut cur = 4;
    let dim_count = read_nc3_u32(input, &mut cur)? as usize;
    let mut dims = Vec::with_capacity(dim_count);
    for _ in 0..dim_count {
        let (name, mut p) = read_nc3_name(input, cur)?;
        let len = read_nc3_u32(input, &mut p)? as usize;
        dims.push((name, len));
        cur = p;
    }
    let pad = |len: usize| (4 - len % 4) % 4;
    let gatt_count = read_nc3_u32(input, &mut cur)? as usize;
    for _ in 0..gatt_count {
        let (_, mut p) = read_nc3_name(input, cur)?;
        let _ = read_nc3_u32(input, &mut p)?; // nc_type
        let len = read_nc3_u32(input, &mut p)? as usize;
        cur = p + len + pad(len);
    }
    let var_count = read_nc3_u32(input, &mut cur)? as usize;
    let mut vars = Vec::with_capacity(var_count);
    for _ in 0..var_count {
        let (name, mut p) = read_nc3_name(input, cur)?;
        let ndims = read_nc3_u32(input, &mut p)? as usize;
        let mut shape = Vec::with_capacity(ndims);
        for _ in 0..ndims {
            let dim_id = read_nc3_u32(input, &mut p)? as usize;
            shape.push(dims.get(dim_id).ok_or(NumericError::DimensionMismatch)?.1);
        }
        let vatt_count = read_nc3_u32(input, &mut p)? as usize;
        for _ in 0..vatt_count {
            let (_, mut q) = read_nc3_name(input, p)?;
            let _ = read_nc3_u32(input, &mut q)?;
            let len = read_nc3_u32(input, &mut q)? as usize;
            p = q + 4 + len + ((4 - len % 4) % 4);
        }
        let nc_type = read_nc3_u32(input, &mut p)?;
        let begin = read_nc3_u32(input, &mut p)? as usize;
        let count: usize = shape.iter().product();
        vars.push((name, nc_type, begin, count));
        cur = p;
    }
    let mut columns = Vec::new();
    let mut max_rows = 0;
    for (name, nc_type, begin, count) in vars {
        let width = match nc_type {
            1 | 2 => 1, // NC_BYTE, NC_CHAR
            3 => 2,     // NC_SHORT
            4 | 5 => 4, // NC_INT, NC_FLOAT
            6 => 8,     // NC_DOUBLE
            _ => continue,
        };
        let mut values = Vec::with_capacity(count);
        let total_bytes = count.saturating_mul(width);
        if begin + total_bytes > input.len() {
            return Err(NumericError::DimensionMismatch);
        }
        for i in 0..count {
            let b = &input[begin + i * width..begin + (i + 1) * width];
            let v = match nc_type {
                1 => i8::from_be_bytes([b[0]]) as f64,
                2 => u8::from_be_bytes([b[0]]) as f64,
                3 => i16::from_be_bytes([b[0], b[1]]) as f64,
                4 => i32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f64,
                5 => f32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f64,
                6 => f64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]),
                _ => 0.0,
            };
            values.push(v);
        }
        max_rows = max_rows.max(count);
        columns.push(numeric_column(name, values));
    }
    let hash = blake3::hash(input).to_hex().to_string();
    Ok(finish_table(columns, max_rows, hash, "netcdf3"))
}

fn read_nc3_u32(input: &[u8], cur: &mut usize) -> Result<u32, NumericError> {
    let b = input
        .get(*cur..*cur + 4)
        .ok_or(NumericError::DimensionMismatch)?;
    *cur += 4;
    Ok(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

#[cfg(feature = "formats")]
fn decode_base64(text: &str) -> Result<Vec<u8>, NumericError> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(text.trim())
        .map_err(|_| NumericError::DimensionMismatch)
}

#[cfg(feature = "formats")]
fn mzml_binary_payload(
    text: &str,
    compressed: bool,
    is_f64: bool,
) -> Result<Vec<f64>, NumericError> {
    let raw = decode_base64(text)?;
    let decoded = if compressed {
        let mut out = Vec::new();
        flate2::read::ZlibDecoder::new(raw.as_slice())
            .read_to_end(&mut out)
            .map_err(|_| NumericError::DimensionMismatch)?;
        out
    } else {
        raw
    };
    let width = if is_f64 { 8 } else { 4 };
    if decoded.len() % width != 0 {
        return Err(NumericError::DimensionMismatch);
    }
    Ok(decoded
        .chunks_exact(width)
        .map(|b| {
            if is_f64 {
                f64::from_le_bytes(b.try_into().unwrap_or([0; 8]))
            } else {
                f32::from_le_bytes(b.try_into().unwrap_or([0; 4])) as f64
            }
        })
        .collect())
}

/// Minimal mzML reader extracting binaryDataArray spectra (m/z + intensity).
#[cfg(feature = "formats")]
pub fn parse_mzml(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    let text = std::str::from_utf8(input).map_err(|_| NumericError::DimensionMismatch)?;
    let mut arrays: Vec<Vec<f64>> = Vec::new();
    for block in text.split("<binaryDataArray").skip(1) {
        let end = block.find("</binaryDataArray>").unwrap_or(block.len());
        let section = &block[..end];
        let compressed = section.contains("zlib=\"1\"") || section.contains("zlib=\"true\"");
        let is_f64 = section.contains("MS:1000523") || section.contains("64-bit float");
        let is_binary = section.contains("MS:1000514")
            || section.contains("MS:1000515")
            || section.contains("MS:1000521")
            || section.contains("MS:1000523")
            || section.contains("<binary>");
        if !is_binary {
            continue;
        }
        if let (Some(start), Some(stop)) = (section.find("<binary>"), section.find("</binary>")) {
            if stop > start + 8 {
                let payload = &section[start + 8..stop];
                if let Ok(values) = mzml_binary_payload(payload, compressed, is_f64) {
                    arrays.push(values);
                }
            }
        }
    }
    if arrays.len() < 2 {
        return Err(NumericError::DimensionMismatch);
    }
    let mz = arrays.remove(0);
    let intensity = arrays.remove(0);
    let rows = mz.len().min(intensity.len());
    let hash = blake3::hash(input).to_hex().to_string();
    Ok(finish_table(
        vec![
            numeric_column("mz".into(), mz[..rows].to_vec()),
            numeric_column("intensity".into(), intensity[..rows].to_vec()),
        ],
        rows,
        hash,
        "mzml",
    ))
}

#[cfg(all(feature = "native-formats", not(target_arch = "wasm32")))]
fn columnar_from_arrow<I>(
    batches: I,
    format: &str,
    input: &[u8],
) -> Result<ColumnarTable, NumericError>
where
    I: Iterator<Item = Result<arrow_array::RecordBatch, arrow_schema::ArrowError>>,
{
    columnar_from_arrow_inner(batches, format, input)
}

#[cfg(all(feature = "native-formats", not(target_arch = "wasm32")))]
fn columnar_from_arrow_inner<I>(
    batches: I,
    format: &str,
    input: &[u8],
) -> Result<ColumnarTable, NumericError>
where
    I: Iterator<Item = Result<arrow_array::RecordBatch, arrow_schema::ArrowError>>,
{
    use arrow_array::Array as _;
    let mut columns: Vec<Column> = Vec::new();
    let mut rows = 0;
    for batch in batches {
        let batch = batch.map_err(|_| NumericError::DimensionMismatch)?;
        rows += batch.num_rows();
        for (idx, field) in batch.schema().fields().iter().enumerate() {
            let col = batch.column(idx);
            let numeric: Vec<f64> =
                if let Some(arr) = col.as_any().downcast_ref::<arrow_array::Float64Array>() {
                    (0..arr.len())
                        .map(|i| {
                            if arr.is_null(i) {
                                f64::NAN
                            } else {
                                arr.value(i)
                            }
                        })
                        .collect()
                } else if let Some(arr) = col.as_any().downcast_ref::<arrow_array::Float32Array>() {
                    (0..arr.len())
                        .map(|i| {
                            if arr.is_null(i) {
                                f64::NAN
                            } else {
                                arr.value(i) as f64
                            }
                        })
                        .collect()
                } else if let Some(arr) = col.as_any().downcast_ref::<arrow_array::Int64Array>() {
                    (0..arr.len())
                        .map(|i| {
                            if arr.is_null(i) {
                                f64::NAN
                            } else {
                                arr.value(i) as f64
                            }
                        })
                        .collect()
                } else if let Some(arr) = col.as_any().downcast_ref::<arrow_array::Int32Array>() {
                    (0..arr.len())
                        .map(|i| {
                            if arr.is_null(i) {
                                f64::NAN
                            } else {
                                arr.value(i) as f64
                            }
                        })
                        .collect()
                } else {
                    Vec::new()
                };
            if columns.len() <= idx {
                columns.push(numeric_column(field.name().clone(), Vec::new()));
            }
            columns[idx].numeric.extend(numeric);
        }
    }
    let hash = blake3::hash(input).to_hex().to_string();
    Ok(finish_table(columns, rows, hash, format))
}

#[cfg(all(feature = "native-formats", not(target_arch = "wasm32")))]
pub fn parse_parquet_native(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;
    let reader = ParquetRecordBatchReaderBuilder::try_new(bytes::Bytes::copy_from_slice(input))
        .map_err(|_| NumericError::DimensionMismatch)?
        .build()
        .map_err(|_| NumericError::DimensionMismatch)?;
    columnar_from_arrow(reader, "parquet", input)
}

#[cfg(all(feature = "native-formats", not(target_arch = "wasm32")))]
pub fn parse_arrow_ipc_native(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    use arrow_ipc::reader::FileReader;
    let reader = FileReader::try_new(std::io::Cursor::new(input), None)
        .map_err(|_| NumericError::DimensionMismatch)?;
    columnar_from_arrow(reader, "arrow", input)
}

fn u16be(b: &[u8]) -> Result<u16, NumericError> {
    Ok(u16::from_be_bytes(
        b.get(0..2)
            .ok_or(NumericError::DimensionMismatch)?
            .try_into()
            .unwrap(),
    ))
}

fn u32be(b: &[u8]) -> Result<u32, NumericError> {
    Ok(u32::from_be_bytes(
        b.get(0..4)
            .ok_or(NumericError::DimensionMismatch)?
            .try_into()
            .unwrap(),
    ))
}

fn u64be(b: &[u8]) -> Result<u64, NumericError> {
    Ok(u64::from_be_bytes(
        b.get(0..8)
            .ok_or(NumericError::DimensionMismatch)?
            .try_into()
            .unwrap(),
    ))
}

struct Hdf5Dataset {
    rows: usize,
    width: usize,
    dtype: u8,
    data_addr: usize,
    data_size: usize,
}

/// Read version-1 object header messages into `(type, data)` pairs.
fn hdf5_object_header(input: &[u8], addr: usize) -> Result<Vec<(u16, &[u8])>, NumericError> {
    let hdr = input
        .get(addr..addr + 16)
        .ok_or(NumericError::DimensionMismatch)?;
    if hdr[0] != 1 {
        return Err(NumericError::DimensionMismatch);
    }
    let msg_count = u16be(&hdr[2..4])? as usize;
    let data_size = u32be(&hdr[8..12])? as usize;
    let mut cur = addr + 16;
    let end = addr + 16 + data_size;
    let mut messages = Vec::with_capacity(msg_count);
    for _ in 0..msg_count {
        let head = input
            .get(cur..cur + 8)
            .ok_or(NumericError::DimensionMismatch)?;
        let mtype = u16be(&head[0..2])?;
        let msize = u16be(&head[2..4])? as usize;
        let data = input
            .get(cur + 8..cur + 8 + msize)
            .ok_or(NumericError::DimensionMismatch)?;
        messages.push((mtype, data));
        cur += 8 + msize.div_ceil(8) * 8;
        if cur > end {
            break;
        }
    }
    Ok(messages)
}

fn hdf5_dataset_from_header(input: &[u8], addr: usize) -> Result<Hdf5Dataset, NumericError> {
    let messages = hdf5_object_header(input, addr)?;
    let mut rows = 1usize;
    let mut width = 1usize;
    let mut dtype = 0u8;
    let mut data_addr = 0usize;
    let mut data_size = 0usize;
    for (mtype, data) in messages {
        match mtype {
            0x0001 => {
                // Dataspace v1
                if data.len() >= 8 && data[0] == 1 {
                    let rank = data[1] as usize;
                    if rank == 1 && data.len() >= 16 {
                        rows = u64be(&data[8..16])? as usize;
                        width = 1;
                    } else if rank == 2 && data.len() >= 24 {
                        rows = u64be(&data[8..16])? as usize;
                        width = u64be(&data[16..24])? as usize;
                    }
                }
            }
            0x0003 => {
                // Datatype v1
                dtype = data.first().copied().unwrap_or(0);
            }
            0x0008 => {
                // Data Layout v3
                if data.len() >= 17 && data[0] == 3 {
                    match data[1] {
                        0 => {
                            // compact: size (2) + bytes
                            data_size = u16be(&data[2..4])? as usize;
                            data_addr = addr;
                        }
                        1 => {
                            // contiguous: address (8) + size (8)
                            data_addr = u64be(&data[2..10])? as usize;
                            data_size = u64be(&data[10..18])? as usize;
                        }
                        _ => return Err(NumericError::DimensionMismatch),
                    }
                }
            }
            _ => {}
        }
    }
    Ok(Hdf5Dataset {
        rows,
        width,
        dtype,
        data_addr,
        data_size,
    })
}

fn hdf5_read_numeric(input: &[u8], ds: &Hdf5Dataset) -> Result<Vec<f64>, NumericError> {
    let count = ds.rows.saturating_mul(ds.width);
    let el_size = match ds.dtype {
        0x10 | 0x11 => 4, // fixed-point 32-bit
        0x20 | 0x21 => 8, // floating-point 64-bit
        0x22 | 0x23 => 4, // floating-point 32-bit
        _ => return Err(NumericError::DimensionMismatch),
    };
    if count.saturating_mul(el_size) > ds.data_size || ds.data_addr + count * el_size > input.len()
    {
        return Err(NumericError::DimensionMismatch);
    }
    let data = &input[ds.data_addr..ds.data_addr + count * el_size];
    Ok((0..count)
        .map(|i| {
            let b = &data[i * el_size..(i + 1) * el_size];
            match ds.dtype {
                0x10 | 0x11 => i32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f64,
                0x20 | 0x21 => f64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]),
                0x22 | 0x23 => f32::from_be_bytes([b[0], b[1], b[2], b[3]]) as f64,
                _ => f64::NAN,
            }
        })
        .collect())
}

/// Minimal pure-Rust HDF5 reader (superblock v0/v1, symbol table v1,
/// contiguous numeric datasets) covering common HDF5, NetCDF4 and NWB files.
/// Chunked/compressed layouts return `DimensionMismatch` so callers can fall
/// back to the full Python/pyodide reader explicitly.
pub fn parse_hdf5(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    if !input.starts_with(b"\x89HDF\r\n\x1a\n") || input.len() < 96 {
        return Err(NumericError::DimensionMismatch);
    }
    let sb_ver = input[8];
    let root_entry = match sb_ver {
        0 | 1 => {
            let entry = input.get(48..88).ok_or(NumericError::DimensionMismatch)?;
            (
                u64be(&entry[8..16])? as usize,
                u64be(&entry[0..8])? as usize,
            )
        }
        2 => {
            let root_header =
                u64be(input.get(36..44).ok_or(NumericError::DimensionMismatch)?)? as usize;
            (root_header, 0)
        }
        _ => return Err(NumericError::DimensionMismatch),
    };
    let (root_header, root_name_offset) = root_entry;
    // Root group symbol table message (0x0010): B-tree addr + local heap addr.
    let mut group_btree = None;
    let mut group_heap = None;
    if sb_ver < 2 {
        for (mtype, data) in hdf5_object_header(input, root_header)? {
            if mtype == 0x0010 && data.len() >= 16 {
                group_btree = Some(u64be(&data[0..8])? as usize);
                group_heap = Some(u64be(&data[8..16])? as usize);
            }
        }
    }
    let mut columns = Vec::new();
    let mut rows = 0;
    if let (Some(btree_addr), Some(heap_addr)) = (group_btree, group_heap) {
        let tree = input
            .get(btree_addr..btree_addr + 24)
            .ok_or(NumericError::DimensionMismatch)?;
        if &tree[0..4] != b"TREE" {
            return Err(NumericError::DimensionMismatch);
        }
        let used = u16be(&tree[6..8])? as usize;
        let heap = input
            .get(heap_addr..heap_addr + 24)
            .ok_or(NumericError::DimensionMismatch)?;
        let heap_data_addr = heap_addr + 24;
        let heap_data_size = u64be(&heap[8..16])? as usize;
        let entry_start = btree_addr + 24;
        for i in 0..used {
            let e = input
                .get(entry_start + i * 40..entry_start + (i + 1) * 40)
                .ok_or(NumericError::DimensionMismatch)?;
            let name_off = u64be(&e[4..12])? as usize;
            let obj_addr = u64be(&e[12..20])? as usize;
            if name_off >= heap_data_size {
                continue;
            }
            let name_bytes = input
                .get(heap_data_addr + name_off..heap_data_addr + heap_data_size)
                .ok_or(NumericError::DimensionMismatch)?;
            let name = String::from_utf8_lossy(
                &name_bytes[..name_bytes
                    .iter()
                    .position(|&b| b == 0)
                    .unwrap_or(name_bytes.len())],
            )
            .to_string();
            if let Ok(ds) = hdf5_dataset_from_header(input, obj_addr) {
                if let Ok(vals) = hdf5_read_numeric(input, &ds) {
                    rows = rows.max(ds.rows);
                    columns.push(numeric_column(name, vals));
                }
            }
        }
    } else if sb_ver == 2 {
        // Superblock v2 root object header: scan messages for dense link / object header v2.
        // Without a full v2 B-tree/fractal heap implementation we expose the root
        // header messages only when they directly describe a dataset.
        if let Ok(ds) = hdf5_dataset_from_header(input, root_header) {
            if let Ok(vals) = hdf5_read_numeric(input, &ds) {
                rows = rows.max(ds.rows);
                columns.push(numeric_column("root".into(), vals));
            }
        }
    }
    let _ = root_name_offset;
    if columns.is_empty() {
        return Err(NumericError::DimensionMismatch);
    }
    let hash = blake3::hash(input).to_hex().to_string();
    Ok(finish_table(columns, rows, hash, "hdf5"))
}

/// Dispatch any supported scientific format into a `ColumnarTable`.
pub fn parse_scientific(input: &[u8]) -> Result<ColumnarTable, NumericError> {
    match detect_scientific_format(input) {
        ScientificFormat::Fits => parse_fits(input),
        ScientificFormat::Edf => parse_edf(input),
        ScientificFormat::NetCdf3 => parse_netcdf3(input),
        #[cfg(feature = "formats")]
        ScientificFormat::MzMl => parse_mzml(input),
        #[cfg(all(feature = "native-formats", not(target_arch = "wasm32")))]
        ScientificFormat::Parquet => parse_parquet_native(input),
        #[cfg(all(feature = "native-formats", not(target_arch = "wasm32")))]
        ScientificFormat::Arrow => parse_arrow_ipc_native(input),
        ScientificFormat::Hdf5 => parse_hdf5(input),
        _ => parse_csv_columnar(input, &ParseOptions::default(), None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_formats_by_magic() {
        assert_eq!(
            detect_scientific_format(b"SIMPLE  =                    T"),
            ScientificFormat::Fits
        );
        assert_eq!(
            detect_scientific_format(b"CDF\x01"),
            ScientificFormat::NetCdf3
        );
        assert_eq!(detect_scientific_format(b"PAR1"), ScientificFormat::Parquet);
        assert_eq!(detect_scientific_format(b"ARROW1"), ScientificFormat::Arrow);
        assert_eq!(
            detect_scientific_format(b"\x89HDF\r\n\x1a\n"),
            ScientificFormat::Hdf5
        );
        assert_eq!(
            detect_scientific_format(b"<mzML xmlns=\"x\">"),
            ScientificFormat::MzMl
        );
    }

    #[test]
    fn parses_minimal_netcdf3() {
        // CDF-1, 1 dim (size 2), 0 global attrs, 1 var "v" (NC_DOUBLE), 0 var attrs, begin=128
        let nc_name = |name: &str| {
            let mut out = (name.len() as u32).to_be_bytes().to_vec();
            out.extend_from_slice(name.as_bytes());
            out.resize(out.len() + (4 - name.len() % 4) % 4, 0);
            out
        };
        let mut buf = Vec::new();
        buf.extend_from_slice(b"CDF\x01");
        buf.extend_from_slice(&1u32.to_be_bytes()); // dim count
        buf.extend_from_slice(&nc_name("d"));
        buf.extend_from_slice(&2u32.to_be_bytes()); // dim len
        buf.extend_from_slice(&0u32.to_be_bytes()); // global attrs
        buf.extend_from_slice(&1u32.to_be_bytes()); // var count
        buf.extend_from_slice(&nc_name("v"));
        buf.extend_from_slice(&1u32.to_be_bytes()); // ndims
        buf.extend_from_slice(&0u32.to_be_bytes()); // dimid 0
        buf.extend_from_slice(&0u32.to_be_bytes()); // var attrs
        buf.extend_from_slice(&6u32.to_be_bytes()); // NC_DOUBLE
        buf.extend_from_slice(&128u32.to_be_bytes()); // begin
        buf.resize(128, 0);
        buf.extend_from_slice(&1.5f64.to_be_bytes());
        buf.extend_from_slice(&2.5f64.to_be_bytes());
        let table = parse_netcdf3(&buf).unwrap();
        assert_eq!(table.rows, 2);
        assert_eq!(table.columns[0].numeric, vec![1.5, 2.5]);
    }
}
