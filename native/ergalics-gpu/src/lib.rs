//! Native wgpu runtime sharing the exact WGSL kernels used by the browser
//! WebGPU path, so compute shaders are compiled and executed on Vulkan/Metal/
//! DX12 instead of maintaining a separate native shader dialect.

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GpuError {
    InvalidShader(String),
    MissingEntryPoint(String),
    NoAdapter,
    DeviceRequestFailed(String),
    InvalidDispatch(String),
}

impl std::fmt::Display for GpuError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidShader(msg) => write!(f, "invalid WGSL: {msg}"),
            Self::MissingEntryPoint(name) => write!(f, "missing compute entry point: {name}"),
            Self::NoAdapter => f.write_str("no native GPU adapter available"),
            Self::DeviceRequestFailed(msg) => write!(f, "GPU device request failed: {msg}"),
            Self::InvalidDispatch(msg) => write!(f, "invalid dispatch: {msg}"),
        }
    }
}

impl std::error::Error for GpuError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShaderKernel {
    pub name: String,
    pub source: String,
    pub entry: String,
    /// BLAKE3 hash of the WGSL source, used to detect browser/native drift.
    pub hash: String,
}

/// Validate WGSL with naga and produce a content-addressed kernel descriptor.
pub fn register_kernel(name: &str, source: &str, entry: &str) -> Result<ShaderKernel, GpuError> {
    let module = wgpu::naga::front::wgsl::parse_str(source)
        .map_err(|err| GpuError::InvalidShader(err.emit_to_string(source)))?;
    if !module
        .entry_points
        .iter()
        .any(|ep| ep.name == entry && ep.stage == wgpu::naga::ShaderStage::Compute)
    {
        return Err(GpuError::MissingEntryPoint(entry.to_string()));
    }
    Ok(ShaderKernel {
        name: name.to_string(),
        source: source.to_string(),
        entry: entry.to_string(),
        hash: blake3::hash(source.as_bytes()).to_hex().to_string(),
    })
}

/// Registry of WGSL kernels shared with the browser WebGPU path.
#[derive(Default, Debug, Clone)]
pub struct ShaderRegistry {
    kernels: BTreeMap<String, ShaderKernel>,
}

impl ShaderRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert(&mut self, kernel: ShaderKernel) {
        self.kernels.insert(kernel.name.clone(), kernel);
    }

    pub fn get(&self, name: &str) -> Option<&ShaderKernel> {
        self.kernels.get(name)
    }

    pub fn len(&self) -> usize {
        self.kernels.len()
    }

    pub fn is_empty(&self) -> bool {
        self.kernels.is_empty()
    }
}

/// Native adapter info, empty when no GPU is available (CPU fallback).
pub async fn adapter_info() -> Result<String, GpuError> {
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions::default())
        .await
        .map_err(|_| GpuError::NoAdapter)?;
    Ok(format!("{:?}", adapter.get_info()))
}

/// Dispatch a compute kernel with one storage buffer per binding, returning the
/// resulting bytes of every binding in order.
pub async fn dispatch_compute(
    kernel: &ShaderKernel,
    bindings: Vec<Vec<u8>>,
    workgroups: [u32; 3],
) -> Result<Vec<Vec<u8>>, GpuError> {
    if bindings.is_empty() || workgroups.contains(&0) {
        return Err(GpuError::InvalidDispatch(
            "empty bindings or workgroups".into(),
        ));
    }
    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor::default());
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions::default())
        .await
        .map_err(|_| GpuError::NoAdapter)?;
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor::default())
        .await
        .map_err(|e| GpuError::DeviceRequestFailed(e.to_string()))?;
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(&kernel.name),
        source: wgpu::ShaderSource::Wgsl(kernel.source.as_str().into()),
    });
    let layout_entries: Vec<wgpu::BindGroupLayoutEntry> = (0..bindings.len())
        .map(|i| wgpu::BindGroupLayoutEntry {
            binding: i as u32,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Storage { read_only: false },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        })
        .collect();
    let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: None,
        entries: &layout_entries,
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: None,
        bind_group_layouts: &[&bind_group_layout],
        push_constant_ranges: &[],
    });
    let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(&kernel.name),
        layout: Some(&pipeline_layout),
        module: &shader,
        entry_point: Some(&kernel.entry),
        compilation_options: Default::default(),
        cache: None,
    });
    let mut buffers = Vec::with_capacity(bindings.len());
    for (idx, bytes) in bindings.into_iter().enumerate() {
        let size = bytes.len().max(4) as u64;
        let buffer = std::sync::Arc::new(device.create_buffer(&wgpu::BufferDescriptor {
            label: Some(&format!("binding-{idx}")),
            size,
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_SRC
                | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        }));
        if !bytes.is_empty() {
            queue.write_buffer(&buffer, 0, &bytes);
        }
        buffers.push((buffer, size));
    }
    let views: Vec<wgpu::BufferBinding<'_>> = buffers
        .iter()
        .map(|(buffer, _)| buffer.as_entire_buffer_binding())
        .collect();
    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &bind_group_layout,
        entries: &views
            .iter()
            .enumerate()
            .map(|(i, binding)| wgpu::BindGroupEntry {
                binding: i as u32,
                resource: wgpu::BindingResource::Buffer(binding.clone()),
            })
            .collect::<Vec<_>>(),
    });
    let mut encoder = device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    {
        let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bind_group, &[]);
        pass.dispatch_workgroups(workgroups[0], workgroups[1], workgroups[2]);
    }
    let mut staging = Vec::with_capacity(buffers.len());
    for (buffer, size) in &buffers {
        let out = device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: *size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        encoder.copy_buffer_to_buffer(buffer, 0, &out, 0, *size);
        staging.push(out);
    }
    queue.submit(Some(encoder.finish()));
    let mut results = Vec::with_capacity(staging.len());
    for out in staging {
        let slice = out.slice(..);
        slice.map_async(wgpu::MapMode::Read, |_| {});
        device
            .poll(wgpu::PollType::Wait)
            .map_err(|e| GpuError::DeviceRequestFailed(e.to_string()))?;
        let data = slice.get_mapped_range().to_vec();
        out.unmap();
        results.push(data);
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    const VEC_ADD: &str = r#"
@group(0) @binding(0) var<storage, read_write> a: array<f32>;
@group(0) @binding(1) var<storage, read_write> b: array<f32>;
@compute @workgroup_size(1)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    b[id.x] = a[id.x] + 1.0;
}
"#;

    #[test]
    fn validates_wgsl_and_registry() {
        let kernel = register_kernel("vec_add", VEC_ADD, "main").unwrap();
        assert_eq!(kernel.hash.len(), 64);
        let mut registry = ShaderRegistry::new();
        registry.insert(kernel.clone());
        assert_eq!(registry.get("vec_add"), Some(&kernel));
        assert_eq!(registry.len(), 1);
        assert_eq!(
            register_kernel("bad", "not wgsl", "main")
                .err()
                .map(|e| e.to_string().starts_with("invalid WGSL")),
            Some(true)
        );
        assert_eq!(
            register_kernel("bad_entry", VEC_ADD, "missing"),
            Err(GpuError::MissingEntryPoint("missing".into()))
        );
    }

    #[test]
    fn rejects_invalid_dispatch() {
        let kernel = register_kernel("vec_add", VEC_ADD, "main").unwrap();
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        assert!(rt
            .block_on(dispatch_compute(&kernel, vec![], [1, 1, 1]))
            .is_err());
    }
}
