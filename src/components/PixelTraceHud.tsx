import React from 'react';
import { Crosshair, X } from 'lucide-react';
import type { PixelTraceResult } from '../engine/types';
import { rgbToHex } from './treeUtils';

interface PixelTraceHudProps {
  trace: PixelTraceResult;
  onClose: () => void;
  onJumpToRule: (blockId: string) => void;
  onChannelChange: (channel: number) => void;
  channelCount: number;
}

export const PixelTraceHud: React.FC<PixelTraceHudProps> = ({
  trace,
  onClose,
  onJumpToRule,
  onChannelChange,
  channelCount,
}) => {
  return (
    <div className="pixel-trace-hud">
      <div className="trace-hud-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Crosshair size={12} />
          ({trace.canvasX}, {trace.canvasY}) · g={trace.streamId}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <select
            className="studio-select"
            style={{ height: 20, fontSize: 10 }}
            value={trace.channel}
            onChange={(e) => onChannelChange(Number(e.target.value))}
          >
            {Array.from({ length: channelCount }, (_, c) => (
              <option key={c} value={c}>
                Ch {c}
              </option>
            ))}
          </select>
          <button
            className="rule-icon-btn"
            style={{ width: 20, height: 20 }}
            onClick={onClose}
            aria-label="Close pixel trace"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="trace-hud-body">
        <div className="trace-loupe-row">
          <div className="trace-loupe-grid" title="Causal neighbor values for active channel">
            <div className="loupe-cell">
              <span style={{ opacity: 0.6 }}>NW↘</span>
              <span>{trace.neighbors.NW}</span>
            </div>
            <div className="loupe-cell">
              <span style={{ opacity: 0.6 }}>N↓</span>
              <span>{trace.neighbors.N}</span>
            </div>
            <div className="loupe-cell">
              <span style={{ opacity: 0.6 }}>NE↙</span>
              <span>{trace.neighbors.NE}</span>
            </div>
            <div className="loupe-cell">
              <span style={{ opacity: 0.6 }}>WW</span>
              <span>{trace.neighbors.WW}</span>
            </div>
            <div className="loupe-cell">
              <span style={{ opacity: 0.6 }}>W→</span>
              <span>{trace.neighbors.W}</span>
            </div>
            <div className="loupe-cell center">
              <span>●</span>
              <span>{trace.rawOutput}</span>
            </div>
          </div>

          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 3,
                  background: rgbToHex(trace.rgb),
                  border: '1px solid rgba(255,255,255,0.25)',
                  display: 'inline-block',
                }}
              />
              <span style={{ color: 'var(--text-primary)' }}>
                rgb({trace.rgb[0]}, {trace.rgb[1]}, {trace.rgb[2]})
              </span>
            </div>
            <div>
              leaf: <strong style={{ color: '#e0f2fe' }}>{trace.predictor}</strong> ({trace.predictedValue})
              {trace.offset >= 0 ? ` + ${trace.offset}` : ` - ${Math.abs(trace.offset)}`}
            </div>
            <div>
              WGH: <strong style={{ color: '#fbbf24' }}>{trace.wgh}</strong>
              {trace.overflow16 && (
                <span style={{ color: '#fda4af', marginLeft: 6 }}>⚠ 16-bit</span>
              )}
            </div>
          </div>
        </div>

        <div className="trace-steps-list">
          {trace.steps.length === 0 ? (
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Direct leaf (no splits).</div>
          ) : (
            trace.steps.slice(0, 12).map((step, idx) => (
              <button
                key={idx}
                className={`trace-step-item ${step.taken}`}
                onClick={() => onJumpToRule(step.blockId)}
                title="Click to jump to this rule card"
              >
                <span>
                  {step.property}={step.value} &gt; {step.threshold}
                </span>
                <span style={{ color: step.taken === 'then' ? 'var(--accent-true)' : 'var(--accent-false)' }}>
                  {step.taken === 'then' ? 'TRUE' : 'FALSE'}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
