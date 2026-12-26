import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  ALL_RCT_INFOS,
  NOISE_LUT_MAX,
  ORIENTATION_LABELS,
} from '../engine/directives';
import type { JxlDirectives, StudioLayer, StudioSpline } from '../engine/types';
import { uid } from '../engine/types';
import { ScrubbableNumber } from './ScrubbableNumber';
import { hexToRgb, rgbToHex } from './treeUtils';

interface RuleBendersPanelProps {
  directives: JxlDirectives;
  onUpdate: (updater: (prev: JxlDirectives) => JxlDirectives) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
}

const DEFAULT_NOISE: [number, number, number, number, number, number, number, number] = [
  0.04, 0.08, 0.14, 0.18, 0.14, 0.09, 0.05, 0.02,
];

const ORIENTATION_GLYPHS: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, string> = {
  1: '→↓',
  2: '←↓',
  3: '←↑',
  4: '→↑',
  5: '↓→',
  6: '↑→',
  7: '↑←',
  8: '↓←',
};

const Section: React.FC<{
  title: string;
  accent?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, accent, defaultOpen = true, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="inspector-section">
      <button className="inspector-section-btn" onClick={() => setOpen((o) => !o)}>
        <span style={{ color: accent }}>{title}</span>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {open && <div className="inspector-section-body">{children}</div>}
    </div>
  );
};

const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <div className="toggle-row">
    <span>{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    />
  </div>
);

export const RuleBendersPanel: React.FC<RuleBendersPanelProps> = ({
  directives,
  onUpdate,
  onScrubStart,
  onScrubEnd,
}) => {
  const set = <K extends keyof JxlDirectives>(key: K, value: JxlDirectives[K]) => {
    onUpdate((prev) => ({ ...prev, [key]: value }));
  };

  const addSpline = () => {
    const w = directives.width;
    const h = directives.height;
    const spline: StudioSpline = {
      id: uid('sp'),
      name: `Curve ${directives.splines.length + 1}`,
      points: [
        { x: Math.round(w * 0.15), y: Math.round(h * 0.72) },
        { x: Math.round(w * 0.42), y: Math.round(h * 0.28) },
        { x: Math.round(w * 0.68), y: Math.round(h * 0.68) },
        { x: Math.round(w * 0.88), y: Math.round(h * 0.24) },
      ],
      colorStart: [56, 189, 248],
      colorEnd: [244, 114, 182],
      colorWaveAmp: 18,
      colorWaveFreq: 2,
      sigmaBase: 6,
      sigmaEnd: 2.5,
      sigmaWaveAmp: 2.2,
      sigmaWaveFreq: 3,
      subtractMode: false,
    };
    onUpdate((prev) => ({ ...prev, splines: [...prev.splines, spline] }));
  };

  const addLayer = () => {
    const layer: StudioLayer = {
      id: uid('lyr'),
      name: `Layer ${directives.extraLayers.length + 1}`,
      blendMode: 'kAdd',
      root: {
        kind: 'causalLoop',
        id: uid('cl'),
        label: 'Added Glow',
        variant: 'sawtooth',
        direction: 'W',
        step: 2,
        maxVal: 80,
        resetVal: 0,
      },
    };
    onUpdate((prev) => ({ ...prev, extraLayers: [...prev.extraLayers, layer] }));
  };

  return (
    <aside className="inspector-pane">
      <div className="inspector-header">
        <span>Rule Benders</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--accent-fn)' }}>
          34 JXL directives
        </span>
      </div>

      <div className="inspector-scroll">
        {/* 1. Canvas & Causal Gravity */}
        <Section title="Canvas & Causal Gravity" accent="#34d399" defaultOpen>
          <div className="prop-grid">
            <div className="prop-field">
              <label>Width</label>
              <ScrubbableNumber
                value={directives.width}
                min={16}
                max={1024}
                step={8}
                onChange={(v) => set('width', v)}
                onScrubStart={onScrubStart}
                onScrubEnd={onScrubEnd}
              />
            </div>
            <div className="prop-field">
              <label>Height</label>
              <ScrubbableNumber
                value={directives.height}
                min={16}
                max={1024}
                step={8}
                onChange={(v) => set('height', v)}
                onScrubStart={onScrubStart}
                onScrubEnd={onScrubEnd}
              />
            </div>
            <div className="prop-field">
              <label>Upsample</label>
              <select
                className="studio-select"
                value={directives.upsample}
                onChange={(e) => set('upsample', Number(e.target.value) as 1 | 2 | 4 | 8)}
              >
                <option value={1}>1× (native)</option>
                <option value={2}>2×</option>
                <option value={4}>4×</option>
                <option value={8}>8×</option>
              </select>
            </div>
            <div className="prop-field">
              <label>Upsample EC</label>
              <select
                className="studio-select"
                value={directives.upsampleEc}
                onChange={(e) => set('upsampleEc', Number(e.target.value) as 1 | 2 | 4 | 8)}
              >
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={4}>4×</option>
                <option value={8}>8×</option>
              </select>
            </div>
          </div>

          <div className="prop-field">
            <label>Orientation (rotates causal scan order, 1–8)</label>
            <div className="orient-grid">
              {([1, 2, 3, 4, 5, 6, 7, 8] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  className={`orient-card ${directives.orientation === o ? 'active' : ''}`}
                  onClick={() => set('orientation', o)}
                  title={ORIENTATION_LABELS[o]}
                >
                  <span style={{ fontSize: 12 }}>{ORIENTATION_GLYPHS[o]}</span>
                  <span>{o}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="prop-grid">
            <div className="prop-field">
              <label>GroupShift tile</label>
              <select
                className="studio-select"
                value={directives.groupShift}
                onChange={(e) => set('groupShift', Number(e.target.value) as 0 | 1 | 2 | 3)}
              >
                <option value={0}>0 (128×128)</option>
                <option value={1}>1 (256×256)</option>
                <option value={2}>2 (512×512)</option>
                <option value={3}>3 (1024×1024)</option>
              </select>
            </div>
            <div className="prop-field">
              <label>Bitdepth (1–32)</label>
              <ScrubbableNumber
                value={directives.bitdepth}
                min={1}
                max={32}
                onChange={(v) => set('bitdepth', v)}
                onScrubStart={onScrubStart}
                onScrubEnd={onScrubEnd}
              />
            </div>
          </div>

          <div className="prop-field">
            <label>Buffer Mode</label>
            <div className="segmented" style={{ width: '100%' }}>
              {(['auto', '16bit', '32bit'] as const).map((m) => (
                <button
                  key={m}
                  style={{ flex: 1, justifyContent: 'center' }}
                  className={directives.bufferMode === m ? 'active' : ''}
                  onClick={() => set('bufferMode', m)}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <ToggleRow label="Alpha channel (c = 3)" checked={directives.alpha} onChange={(v) => set('alpha', v)} />
          <ToggleRow
            label="Hidden scratch channel"
            checked={directives.hiddenChannel}
            onChange={(v) => set('hiddenChannel', v)}
          />

          <div className="prop-field">
            <label>FramePos warm-up crop (x0, y0)</label>
            <div className="prop-grid">
              <ScrubbableNumber
                label="x0"
                value={directives.framePos?.[0] ?? 0}
                min={-512}
                max={512}
                onChange={(x0) => set('framePos', [x0, directives.framePos?.[1] ?? 0])}
              />
              <ScrubbableNumber
                label="y0"
                value={directives.framePos?.[1] ?? 0}
                min={-512}
                max={512}
                onChange={(y0) => set('framePos', [directives.framePos?.[0] ?? 0, y0])}
              />
            </div>
          </div>
        </Section>

        {/* 2. Color & Codec Domain Benders */}
        <Section title="Color & Codec Domain Benders" accent="#38bdf8" defaultOpen>
          <div className="prop-field">
            <label>Color Space</label>
            <div className="segmented" style={{ width: '100%' }}>
              {(['RGB', 'RCT', 'XYB', 'CbYCr'] as const).map((cs) => (
                <button
                  key={cs}
                  style={{ flex: 1, justifyContent: 'center' }}
                  className={directives.colorSpace === cs ? 'active' : ''}
                  onClick={() => set('colorSpace', cs)}
                >
                  {cs}
                </button>
              ))}
            </div>
          </div>

          {directives.colorSpace === 'RCT' && (
            <>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <button
                  className={`btn btn-xs ${directives.rctIndex === 6 ? 'btn-active' : ''}`}
                  onClick={() => set('rctIndex', 6)}
                >
                  YCoCg-R (6)
                </button>
                <button
                  className={`btn btn-xs ${directives.rctIndex === 10 ? 'btn-active' : ''}`}
                  onClick={() => set('rctIndex', 10)}
                >
                  SubGreen (10)
                </button>
                <button
                  className={`btn btn-xs ${directives.rctIndex === 17 ? 'btn-active' : ''}`}
                  onClick={() => set('rctIndex', 17)}
                >
                  BRG+3 (17)
                </button>
              </div>
              <select
                className="studio-select"
                value={directives.rctIndex}
                onChange={(e) => set('rctIndex', Number(e.target.value))}
              >
                {ALL_RCT_INFOS.map((info) => (
                  <option key={info.index} value={info.index}>
                    {info.label}
                  </option>
                ))}
              </select>
            </>
          )}

          {directives.colorSpace === 'XYB' && (
            <div className="prop-field">
              <label>XYBFactors (fx / fy / fb)</label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                <ScrubbableNumber
                  value={directives.xybFactors?.[0] ?? 4096}
                  min={1}
                  max={65536}
                  step={64}
                  onChange={(v) =>
                    set('xybFactors', [
                      v,
                      directives.xybFactors?.[1] ?? 512,
                      directives.xybFactors?.[2] ?? 256,
                    ])
                  }
                />
                <ScrubbableNumber
                  value={directives.xybFactors?.[1] ?? 512}
                  min={1}
                  max={65536}
                  step={32}
                  onChange={(v) =>
                    set('xybFactors', [
                      directives.xybFactors?.[0] ?? 4096,
                      v,
                      directives.xybFactors?.[2] ?? 256,
                    ])
                  }
                />
                <ScrubbableNumber
                  value={directives.xybFactors?.[2] ?? 256}
                  min={1}
                  max={65536}
                  step={32}
                  onChange={(v) =>
                    set('xybFactors', [
                      directives.xybFactors?.[0] ?? 4096,
                      directives.xybFactors?.[1] ?? 512,
                      v,
                    ])
                  }
                />
              </div>
            </div>
          )}

          <ToggleRow
            label="DeltaPalette (implicit LUT)"
            checked={directives.deltaPalette}
            onChange={(v) => set('deltaPalette', v)}
          />
          {directives.deltaPalette && (
            <div
              style={{
                fontSize: 10.5,
                color: 'var(--text-muted)',
                background: 'var(--bg-input)',
                borderRadius: 5,
                padding: '5px 7px',
                border: '1px solid var(--border-subtle)',
              }}
            >
              ≥ 0 indexes <strong>189 implicit RGB colors</strong> (4³+5³); &lt; 0 indexes{' '}
              <strong>143 implicit delta steps</strong>. Zero palette header bytes.
            </div>
          )}

          <ToggleRow
            label="Squeeze (Haar wavelet pyramid)"
            checked={directives.squeeze}
            onChange={(v) => set('squeeze', v)}
          />

          <div className="prop-grid">
            <div className="prop-field">
              <label>Transfer</label>
              <select
                className="studio-select"
                value={directives.transferFunction}
                onChange={(e) =>
                  set('transferFunction', e.target.value as 'sRGB' | 'PQ' | 'HLG')
                }
              >
                <option value="sRGB">sRGB</option>
                <option value="PQ">PQ (HDR10)</option>
                <option value="HLG">HLG</option>
              </select>
            </div>
            <div className="prop-field">
              <label>Primaries</label>
              <select
                className="studio-select"
                value={directives.primaries}
                onChange={(e) => set('primaries', e.target.value as 'sRGB' | 'P3' | 'Rec2100')}
              >
                <option value="sRGB">sRGB</option>
                <option value="P3">Display P3</option>
                <option value="Rec2100">Rec.2100</option>
              </select>
            </div>
          </div>
        </Section>

        {/* 3. Splines, Photon Noise, Filters & Layers */}
        <Section title="Splines, Noise, Filters & Layers" accent="#a78bfa" defaultOpen={false}>
          <div className="prop-grid">
            <div className="prop-field">
              <label>EPF smoothing</label>
              <select
                className="studio-select"
                value={directives.epf}
                onChange={(e) => set('epf', Number(e.target.value) as 0 | 1 | 2 | 3)}
              >
                <option value={0}>0 (Off)</option>
                <option value={1}>1 (Light)</option>
                <option value={2}>2 (Medium)</option>
                <option value={3}>3 (Strong)</option>
              </select>
            </div>
            <div className="prop-field" style={{ justifyContent: 'flex-end' }}>
              <ToggleRow
                label="Gaborish"
                checked={directives.gaborish}
                onChange={(v) => set('gaborish', v)}
              />
            </div>
          </div>

          {/* Noise 8-bar curve */}
          <div className="prop-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>Photon Noise (8-bin luma curve)</label>
              <button
                className="btn btn-xs"
                onClick={() =>
                  set('noiseLut', directives.noiseLut ? undefined : [...DEFAULT_NOISE])
                }
              >
                {directives.noiseLut ? 'Clear' : 'Enable'}
              </button>
            </div>
            {directives.noiseLut && (
              <div className="noise-bars">
                {directives.noiseLut.map((val, idx) => (
                  <div
                    key={idx}
                    className="noise-bar-col"
                    title={`Bin ${idx}: ${val.toFixed(3)} (click/drag vertically)`}
                    onPointerDown={(e) => {
                      const el = e.currentTarget;
                      el.setPointerCapture(e.pointerId);
                      const rect = el.getBoundingClientRect();
                      const updateAt = (cy: number) => {
                        const t = Math.max(0, Math.min(1, 1 - (cy - rect.top) / rect.height));
                        const next = Number((t * NOISE_LUT_MAX).toFixed(4));
                        onUpdate((prev) => {
                          const lut = [...(prev.noiseLut ?? DEFAULT_NOISE)] as typeof DEFAULT_NOISE;
                          lut[idx] = next;
                          return { ...prev, noiseLut: lut };
                        });
                      };
                      updateAt(e.clientY);
                      const onMove = (ev: PointerEvent) => updateAt(ev.clientY);
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                    }}
                  >
                    <div
                      className="noise-bar-fill"
                      style={{ height: `${Math.max(4, (val / NOISE_LUT_MAX) * 100)}%` }}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Vector Splines */}
          <div className="prop-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>Vector Splines ({directives.splines.length})</label>
              <button className="btn btn-xs btn-accent-violet" onClick={addSpline}>
                <Plus size={11} /> Add Spline
              </button>
            </div>
            {directives.splines.length > 0 && (
              <ScrubbableNumber
                label="QuantAdj"
                value={directives.splineQuantAdjust ?? 0}
                min={-6}
                max={8}
                onChange={(v) => set('splineQuantAdjust', v)}
              />
            )}
            {directives.splines.map((sp) => (
              <div key={sp.id} className="spline-item">
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input
                    className="studio-input"
                    style={{ flex: 1, height: 22 }}
                    value={sp.name}
                    onChange={(e) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, name: e.target.value } : s
                        ),
                      }))
                    }
                  />
                  <input
                    type="color"
                    className="color-swatch-input"
                    value={rgbToHex(sp.colorStart)}
                    title="Start color"
                    onChange={(e) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, colorStart: hexToRgb(e.target.value) } : s
                        ),
                      }))
                    }
                  />
                  <input
                    type="color"
                    className="color-swatch-input"
                    value={rgbToHex(sp.colorEnd)}
                    title="End color"
                    onChange={(e) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, colorEnd: hexToRgb(e.target.value) } : s
                        ),
                      }))
                    }
                  />
                  <button
                    className="rule-icon-btn danger"
                    onClick={() =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.filter((s) => s.id !== sp.id),
                      }))
                    }
                    title="Delete spline"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>

                <div className="prop-grid">
                  <ScrubbableNumber
                    label="σ0"
                    integer={false}
                    step={0.5}
                    min={0.5}
                    max={30}
                    value={sp.sigmaBase}
                    onChange={(sigmaBase) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, sigmaBase, rawDct: undefined } : s
                        ),
                      }))
                    }
                  />
                  <ScrubbableNumber
                    label="σ1"
                    integer={false}
                    step={0.5}
                    min={0.5}
                    max={30}
                    value={sp.sigmaEnd}
                    onChange={(sigmaEnd) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, sigmaEnd, rawDct: undefined } : s
                        ),
                      }))
                    }
                  />
                  <ScrubbableNumber
                    label="σWave"
                    integer={false}
                    step={0.2}
                    min={0}
                    max={15}
                    value={sp.sigmaWaveAmp}
                    onChange={(sigmaWaveAmp) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, sigmaWaveAmp, rawDct: undefined } : s
                        ),
                      }))
                    }
                  />
                  <ScrubbableNumber
                    label="σFreq"
                    integer={false}
                    step={0.5}
                    min={0}
                    max={16}
                    value={sp.sigmaWaveFreq}
                    onChange={(sigmaWaveFreq) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, sigmaWaveFreq, rawDct: undefined } : s
                        ),
                      }))
                    }
                  />
                  <ScrubbableNumber
                    label="cWave"
                    step={2}
                    min={0}
                    max={128}
                    value={sp.colorWaveAmp}
                    onChange={(colorWaveAmp) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, colorWaveAmp, rawDct: undefined } : s
                        ),
                      }))
                    }
                  />
                  <ScrubbableNumber
                    label="cFreq"
                    integer={false}
                    step={0.5}
                    min={0}
                    max={16}
                    value={sp.colorWaveFreq}
                    onChange={(colorWaveFreq) =>
                      onUpdate((prev) => ({
                        ...prev,
                        splines: prev.splines.map((s) =>
                          s.id === sp.id ? { ...s, colorWaveFreq, rawDct: undefined } : s
                        ),
                      }))
                    }
                  />
                </div>

                <ToggleRow
                  label="Subtractive glow"
                  checked={Boolean(sp.subtractMode)}
                  onChange={(subtractMode) =>
                    onUpdate((prev) => ({
                      ...prev,
                      splines: prev.splines.map((s) =>
                        s.id === sp.id ? { ...s, subtractMode, rawDct: undefined } : s
                      ),
                    }))
                  }
                />
              </div>
            ))}
          </div>

          {/* NotLast + BlendMode extra layers */}
          <div className="prop-field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>Extra Layers (NotLast + BlendMode)</label>
              <button className="btn btn-xs" onClick={addLayer}>
                <Plus size={11} /> Layer
              </button>
            </div>
            {directives.extraLayers.map((layer) => (
              <div key={layer.id} className="spline-item">
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input
                    className="studio-input"
                    style={{ flex: 1, height: 22 }}
                    value={layer.name}
                    onChange={(e) =>
                      onUpdate((prev) => ({
                        ...prev,
                        extraLayers: prev.extraLayers.map((l) =>
                          l.id === layer.id ? { ...l, name: e.target.value } : l
                        ),
                      }))
                    }
                  />
                  <select
                    className="studio-select"
                    style={{ height: 22 }}
                    value={layer.blendMode}
                    onChange={(e) =>
                      onUpdate((prev) => ({
                        ...prev,
                        extraLayers: prev.extraLayers.map((l) =>
                          l.id === layer.id
                            ? { ...l, blendMode: e.target.value as StudioLayer['blendMode'] }
                            : l
                        ),
                      }))
                    }
                  >
                    <option value="kReplace">kReplace</option>
                    <option value="kAdd">kAdd</option>
                    <option value="kBlend">kBlend</option>
                    <option value="kAlphaWeightedAdd">kAlphaWeightedAdd</option>
                    <option value="kMul">kMul</option>
                  </select>
                  <button
                    className="rule-icon-btn danger"
                    onClick={() =>
                      onUpdate((prev) => ({
                        ...prev,
                        extraLayers: prev.extraLayers.filter((l) => l.id !== layer.id),
                      }))
                    }
                    title="Delete layer"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </aside>
  );
};
