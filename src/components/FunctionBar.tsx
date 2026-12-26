import React from 'react';
import { ArrowLeft, Copy, Layers, Plus, Trash2 } from 'lucide-react';
import type { StudioFunctionDef } from '../engine/types';

interface FunctionBarProps {
  functions: StudioFunctionDef[];
  activeFnId: string | null;
  onSelectFn: (fnId: string | null) => void;
  onCreateFn: () => void;
  onUpdateFn: (fnId: string, updater: (fn: StudioFunctionDef) => StudioFunctionDef) => void;
  onDuplicateFn: (fnId: string) => void;
  onDeleteFn: (fnId: string) => void;
}

export const FunctionBar: React.FC<FunctionBarProps> = ({
  functions,
  activeFnId,
  onSelectFn,
  onCreateFn,
  onUpdateFn,
  onDuplicateFn,
  onDeleteFn,
}) => {
  const activeFn = activeFnId ? functions.find((f) => f.id === activeFnId) ?? null : null;

  return (
    <>
      <div className="function-bar" role="tablist" aria-label="Reusable Functions">
        <button
          className={`fn-pill root-pill ${activeFnId === null ? 'active' : ''}`}
          onClick={() => onSelectFn(null)}
          role="tab"
          aria-selected={activeFnId === null}
        >
          <Layers size={12} />
          Main Tree
        </button>

        {functions.map((fn) => (
          <button
            key={fn.id}
            className={`fn-pill ${activeFnId === fn.id ? 'active' : ''}`}
            onClick={() => onSelectFn(fn.id)}
            role="tab"
            aria-selected={activeFnId === fn.id}
            title={fn.description || `Edit function ${fn.name}`}
          >
            <span style={{ color: '#a78bfa', fontFamily: 'var(--font-mono)' }}>ƒ</span>
            <span>{fn.name}</span>
            <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>
              ({fn.slotNames.length})
            </span>
          </button>
        ))}

        <button
          className="btn btn-xs btn-accent-violet"
          onClick={onCreateFn}
          title="Create reusable rule function (0–3 child slots)"
        >
          <Plus size={11} />
          New Fn
        </button>
      </div>

      {activeFn && (
        <div className="fn-editor-banner">
          <button className="btn btn-xs" onClick={() => onSelectFn(null)}>
            <ArrowLeft size={11} />
            Back to Main Tree
          </button>

          <span className="field-label">
            ƒ Name:
            <input
              className="fn-name-input"
              value={activeFn.name}
              onChange={(e) =>
                onUpdateFn(activeFn.id, (fn) => ({ ...fn, name: e.target.value }))
              }
            />
          </span>

          <span className="field-label">
            Slots ({activeFn.slotNames.length}/3):
            {activeFn.slotNames.map((slotName, idx) => (
              <input
                key={idx}
                className="studio-input"
                style={{ width: 68, height: 22 }}
                value={slotName}
                onChange={(e) =>
                  onUpdateFn(activeFn.id, (fn) => {
                    const next = [...fn.slotNames];
                    next[idx] = e.target.value;
                    return { ...fn, slotNames: next };
                  })
                }
              />
            ))}
            {activeFn.slotNames.length < 3 && (
              <button
                className="btn btn-xs"
                onClick={() =>
                  onUpdateFn(activeFn.id, (fn) => ({
                    ...fn,
                    slotNames: [...fn.slotNames, `Slot${fn.slotNames.length + 1}`],
                  }))
                }
                title="Add child slot"
              >
                +
              </button>
            )}
            {activeFn.slotNames.length > 0 && (
              <button
                className="btn btn-xs"
                onClick={() =>
                  onUpdateFn(activeFn.id, (fn) => ({
                    ...fn,
                    slotNames: fn.slotNames.slice(0, -1),
                  }))
                }
                title="Remove last child slot"
              >
                −
              </button>
            )}
          </span>

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
            <button
              className="btn btn-xs"
              onClick={() => onDuplicateFn(activeFn.id)}
              title="Duplicate function"
            >
              <Copy size={11} />
              Dup
            </button>
            <button
              className="btn btn-xs btn-danger"
              onClick={() => onDeleteFn(activeFn.id)}
              title="Delete function"
            >
              <Trash2 size={11} />
              Del
            </button>
          </div>
        </div>
      )}
    </>
  );
};
