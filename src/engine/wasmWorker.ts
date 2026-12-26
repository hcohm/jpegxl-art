import createJxlModule, { type JxlWasmModule } from './vendor/jxl.js';

interface RenderRequest {
  type: 'render';
  jobId: number;
  code: string;
  wasmUrl: string;
}

interface DecodeRequest {
  type: 'decode';
  jobId: number;
  jxlBytes: Uint8Array;
  wasmUrl: string;
}

type WorkerRequest = RenderRequest | DecodeRequest;

interface RenderOkResponse {
  type: 'result';
  jobId: number;
  jxlBytes: Uint8Array;
  pngBytes: Uint8Array;
  compileMs: number;
  decodeMs: number;
}

interface RenderErrResponse {
  type: 'error';
  jobId: number;
  message: string;
}

interface DecodeOkResponse {
  type: 'decodeResult';
  jobId: number;
  pngBytes: Uint8Array;
  decodeMs: number;
}

interface DecodeErrResponse {
  type: 'decodeError';
  jobId: number;
  message: string;
}

let modulePromise: Promise<JxlWasmModule> | null = null;
let loadedWasmUrl: string | null = null;

function getModule(wasmUrl: string): Promise<JxlWasmModule> {
  if (modulePromise && loadedWasmUrl === wasmUrl) {
    return modulePromise;
  }
  loadedWasmUrl = wasmUrl;
  const promise = createJxlModule({
    locateFile: (file: string) => {
      if (file.endsWith('.wasm')) return wasmUrl;
      return file;
    },
  });
  modulePromise = promise;
  return promise;
}

// Track render jobs independently from decode jobs so live preview renders
// never cancel an active .jxl file import decode.
let latestRenderJobId = 0;

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'decode') {
    try {
      const mod = await getModule(msg.wasmUrl);
      const t0 = performance.now();
      const rawPng = mod.decode(msg.jxlBytes);
      const decodeMs = performance.now() - t0;

      if (!rawPng || rawPng.length === 0) {
        throw new Error('libjxl decoder returned empty PNG buffer.');
      }

      const pngBytes = new Uint8Array(rawPng);
      const res: DecodeOkResponse = {
        type: 'decodeResult',
        jobId: msg.jobId,
        pngBytes,
        decodeMs,
      };
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(res, [pngBytes.buffer]);
    } catch (err) {
      const errRes: DecodeErrResponse = {
        type: 'decodeError',
        jobId: msg.jobId,
        message: err instanceof Error ? err.message : String(err),
      };
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(errRes);
    }
    return;
  }

  if (msg.type !== 'render') return;

  latestRenderJobId = Math.max(latestRenderJobId, msg.jobId);
  if (msg.jobId < latestRenderJobId) return;

  try {
    const mod = await getModule(msg.wasmUrl);
    if (msg.jobId < latestRenderJobId) return;

    const t0 = performance.now();
    const rawJxl = mod.jxl_from_tree(msg.code);
    const compileMs = performance.now() - t0;

    if (!rawJxl || rawJxl.length === 0) {
      throw new Error('jxl_from_tree returned empty output.');
    }

    const jxlBytes = new Uint8Array(rawJxl);
    if (msg.jobId < latestRenderJobId) return;

    const t1 = performance.now();
    const rawPng = mod.decode(jxlBytes);
    const decodeMs = performance.now() - t1;

    if (!rawPng || rawPng.length === 0) {
      throw new Error('libjxl decoder returned empty PNG buffer.');
    }

    const pngBytes = new Uint8Array(rawPng);
    const res: RenderOkResponse = {
      type: 'result',
      jobId: msg.jobId,
      jxlBytes,
      pngBytes,
      compileMs,
      decodeMs,
    };

    (self as unknown as DedicatedWorkerGlobalScope).postMessage(res, [
      jxlBytes.buffer,
      pngBytes.buffer,
    ]);
  } catch (err) {
    if (msg.jobId < latestRenderJobId) return;
    const errRes: RenderErrResponse = {
      type: 'error',
      jobId: msg.jobId,
      message: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as DedicatedWorkerGlobalScope).postMessage(errRes);
  }
};
