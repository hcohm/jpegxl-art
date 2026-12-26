import React, { useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  MoreHorizontal,
  Plus,
  Sparkles,
  Trash2,
  UnfoldVertical,
  Wand2,
} from 'lucide-react';
import { unrollMacroNode } from '../engine/compiler';
import { PREDICTORS, VALID_PROPERTIES } from '../engine/propertiesAndPredictors';
import type {
  CompareOp,
  EvaluationResult,
  LogicOp,
  PredictorName,
  RuleNode,
  StudioDocument,
} from '../engine/types';
import { uid } from '../engine/types';
import { MOTIF_TEMPLATES } from '../presets';
import { InlineHistogram } from './InlineHistogram';
import { ScrubbableNumber } from './ScrubbableNumber';
import { PredictorFlowGlyph, PropertyStencilGlyph } from './StencilGlyph';
import {
  cloneNodeWithFreshIds,
  estimateRepeatLoopNodes,
  hexToRgb,
  rgbToHex,
  swapBranches,
  wrapNode,
  type WrapTargetKind,
} from './treeUtils';

const COMPARE_OPS: CompareOp[] = ['>', '>=', '<', '<=', '==', '!='];
const LOGIC_OPS: LogicOp[] = ['AND', 'OR', 'XOR'];

const PROP_GROUPS = [
  { id: 'meta', label: 'Meta (Channel / Group)' },
  { id: 'coord', label: 'Coordinates' },
  { id: 'neighbor', label: 'Neighbors (Causal)' },
  { id: 'diff', label: 'Slopes & Differences' },
  { id: 'feedback', label: 'Adaptive Feedback' },
  { id: 'cross-channel', label: 'Cross-Channel (Prev*)' },
] as const;

const PropertySelect: React.FC<{
  value: string;
  onChange: (prop: string) => void;
  title?: string;
}> = ({ value, onChange, title }) => (
  <select
    className="studio-select"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    title={title ?? 'Valid jxl_from_tree condition property (NW/NE/NN/WW are predictor-only)'}
    style={{ maxWidth: 118 }}
  >
    {PROP_GROUPS.map((grp) => {
      const items = VALID_PROPERTIES.filter((p) => p.category === grp.id);
      const shown = grp.id === 'cross-channel' ? items.slice(0, 16) : items;
      return (
        <optgroup key={grp.id} label={grp.label}>
          {shown.map((p) => (
            <option key={p.index} value={p.name}>
              {p.name} — {p.label}
            </option>
          ))}
        </optgroup>
      );
    })}
  </select>
);

const PredictorSelect: React.FC<{
  value: PredictorName;
  onChange: (pred: PredictorName) => void;
}> = ({ value, onChange }) => (
  <select
    className="studio-select"
    value={value}
    onChange={(e) => onChange(e.target.value as PredictorName)}
    style={{ maxWidth: 138 }}
  >
    {PREDICTORS.map((p) => (
      <option key={p.name} value={p.name}>
        {p.name} ({p.label})
      </option>
    ))}
  </select>
);

interface RuleCardProps {
  node: RuleNode;
  doc: StudioDocument;
  evalResult: EvaluationResult;
  depth?: number;
  pinnedMaskId: string | null;
  activeTraceIds: Set<string>;
  onHoverMask: (id: string | null) => void;
  onTogglePinMask: (id: string) => void;
  onUpdateNode: (id: string, updater: (prev: RuleNode) => RuleNode) => void;
  onPromoteToFunction: (node: RuleNode) => void;
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
}

const BADGE_INFO: Record<RuleNode['kind'], { label: string; cls: string }> = {
  condition: { label: 'IF', cls: 'badge-cyan' },
  leaf: { label: 'LEAF', cls: 'badge-slate' },
  colorSwatch: { label: 'COLOR', cls: 'badge-cyan' },
  paletteMap: { label: 'PALETTE', cls: 'badge-amber' },
  channelSplit: { label: 'CHANNELS', cls: 'badge-violet' },
  rangeBand: { label: 'BAND', cls: 'badge-cyan' },
  repeatLoop: { label: 'LOOP', cls: 'badge-amber' },
  causalLoop: { label: 'CAUSAL', cls: 'badge-emerald' },
  logicGroup: { label: 'LOGIC', cls: 'badge-pink' },
  boxFrame: { label: 'FRAME', cls: 'badge-cyan' },
  functionCall: { label: 'ƒ CALL', cls: 'badge-violet' },
  slotPlaceholder: { label: 'SLOT', cls: 'badge-violet' },
};

const MACRO_KINDS = new Set<RuleNode['kind']>([
  'colorSwatch',
  'paletteMap',
  'channelSplit',
  'rangeBand',
  'repeatLoop',
  'causalLoop',
  'logicGroup',
  'boxFrame',
  'functionCall',
]);

export const RuleCard: React.FC<RuleCardProps> = ({
  node,
  doc,
  evalResult,
  depth = 0,
  pinnedMaskId,
  activeTraceIds,
  onHoverMask,
  onTogglePinMask,
  onUpdateNode,
  onPromoteToFunction,
  onScrubStart,
  onScrubEnd,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [motifOpen, setMotifOpen] = useState(false);

  const stat = evalResult.blockStats[node.id];
  const hitCount = stat?.hitCount ?? 0;
  const totalSamples = stat?.totalSamples ?? Math.max(1, evalResult.evalWidth * evalResult.evalHeight * evalResult.channels);
  const hitPct = (hitCount / Math.max(1, totalSamples)) * 100;
  const isDead = depth > 0 && stat !== undefined && hitCount === 0 && node.kind !== 'slotPlaceholder';
  const isCollapsible =
    node.kind !== 'leaf' && node.kind !== 'colorSwatch' && node.kind !== 'slotPlaceholder';
  const collapsed = 'collapsed' in node ? Boolean(node.collapsed) : false;

  const badge = BADGE_INFO[node.kind];
  const canSwap =
    node.kind === 'condition' ||
    node.kind === 'rangeBand' ||
    node.kind === 'logicGroup' ||
    node.kind === 'boxFrame' ||
    node.kind === 'repeatLoop' ||
    (node.kind === 'causalLoop' && Boolean(node.triggerBranch && node.fallbackBranch));

  const patch = (updater: (prev: RuleNode) => RuleNode) => onUpdateNode(node.id, updater);

  const renderChild = (child: RuleNode) => (
    <RuleCard
      node={child}
      doc={doc}
      evalResult={evalResult}
      depth={depth + 1}
      pinnedMaskId={pinnedMaskId}
      activeTraceIds={activeTraceIds}
      onHoverMask={onHoverMask}
      onTogglePinMask={onTogglePinMask}
      onUpdateNode={onUpdateNode}
      onPromoteToFunction={onPromoteToFunction}
      onScrubStart={onScrubStart}
      onScrubEnd={onScrubEnd}
    />
  );

  const isPinned = pinnedMaskId === node.id;
  const isTraced = activeTraceIds.has(node.id);

  const handleWrap = (kind: WrapTargetKind) => {
    setMenuOpen(false);
    patch((prev) => wrapNode(prev, kind, doc));
  };

  const handleUnroll = () => {
    setMenuOpen(false);
    patch((prev) => unrollMacroNode(prev, doc));
  };

  return (
    <div
      id={`rule-card-${node.id}`}
      className={`rule-card kind-${node.kind} ${collapsed ? 'collapsed' : ''} ${
        isPinned ? 'pinned-mask' : ''
      } ${isTraced ? 'trace-active' : ''} ${isDead ? 'dead-branch' : ''}`}
      onMouseEnter={(e) => {
        e.stopPropagation();
        onHoverMask(node.id);
      }}
      onMouseLeave={(e) => {
        e.stopPropagation();
        onHoverMask(null);
      }}
    >
      <div className="rule-card-head">
        {isCollapsible && (
          <button
            className="rule-icon-btn"
            onClick={() => patch((prev) => ({ ...prev, collapsed: !collapsed } as RuleNode))}
            title={collapsed ? 'Expand rule' : 'Collapse rule'}
          >
            {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
        )}

        <span className={`rule-badge ${badge.cls}`}>{badge.label}</span>

        {node.kind !== 'slotPlaceholder' && (
          <input
            className="rule-label-input"
            value={node.label ?? ''}
            placeholder={node.kind}
            onChange={(e) =>
              patch((prev) => ({ ...prev, label: e.target.value || undefined } as RuleNode))
            }
          />
        )}

        {isDead ? (
          <span className="rule-badge badge-dead" title="No evaluated pixels hit this branch">
            0% DEAD
          </span>
        ) : stat ? (
          <span
            style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}
            title={`${hitCount.toLocaleString()} pixel-channel hits`}
          >
            {hitPct.toFixed(hitPct < 10 ? 1 : 0)}%
          </span>
        ) : null}

        <div className="rule-actions">
          <button
            className={`rule-icon-btn ${isPinned ? 'active' : ''}`}
            onClick={() => onTogglePinMask(node.id)}
            title={isPinned ? 'Unpin active branch mask' : 'Pin active branch mask on canvas'}
          >
            <Eye size={12} />
          </button>

          {canSwap && (
            <button
              className="rule-icon-btn"
              onClick={() => patch((prev) => swapBranches(prev))}
              title="Swap branches"
            >
              <ArrowLeftRight size={12} />
            </button>
          )}

          <button
            className="rule-icon-btn"
            onClick={() => {
              setMotifOpen((v) => !v);
              setMenuOpen(false);
            }}
            title="Replace with motif template"
          >
            <Sparkles size={12} />
          </button>

          <button
            className="rule-icon-btn"
            onClick={() => {
              setMenuOpen((v) => !v);
              setMotifOpen(false);
            }}
            title="Rule actions (Wrap, Promote, Duplicate, Unroll)"
          >
            <MoreHorizontal size={13} />
          </button>

          {motifOpen && (
            <div className="rule-menu" onMouseLeave={() => setMotifOpen(false)}>
              <div className="rule-menu-section">Insert Motif Template</div>
              {MOTIF_TEMPLATES.map((motif) => (
                <button
                  key={motif.id}
                  className="rule-menu-item"
                  onClick={() => {
                    setMotifOpen(false);
                    patch(() => motif.createNode());
                  }}
                  title={motif.description}
                >
                  <Sparkles size={11} style={{ color: '#fbbf24', flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {motif.title}
                  </span>
                </button>
              ))}
            </div>
          )}

          {menuOpen && (
            <div className="rule-menu" onMouseLeave={() => setMenuOpen(false)}>
              <div className="rule-menu-section">Wrap In</div>
              {(
                [
                  ['condition', 'Condition (If/Else)'],
                  ['rangeBand', 'Range Band'],
                  ['repeatLoop', 'Repeat Loop'],
                  ['logicGroup', 'Logic Group (AND/OR/XOR)'],
                  ['boxFrame', 'Box / Diamond Frame'],
                  ...(doc.functions.length > 0 ? [['functionCall', 'Function Call']] : []),
                ] as Array<[WrapTargetKind, string]>
              ).map(([kind, label]) => (
                <button key={kind} className="rule-menu-item" onClick={() => handleWrap(kind)}>
                  <Plus size={11} />
                  {label}
                </button>
              ))}

              <div className="rule-menu-section">Transform</div>
              <button
                className="rule-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onPromoteToFunction(node);
                }}
              >
                <Wand2 size={11} style={{ color: '#a78bfa' }} />
                Promote to Function
              </button>

              <button
                className="rule-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  patch((prev) => cloneNodeWithFreshIds(prev));
                }}
              >
                <Copy size={11} />
                Duplicate (Fresh IDs)
              </button>

              {MACRO_KINDS.has(node.kind) && (
                <button className="rule-menu-item" onClick={handleUnroll}>
                  <UnfoldVertical size={11} style={{ color: '#fbbf24' }} />
                  Unroll to Raw Nodes
                </button>
              )}

              <div className="rule-menu-section">Replace With</div>
              <button
                className="rule-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  patch(() => ({
                    kind: 'colorSwatch',
                    id: uid('sw'),
                    rgb: [56, 189, 248],
                    matchActiveColorSpace: true,
                    predictor: 'Set',
                  }));
                }}
              >
                Color Swatch
              </button>
              <button
                className="rule-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  patch(() => ({
                    kind: 'leaf',
                    id: uid('lf'),
                    predictor: 'Set',
                    offset: 128,
                  }));
                }}
              >
                Leaf Predictor
              </button>
              <button
                className="rule-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  patch(() => ({
                    kind: 'paletteMap',
                    id: uid('pal'),
                    property: 'y',
                    min: 0,
                    max: 255,
                    steps: 6,
                    stops: [
                      [20, 30, 70],
                      [56, 189, 248],
                      [244, 114, 182],
                    ],
                    matchActiveColorSpace: true,
                  }));
                }}
              >
                Palette Map
              </button>
              <button
                className="rule-menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  patch(() => ({
                    kind: 'channelSplit',
                    id: uid('ch'),
                    channels: {
                      c0: { kind: 'leaf', id: uid('lf'), predictor: 'W', offset: 1 },
                      c1: { kind: 'leaf', id: uid('lf'), predictor: 'N', offset: 1 },
                      c2: { kind: 'leaf', id: uid('lf'), predictor: 'AvgW+N', offset: 0 },
                    },
                  }));
                }}
              >
                Channel Split
              </button>
            </div>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="rule-card-body">
          {node.kind === 'condition' && (
            <>
              <div className="rule-controls-row">
                <PropertyStencilGlyph property={node.property} />
                <PropertySelect
                  value={node.property}
                  onChange={(property) => patch((p) => (p.kind === 'condition' ? { ...p, property } : p))}
                />
                <select
                  className="studio-select"
                  value={node.op ?? '>'}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'condition' ? { ...p, op: e.target.value as CompareOp } : p
                    )
                  }
                >
                  {COMPARE_OPS.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
                <ScrubbableNumber
                  value={node.threshold}
                  onChange={(threshold) =>
                    patch((p) => (p.kind === 'condition' ? { ...p, threshold } : p))
                  }
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
              </div>

              <InlineHistogram
                evalResult={evalResult}
                blockId={node.id}
                mode="single"
                value={node.threshold}
                domainMin={node.property === 'x' || node.property === 'y' ? 0 : undefined}
                domainMax={
                  node.property === 'x'
                    ? doc.directives.width - 1
                    : node.property === 'y'
                      ? doc.directives.height - 1
                      : undefined
                }
                onChangeSingle={(threshold) =>
                  patch((p) => (p.kind === 'condition' ? { ...p, threshold } : p))
                }
              />

              {stat && (stat.trueCount + stat.falseCount > 0) && (
                <div>
                  <div className="coverage-bar">
                    <div
                      className="coverage-then"
                      style={{
                        width: `${(stat.trueCount / (stat.trueCount + stat.falseCount)) * 100}%`,
                      }}
                    />
                    <div
                      className="coverage-else"
                      style={{
                        width: `${(stat.falseCount / (stat.trueCount + stat.falseCount)) * 100}%`,
                      }}
                    />
                  </div>
                  <div className="coverage-legend">
                    <span style={{ color: 'var(--accent-true)' }}>
                      true {Math.round((stat.trueCount / (stat.trueCount + stat.falseCount)) * 100)}%
                    </span>
                    <span style={{ color: 'var(--accent-false)' }}>
                      false {Math.round((stat.falseCount / (stat.trueCount + stat.falseCount)) * 100)}%
                    </span>
                  </div>
                </div>
              )}

              <div className="branch-slot then">
                <div className="branch-slot-label">
                  <span>TRUE ({node.property} {node.op ?? '>'} {node.threshold})</span>
                </div>
                {renderChild(node.thenBranch)}
              </div>
              <div className="branch-slot else">
                <div className="branch-slot-label">
                  <span>FALSE</span>
                </div>
                {renderChild(node.elseBranch)}
              </div>
            </>
          )}

          {node.kind === 'leaf' && (
            <div className="rule-controls-row">
              <PredictorFlowGlyph predictor={node.predictor} />
              <PredictorSelect
                value={node.predictor}
                onChange={(predictor) => patch((p) => (p.kind === 'leaf' ? { ...p, predictor } : p))}
              />
              <ScrubbableNumber
                label="offset"
                value={node.offset}
                onChange={(offset) => patch((p) => (p.kind === 'leaf' ? { ...p, offset } : p))}
                onScrubStart={onScrubStart}
                onScrubEnd={onScrubEnd}
              />
            </div>
          )}

          {node.kind === 'colorSwatch' && (
            <div className="rule-controls-row">
              <input
                type="color"
                className="color-swatch-input"
                value={rgbToHex(node.rgb)}
                onChange={(e) =>
                  patch((p) =>
                    p.kind === 'colorSwatch' ? { ...p, rgb: hexToRgb(e.target.value) } : p
                  )
                }
              />
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-secondary)' }}>
                {rgbToHex(node.rgb).toUpperCase()}
              </span>
              <PredictorSelect
                value={node.predictor ?? 'Set'}
                onChange={(predictor) =>
                  patch((p) => (p.kind === 'colorSwatch' ? { ...p, predictor } : p))
                }
              />
              <label className="field-label" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={node.matchActiveColorSpace}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'colorSwatch'
                        ? { ...p, matchActiveColorSpace: e.target.checked }
                        : p
                    )
                  }
                />
                Match Color Space
              </label>
            </div>
          )}

          {node.kind === 'paletteMap' && (
            <>
              <div
                className="palette-bar"
                style={{
                  background: `linear-gradient(90deg, ${node.stops.map(rgbToHex).join(', ')})`,
                }}
                title="Multi-stop gradient mapped across the selected property range"
              />
              <div className="palette-stops-row">
                {node.stops.map((stop, idx) => (
                  <div key={idx} className="palette-stop-chip">
                    <input
                      type="color"
                      className="color-swatch-input"
                      value={rgbToHex(stop)}
                      onChange={(e) =>
                        patch((p) => {
                          if (p.kind !== 'paletteMap') return p;
                          const stops = [...p.stops];
                          stops[idx] = hexToRgb(e.target.value);
                          return { ...p, stops };
                        })
                      }
                    />
                    {node.stops.length > 2 && (
                      <button
                        className="rule-icon-btn danger"
                        style={{ width: 16, height: 16 }}
                        onClick={() =>
                          patch((p) => {
                            if (p.kind !== 'paletteMap') return p;
                            return { ...p, stops: p.stops.filter((_, i) => i !== idx) };
                          })
                        }
                        title="Remove stop"
                      >
                        <Trash2 size={10} />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  className="btn btn-xs"
                  onClick={() =>
                    patch((p) =>
                      p.kind === 'paletteMap'
                        ? { ...p, stops: [...p.stops, [...p.stops[p.stops.length - 1]]] }
                        : p
                    )
                  }
                >
                  <Plus size={10} />
                  Stop
                </button>
              </div>
              <div className="rule-controls-row">
                <PropertyStencilGlyph property={node.property} />
                <PropertySelect
                  value={node.property}
                  onChange={(property) => patch((p) => (p.kind === 'paletteMap' ? { ...p, property } : p))}
                />
                <ScrubbableNumber
                  label="min"
                  value={node.min}
                  onChange={(min) => patch((p) => (p.kind === 'paletteMap' ? { ...p, min } : p))}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <ScrubbableNumber
                  label="max"
                  value={node.max}
                  onChange={(max) => patch((p) => (p.kind === 'paletteMap' ? { ...p, max } : p))}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <ScrubbableNumber
                  label="steps"
                  value={node.steps}
                  min={2}
                  max={24}
                  onChange={(steps) => patch((p) => (p.kind === 'paletteMap' ? { ...p, steps } : p))}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <label className="field-label" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={node.matchActiveColorSpace}
                    onChange={(e) =>
                      patch((p) =>
                        p.kind === 'paletteMap'
                          ? { ...p, matchActiveColorSpace: e.target.checked }
                          : p
                      )
                    }
                  />
                  Match Space
                </label>
              </div>
            </>
          )}

          {node.kind === 'channelSplit' && (
            <>
              <div className="branch-slot" style={{ borderLeftColor: '#fb7185' }}>
                <div className="branch-slot-label" style={{ color: '#fb7185' }}>
                  <span>Ch 0</span>
                </div>
                {renderChild(node.channels.c0)}
              </div>
              <div className="branch-slot" style={{ borderLeftColor: '#34d399' }}>
                <div className="branch-slot-label" style={{ color: '#34d399' }}>
                  <span>Ch 1</span>
                </div>
                {renderChild(node.channels.c1)}
              </div>
              <div className="branch-slot" style={{ borderLeftColor: '#38bdf8' }}>
                <div className="branch-slot-label" style={{ color: '#38bdf8' }}>
                  <span>Ch 2</span>
                </div>
                {renderChild(node.channels.c2)}
              </div>
              {node.channels.alpha && (
                <div className="branch-slot" style={{ borderLeftColor: '#e2e8f0' }}>
                  <div className="branch-slot-label" style={{ color: '#e2e8f0' }}>
                    <span>Alpha (Ch 3)</span>
                  </div>
                  {renderChild(node.channels.alpha)}
                </div>
              )}
              {node.channels.hidden && (
                <div className="branch-slot fn">
                  <div className="branch-slot-label">
                    <span>Hidden Scratch</span>
                  </div>
                  {renderChild(node.channels.hidden)}
                </div>
              )}
              <div className="rule-controls-row">
                {!node.channels.alpha && (
                  <button
                    className="btn btn-xs"
                    onClick={() =>
                      patch((p) =>
                        p.kind === 'channelSplit'
                          ? {
                              ...p,
                              channels: {
                                ...p.channels,
                                alpha: { kind: 'leaf', id: uid('lf'), predictor: 'Set', offset: 255 },
                              },
                            }
                          : p
                      )
                    }
                  >
                    + Alpha lane
                  </button>
                )}
                {!node.channels.hidden && (
                  <button
                    className="btn btn-xs btn-accent-violet"
                    onClick={() =>
                      patch((p) =>
                        p.kind === 'channelSplit'
                          ? {
                              ...p,
                              channels: {
                                ...p.channels,
                                hidden: { kind: 'leaf', id: uid('lf'), predictor: 'W', offset: 1 },
                              },
                            }
                          : p
                      )
                    }
                  >
                    + Hidden lane
                  </button>
                )}
              </div>
            </>
          )}

          {node.kind === 'rangeBand' && (
            <>
              <div className="rule-controls-row">
                <PropertyStencilGlyph property={node.property} />
                <PropertySelect
                  value={node.property}
                  onChange={(property) => patch((p) => (p.kind === 'rangeBand' ? { ...p, property } : p))}
                />
                <ScrubbableNumber
                  label="min"
                  value={node.min}
                  onChange={(min) =>
                    patch((p) => (p.kind === 'rangeBand' ? { ...p, min: Math.min(min, p.max) } : p))
                  }
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <ScrubbableNumber
                  label="max"
                  value={node.max}
                  onChange={(max) =>
                    patch((p) => (p.kind === 'rangeBand' ? { ...p, max: Math.max(max, p.min) } : p))
                  }
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
              </div>
              <InlineHistogram
                evalResult={evalResult}
                blockId={node.id}
                mode="range"
                minVal={node.min}
                maxVal={node.max}
                domainMin={node.property === 'x' || node.property === 'y' ? 0 : undefined}
                domainMax={
                  node.property === 'x'
                    ? doc.directives.width - 1
                    : node.property === 'y'
                      ? doc.directives.height - 1
                      : undefined
                }
                onChangeRange={(min, max) =>
                  patch((p) => (p.kind === 'rangeBand' ? { ...p, min, max } : p))
                }
              />
              <div className="branch-slot then">
                <div className="branch-slot-label">
                  <span>INSIDE [{node.min}..{node.max}]</span>
                </div>
                {renderChild(node.inside)}
              </div>
              <div className="branch-slot else">
                <div className="branch-slot-label">
                  <span>OUTSIDE</span>
                </div>
                {renderChild(node.outside)}
              </div>
            </>
          )}

          {node.kind === 'repeatLoop' && (
            <>
              <div className="rule-controls-row">
                <PropertyStencilGlyph property={node.property} />
                <PropertySelect
                  value={node.property}
                  onChange={(property) => patch((p) => (p.kind === 'repeatLoop' ? { ...p, property } : p))}
                />
                <ScrubbableNumber
                  label="from"
                  value={node.start}
                  onChange={(start) => patch((p) => (p.kind === 'repeatLoop' ? { ...p, start } : p))}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <ScrubbableNumber
                  label="to"
                  value={node.end}
                  onChange={(end) => patch((p) => (p.kind === 'repeatLoop' ? { ...p, end } : p))}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <ScrubbableNumber
                  label="×"
                  value={node.count}
                  min={2}
                  max={32}
                  onChange={(count) => patch((p) => (p.kind === 'repeatLoop' ? { ...p, count } : p))}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <span className="rule-badge badge-amber">
                  ~{estimateRepeatLoopNodes(node.count, node.slots.length, node.mode)}n
                </span>
              </div>
              <div className="rule-controls-row">
                <select
                  className="studio-select"
                  value={node.distribution}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'repeatLoop'
                        ? { ...p, distribution: e.target.value as typeof node.distribution }
                        : p
                    )
                  }
                >
                  <option value="even">even</option>
                  <option value="golden">golden φ</option>
                  <option value="halving">halving ½</option>
                  <option value="easeInOut">easeInOut</option>
                </select>
                <select
                  className="studio-select"
                  value={node.mode}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'repeatLoop'
                        ? { ...p, mode: e.target.value as typeof node.mode }
                        : p
                    )
                  }
                >
                  <option value="alternating">alternating</option>
                  <option value="stepped">stepped</option>
                </select>
                {node.mode === 'stepped' && (
                  <>
                    <select
                      className="studio-select"
                      value={node.stepWave ?? 'linear'}
                      onChange={(e) =>
                        patch((p) =>
                          p.kind === 'repeatLoop'
                            ? { ...p, stepWave: e.target.value as typeof node.stepWave }
                            : p
                        )
                      }
                    >
                      <option value="linear">linear</option>
                      <option value="triangle">triangle</option>
                      <option value="sine">sine wave</option>
                    </select>
                    <ScrubbableNumber
                      label="base"
                      value={node.stepBase ?? 64}
                      onChange={(stepBase) =>
                        patch((p) => (p.kind === 'repeatLoop' ? { ...p, stepBase } : p))
                      }
                    />
                    <ScrubbableNumber
                      label="amp"
                      value={node.stepDelta ?? 64}
                      onChange={(stepDelta) =>
                        patch((p) => (p.kind === 'repeatLoop' ? { ...p, stepDelta } : p))
                      }
                    />
                  </>
                )}
              </div>
              {node.mode === 'alternating' && (
                <>
                  {node.slots.map((slot, idx) => (
                    <div key={slot.id} className="branch-slot loop">
                      <div className="branch-slot-label">
                        <span>SLOT #{idx + 1}</span>
                        {node.slots.length > 1 && (
                          <button
                            className="rule-icon-btn danger"
                            style={{ width: 16, height: 16 }}
                            onClick={() =>
                              patch((p) =>
                                p.kind === 'repeatLoop'
                                  ? { ...p, slots: p.slots.filter((_, i) => i !== idx) }
                                  : p
                              )
                            }
                          >
                            <Trash2 size={10} />
                          </button>
                        )}
                      </div>
                      {renderChild(slot)}
                    </div>
                  ))}
                  <button
                    className="btn btn-xs btn-accent-amber"
                    onClick={() =>
                      patch((p) =>
                        p.kind === 'repeatLoop'
                          ? {
                              ...p,
                              slots: [
                                ...p.slots,
                                {
                                  kind: 'colorSwatch',
                                  id: uid('sw'),
                                  rgb: [56, 189, 248],
                                  matchActiveColorSpace: true,
                                },
                              ],
                            }
                          : p
                      )
                    }
                  >
                    <Plus size={10} /> Add Loop Slot
                  </button>
                </>
              )}
            </>
          )}

          {node.kind === 'causalLoop' && (
            <>
              <div className="rule-controls-row">
                <select
                  className="studio-select"
                  value={node.variant}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'causalLoop'
                        ? { ...p, variant: e.target.value as typeof node.variant }
                        : p
                    )
                  }
                >
                  <option value="sawtooth">sawtooth</option>
                  <option value="pingPong">pingPong</option>
                  <option value="delayCounter">delayCounter</option>
                  <option value="turbulence">turbulence</option>
                </select>
                <select
                  className="studio-select"
                  value={node.direction}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'causalLoop'
                        ? { ...p, direction: e.target.value as typeof node.direction }
                        : p
                    )
                  }
                >
                  <option value="W">dir: W</option>
                  <option value="N">dir: N</option>
                  <option value="NW">dir: NW</option>
                  <option value="NE">dir: NE</option>
                </select>
                <ScrubbableNumber
                  label="step"
                  value={node.step}
                  onChange={(step) => patch((p) => (p.kind === 'causalLoop' ? { ...p, step } : p))}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <ScrubbableNumber
                  label="max"
                  value={node.maxVal}
                  onChange={(maxVal) =>
                    patch((p) => (p.kind === 'causalLoop' ? { ...p, maxVal } : p))
                  }
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
                <ScrubbableNumber
                  label="reset"
                  value={node.resetVal}
                  onChange={(resetVal) =>
                    patch((p) => (p.kind === 'causalLoop' ? { ...p, resetVal } : p))
                  }
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
                />
              </div>

              {node.variant === 'delayCounter' && (
                <div className="rule-controls-row">
                  <ScrubbableNumber
                    label="delay start"
                    value={node.startNegative ?? -40}
                    onChange={(startNegative) =>
                      patch((p) => (p.kind === 'causalLoop' ? { ...p, startNegative } : p))
                    }
                  />
                </div>
              )}

              {node.variant === 'turbulence' && (
                <div className="rule-controls-row">
                  <ScrubbableNumber
                    label="WGH >"
                    value={node.wghThreshold ?? 6}
                    onChange={(wghThreshold) =>
                      patch((p) => (p.kind === 'causalLoop' ? { ...p, wghThreshold } : p))
                    }
                  />
                  <ScrubbableNumber
                    label="excite"
                    value={node.exciteOffset ?? 2}
                    onChange={(exciteOffset) =>
                      patch((p) => (p.kind === 'causalLoop' ? { ...p, exciteOffset } : p))
                    }
                  />
                  <ScrubbableNumber
                    label="damp"
                    value={node.dampOffset ?? -1}
                    onChange={(dampOffset) =>
                      patch((p) => (p.kind === 'causalLoop' ? { ...p, dampOffset } : p))
                    }
                  />
                </div>
              )}

              {node.triggerBranch && (
                <div className="branch-slot causal">
                  <div className="branch-slot-label">
                    <span>TRIGGER BRANCH</span>
                  </div>
                  {renderChild(node.triggerBranch)}
                </div>
              )}
              {node.fallbackBranch && (
                <div className="branch-slot else">
                  <div className="branch-slot-label">
                    <span>FALLBACK</span>
                  </div>
                  {renderChild(node.fallbackBranch)}
                </div>
              )}
            </>
          )}

          {node.kind === 'logicGroup' && (
            <>
              <div className="rule-controls-row">
                <select
                  className="studio-select"
                  style={{ color: 'var(--accent-false)', fontWeight: 700 }}
                  value={node.logic}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'logicGroup' ? { ...p, logic: e.target.value as LogicOp } : p
                    )
                  }
                >
                  {LOGIC_OPS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
                <span className="field-label">A:</span>
                <PropertySelect
                  value={node.propA}
                  onChange={(propA) => patch((p) => (p.kind === 'logicGroup' ? { ...p, propA } : p))}
                />
                <select
                  className="studio-select"
                  value={node.opA ?? '>'}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'logicGroup' ? { ...p, opA: e.target.value as CompareOp } : p
                    )
                  }
                >
                  {COMPARE_OPS.map((op) => (
                    <option key={op} value={op}>{op}</option>
                  ))}
                </select>
                <ScrubbableNumber
                  value={node.thresholdA}
                  onChange={(thresholdA) =>
                    patch((p) => (p.kind === 'logicGroup' ? { ...p, thresholdA } : p))
                  }
                />
              </div>
              <div className="rule-controls-row">
                <span className="field-label" style={{ marginLeft: 56 }}>B:</span>
                <PropertySelect
                  value={node.propB}
                  onChange={(propB) => patch((p) => (p.kind === 'logicGroup' ? { ...p, propB } : p))}
                />
                <select
                  className="studio-select"
                  value={node.opB ?? '>'}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'logicGroup' ? { ...p, opB: e.target.value as CompareOp } : p
                    )
                  }
                >
                  {COMPARE_OPS.map((op) => (
                    <option key={op} value={op}>{op}</option>
                  ))}
                </select>
                <ScrubbableNumber
                  value={node.thresholdB}
                  onChange={(thresholdB) =>
                    patch((p) => (p.kind === 'logicGroup' ? { ...p, thresholdB } : p))
                  }
                />
              </div>
              <div className="branch-slot then">
                <div className="branch-slot-label"><span>PASS ({node.logic})</span></div>
                {renderChild(node.passBranch)}
              </div>
              <div className="branch-slot else">
                <div className="branch-slot-label"><span>FAIL</span></div>
                {renderChild(node.failBranch)}
              </div>
            </>
          )}

          {node.kind === 'boxFrame' && (
            <>
              <div className="rule-controls-row">
                <select
                  className="studio-select"
                  value={node.shape ?? 'rect'}
                  onChange={(e) =>
                    patch((p) =>
                      p.kind === 'boxFrame'
                        ? { ...p, shape: e.target.value as 'rect' | 'diamond' }
                        : p
                    )
                  }
                >
                  <option value="rect">Rectangle</option>
                  <option value="diamond">Diamond</option>
                </select>
                <ScrubbableNumber
                  label="x0"
                  value={node.xMin}
                  onChange={(xMin) => patch((p) => (p.kind === 'boxFrame' ? { ...p, xMin } : p))}
                />
                <ScrubbableNumber
                  label="x1"
                  value={node.xMax}
                  onChange={(xMax) => patch((p) => (p.kind === 'boxFrame' ? { ...p, xMax } : p))}
                />
                <ScrubbableNumber
                  label="y0"
                  value={node.yMin}
                  onChange={(yMin) => patch((p) => (p.kind === 'boxFrame' ? { ...p, yMin } : p))}
                />
                <ScrubbableNumber
                  label="y1"
                  value={node.yMax}
                  onChange={(yMax) => patch((p) => (p.kind === 'boxFrame' ? { ...p, yMax } : p))}
                />
              </div>
              <div className="rule-controls-row">
                <ScrubbableNumber
                  label="rings"
                  value={node.rings}
                  min={1}
                  max={8}
                  onChange={(rings) => patch((p) => (p.kind === 'boxFrame' ? { ...p, rings } : p))}
                />
                <ScrubbableNumber
                  label="step"
                  value={node.ringStep}
                  min={1}
                  max={64}
                  onChange={(ringStep) =>
                    patch((p) => (p.kind === 'boxFrame' ? { ...p, ringStep } : p))
                  }
                />
              </div>
              <div className="branch-slot then">
                <div className="branch-slot-label"><span>INSIDE</span></div>
                {renderChild(node.inside)}
              </div>
              {node.altRing && (
                <div className="branch-slot loop">
                  <div className="branch-slot-label"><span>ALT RING</span></div>
                  {renderChild(node.altRing)}
                </div>
              )}
              <div className="branch-slot else">
                <div className="branch-slot-label"><span>OUTSIDE</span></div>
                {renderChild(node.outside)}
              </div>
            </>
          )}

          {node.kind === 'functionCall' && (() => {
            const targetFn = doc.functions.find((f) => f.id === node.fnId);
            return (
              <>
                <div className="rule-controls-row">
                  <select
                    className="studio-select"
                    value={node.fnId}
                    onChange={(e) =>
                      patch((p) => (p.kind === 'functionCall' ? { ...p, fnId: e.target.value } : p))
                    }
                  >
                    {doc.functions.length === 0 && (
                      <option value="">No functions defined</option>
                    )}
                    {doc.functions.map((f) => (
                      <option key={f.id} value={f.id}>
                        ƒ {f.name}
                      </option>
                    ))}
                  </select>
                  <ScrubbableNumber
                    label="depth"
                    value={node.recursionDepth ?? 1}
                    min={1}
                    max={5}
                    onChange={(recursionDepth) =>
                      patch((p) => (p.kind === 'functionCall' ? { ...p, recursionDepth } : p))
                    }
                  />
                  <ScrubbableNumber
                    label="Δoff"
                    value={node.offsetShift ?? 0}
                    onChange={(offsetShift) =>
                      patch((p) => (p.kind === 'functionCall' ? { ...p, offsetShift } : p))
                    }
                  />
                  <ScrubbableNumber
                    label="Δthr"
                    value={node.thresholdShift ?? 0}
                    onChange={(thresholdShift) =>
                      patch((p) => (p.kind === 'functionCall' ? { ...p, thresholdShift } : p))
                    }
                  />
                </div>
                {targetFn &&
                  targetFn.slotNames.map((name, idx) => {
                    const arg = node.slotArgs[idx] ?? {
                      kind: 'leaf',
                      id: uid('lf'),
                      predictor: 'Set',
                      offset: 0,
                    };
                    return (
                      <div key={idx} className="branch-slot fn">
                        <div className="branch-slot-label">
                          <span>ARG: {name}</span>
                        </div>
                        {renderChild(arg)}
                      </div>
                    );
                  })}
                {node.recursionBase && (
                  <div className="branch-slot else">
                    <div className="branch-slot-label"><span>RECURSION BASE</span></div>
                    {renderChild(node.recursionBase)}
                  </div>
                )}
              </>
            );
          })()}

          {node.kind === 'slotPlaceholder' && (
            <div style={{ fontSize: 11.5, color: '#ddd6fe', padding: '2px 4px' }}>
              Child slot <strong>#{node.slotIndex + 1}</strong> — substituted by each caller’s argument
              (or recursion base).
            </div>
          )}
        </div>
      )}
    </div>
  );
};
