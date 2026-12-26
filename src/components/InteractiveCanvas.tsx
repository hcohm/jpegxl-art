import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  Grid,
  Layers,
  Move,
  Spline as SplineIcon,
} from 'lucide-react';
import { computeBranchMask } from '../engine/evaluator';
import type {
  CompiledProgram,
  EvaluationResult,
  JxlDirectives,
  PixelTraceResult,
  RuleNode,
  SpatialHandleDescriptor,
  StudioSpline,
  WasmRenderResult,
} from '../engine/types';
import { PixelTraceHud } from './PixelTraceHud';

type ChannelView = 'rgb' | 'c0' | 'c1' | 'c2' | 'heatmap';
type ZoomMode = 'fit' | 1 | 2 | 4;

interface InteractiveCanvasProps {
  directives: JxlDirectives;
  compiled: CompiledProgram;
  evalResult: EvaluationResult;
  wasmResult: WasmRenderResult | null;
  isScrubbing: boolean;
  activeMaskId: string | null;
  pinnedTrace: PixelTraceResult | null;
  onPinPixel: (x: number, y: number, channel?: number) => void;
  onClearPin: () => void;
  onJumpToRule: (blockId: string) => void;
  onUpdateNode: (id: string, updater: (prev: RuleNode) => RuleNode) => void;
  onUpdateDirectives: (updater: (prev: JxlDirectives) => JxlDirectives) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
}

const ORIENTATION_ARROWS: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, { angle: number; flipX: boolean; label: string }> = {
  1: { angle: 0, flipX: false, label: '→ ↓' },
  2: { angle: 0, flipX: true, label: '← ↓' },
  3: { angle: 180, flipX: false, label: '← ↑' },
  4: { angle: 180, flipX: true, label: '→ ↑' },
  5: { angle: 90, flipX: true, label: '↓ →' },
  6: { angle: 90, flipX: false, label: '↑ →' },
  7: { angle: 270, flipX: true, label: '↑ ←' },
  8: { angle: 270, flipX: false, label: '↓ ←' },
};

export const InteractiveCanvas: React.FC<InteractiveCanvasProps> = ({
  directives,
  compiled,
  evalResult,
  wasmResult,
  isScrubbing,
  activeMaskId,
  pinnedTrace,
  onPinPixel,
  onClearPin,
  onJumpToRule,
  onUpdateNode,
  onUpdateDirectives,
  onScrubStart,
  onScrubEnd,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [channelView, setChannelView] = useState<ChannelView>('rgb');
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [customScale, setCustomScale] = useState<number | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 500, h: 500 });

  const [showMask, setShowMask] = useState(true);
  const [showHandles, setShowHandles] = useState(true);
  const [showSplines, setShowSplines] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [showCompass, setShowCompass] = useState(true);
  const [inspectMode, setInspectMode] = useState(true);

  const [draggingHandle, setDraggingHandle] = useState<SpatialHandleDescriptor | null>(null);
  const [draggingSplinePt, setDraggingSplinePt] = useState<{ splineId: string; index: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const panOriginRef = useRef<{ mx: number; my: number; px: number; py: number } | null>(null);

  // Measure viewport for Fit mode
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const displayW = Math.max(1, compiled.canvasWidth);
  const displayH = Math.max(1, compiled.canvasHeight);

  const effectiveScale = useMemo(() => {
    if (customScale !== null) return customScale;
    if (zoomMode !== 'fit') return zoomMode;
    const pad = 42;
    const sx = (viewportSize.w - pad) / displayW;
    const sy = (viewportSize.h - pad) / displayH;
    return Math.max(0.25, Math.min(8, Math.min(sx, sy)));
  }, [customScale, displayH, displayW, viewportSize.h, viewportSize.w, zoomMode]);

  // Draw JS preview canvas (RGB, individual channel, or unclipped heatmap)
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const { evalWidth, evalHeight, canvasEvalWidth, canvasEvalHeight, rawChannels, maxSampleValue } =
      evalResult;

    const w = channelView === 'rgb' ? canvasEvalWidth : evalWidth;
    const h = channelView === 'rgb' ? canvasEvalHeight : evalHeight;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const out = new Uint8ClampedArray(w * h * 4);
    if (channelView === 'rgb') {
      out.set(evalResult.canvasRgba);
    } else if (channelView === 'heatmap') {
      const len = evalWidth * evalHeight;
      for (let i = 0; i < len; i++) {
        let over16 = false;
        let outRange = false;
        let peakMag = 0;
        for (let c = 0; c < evalResult.channels; c++) {
          const v = rawChannels[c][i];
          if (v < -32768 || v > 32767) over16 = true;
          if (v < 0 || v > maxSampleValue) outRange = true;
          peakMag = Math.max(peakMag, Math.abs(v));
        }
        const o = i * 4;
        if (over16) {
          out[o] = 251;
          out[o + 1] = 113;
          out[o + 2] = 133;
          out[o + 3] = 255;
        } else if (outRange) {
          out[o] = 251;
          out[o + 1] = 191;
          out[o + 2] = 36;
          out[o + 3] = 255;
        } else {
          const lum = Math.round((peakMag / Math.max(1, maxSampleValue)) * 90);
          out[o] = Math.round(lum * 0.45);
          out[o + 1] = Math.round(lum * 0.65);
          out[o + 2] = Math.min(255, lum + 24);
          out[o + 3] = 255;
        }
      }
    } else {
      const chIdx = channelView === 'c0' ? 0 : channelView === 'c1' ? 1 : 2;
      const buf = rawChannels[Math.min(chIdx, rawChannels.length - 1)];
      const len = evalWidth * evalHeight;
      let minV = 0;
      let maxV = Math.max(1, maxSampleValue);
      for (let i = 0; i < len; i++) {
        if (buf[i] < minV) minV = buf[i];
        if (buf[i] > maxV) maxV = buf[i];
      }
      const span = Math.max(1, maxV - minV);
      for (let i = 0; i < len; i++) {
        const t = Math.round(((buf[i] - minV) / span) * 255);
        const o = i * 4;
        out[o] = chIdx === 0 ? t : Math.round(t * 0.25);
        out[o + 1] = chIdx === 1 ? t : Math.round(t * 0.28);
        out[o + 2] = chIdx === 2 ? t : Math.round(t * 0.32);
        out[o + 3] = 255;
      }
    }

    ctx.putImageData(new ImageData(out, w, h), 0, 0);
  }, [channelView, evalResult]);

  // Draw active branch pixel mask overlay
  useEffect(() => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return;
    if (!showMask || !activeMaskId) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const maskRes = computeBranchMask(evalResult, activeMaskId);
    canvas.width = maskRes.width;
    canvas.height = maskRes.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rgba = new Uint8ClampedArray(maskRes.width * maskRes.height * 4);
    for (let i = 0; i < maskRes.mask.length; i++) {
      const o = i * 4;
      if (maskRes.mask[i]) {
        // Active pixels: crisp cyan glow tint
        rgba[o] = 56;
        rgba[o + 1] = 189;
        rgba[o + 2] = 248;
        rgba[o + 3] = 105;
      } else {
        // Excluded pixels: subtle dim
        rgba[o] = 10;
        rgba[o + 1] = 12;
        rgba[o + 2] = 16;
        rgba[o + 3] = 148;
      }
    }
    ctx.putImageData(new ImageData(rgba, maskRes.width, maskRes.height), 0, 0);
  }, [activeMaskId, evalResult, showMask]);

  const useWasmImage =
    channelView === 'rgb' && !isScrubbing && Boolean(wasmResult?.pngBlobUrl);

  const clientToImageCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const stage = viewportRef.current?.querySelector('.canvas-stage-inner') as HTMLElement | null;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.round(((clientX - rect.left) / rect.width) * displayW);
    const y = Math.round(((clientY - rect.top) / rect.height) * displayH);
    return {
      x: Math.max(0, Math.min(displayW - 1, x)),
      y: Math.max(0, Math.min(displayH - 1, y)),
    };
  };

  // Dragging handles or spline control points globally
  useEffect(() => {
    if (!draggingHandle && !draggingSplinePt) return;

    const handleMove = (e: PointerEvent) => {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      if (!pt) return;

      if (draggingHandle) {
        const val =
          draggingHandle.property === 'y' ||
          draggingHandle.field === 'yMin' ||
          draggingHandle.field === 'yMax'
            ? pt.y
            : pt.x;
        const field = draggingHandle.field;
        if (!field) return;
        onUpdateNode(draggingHandle.blockId, (prev) => {
          if (prev.kind === 'condition' && field === 'threshold') {
            return { ...prev, threshold: val };
          }
          if (prev.kind === 'rangeBand' && (field === 'min' || field === 'max')) {
            return field === 'min'
              ? { ...prev, min: Math.min(val, prev.max) }
              : { ...prev, max: Math.max(val, prev.min) };
          }
          if (prev.kind === 'boxFrame' && (field === 'xMin' || field === 'xMax' || field === 'yMin' || field === 'yMax')) {
            return { ...prev, [field]: val };
          }
          return prev;
        });
      } else if (draggingSplinePt) {
        onUpdateDirectives((prev) => ({
          ...prev,
          splines: prev.splines.map((sp: StudioSpline) => {
            if (sp.id !== draggingSplinePt.splineId) return sp;
            const points = sp.points.map((p, idx) =>
              idx === draggingSplinePt.index ? { x: pt.x, y: pt.y } : p
            );
            return { ...sp, points };
          }),
        }));
      }
    };

    const handleUp = () => {
      setDraggingHandle(null);
      setDraggingSplinePt(null);
      onScrubEnd();
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  });

  // Group grid lines
  const groupLines = useMemo(() => {
    const gSize = compiled.groupSize;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let x = 0; x < compiled.frameWidth; x += gSize) xs.push(x);
    for (let y = 0; y < compiled.frameHeight; y += gSize) ys.push(y);
    return { xs, ys, gSize };
  }, [compiled.frameHeight, compiled.frameWidth, compiled.groupSize]);

  const orientMeta = ORIENTATION_ARROWS[directives.orientation];

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!inspectMode || draggingHandle || draggingSplinePt || isPanning) return;
    const pt = clientToImageCoords(e.clientX, e.clientY);
    if (!pt) return;
    if (e.shiftKey && showSplines && directives.splines.length > 0) {
      const targetId = directives.splines[0].id;
      onUpdateDirectives((prev) => ({
        ...prev,
        splines: prev.splines.map((sp) =>
          sp.id === targetId ? { ...sp, points: [...sp.points, pt] } : sp
        ),
      }));
      return;
    }
    onPinPixel(pt.x, pt.y, pinnedTrace?.channel ?? 0);
  };

  return (
    <section className="canvas-pane">
      <div className="canvas-toolbar">
        <div className="segmented" aria-label="Channel inspector">
          {(
            [
              ['rgb', 'RGB'],
              ['c0', 'Ch 0'],
              ['c1', 'Ch 1'],
              ['c2', 'Ch 2'],
              ['heatmap', 'Heat'],
            ] as Array<[ChannelView, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              className={channelView === id ? 'active' : ''}
              onClick={() => setChannelView(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <button
            className={`btn btn-xs ${inspectMode ? 'btn-active' : ''}`}
            onClick={() => setInspectMode((v) => !v)}
            title="Inspect pixel trace on click (toggle off to drag-pan)"
          >
            {inspectMode ? <Crosshair size={11} /> : <Move size={11} />}
            {inspectMode ? 'Trace' : 'Pan'}
          </button>
          <button
            className={`btn btn-xs ${showMask ? 'btn-active' : ''}`}
            onClick={() => setShowMask((v) => !v)}
            title="Toggle Active Branch Pixel Mask overlay"
          >
            <Layers size={11} /> Mask
          </button>
          <button
            className={`btn btn-xs ${showHandles ? 'btn-active' : ''}`}
            onClick={() => setShowHandles((v) => !v)}
            title="Toggle draggable spatial rule handles"
          >
            Handles
          </button>
          {directives.splines.length > 0 && (
            <button
              className={`btn btn-xs ${showSplines ? 'btn-active' : ''}`}
              onClick={() => setShowSplines((v) => !v)}
              title="Toggle draggable spline control points (Shift+click canvas to append point)"
            >
              <SplineIcon size={11} /> Splines
            </button>
          )}
          <button
            className={`btn btn-xs ${showGrid ? 'btn-active' : ''}`}
            onClick={() => setShowGrid((v) => !v)}
            title="Toggle GroupShift tile boundaries and FramePos margin"
          >
            <Grid size={11} /> Tiles
          </button>
          <button
            className={`btn btn-xs ${showCompass ? 'btn-active' : ''}`}
            onClick={() => setShowCompass((v) => !v)}
            title="Toggle causal gravity compass"
          >
            <Compass size={11} />
          </button>
        </div>

        <div className="segmented" aria-label="Zoom">
          {(['fit', 1, 2, 4] as ZoomMode[]).map((z) => (
            <button
              key={String(z)}
              className={customScale === null && zoomMode === z ? 'active' : ''}
              onClick={() => {
                setZoomMode(z);
                setCustomScale(null);
                setPan({ x: 0, y: 0 });
              }}
            >
              {z === 'fit' ? 'Fit' : `${z}×`}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={viewportRef}
        className={`canvas-viewport ${isPanning ? 'panning' : inspectMode ? 'inspect' : ''}`}
        onWheel={(e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 0.87;
          setCustomScale(Math.max(0.25, Math.min(12, effectiveScale * factor)));
        }}
        onPointerDown={(e) => {
          if (e.button === 1 || (!inspectMode && e.button === 0)) {
            setIsPanning(true);
            panOriginRef.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y };
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          if (!isPanning || !panOriginRef.current) return;
          setPan({
            x: panOriginRef.current.px + (e.clientX - panOriginRef.current.mx),
            y: panOriginRef.current.py + (e.clientY - panOriginRef.current.my),
          });
        }}
        onPointerUp={(e) => {
          if (isPanning) {
            setIsPanning(false);
            panOriginRef.current = null;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }
        }}
      >
        <div
          className="canvas-stage-inner"
          style={{
            width: displayW,
            height: displayH,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${effectiveScale})`,
          }}
          onClick={handleStageClick}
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
              alt="Decoded JPEG XL preview"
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
            ref={maskCanvasRef}
            style={{
              position: 'absolute',
              inset: 0,
              width: displayW,
              height: displayH,
              pointerEvents: 'none',
            }}
          />

          <svg
            className="canvas-overlay-svg"
            viewBox={`0 0 ${displayW} ${displayH}`}
            preserveAspectRatio="none"
          >
            {/* GroupShift Tile Grid + FramePos warm-up indicator */}
            {showGrid && (
              <g>
                {groupLines.xs.map((x, idx) =>
                  groupLines.ys.map((y, idy) => (
                    <g key={`${x}-${y}`}>
                      <rect
                        x={x + compiled.frameOriginX}
                        y={y + compiled.frameOriginY}
                        width={groupLines.gSize}
                        height={groupLines.gSize}
                        fill="none"
                        stroke="rgba(56, 189, 248, 0.45)"
                        strokeWidth={Math.max(0.5, 1 / effectiveScale)}
                        strokeDasharray={`${4 / effectiveScale} ${3 / effectiveScale}`}
                      />
                      <text
                        x={x + compiled.frameOriginX + 6}
                        y={y + compiled.frameOriginY + 14}
                        fill="rgba(56, 189, 248, 0.85)"
                        fontSize={Math.max(8, 11 / effectiveScale)}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        g={21 + idy * Math.ceil(compiled.frameWidth / groupLines.gSize) + idx}
                      </text>
                    </g>
                  ))
                )}
                {directives.framePos && (directives.framePos[0] < 0 || directives.framePos[1] < 0) && (
                  <rect
                    x={directives.framePos[0]}
                    y={directives.framePos[1]}
                    width={compiled.frameWidth}
                    height={compiled.frameHeight}
                    fill="rgba(251, 191, 36, 0.08)"
                    stroke="rgba(251, 191, 36, 0.65)"
                    strokeWidth={Math.max(0.7, 1.2 / effectiveScale)}
                    strokeDasharray={`${5 / effectiveScale} ${3 / effectiveScale}`}
                  />
                )}
              </g>
            )}

            {/* Draggable spatial handles */}
            {showHandles &&
              compiled.spatialHandles.slice(0, 24).map((h) => {
                const isY = h.kind === 'y-line' || h.kind === 'y-range-min' || h.kind === 'y-range-max';
                const sw = Math.max(1, 2 / effectiveScale);
                if (h.kind === 'box') {
                  return (
                    <rect
                      key={h.id}
                      x={h.xMin}
                      y={h.yMin}
                      width={Math.max(1, h.xMax - h.xMin)}
                      height={Math.max(1, h.yMax - h.yMin)}
                      fill="none"
                      stroke="rgba(34, 211, 238, 0.65)"
                      strokeWidth={sw}
                      strokeDasharray={`${4 / effectiveScale} ${3 / effectiveScale}`}
                    />
                  );
                }
                if (isY) {
                  return (
                    <line
                      key={h.id}
                      className="draggable-handle y-axis"
                      x1={h.xMin}
                      x2={h.xMax}
                      y1={h.value}
                      y2={h.value}
                      stroke="rgba(56, 189, 248, 0.78)"
                      strokeWidth={Math.max(sw, 5 / effectiveScale)}
                      strokeOpacity={0.35}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onScrubStart();
                        setDraggingHandle(h);
                      }}
                    >
                      <title>{h.label} (drag vertically)</title>
                    </line>
                  );
                }
                return (
                  <line
                    key={h.id}
                    className="draggable-handle"
                    x1={h.value}
                    x2={h.value}
                    y1={h.yMin}
                    y2={h.yMax}
                    stroke="rgba(56, 189, 248, 0.78)"
                    strokeWidth={Math.max(sw, 5 / effectiveScale)}
                    strokeOpacity={0.35}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onScrubStart();
                      setDraggingHandle(h);
                    }}
                  >
                    <title>{h.label} (drag horizontally)</title>
                  </line>
                );
              })}

            {/* Draggable vector spline handles */}
            {showSplines &&
              directives.splines.map((sp) => (
                <g key={sp.id}>
                  <polyline
                    fill="none"
                    stroke="rgba(167, 139, 250, 0.75)"
                    strokeWidth={Math.max(0.8, 1.4 / effectiveScale)}
                    strokeDasharray={`${4 / effectiveScale} ${2 / effectiveScale}`}
                    points={sp.points.map((p) => `${p.x},${p.y}`).join(' ')}
                  />
                  {sp.points.map((pt, idx) => (
                    <circle
                      key={idx}
                      className="draggable-handle spline-pt"
                      cx={pt.x}
                      cy={pt.y}
                      r={Math.max(2.6, 5.5 / effectiveScale)}
                      fill={sp.subtractMode ? '#f472b6' : '#a78bfa'}
                      stroke="#0a0c10"
                      strokeWidth={Math.max(0.6, 1.2 / effectiveScale)}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onScrubStart();
                        setDraggingSplinePt({ splineId: sp.id, index: idx });
                      }}
                    >
                      <title>{`${sp.name} pt ${idx + 1} (${pt.x}, ${pt.y})`}</title>
                    </circle>
                  ))}
                </g>
              ))}

            {/* Pinned pixel crosshair */}
            {pinnedTrace && (
              <g pointerEvents="none">
                <circle
                  cx={pinnedTrace.canvasX + 0.5}
                  cy={pinnedTrace.canvasY + 0.5}
                  r={Math.max(2.5, 5 / effectiveScale)}
                  fill="none"
                  stroke="#34d399"
                  strokeWidth={Math.max(0.8, 1.4 / effectiveScale)}
                />
              </g>
            )}
          </svg>
        </div>

        {/* Causal Gravity Compass */}
        {showCompass && (
          <div className="compass-badge" title={`EXIF Orientation ${directives.orientation}`}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              style={{
                transform: `rotate(${orientMeta.angle}deg) scaleX(${orientMeta.flipX ? -1 : 1})`,
                color: '#34d399',
              }}
            >
              <path
                d="M4 7h14m0 0-3-3m3 3-3 3M4 17h10m0 0-3-3m3 3-3 3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>
              Orient {directives.orientation} ({orientMeta.label})
            </span>
          </div>
        )}

        {/* Bi-directional Pixel Microscope */}
        {pinnedTrace && (
          <PixelTraceHud
            trace={pinnedTrace}
            onClose={onClearPin}
            onJumpToRule={onJumpToRule}
            onChannelChange={(ch) => onPinPixel(pinnedTrace.canvasX, pinnedTrace.canvasY, ch)}
            channelCount={evalResult.channels}
          />
        )}
      </div>

      <div className="canvas-status-bar">
        <span>
          {displayW}×{displayH}px · {directives.bitdepth}-bit ({evalResult.bufferBits}b buf) ·{' '}
          {useWasmImage ? 'WASM .jxl decoded' : 'Instant JS preview'}
        </span>
        <span>
          {Math.round(effectiveScale * 100)}% · eval {evalResult.evalMs.toFixed(1)}ms
          {evalResult.overflow16Count > 0 ? ` · ⚠ ${evalResult.overflow16Count} >16b` : ''}
        </span>
      </div>
    </section>
  );
};
