// GPU compute service gating (spec §8.3): the surface must be `null` when no
// device is available, and must select the WASM core when its classes are
// present on the loaded module.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const wasmMock = vi.hoisted(() => ({ getWasm: vi.fn() }));

const device = {} as GPUDevice;

function fakeBackend(available: boolean) {
  return {
    available,
    name: 'Test',
    backend: 'webgpu',
    device: available ? device : null,
    fallback: false,
    oom: false,
  };
}

const gpuMock = vi.hoisted(() => ({ getGpuBackend: vi.fn() }));

vi.mock('@/core/gpu', () => ({
  getGpuBackend: () => gpuMock.getGpuBackend(),
}));

vi.mock('@/core/wasm', () => ({
  getWasm: () => wasmMock.getWasm(),
}));

async function freshCompute() {
  const mod = await import('@/core/compute');
  return mod;
}

describe('getGpuCompute', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('returns null when no GPU device is available', async () => {
    gpuMock.getGpuBackend.mockReturnValue(fakeBackend(false));
    wasmMock.getWasm.mockReturnValue(null);
    const { getGpuCompute } = await freshCompute();
    expect(getGpuCompute()).toBeNull();
  });

  it('selects the WASM compute engine when the native core is loaded', async () => {
    gpuMock.getGpuBackend.mockReturnValue(fakeBackend(true));
    wasmMock.getWasm.mockReturnValue({
      GpuBuffer: class {},
      ComputeKernel: { compile: vi.fn() },
      KernelDescriptor: class {},
      BindingDescriptor: class {},
    });
    const { getGpuCompute } = await freshCompute();
    const compute = getGpuCompute();
    expect(compute).not.toBeNull();
    expect(compute?.available).toBe(true);
    expect(compute?.backend).toBe('wasm');
  });

  it('falls back to the raw WebGPU engine without the native core', async () => {
    gpuMock.getGpuBackend.mockReturnValue(fakeBackend(true));
    wasmMock.getWasm.mockReturnValue(null);
    const { getGpuCompute } = await freshCompute();
    const compute = getGpuCompute();
    expect(compute).not.toBeNull();
    expect(compute?.backend).toBe('webgpu');
  });
  it('reads storage buffers back through a command encoder', async () => {
    vi.stubGlobal('GPUBufferUsage', { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, STORAGE: 128 });
    vi.stubGlobal('GPUMapMode', { READ: 1 });
    try {
      const bytes = new Uint8Array([1, 2, 3, 4]);
      const makeBuffer = () => ({
        mapAsync: vi.fn().mockResolvedValue(undefined),
        getMappedRange: () => bytes.buffer,
        unmap: vi.fn(),
        destroy: vi.fn(),
      });
      const source = makeBuffer();
      const readback = makeBuffer();
      const commands = {};
      const encoder = { copyBufferToBuffer: vi.fn(), finish: () => commands };
      // Like a real GPUQueue, this one has no copyBufferToBuffer.
      const queue = { submit: vi.fn(), writeBuffer: vi.fn() };
      const fakeDevice = {
        queue,
        createBuffer: vi.fn().mockReturnValueOnce(source).mockReturnValueOnce(readback),
        createCommandEncoder: () => encoder,
      };
      gpuMock.getGpuBackend.mockReturnValue({ ...fakeBackend(true), device: fakeDevice });
      wasmMock.getWasm.mockReturnValue(null);
      const { getGpuCompute } = await freshCompute();
      const buffer = getGpuCompute()?.createBuffer(4, 128 | 4 | 8, 'data');
      const out = await buffer?.read();
      expect(new Uint8Array(out as ArrayBuffer)).toEqual(bytes);
      expect(encoder.copyBufferToBuffer).toHaveBeenCalledWith(source, 0, readback, 0, 4);
      expect(queue.submit).toHaveBeenCalledWith([commands]);
      expect(readback.destroy).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
