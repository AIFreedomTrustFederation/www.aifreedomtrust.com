// In-browser inference evaluation (detection only — no model is downloaded or run).
// Reports what this device would support so the plan in
// docs/aift-os/in-browser-inference.md can be checked on real hardware.
export async function evaluateDevice(nav = globalThis.navigator, g = globalThis) {
  const out = { at: new Date().toISOString(), webgpu: { available: false }, wasm: {}, memory: {}, isolation: Boolean(g.crossOriginIsolated) };
  try {
    if (nav?.gpu) {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        const info = adapter.info || {};
        out.webgpu = { available: true, vendor: info.vendor || '', architecture: info.architecture || '', fallback: Boolean(adapter.isFallbackAdapter || info.isFallbackAdapter),
          shaderF16: adapter.features?.has?.('shader-f16') || false,
          maxBufferSize: adapter.limits?.maxBufferSize || null, maxStorageBufferBindingSize: adapter.limits?.maxStorageBufferBindingSize || null };
      } else out.webgpu = { available: false, reason: 'no adapter (blocklisted GPU or disabled)' };
    } else out.webgpu = { available: false, reason: 'navigator.gpu not exposed (browser or insecure context)' };
  } catch (e) { out.webgpu = { available: false, reason: e.message }; }
  const W = g.WebAssembly;
  out.wasm.available = typeof W === 'object';
  try { out.wasm.simd = W ? W.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])) : false; } catch { out.wasm.simd = false; }
  out.wasm.threads = Boolean(g.SharedArrayBuffer) && out.isolation;
  out.memory.deviceGiB = nav?.deviceMemory ?? null;
  out.memory.cores = nav?.hardwareConcurrency ?? null;
  // Rough feasibility: a 2.1 GB GGUF (aetherion.gguf) needs WebGPU with ≥ 2 GiB buffers, or WASM
  // with memory64; neither is assumed. Small models (≤ 1 GB) are the realistic first step.
  const bigBuf = (out.webgpu.maxBufferSize || 0) >= 2 ** 31;
  out.verdict = out.webgpu.available && !out.webgpu.fallback
    ? (bigBuf ? 'WebGPU present with ≥2 GiB buffers: a small quantized model is plausible; aetherion.gguf (2.1 GB) would still need a WebGPU runtime and model conversion.' : 'WebGPU present but buffers < 2 GiB: only small models (≤ ~1 GB) are plausible.')
    : out.wasm.simd ? 'No usable WebGPU: CPU WASM inference only, practical for very small models; slow for chat.' : 'In-browser inference not practical on this device.';
  return out;
}
