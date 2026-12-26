import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dices, Eye, RefreshCw, Sparkles } from 'lucide-react';
import { computeNerveSensitivityMask } from '../engine/nerveExtractor';
import type {
  CompiledProgram,
  EvaluationResult,
  LiveNerve,
  NerveCategory,
  NerveSensitivityMask,
  StudioDocument,
  WasmRenderResult,
} from '../engine/types';
import { CampfireStrip, type CampfireEntry } from './CampfireStrip';
import { NerveXYPad } from './NerveXYPad';
import { formatBytes } from './treeUtils';

const CATEGORY_COLORS: Record<NerveCategory, { dot: string; rgb: [number, number, number] }> = {
  geometry: { dot: '#38bdf8', rgb: [56, 189, 248] },
  feedback: { dot: '#34d399', rgb: [52, 211, 153] },
  rhythm: { dot: '#fbbf24', rgb: [251, 191, 36] },
  color: { dot: '#f472b6', rgb: [244, 114, 182] },
  overlay: { dot: '#a78bfa', rgb: [167, 139, 250] },
};

type ZoomMode = 'fit' | 1 | 2 | 4;

interface EnigmaViewProps {
  doc: StudioDocument;
  anchorDoc: StudioDocument;
  anchorVersion: number;
  compiled: CompiledProgram;
  evalResult: EvaluationResult;
  wasmResult: WasmRenderResult | null;
  isScrubbing: boolean;
  nerves: LiveNerve[];
  nerveEditsSinceSense: number;
  xyBind: { xId: string | null; yId: string | null };
  campfires: CampfireEntry[];
  activeCampfireId: string | null;
  onBindX: (id: string) => void;
  onBindY: (id: string) => void;
  onApplyNerve: (nerve: LiveNerve, value: number) => void;
  onApplyXY: (nerveX: LiveNerve, valueX: number, nerveY: LiveNerve, valueY: number) => void;
  onResense: () => void;
  onRandomRoll: () => void;
  onOpenHood: () => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onDropCampfire: () => void;
  onSelectCampfire: (entry: CampfireEntry) => void;
  onToggleStarCampfire: (id: string) => void;
  onRemoveCampfire: (id: string) => void;
}

function formatNerveValue(value: number, unit?: string): string {
  const num = Number.isInteger(value) ? String(value) : Number(value.toFixed(2)).toString();
  return unit ? `${num}${unit}` : num;
}

export const EnigmaView: React.FC<EnigmaViewProps> = ({
  doc,
  anchorDoc,
  anchorVersion,
  compiled,
  evalResult,
  wasmResult,
  isScrubbing,
  nerves,
  nerveEditsSinceSense,
  xyBind,
  campfires,
  activeCampfireId,
  onBindX,
  onBindY,
  onApplyNerve,
  onApplyXY,
  onResense,
  onRandomRoll,
  onOpenHood,
  onScrubStart,
  onScrubEnd,
  onDropCampfire,
  onSelectCampfire,
  onToggleStarCampfire,
  onRemoveCampfire,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const glowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCacheRef = useRef<Map<string, NerveSensitivityMask>>(new Map());

  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 680, h: 520 });
  const [hoveredNerveId, setHoveredNerveId] = useState<string | null>(null);
  const [pinnedNerveId, setPinnedNerveId] = useState<string | null>(null);

  useEffect(() => {
    maskCacheRef.current.clear();
    setPinnedNerveId(null);
    setHoveredNerveId(null);
  }, [anchorVersion]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const displayW = Math.max(1, compiled.canvasWidth);
  const displayH = Math.max(1, compiled.canvasHeight);

  const effectiveScale = useMemo(() => {
    if (zoomMode !== 'fit') return zoomMode;
    const pad = 48;
    const sx = (viewportSize.w - pad) / displayW;
    const sy = (viewportSize.h - pad) / displayH;
    return Math.max(0.3, Math.min(8, Math.min(sx, sy)));
  }, [displayH, displayW, viewportSize.h, viewportSize.w, zoomMode]);

  // Draw instant JS preview canvas
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    canvas.width = evalResult.canvasEvalWidth;
    canvas.height = evalResult.canvasEvalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const copy = new Uint8ClampedArray(evalResult.canvasRgba.length);
    copy.set(evalResult.canvasRgba);
    ctx.putImageData(
      new ImageData(copy, evalResult.canvasEvalWidth, evalResult.canvasEvalHeight),
      0,
      0
    );
  }, [evalResult]);

  const activeGlowId = pinnedNerveId ?? hoveredNerveId;
  const activeGlowNerve = useMemo(
    () => (activeGlowId ? nerves.find((n) => n.id === activeGlowId) ?? null : null),
    [activeGlowId, nerves]
  );

  // Draw Sensitivity Glow canvas overlay when hovering/pinning a Live Nerve
  useEffect(() => {
    const canvas = glowCanvasRef.current;
    if (!canvas) return;
    if (!activeGlowNerve) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const cacheKey = `${anchorVersion}:${activeGlowNerve.id}`;
    let mask = maskCacheRef.current.get(cacheKey);
    if (!mask) {
      mask = computeNerveSensitivityMask(anchorDoc, activeGlowNerve, 160);
      maskCacheRef.current.set(cacheKey, mask);
    }

    canvas.width = mask.width;
    canvas.height = mask.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const [cr, cg, cb] = CATEGORY_COLORS[activeGlowNerve.category].rgb;
    const rgba = new Uint8ClampedArray(mask.width * mask.height * 4);
    for (let i = 0; i < mask.intensity.length; i++) {
      const t = mask.intensity[i] / 255;
      const o = i * 4;
      if (t > 0.04) {
        rgba[o] = cr;
        rgba[o + 1] = cg;
        rgba[o + 2] = cb;
        rgba[o + 3] = Math.round(60 + t * 145);
      } else {
        rgba[o] = 6;
        rgba[o + 1] = 8;
        rgba[o + 2] = 14;
        rgba[o + 3] = 142;
      }
    }
    ctx.putImageData(new ImageData(rgba, mask.width, mask.height), 0, 0);
  }, [activeGlowNerve, anchorDoc, anchorVersion]);

  const useWasmImage = !isScrubbing && Boolean(wasmResult?.pngBlobUrl);
  const nerveX = nerves.find((n) => n.id === xyBind.xId) ?? nerves[0] ?? null;
  const nerveY =
    nerves.find((n) => n.id === xyBind.yId) ??
    nerves.find((n) => n.id !== nerveX?.id) ??
    null;

  const shouldPulseResense = nerveEditsSinceSense >= 3;

  return (
    <div className="enigma-shell">
      <div className="enigma-stage-grid">
        {/* Art-first Gallery Stage */}
        <section className="enigma-canvas-pane">
          <div className="enigma-canvas-viewport" ref={viewportRef}>
            <div
              className="canvas-stage-inner enigma-art-frame"
              style={{
                width: displayW,
                height: displayH,
                transform: `scale(${effectiveScale})`,
              }}
            >
              <canvas
                ref={previewCanvasRef}
                style={{
                  width: displayW,
                  height: displayH,
                  opacity: useWasmImage ? 0 : 1,
                }}
              />
              {useWasmImage && wasmResult && (
                <img
                  src={wasmResult.pngBlobUrl}
                  alt={doc.title}
                  draggable={false}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: displayW,
                    height: displayH,
                    pointerEvents: 'none',
                  }}
                />
              )}
              <canvas
                ref={glowCanvasRef}
                className="enigma-glow-canvas"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: displayW,
                  height: displayH,
                  pointerEvents: 'none',
                }}
              />
            </div>

            {activeGlowNerve && (
              <div className="enigma-glow-badge">
                <span
                  className="nerve-cat-dot"
                  style={{ background: CATEGORY_COLORS[activeGlowNerve.category].dot }}
                />
                <span>Sensitivity Glow: {activeGlowNerve.title}</span>
              </div>
            )}
          </div>

          <div className="enigma-canvas-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="enigma-canvas-meta">
                {displayW}×{displayH}px ·{' '}
                {wasmResult ? `${formatBytes(wasmResult.byteLength)} .jxl` : `${compiled.nodeCount} nodes`} ·{' '}
                {useWasmImage ? 'WASM decoded' : 'Live preview'}
              </span>
            </div>

            <div className="segmented" aria-label="Canvas zoom">
              {(['fit', 1, 2, 4] as ZoomMode[]).map((z) => (
                <button
                  key={String(z)}
                  type="button"
                  className={zoomMode === z ? 'active' : ''}
                  onClick={() => setZoomMode(z)}
                >
                  {z === 'fit' ? 'Fit' : `${z}×`}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Live Nerves Console */}
        <aside className="enigma-nerves-pane">
          <div className="enigma-nerves-head">
            <div>
              <div className="enigma-nerves-title">
                <Sparkles size={14} style={{ color: 'var(--accent-true)' }} />
                <span>Live Nerves</span>
              </div>
              <div className="enigma-nerves-sub">
                {nerves.length} sweet-spots sensed from {doc.title}
              </div>
            </div>

            <button
              type="button"
              className={`btn btn-sm ${shouldPulseResense ? 'resense-pulse' : ''}`}
              onClick={onResense}
              title="Discover fresh sweet-spot Nerves around the current artwork"
            >
              <RefreshCw size={12} />
              Re-Sense Nerves
            </button>
          </div>

          <div className="enigma-nerves-scroll">
            <NerveXYPad
              nerveX={nerveX}
              nerveY={nerveY}
              doc={doc}
              onApplyXY={(nextX, nextY) => {
                if (nerveX && nerveY) onApplyXY(nerveX, nextX, nerveY, nextY);
              }}
              onScrubStart={onScrubStart}
              onScrubEnd={onScrubEnd}
              onHoverGlow={setHoveredNerveId}
            />

            <div className="nerves-list">
              {nerves.map((nerve) => {
                const currentVal = nerve.read(doc);
                const cat = CATEGORY_COLORS[nerve.category];
                const isPinned = pinnedNerveId === nerve.id;
                const isX = nerveX?.id === nerve.id;
                const isY = nerveY?.id === nerve.id;
                const peakResp = Math.max(0.08, ...nerve.responseCurve);

                return (
                  <div
                    key={nerve.id}
                    className={`nerve-card ${isPinned ? 'pinned' : ''}`}
                    onMouseEnter={() => setHoveredNerveId(nerve.id)}
                    onMouseLeave={() => setHoveredNerveId(null)}
                  >
                    <div className="nerve-card-head">
                      <div className="nerve-card-info">
                        <span className="nerve-cat-dot" style={{ background: cat.dot }} />
                        <div style={{ minWidth: 0 }}>
                          <div className="nerve-title">{nerve.title}</div>
                          <div className="nerve-subtitle">{nerve.subtitle}</div>
                        </div>
                      </div>

                      <div className="nerve-card-controls">
                        <button
                          type="button"
                          className={`nerve-bind-pill ${isX ? 'active-x' : ''}`}
                          onClick={() => onBindX(nerve.id)}
                          title="Bind to XY Pad horizontal axis"
                        >
                          X
                        </button>
                        <button
                          type="button"
                          className={`nerve-bind-pill ${isY ? 'active-y' : ''}`}
                          onClick={() => onBindY(nerve.id)}
                          title="Bind to XY Pad vertical axis"
                        >
                          Y
                        </button>
                        <button
                          type="button"
                          className={`rule-icon-btn ${isPinned ? 'active' : ''}`}
                          onClick={() =>
                            setPinnedNerveId((cur) => (cur === nerve.id ? null : nerve.id))
                          }
                          title="Pin Sensitivity Glow on canvas"
                          aria-label={`Toggle sensitivity glow for ${nerve.title}`}
                        >
                          <Eye size={12} />
                        </button>
                      </div>
                    </div>

                    <div className="nerve-slider-wrap">
                      <div className="nerve-sparkbars" aria-hidden="true">
                        {nerve.responseCurve.slice(0, 5).map((sample, i) => (
                          <div
                            key={i}
                            className="nerve-sparkbar"
                            style={{
                              height: `${Math.max(14, (sample / peakResp) * 100)}%`,
                              background: cat.dot,
                            }}
                          />
                        ))}
                      </div>
                      <input
                        type="range"
                        className="nerve-range"
                        min={nerve.sweetMin}
                        max={nerve.sweetMax}
                        step={nerve.step}
                        value={Math.max(nerve.sweetMin, Math.min(nerve.sweetMax, currentVal))}
                        onPointerDown={onScrubStart}
                        onPointerUp={onScrubEnd}
                        onPointerCancel={onScrubEnd}
                        onChange={(e) => onApplyNerve(nerve, Number(e.target.value))}
                        aria-label={nerve.title}
                        style={{ accentColor: cat.dot }}
                      />
                    </div>

                    <div className="nerve-slider-meta">
                      <span>{formatNerveValue(nerve.sweetMin, nerve.unit)}</span>
                      <span className="nerve-live-val" style={{ color: cat.dot }}>
                        {formatNerveValue(currentVal, nerve.unit)}
                      </span>
                      <span>{formatNerveValue(nerve.sweetMax, nerve.unit)}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="enigma-quick-actions">
              <button type="button" className="btn btn-accent-amber" onClick={onRandomRoll}>
                <Dices size={13} />
                Surprise Variation
              </button>
              <button type="button" className="btn" onClick={onOpenHood}>
                Open the Hood
              </button>
            </div>
          </div>
        </aside>
      </div>

      <CampfireStrip
        campfires={campfires}
        activeCampfireId={activeCampfireId}
        onDropCampfire={onDropCampfire}
        onSelectCampfire={onSelectCampfire}
        onToggleStar={onToggleStarCampfire}
        onRemoveCampfire={onRemoveCampfire}
      />
    </div>
  );
};
