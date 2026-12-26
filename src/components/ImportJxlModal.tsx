import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileImage, Loader2, Sparkles, X } from 'lucide-react';
import { compileDocument } from '../engine/compiler';
import { evaluateDocument } from '../engine/evaluator';
import {
  fitRgbaToStudioDocument,
  tryExtractEmbeddedOrTextDocument,
} from '../engine/jxlImporter';
import { getJxlWasmClient } from '../engine/jxlWasmClient';
import type { JxlImportFitOptions, StudioDocument } from '../engine/types';
import { formatBytes } from './treeUtils';

interface ImportJxlModalProps {
  file: File;
  onImport: (doc: StudioDocument, sourceLabel: string) => void;
  onClose: () => void;
}

type FitStyle = NonNullable<JxlImportFitOptions['style']>;

interface DecodedImageData {
  pngBlobUrl: string;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  decodeMs: number;
}

const STYLE_OPTIONS: Array<{ id: FitStyle; label: string; hint: string }> = [
  { id: 'swatches', label: 'Clean Color Blocks', hint: 'Crisp flat region swatches' },
  { id: 'ramps', label: 'Smooth Gradient Ramps', hint: 'Linear palette ramps where helpful' },
  { id: 'painterly', label: 'Painterly + EPF', hint: 'Softened with EPF 2 & Gaborish' },
];

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'Imported Artwork';
}

function extractRgbaFromBlobUrl(
  blobUrl: string,
  maxDim = 512
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const srcW = Math.max(1, img.naturalWidth);
      const srcH = Math.max(1, img.naturalHeight);
      const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not initialize 2D canvas context to read decoded image pixels.'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      resolve({ width: w, height: h, rgba: imageData.data });
    };
    img.onerror = () => reject(new Error('Failed to decode PNG image produced from .jxl bitstream.'));
    img.src = blobUrl;
  });
}

const DocPreviewCanvas: React.FC<{ doc: StudioDocument }> = ({ doc }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  const evalRes = useMemo(() => evaluateDocument(doc, { maxDim: 220 }), [doc]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = evalRes.canvasEvalWidth;
    canvas.height = evalRes.canvasEvalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const copy = new Uint8ClampedArray(evalRes.canvasRgba.length);
    copy.set(evalRes.canvasRgba);
    ctx.putImageData(new ImageData(copy, evalRes.canvasEvalWidth, evalRes.canvasEvalHeight), 0, 0);
  }, [evalRes]);

  return <canvas ref={ref} className="import-preview-canvas" />;
};

export const ImportJxlModal: React.FC<ImportJxlModalProps> = ({ file, onImport, onClose }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [directDoc, setDirectDoc] = useState<StudioDocument | null>(null);
  const [decoded, setDecoded] = useState<DecodedImageData | null>(null);
  const [byteLength, setByteLength] = useState<number>(file.size);

  const [maxRules, setMaxRules] = useState(64);
  const [style, setStyle] = useState<FitStyle>('ramps');
  const blobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDirectDoc(null);
    setDecoded(null);

    const run = async () => {
      try {
        const buffer = await file.arrayBuffer();
        if (cancelled) return;
        const bytes = new Uint8Array(buffer);
        setByteLength(bytes.byteLength);

        const extracted = tryExtractEmbeddedOrTextDocument(bytes, file.name);
        if (extracted) {
          if (!cancelled) {
            setDirectDoc(extracted);
            setLoading(false);
          }
          return;
        }

        const decodeRes = await getJxlWasmClient().decodeJxlToPng(bytes);
        if (cancelled) {
          URL.revokeObjectURL(decodeRes.pngBlobUrl);
          return;
        }
        blobUrlRef.current = decodeRes.pngBlobUrl;

        const { width, height, rgba } = await extractRgbaFromBlobUrl(decodeRes.pngBlobUrl, 512);
        if (cancelled) return;

        setDecoded({
          pngBlobUrl: decodeRes.pngBlobUrl,
          width,
          height,
          rgba,
          decodeMs: decodeRes.decodeMs,
        });
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to parse or decode this file as JXL Art, JSON, or a .jxl image.'
        );
        setLoading(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [file]);

  const fittedDoc = useMemo(() => {
    if (!decoded) return null;
    return fitRgbaToStudioDocument(decoded.rgba, decoded.width, decoded.height, {
      title: stripExtension(file.name),
      maxRules,
      style,
      targetMaxDim: 512,
    });
  }, [decoded, file.name, maxRules, style]);

  const activeDoc = directDoc ?? fittedDoc;
  const compiled = useMemo(() => (activeDoc ? compileDocument(activeDoc) : null), [activeDoc]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel import-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <FileImage size={18} style={{ color: 'var(--accent-true)' }} />
            <div>
              <h2>Import into Visual Rules</h2>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                {file.name} · {formatBytes(byteLength)}
              </div>
            </div>
          </div>
          <button className="btn btn-icon" onClick={onClose} aria-label="Close import dialog">
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          {loading && (
            <div className="import-state-box">
              <Loader2 size={22} className="spin" style={{ color: 'var(--accent-true)' }} />
              <span>Checking for embedded visual rules or decoding .jxl with libjxl WASM…</span>
            </div>
          )}

          {!loading && error && (
            <div className="import-state-box error">
              <AlertCircle size={20} />
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Import failed</div>
                <div style={{ fontSize: 12, opacity: 0.9 }}>{error}</div>
              </div>
            </div>
          )}

          {!loading && !error && directDoc && compiled && (
            <div className="import-direct-view">
              <div className="import-direct-banner">
                <CheckCircle2 size={16} style={{ color: 'var(--accent-causal)' }} />
                <span>
                  Lossless rule document recovered directly — no pixel approximation needed.
                </span>
              </div>
              <div className="import-preview-card" style={{ maxWidth: 360, margin: '0 auto' }}>
                <div className="import-preview-label">
                  <span>{directDoc.title}</span>
                  <span>
                    {directDoc.directives.width}×{directDoc.directives.height} · {compiled.nodeCount}{' '}
                    nodes
                  </span>
                </div>
                <div className="import-preview-frame">
                  <DocPreviewCanvas doc={directDoc} />
                </div>
              </div>
            </div>
          )}

          {!loading && !error && decoded && fittedDoc && compiled && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="import-compare-grid">
                <div className="import-preview-card">
                  <div className="import-preview-label">
                    <span>Original Decoded .jxl</span>
                    <span>
                      {decoded.width}×{decoded.height} · {Math.round(decoded.decodeMs)} ms
                    </span>
                  </div>
                  <div className="import-preview-frame">
                    <img src={decoded.pngBlobUrl} alt="Decoded source JXL" className="import-preview-img" />
                  </div>
                </div>

                <div className="import-preview-card">
                  <div className="import-preview-label">
                    <span>Fitted Visual Rules</span>
                    <span style={{ color: 'var(--accent-causal)' }}>
                      {compiled.nodeCount} nodes · ~
                      {formatBytes(
                        compiled.estimatedHeaderBytes + Math.round(compiled.nodeCount * 1.6)
                      )}
                    </span>
                  </div>
                  <div className="import-preview-frame">
                    <DocPreviewCanvas doc={fittedDoc} />
                  </div>
                </div>
              </div>

              <div className="import-controls-panel">
                <div className="import-control-group">
                  <div className="random-slider-row">
                    <span className="field-label">Rule Detail</span>
                    <span className="random-slider-val">{maxRules} regions</span>
                  </div>
                  <input
                    type="range"
                    className="studio-range"
                    min={16}
                    max={240}
                    step={4}
                    value={maxRules}
                    onChange={(e) => setMaxRules(Number(e.target.value))}
                    aria-label="Rule Detail"
                  />
                  <div className="random-ticks">
                    <span>16 Bold</span>
                    <span>Balanced</span>
                    <span>240 Detailed</span>
                  </div>
                </div>

                <div className="import-control-group">
                  <span className="field-label" style={{ marginBottom: 4 }}>
                    Fitting Style
                  </span>
                  <div className="segmented" style={{ width: '100%' }}>
                    {STYLE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        style={{ flex: 1, justifyContent: 'center' }}
                        className={style === opt.id ? 'active' : ''}
                        onClick={() => setStyle(opt.id)}
                        title={opt.hint}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!activeDoc || loading || Boolean(error)}
            onClick={() => {
              if (!activeDoc) return;
              onImport(activeDoc, directDoc ? `Imported "${activeDoc.title}"` : `Fitted "${activeDoc.title}" (${maxRules} rules)`);
              onClose();
            }}
          >
            <Sparkles size={13} />
            Import into Visual Rules
          </button>
        </div>
      </div>
    </div>
  );
};
