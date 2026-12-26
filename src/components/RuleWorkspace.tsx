import React, { useEffect, useState } from 'react';
import { Code2, Columns2, LayoutList, Sparkles } from 'lucide-react';
import { parseJxlTreeCode } from '../engine/parser';
import type {
  CompiledProgram,
  EvaluationResult,
  RuleNode,
  StudioDocument,
  StudioFunctionDef,
} from '../engine/types';
import { FunctionBar } from './FunctionBar';
import { ProportionalRuleMap } from './ProportionalRuleMap';
import { RuleCard } from './RuleCard';

export type WorkspaceViewMode = 'visual' | 'split' | 'code';

interface RuleWorkspaceProps {
  doc: StudioDocument;
  activeFnId: string | null;
  onSelectFn: (fnId: string | null) => void;
  onCreateFn: () => void;
  onUpdateFn: (fnId: string, updater: (fn: StudioFunctionDef) => StudioFunctionDef) => void;
  onDuplicateFn: (fnId: string) => void;
  onDeleteFn: (fnId: string) => void;
  compiled: CompiledProgram;
  evalResult: EvaluationResult;
  viewMode: WorkspaceViewMode;
  onViewModeChange: (mode: WorkspaceViewMode) => void;
  pinnedMaskId: string | null;
  activeTraceIds: Set<string>;
  onHoverMask: (id: string | null) => void;
  onTogglePinMask: (id: string) => void;
  onUpdateNode: (id: string, updater: (prev: RuleNode) => RuleNode) => void;
  onPromoteToFunction: (node: RuleNode) => void;
  onImportDocument: (doc: StudioDocument) => void;
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
}

export const RuleWorkspace: React.FC<RuleWorkspaceProps> = ({
  doc,
  activeFnId,
  onSelectFn,
  onCreateFn,
  onUpdateFn,
  onDuplicateFn,
  onDeleteFn,
  compiled,
  evalResult,
  viewMode,
  onViewModeChange,
  pinnedMaskId,
  activeTraceIds,
  onHoverMask,
  onTogglePinMask,
  onUpdateNode,
  onPromoteToFunction,
  onImportDocument,
  onScrubStart,
  onScrubEnd,
}) => {
  const [codeDraft, setCodeDraft] = useState(compiled.code);
  const [codeDirty, setCodeDirty] = useState(false);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);

  useEffect(() => {
    if (!codeDirty) {
      setCodeDraft(compiled.code);
    }
  }, [compiled.code, codeDirty]);

  const activeFn = activeFnId ? doc.functions.find((f) => f.id === activeFnId) ?? null : null;
  const activeRoot = activeFn ? activeFn.body : doc.root;

  const handleFocusNode = (nodeId: string) => {
    const el = document.getElementById(`rule-card-${nodeId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      onTogglePinMask(nodeId);
    }
  };

  const handleParseAndFold = () => {
    const res = parseJxlTreeCode(codeDraft, true);
    setParseErrors(res.errors);
    setParseWarnings(res.warnings);
    if (res.errors.length === 0) {
      onImportDocument({
        ...res.doc,
        title: doc.title,
      });
      setCodeDirty(false);
    }
  };

  const visualPane = (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      {!activeFn && (
        <ProportionalRuleMap
          root={doc.root}
          evalResult={evalResult}
          onFocusNode={handleFocusNode}
          onHoverNode={onHoverMask}
        />
      )}
      <div className="rules-scroll">
        <RuleCard
          node={activeRoot}
          doc={doc}
          evalResult={evalResult}
          depth={0}
          pinnedMaskId={pinnedMaskId}
          activeTraceIds={activeTraceIds}
          onHoverMask={onHoverMask}
          onTogglePinMask={onTogglePinMask}
          onUpdateNode={onUpdateNode}
          onPromoteToFunction={onPromoteToFunction}
          onScrubStart={onScrubStart}
          onScrubEnd={onScrubEnd}
        />
        {compiled.truncated && (
          <div className="code-warnings" style={{ borderRadius: 6, marginTop: 8 }}>
            Compiled tree reached the 2,048-node cap and was safely truncated.
          </div>
        )}
      </div>
    </div>
  );

  const codePane = (
    <div className="code-pane">
      <div className="code-toolbar">
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-secondary)' }}>
          jxl_from_tree · {compiled.ifCount} if / {compiled.leafCount} leaf
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          {codeDirty && (
            <button
              className="btn btn-xs"
              onClick={() => {
                setCodeDraft(compiled.code);
                setCodeDirty(false);
                setParseErrors([]);
                setParseWarnings([]);
              }}
            >
              Reset
            </button>
          )}
          <button
            className="btn btn-xs btn-primary"
            onClick={handleParseAndFold}
            title="Parse pasted or edited raw jxl_from_tree code and fold RGB/range patterns into Visual Rules"
          >
            <Sparkles size={11} />
            Parse &amp; Fold into Visual Rules
          </button>
        </div>
      </div>

      <textarea
        className="code-textarea"
        value={codeDraft}
        onChange={(e) => {
          setCodeDraft(e.target.value);
          setCodeDirty(true);
        }}
        spellCheck={false}
        aria-label="Compiled JXL decision tree code"
      />

      {(parseErrors.length > 0 || compiled.errors.length > 0) && (
        <div className="code-diagnostics">
          {[...compiled.errors, ...parseErrors].map((err, i) => (
            <div key={i}>• {err}</div>
          ))}
        </div>
      )}

      {(parseWarnings.length > 0 || compiled.warnings.length > 0) && (
        <div className="code-warnings">
          {[...compiled.warnings, ...parseWarnings].slice(0, 6).map((w, i) => (
            <div key={i}>⚠ {w}</div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <section className="workspace-pane">
      <div className="workspace-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 13 }}>
            Rules
          </span>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, color: 'var(--text-muted)' }}>
            depth {compiled.maxDepth}
          </span>
        </div>

        <div className="segmented" role="tablist" aria-label="Workspace view mode">
          <button
            className={viewMode === 'visual' ? 'active' : ''}
            onClick={() => onViewModeChange('visual')}
          >
            <LayoutList size={12} /> Visual Rules
          </button>
          <button
            className={viewMode === 'split' ? 'active' : ''}
            onClick={() => onViewModeChange('split')}
          >
            <Columns2 size={12} /> Split
          </button>
          <button
            className={viewMode === 'code' ? 'active' : ''}
            onClick={() => onViewModeChange('code')}
          >
            <Code2 size={12} /> JXL Code
          </button>
        </div>
      </div>

      <FunctionBar
        functions={doc.functions}
        activeFnId={activeFnId}
        onSelectFn={onSelectFn}
        onCreateFn={onCreateFn}
        onUpdateFn={onUpdateFn}
        onDuplicateFn={onDuplicateFn}
        onDeleteFn={onDeleteFn}
      />

      <div className="workspace-body">
        {viewMode === 'visual' && visualPane}
        {viewMode === 'code' && codePane}
        {viewMode === 'split' && (
          <div className="workspace-split">
            {visualPane}
            {codePane}
          </div>
        )}
      </div>
    </section>
  );
};
