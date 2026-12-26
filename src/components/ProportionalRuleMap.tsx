import React from 'react';
import type { EvaluationResult, RuleNode } from '../engine/types';
import { collectRuleMapSegments } from './treeUtils';

interface ProportionalRuleMapProps {
  root: RuleNode;
  evalResult: EvaluationResult;
  onFocusNode: (nodeId: string) => void;
  onHoverNode: (nodeId: string | null) => void;
}

export const ProportionalRuleMap: React.FC<ProportionalRuleMapProps> = ({
  root,
  evalResult,
  onFocusNode,
  onHoverNode,
}) => {
  const segments = collectRuleMapSegments(root);
  const totalSamples = Math.max(
    1,
    evalResult.evalWidth * evalResult.evalHeight * evalResult.channels
  );

  const enriched = segments.map((seg) => {
    const stat = evalResult.blockStats[seg.id];
    const hits = stat?.hitCount ?? 0;
    const pct = (hits / (stat?.totalSamples || totalSamples)) * 100;
    return { ...seg, hits, pct };
  });

  const sumPct = enriched.reduce((acc, s) => acc + s.pct, 0) || 1;
  const deadCount = enriched.filter((s) => s.hits === 0).length;

  return (
    <div className="rule-map">
      <div className="rule-map-head">
        <span>Proportional Rule Map</span>
        <span style={{ color: deadCount > 0 ? '#fda4af' : 'var(--text-muted)' }}>
          {deadCount > 0 ? `${deadCount} dead (0%) branch` : `${enriched.length} active branches`}
        </span>
      </div>
      <div className="rule-map-bar">
        {enriched.map((seg) => {
          const isDead = seg.hits === 0;
          const weight = isDead ? 0.6 : Math.max(0.8, (seg.pct / sumPct) * 10);
          return (
            <button
              key={seg.id}
              type="button"
              className={`rule-map-seg ${isDead ? 'dead' : ''}`}
              style={{
                flexGrow: weight,
                flexBasis: 0,
                background: seg.color,
              }}
              title={`${seg.label}: ${seg.pct.toFixed(1)}% coverage (${seg.hits.toLocaleString()} hits) — click to jump`}
              onClick={() => onFocusNode(seg.id)}
              onMouseEnter={() => onHoverNode(seg.id)}
              onMouseLeave={() => onHoverNode(null)}
            >
              {isDead ? `0% ${seg.label}` : `${seg.pct >= 12 ? `${Math.round(seg.pct)}% ` : ''}${seg.label}`}
            </button>
          );
        })}
      </div>
    </div>
  );
};
