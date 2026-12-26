import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { compileDocument } from '../engine/compiler';
import { evaluateDocument } from '../engine/evaluator';
import type { PresetEntry } from '../engine/types';
import { PRESETS, TIERS } from '../presets';
import { formatBytes } from './treeUtils';

interface CachedPreview {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  estBytes: number;
  nodeCount: number;
}

const previewCache = new Map<string, CachedPreview>();

function getPresetPreview(preset: PresetEntry): CachedPreview {
  const hit = previewCache.get(preset.id);
  if (hit) return hit;

  const evalRes = evaluateDocument(preset.doc, { maxDim: 80 });
  const entry: CachedPreview = {
    rgba: evalRes.canvasRgba,
    width: evalRes.canvasEvalWidth,
    height: evalRes.canvasEvalHeight,
    estBytes: evalRes.compiled.estimatedHeaderBytes + Math.round(evalRes.compiled.nodeCount * 1.6),
    nodeCount: evalRes.compiled.nodeCount,
  };
  previewCache.set(preset.id, entry);
  return entry;
}

const PresetThumb: React.FC<{ preset: PresetEntry }> = ({ preset }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const preview = useMemo(() => getPresetPreview(preset), [preset]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = preview.width;
    canvas.height = preview.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const clamped = new Uint8ClampedArray(preview.rgba.length);
    clamped.set(preview.rgba);
    const img = new ImageData(clamped, preview.width, preview.height);
    ctx.putImageData(img, 0, 0);
  }, [preview]);

  return (
    <div className="preset-thumb">
      <canvas ref={canvasRef} />
      <span className="preset-byte-badge">
        ~{formatBytes(preview.estBytes)} · {preview.nodeCount}n
      </span>
    </div>
  );
};

interface GalleryModalProps {
  onSelectPreset: (preset: PresetEntry) => void;
  onClose: () => void;
  activeTitle?: string;
}

export const GalleryModal: React.FC<GalleryModalProps> = ({
  onSelectPreset,
  onClose,
}) => {
  const [tierFilter, setTierFilter] = useState<'all' | 1 | 2 | 3 | 4>('all');
  const [query, setQuery] = useState('');

  const filteredByTier = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TIERS.filter((t) => tierFilter === 'all' || t.tier === tierFilter).map((tier) => ({
      tier,
      presets: PRESETS.filter((p) => {
        if (p.tier !== tier.tier) return false;
        if (!q) return true;
        return (
          p.title.toLowerCase().includes(q) ||
          p.subtitle.toLowerCase().includes(q) ||
          p.trickSummary.toLowerCase().includes(q) ||
          p.tags.some((tag) => tag.toLowerCase().includes(q))
        );
      }),
    })).filter((g) => g.presets.length > 0);
  }, [query, tierFilter]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>Rabbit-Hole Gallery</h2>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Start simple in Tier 1, or jump straight to zero-byte causal feedback and codec rule-benders.
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              className="studio-input"
              style={{ width: 200, height: 30 }}
              placeholder="Filter presets or tricks…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className="btn btn-icon" onClick={onClose} aria-label="Close gallery">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          <div className="tier-tabs">
            <button
              className={`tier-tab ${tierFilter === 'all' ? 'active' : ''}`}
              onClick={() => setTierFilter('all')}
            >
              All Tiers ({PRESETS.length})
            </button>
            {TIERS.map((tier) => (
              <button
                key={tier.tier}
                className={`tier-tab ${tierFilter === tier.tier ? 'active' : ''}`}
                style={
                  tierFilter === tier.tier
                    ? { borderColor: tier.accent, color: tier.accent }
                    : undefined
                }
                onClick={() => setTierFilter(tier.tier)}
              >
                Tier {tier.tier}: {tier.title}
              </button>
            ))}
          </div>

          {filteredByTier.map(({ tier, presets }) => (
            <section className="tier-section" key={tier.tier}>
              <div className="tier-header">
                <h3 style={{ color: tier.accent }}>
                  Tier {tier.tier} — {tier.title}
                </h3>
                <p>{tier.subtitle}</p>
              </div>
              <div className="preset-grid">
                {presets.map((preset) => (
                  <button
                    key={preset.id}
                    className="preset-card"
                    onClick={() => {
                      // Ensure compile warnings/stats are fresh when selected
                      compileDocument(preset.doc);
                      onSelectPreset(preset);
                      onClose();
                    }}
                  >
                    <PresetThumb preset={preset} />
                    <div className="preset-info">
                      <div className="preset-title">{preset.title}</div>
                      <div className="preset-subtitle">{preset.subtitle}</div>
                      <div className="preset-trick">{preset.trickSummary}</div>
                      <div className="preset-tags">
                        {preset.tags.map((tag) => (
                          <span key={tag} className="preset-tag">
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
