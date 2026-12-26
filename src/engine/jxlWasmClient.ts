import type { WasmDecodeResult, WasmRenderResult } from './types';

interface PendingCallback {
  resolve: (res: WasmRenderResult) => void;
  reject: (err: Error) => void;
}

interface PendingDecodeCallback {
  resolve: (res: WasmDecodeResult) => void;
  reject: (err: Error) => void;
}

/**
 * Latest-wins debounced client wrapping libjxl WASM Web Worker.
 * Render jobs cancel stale queued renders; decode jobs (for .jxl imports)
 * run on an independent queue and are never dropped by live renders.
 */
export class JxlWasmClient {
  private worker: Worker | null = null;
  private nextJobId = 1;
  private nextDecodeJobId = 1;
  private latestRequestedId = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Map<number, PendingCallback>();
  private pendingDecodes = new Map<number, PendingDecodeCallback>();
  private lastBlobUrl: string | null = null;
  private wasmUrl: string;

  constructor(wasmUrl?: string) {
    if (wasmUrl) {
      this.wasmUrl = wasmUrl;
    } else if (typeof window !== 'undefined') {
      const base =
        (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
      this.wasmUrl = new URL(`${base}wasm/jxl.wasm`, window.location.origin).href;
    } else {
      this.wasmUrl = '/wasm/jxl.wasm';
    }
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./wasmWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent) => {
        const msg = event.data as
          | {
              type: 'result';
              jobId: number;
              jxlBytes: Uint8Array;
              pngBytes: Uint8Array;
              compileMs: number;
              decodeMs: number;
            }
          | {
              type: 'error';
              jobId: number;
              message: string;
            }
          | {
              type: 'decodeResult';
              jobId: number;
              pngBytes: Uint8Array;
              decodeMs: number;
            }
          | {
              type: 'decodeError';
              jobId: number;
              message: string;
            };

        if (msg.type === 'decodeResult' || msg.type === 'decodeError') {
          const dcb = this.pendingDecodes.get(msg.jobId);
          if (!dcb) return;
          this.pendingDecodes.delete(msg.jobId);

          if (msg.type === 'decodeError') {
            dcb.reject(new Error(msg.message));
            return;
          }

          const pngCopy = new Uint8Array(msg.pngBytes);
          const blob = new Blob([pngCopy], { type: 'image/png' });
          const pngBlobUrl = URL.createObjectURL(blob);
          dcb.resolve({
            pngBytes: msg.pngBytes,
            pngBlobUrl,
            decodeMs: msg.decodeMs,
          });
          return;
        }

        const cb = this.pending.get(msg.jobId);
        if (!cb) return;
        this.pending.delete(msg.jobId);

        if (msg.jobId < this.latestRequestedId) {
          return;
        }

        if (msg.type === 'error') {
          cb.reject(new Error(msg.message));
          return;
        }

        const pngCopy = new Uint8Array(msg.pngBytes);
        const blob = new Blob([pngCopy], { type: 'image/png' });
        const pngBlobUrl = URL.createObjectURL(blob);
        if (this.lastBlobUrl) {
          URL.revokeObjectURL(this.lastBlobUrl);
        }
        this.lastBlobUrl = pngBlobUrl;

        cb.resolve({
          jxlBytes: msg.jxlBytes,
          byteLength: msg.jxlBytes.byteLength,
          pngBlobUrl,
          pngBytes: msg.pngBytes,
          compileMs: msg.compileMs,
          decodeMs: msg.decodeMs,
        });
      };
      this.worker.onerror = (err) => {
        const message = err.message || 'JXL WASM worker failed.';
        for (const [, cb] of this.pending) {
          cb.reject(new Error(message));
        }
        this.pending.clear();
        for (const [, dcb] of this.pendingDecodes) {
          dcb.reject(new Error(message));
        }
        this.pendingDecodes.clear();
      };
    }
    return this.worker;
  }

  /**
   * Queues a debounced render. Any earlier unresolved jobs are dropped (latest-wins).
   */
  renderDebounced(code: string, delayMs = 200): Promise<WasmRenderResult> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const jobId = this.nextJobId++;
    this.latestRequestedId = jobId;
    this.pending.clear();

    return new Promise<WasmRenderResult>((resolve, reject) => {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        if (jobId < this.latestRequestedId) return;
        this.pending.set(jobId, { resolve, reject });
        const worker = this.ensureWorker();
        worker.postMessage({
          type: 'render',
          jobId,
          code,
          wasmUrl: this.wasmUrl,
        });
      }, delayMs);
    });
  }

  /** Immediately executes a render (still dropping stale queued jobs). */
  renderNow(code: string): Promise<WasmRenderResult> {
    return this.renderDebounced(code, 0);
  }

  /**
   * Decodes an arbitrary binary `.jxl` file to PNG bytes and a caller-owned object URL.
   * Runs independently of live `renderDebounced` jobs so active imports are never cancelled.
   */
  decodeJxlToPng(jxlBytes: Uint8Array): Promise<WasmDecodeResult> {
    const jobId = this.nextDecodeJobId++;
    const bytesCopy = new Uint8Array(jxlBytes);

    return new Promise<WasmDecodeResult>((resolve, reject) => {
      this.pendingDecodes.set(jobId, { resolve, reject });
      const worker = this.ensureWorker();
      worker.postMessage(
        {
          type: 'decode',
          jobId,
          jxlBytes: bytesCopy,
          wasmUrl: this.wasmUrl,
        },
        [bytesCopy.buffer]
      );
    });
  }

  dispose(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pending.clear();
    this.pendingDecodes.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.lastBlobUrl) {
      URL.revokeObjectURL(this.lastBlobUrl);
      this.lastBlobUrl = null;
    }
  }
}

let sharedClient: JxlWasmClient | null = null;

export function getJxlWasmClient(): JxlWasmClient {
  if (!sharedClient) {
    sharedClient = new JxlWasmClient();
  }
  return sharedClient;
}
