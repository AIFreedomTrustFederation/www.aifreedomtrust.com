# In-browser inference (WebGPU / WASM) — evaluation plan

Status: **plan + detection stub only.** No model runs in the browser in this PR.
`os/js/webgpu-eval.mjs` reports what this device could support (WebGPU adapter
and limits, WASM SIMD and threads, device memory) in Aetherion's *Device
evaluation* panel. It downloads nothing and runs no inference.

## Options

| Option | Runtime | Model format | Notes |
|---|---|---|---|
| WebLLM (MLC) | WebGPU | MLC-compiled weights | Fastest on GPUs; needs a model compiled for MLC, not the existing `aetherion.gguf` |
| wllama | WASM (llama.cpp) | GGUF | Can load GGUF directly; CPU only; multi-thread needs cross-origin isolation |
| ONNX Runtime Web / transformers.js | WebGPU or WASM | ONNX | Good for small models (embeddings, ≤ 1B); conversion needed |

## Constraints found

* `aetherion.gguf` is ~2 GB: too large for a reliable browser download/cache
  on mobile; would need a much smaller quantised or distilled model.
* The `/os/*` CSP would need `'wasm-unsafe-eval'` in `script-src`, and WASM
  threads need `Cross-Origin-Embedder-Policy: require-corp` (cross-origin
  isolation), which affects every embedded view.
* Model weights would be fetched from a pinned origin, which must be added to
  `connect-src` and verified by SHA-256 before use.
* The model's licence and provenance are not yet documented
  (`docs/aift-os/licensing.md`); browser distribution would be redistribution.

## Recommendation

Defer. Use the native Aetherion gateway on 127.0.0.1:8796 (`runtime-app-contracts.md` §5.1) as the
primary path. Revisit with a small, licence-cleared model (≤ 1–2B, 4-bit), a
separate `/os/lab/` path with its own CSP/COEP, and device benchmarks recorded
as evidence. Never fall back to external AI APIs.
