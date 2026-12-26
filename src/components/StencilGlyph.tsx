import React from 'react';
import { PREDICTOR_BY_NAME, resolvePropertyMeta } from '../engine/propertiesAndPredictors';
import type { PredictorName } from '../engine/types';

/**
 * 3×2 Causal Stencil Glyph:
 * [NW][N][NE]
 * [WW][W][●]
 */
export const PropertyStencilGlyph: React.FC<{ property: string }> = ({ property }) => {
  const meta = resolvePropertyMeta(property);
  const coords = meta?.stencilCoords ?? [];

  const cellClass = (dx: number, dy: number): string => {
    if (dx === 0 && dy === 0) return 'stencil-cell cur';
    const match = coords.find((c) => c.dx === dx && c.dy === dy);
    if (!match) return 'stencil-cell';
    return match.sign === '-' ? 'stencil-cell neg' : 'stencil-cell pos';
  };

  return (
    <span
      className="stencil-glyph"
      title={meta ? `${meta.label}: ${meta.formula}` : property}
      aria-hidden="true"
    >
      <span className={cellClass(-1, -1)} />
      <span className={cellClass(0, -1)} />
      <span className={cellClass(1, -1)} />
      <span className={cellClass(-2, 0)} />
      <span className={cellClass(-1, 0)} />
      <span className={cellClass(0, 0)}>●</span>
    </span>
  );
};

export const PredictorFlowGlyph: React.FC<{ predictor: PredictorName }> = ({ predictor }) => {
  const meta = PREDICTOR_BY_NAME[predictor];
  const [vx, vy] = meta?.flowVector ?? [0, 0];
  const active = (dx: number, dy: number) =>
    meta?.stencilCoords.some((c) => c.dx === dx && c.dy === dy) ?? false;

  const x1 = 12 - vx * 7;
  const y1 = 12 - vy * 7;
  const x2 = 12 + vx * 6;
  const y2 = 12 + vy * 6;

  return (
    <span
      className="stencil-glyph"
      style={{ position: 'relative' }}
      title={`${meta.label}: ${meta.formula}`}
      aria-hidden="true"
    >
      <span className={`stencil-cell ${active(-1, -1) ? 'pos' : ''}`} />
      <span className={`stencil-cell ${active(0, -1) ? 'pos' : ''}`} />
      <span className={`stencil-cell ${active(1, -1) ? 'pos' : ''}`} />
      <span className={`stencil-cell ${active(-2, 0) ? 'pos' : ''}`} />
      <span className={`stencil-cell ${active(-1, 0) ? 'pos' : ''}`} />
      <span className="stencil-cell cur">
        <svg width="10" height="10" viewBox="0 0 24 24">
          {vx === 0 && vy === 0 ? (
            <circle cx="12" cy="12" r="4.5" fill="currentColor" />
          ) : (
            <>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx={x2} cy={y2} r="3" fill="currentColor" />
            </>
          )}
        </svg>
      </span>
    </span>
  );
};
