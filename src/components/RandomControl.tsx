import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Dices, Lock, Unlock } from 'lucide-react';

export interface RandomControlSettings {
  amount: number; // 0.05..1.0
  lockStructure: boolean;
  lockColors: boolean;
  lockDirectives: boolean;
}

interface RandomControlProps {
  settings: RandomControlSettings;
  lastSeed: number | null;
  onSettingsChange: (next: RandomControlSettings) => void;
  onRoll: () => void;
}

function getZoneMeta(amount: number): {
  label: 'Subtle Nudge' | 'Creative Remix' | 'Fresh Discovery';
  cls: string;
} {
  if (amount <= 0.3) return { label: 'Subtle Nudge', cls: 'zone-nudge' };
  if (amount <= 0.65) return { label: 'Creative Remix', cls: 'zone-remix' };
  return { label: 'Fresh Discovery', cls: 'zone-discover' };
}

export const RandomControl: React.FC<RandomControlProps> = ({
  settings,
  lastSeed,
  onSettingsChange,
  onRoll,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const pct = Math.round(settings.amount * 100);
  const zone = getZoneMeta(settings.amount);

  return (
    <div className="popover-anchor" ref={rootRef}>
      <div className="split-btn-group">
        <button
          type="button"
          className="btn split-btn-main btn-accent-amber"
          onClick={onRoll}
          title={`Roll bounded variation (${pct}% — ${zone.label})`}
        >
          <Dices size={13} />
          <span>Roll</span>
          <span className="random-pct-badge">{pct}%</span>
        </button>
        <button
          type="button"
          className="btn split-btn-toggle btn-accent-amber"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label="Adjust randomness settings"
          title="Adjust randomness range and locks"
        >
          <ChevronDown size={12} />
        </button>
      </div>

      {open && (
        <div className="studio-popover random-popover" role="dialog" aria-label="Bounded Randomizer">
          <div className="popover-head">
            <span className="popover-title">Bounded Randomizer</span>
            <span className={`zone-badge ${zone.cls}`}>{zone.label}</span>
          </div>

          <div className="random-slider-block">
            <div className="random-slider-row">
              <span className="field-label">Randomness</span>
              <span className="random-slider-val">{pct}%</span>
            </div>
            <input
              type="range"
              className="studio-range"
              min={5}
              max={100}
              step={1}
              value={pct}
              onChange={(e) =>
                onSettingsChange({
                  ...settings,
                  amount: Number(e.target.value) / 100,
                })
              }
              aria-label="Randomness percentage"
            />
            <div className="random-ticks">
              <span>5% Nudge</span>
              <span>Remix</span>
              <span>100% Discover</span>
            </div>
          </div>

          <div className="random-locks">
            <button
              type="button"
              className={`lock-chip ${settings.lockStructure ? 'active' : ''}`}
              onClick={() =>
                onSettingsChange({ ...settings, lockStructure: !settings.lockStructure })
              }
            >
              {settings.lockStructure ? <Lock size={12} /> : <Unlock size={12} />}
              <span>Lock Structure</span>
            </button>
            <button
              type="button"
              className={`lock-chip ${settings.lockColors ? 'active' : ''}`}
              onClick={() =>
                onSettingsChange({ ...settings, lockColors: !settings.lockColors })
              }
            >
              {settings.lockColors ? <Lock size={12} /> : <Unlock size={12} />}
              <span>Lock Colors</span>
            </button>
            <button
              type="button"
              className={`lock-chip ${settings.lockDirectives ? 'active' : ''}`}
              onClick={() =>
                onSettingsChange({ ...settings, lockDirectives: !settings.lockDirectives })
              }
            >
              {settings.lockDirectives ? <Lock size={12} /> : <Unlock size={12} />}
              <span>Lock Canvas &amp; Codec</span>
            </button>
          </div>

          <div className="popover-foot">
            <span className="seed-badge" title="Last Mulberry32 seed">
              {lastSeed !== null ? `seed #${lastSeed}` : 'auto seed'}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={onRoll}
            >
              <Dices size={12} />
              Roll Again
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
