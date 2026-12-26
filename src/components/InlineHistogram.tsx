import React, { useMemo, useRef } from 'react';
import { computeNodeHistogram } from '../engine/evaluator';
import type { EvaluationResult } from '../engine/types';

interface InlineHistogramProps {
  evalResult: EvaluationResult;
  blockId: string;
  mode: 'single' | 'range';
  value?: number;
  minVal?: number;
  maxVal?: number;
  onChangeSingle?: (val: number) => void;
  onChangeRange?: (min: number, max: number) => void;
  domainMin?: number;
  domainMax?: number;
}

export const InlineHistogram: React.FC<InlineHistogramProps> = ({
  evalResult,
  blockId,
  mode,
  value = 128,
  minVal = 64,
  maxVal = 192,
  onChangeSingle,
  onChangeRange,
  domainMin,
  domainMax,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<'single' | 'min' | 'max' | null>(null);

  const hist = useMemo(
    () => computeNodeHistogram(evalResult, blockId, 32),
    [evalResult, blockId]
  );

  const lo = domainMin ?? Math.min(hist.min, mode === 'single' ? value : minVal, 0);
  const hi = domainMax ?? Math.max(hist.max, mode === 'single' ? value : maxVal, evalResult.maxSampleValue, lo + 1);
  const span = Math.max(1, hi - lo);
  const peak = Math.max(1, ...hist.bins);

  const xToVal = (clientX: number): number => {
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return value;
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(lo + t * span);
  };

  const valToPct = (v: number): number =>
    Math.max(0, Math.min(100, ((v - lo) / span) * 100));

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const v = xToVal(e.clientX);
    if (mode === 'single') {
      draggingRef.current = 'single';
      onChangeSingle?.(v);
    } else {
      draggingRef.current = Math.abs(v - minVal) <= Math.abs(v - maxVal) ? 'min' : 'max';
      if (draggingRef.current === 'min') {
        onChangeRange?.(Math.min(v, maxVal), maxVal);
      } else {
        onChangeRange?.(minVal, Math.max(v, minVal));
      }
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const v = xToVal(e.clientX);
    if (draggingRef.current === 'single') {
      onChangeSingle?.(v);
    } else if (draggingRef.current === 'min') {
      onChangeRange?.(Math.min(v, maxVal), maxVal);
    } else {
      onChangeRange?.(minVal, Math.max(v, minVal));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div>
      <div
        ref={boxRef}
        className="histogram-box"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        title={
          mode === 'single'
            ? 'Drag on histogram to adjust threshold'
            : 'Drag near left or right edge to adjust range band'
        }
      >
        <svg className="histogram-svg" viewBox="0 0 100 32" preserveAspectRatio="none">
          {hist.bins.map((count, i) => {
            const h = (count / peak) * 28;
            const binVal = lo + ((i + 0.5) / hist.bins.length) * span;
            const isHi =
              mode === 'single' ? binVal > value : binVal >= minVal && binVal <= maxVal;
            return (
              <rect
                key={i}
                x={(i / hist.bins.length) * 100 + 0.25}
                y={30 - h}
                width={100 / hist.bins.length - 0.5}
                height={Math.max(h, count > 0 ? 1.5 : 0)}
                rx={0.5}
                fill={isHi ? 'rgba(56, 189, 248, 0.72)' : 'rgba(244, 114, 182, 0.55)'}
              />
            );
          })}

          {mode === 'single' ? (
            <>
              <line
                x1={valToPct(value)}
                y1={0}
                x2={valToPct(value)}
                y2={32}
                stroke="#eef2f8"
                strokeWidth="0.9"
              />
              <polygon
                points={`${valToPct(value) - 2.4},0 ${valToPct(value) + 2.4},0 ${valToPct(value)},5.5`}
                fill="#38bdf8"
              />
            </>
          ) : (
            <>
              <rect
                x={valToPct(minVal)}
                y={0}
                width={Math.max(0.5, valToPct(maxVal) - valToPct(minVal))}
                height={32}
                fill="rgba(56, 189, 248, 0.14)"
              />
              <line
                x1={valToPct(minVal)}
                y1={0}
                x2={valToPct(minVal)}
                y2={32}
                stroke="#38bdf8"
                strokeWidth="1.2"
              />
              <line
                x1={valToPct(maxVal)}
                y1={0}
                x2={valToPct(maxVal)}
                y2={32}
                stroke="#38bdf8"
                strokeWidth="1.2"
              />
            </>
          )}
        </svg>
      </div>
      <div className="histogram-meta">
        <span>min {lo}</span>
        <span>
          {hist.count > 0 ? `out [${hist.min}..${hist.max}]` : 'no hits'}
          {hist.overflow16Count > 0 ? ' ⚠16b' : ''}
        </span>
        <span>max {hi}</span>
      </div>
    </div>
  );
};
