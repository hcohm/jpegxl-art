import React, { useRef, useState } from 'react';
import type { LiveNerve, StudioDocument } from '../engine/types';

interface NerveXYPadProps {
  nerveX: LiveNerve | null;
  nerveY: LiveNerve | null;
  doc: StudioDocument;
  onApplyXY: (nextX: number, nextY: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onHoverGlow?: (nerveId: string | null) => void;
}

function snapToStep(value: number, min: number, max: number, step: number): number {
  const safeStep = step > 0 ? step : 1;
  const clamped = Math.max(min, Math.min(max, value));
  const snapped = min + Math.round((clamped - min) / safeStep) * safeStep;
  const rounded = Math.round(snapped * 1000) / 1000;
  return Math.max(min, Math.min(max, rounded));
}

function formatVal(val: number, unit?: string): string {
  const s = Number.isInteger(val) ? String(val) : Number(val.toFixed(2)).toString();
  return unit ? `${s}${unit}` : s;
}

export const NerveXYPad: React.FC<NerveXYPadProps> = ({
  nerveX,
  nerveY,
  doc,
  onApplyXY,
  onScrubStart,
  onScrubEnd,
  onHoverGlow,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const canSweep = Boolean(nerveX && nerveY);
  const valX = nerveX ? nerveX.read(doc) : 0;
  const valY = nerveY ? nerveY.read(doc) : 0;

  const normX =
    nerveX && nerveX.sweetMax > nerveX.sweetMin
      ? Math.max(0, Math.min(1, (valX - nerveX.sweetMin) / (nerveX.sweetMax - nerveX.sweetMin)))
      : 0.5;
  const normY =
    nerveY && nerveY.sweetMax > nerveY.sweetMin
      ? Math.max(0, Math.min(1, (valY - nerveY.sweetMin) / (nerveY.sweetMax - nerveY.sweetMin)))
      : 0.5;

  const updateFromClient = (clientX: number, clientY: number) => {
    if (!nerveX || !nerveY || !padRef.current) return;
    const rect = padRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const tx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ty = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    const nextX = snapToStep(
      nerveX.sweetMin + tx * (nerveX.sweetMax - nerveX.sweetMin),
      nerveX.sweetMin,
      nerveX.sweetMax,
      nerveX.step
    );
    const nextY = snapToStep(
      nerveY.sweetMin + ty * (nerveY.sweetMax - nerveY.sweetMin),
      nerveY.sweetMin,
      nerveY.sweetMax,
      nerveY.step
    );
    onApplyXY(nextX, nextY);
  };

  return (
    <div className="xy-pad-card">
      <div className="xy-pad-header">
        <span className="xy-pad-title">XY Exploration Pad</span>
        {canSweep && nerveX && nerveY ? (
          <span className="xy-pad-readout">
            {formatVal(valX, nerveX.unit)} · {formatVal(valY, nerveY.unit)}
          </span>
        ) : (
          <span className="xy-pad-readout">Bind X &amp; Y</span>
        )}
      </div>

      <div className="xy-pad-layout">
        <div
          className="xy-axis-y"
          onMouseEnter={() => onHoverGlow?.(nerveY?.id ?? null)}
          onMouseLeave={() => onHoverGlow?.(null)}
          title={nerveY ? `Y axis: ${nerveY.title}` : 'Unbound Y axis'}
        >
          <span>{nerveY ? nerveY.title : 'Y Axis'}</span>
        </div>

        <div
          ref={padRef}
          className={`xy-pad-surface ${dragging ? 'dragging' : ''} ${!canSweep ? 'disabled' : ''}`}
          onPointerDown={(e) => {
            if (!canSweep || e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            onScrubStart();
            updateFromClient(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!dragging) return;
            updateFromClient(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (!dragging) return;
            setDragging(false);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            onScrubEnd();
          }}
          onPointerCancel={(e) => {
            if (!dragging) return;
            setDragging(false);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            onScrubEnd();
          }}
        >
          <div className="xy-grid-h" />
          <div className="xy-grid-v" />

          {canSweep && (
            <>
              <div
                className="xy-cross-h"
                style={{ top: `${(1 - normY) * 100}%` }}
              />
              <div
                className="xy-cross-v"
                style={{ left: `${normX * 100}%` }}
              />
              <div
                className="xy-puck-glow"
                style={{
                  left: `${normX * 100}%`,
                  top: `${(1 - normY) * 100}%`,
                }}
              />
              <div
                className="xy-puck"
                style={{
                  left: `${normX * 100}%`,
                  top: `${(1 - normY) * 100}%`,
                }}
              />
            </>
          )}

          {!canSweep && (
            <div className="xy-pad-empty">Click X &amp; Y on any two Live Nerves</div>
          )}
        </div>
      </div>

      <div
        className="xy-axis-x"
        onMouseEnter={() => onHoverGlow?.(nerveX?.id ?? null)}
        onMouseLeave={() => onHoverGlow?.(null)}
        title={nerveX ? `X axis: ${nerveX.title}` : 'Unbound X axis'}
      >
        <span>{nerveX ? `X · ${nerveX.title}` : 'X Axis'}</span>
      </div>
    </div>
  );
};
