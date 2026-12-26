import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  Download,
  FilePlus2,
  FolderOpen,
  HelpCircle,
  Image as ImageIcon,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Redo2,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Wifi,
  Wrench,
} from 'lucide-react';
import type { CompiledProgram, EvaluationResult, WasmRenderResult } from '../engine/types';
import { RandomControl, type RandomControlSettings } from './RandomControl';
import { formatBytes } from './treeUtils';

export type StarterTemplate = 'blank' | 'split' | 'quadrants' | 'horizon';

const STARTER_OPTIONS: Array<{ id: StarterTemplate; label: string; desc: string }> = [
  { id: 'blank', label: 'Blank Canvas', desc: 'Clean single color starter' },
  { id: 'split', label: 'Split Horizon', desc: 'Horizontal sky & ground split' },
  { id: 'quadrants', label: '4-Quadrant Grid', desc: 'Nested x / y quadrant panels' },
  { id: 'horizon', label: 'Smooth Gradient', desc: 'Multi-stop vertical palette ramp' },
];

interface TopBarProps {
  title: string;
  studioMode: 'enigma' | 'classic';
  onToggleStudioMode: () => void;
  onTitleFocus: () => void;
  onTitleChange: (title: string) => void;
  onTitleBlur: () => void;
  onNewStarter: (template: StarterTemplate) => void;
  onOpenGallery: () => void;
  onOpenGuide: () => void;
  onTriggerImport: () => void;
  canUndo: boolean;
  canRedo: boolean;
  canReset: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  randomSettings: RandomControlSettings;
  lastRandomSeed: number | null;
  onRandomSettingsChange: (next: RandomControlSettings) => void;
  onRandomRoll: () => void;
  canvasFocus: boolean;
  onToggleCanvasFocus: () => void;
  tabletDrawerOpen: boolean;
  onToggleTabletDrawer: () => void;
  offlineReady: boolean;
  onShare: () => void;
  onDownloadJxl: () => void;
  onDownloadPng: () => void;
  compiled: CompiledProgram;
  evalResult: EvaluationResult;
  wasmResult: WasmRenderResult | null;
  wasmBusy: boolean;
  wasmError: string | null;
  onSwitchTo32Bit: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  title,
  studioMode,
  onToggleStudioMode,
  onTitleFocus,
  onTitleChange,
  onTitleBlur,
  onNewStarter,
  onOpenGallery,
  onOpenGuide,
  onTriggerImport,
  canUndo,
  canRedo,
  canReset,
  onUndo,
  onRedo,
  onReset,
  randomSettings,
  lastRandomSeed,
  onRandomSettingsChange,
  onRandomRoll,
  canvasFocus,
  onToggleCanvasFocus,
  tabletDrawerOpen,
  onToggleTabletDrawer,
  offlineReady,
  onShare,
  onDownloadJxl,
  onDownloadPng,
  compiled,
  evalResult,
  wasmResult,
  wasmBusy,
  wasmError,
  onSwitchTo32Bit,
}) => {
  const [newOpen, setNewOpen] = useState(false);
  const newMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!newOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNewOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [newOpen]);

  const rawRgbBytes = compiled.canvasWidth * compiled.canvasHeight * 3;
  const actualBytes = wasmResult?.byteLength ?? null;
  const ratio =
    actualBytes && actualBytes > 0 ? Math.round((rawRgbBytes / actualBytes) * 10) / 10 : null;
  const show16Overflow =
    evalResult.overflow16Count > 0 && evalResult.bufferBits === 16;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-mark">
          <div className="brand-logo">JX</div>
          <div>
            <span className="brand-title">JXL Art</span>
            <span className="brand-subtitle">Visual Rule Studio</span>
          </div>
        </div>

        <div className="popover-anchor" ref={newMenuRef}>
          <div className="split-btn-group">
            <button
              className="btn split-btn-main"
              onClick={() => onNewStarter('split')}
              title="Start new Split Horizon canvas (undoable)"
            >
              <FilePlus2 size={13} />
              New
            </button>
            <button
              className="btn split-btn-toggle"
              onClick={() => setNewOpen((v) => !v)}
              aria-expanded={newOpen}
              aria-label="Choose starter template"
              title="Choose starter template"
            >
              <ChevronDown size={12} />
            </button>
          </div>

          {newOpen && (
            <div className="studio-popover starter-popover" role="menu">
              <div className="rule-menu-section">Start New Canvas</div>
              {STARTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitem"
                  className="starter-item"
                  onClick={() => {
                    setNewOpen(false);
                    onNewStarter(opt.id);
                  }}
                >
                  <span className="starter-item-title">{opt.label}</span>
                  <span className="starter-item-desc">{opt.desc}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button className="btn btn-primary" onClick={onOpenGallery} title="Browse 4-tier Gallery">
          <LayoutGrid size={13} />
          Gallery
        </button>

        <button
          className="btn"
          onClick={onTriggerImport}
          title="Import .jxl, .tree, or .json (or drag & drop anywhere)"
        >
          <FolderOpen size={13} />
          <span className="hide-compact">Import</span>
        </button>

        <button
          className="btn btn-guide"
          onClick={onOpenGuide}
          title="How JXL Art works & Credits (?)"
          aria-label="How It Works"
        >
          <HelpCircle size={13} />
          <span className="hide-compact">How It Works</span>
        </button>

        {offlineReady && (
          <span className="topbar-offline-badge" title="Cached for offline use">
            <Wifi size={11} />
            <span className="hide-compact">Offline Ready</span>
          </span>
        )}

        <input
          className="doc-title-input"
          value={title}
          onFocus={onTitleFocus}
          onChange={(e) => onTitleChange(e.target.value)}
          onBlur={onTitleBlur}
          aria-label="Artwork title"
          spellCheck={false}
        />
      </div>

      <div className="topbar-center">
        <div
          className="budget-pill"
          title={
            wasmError
              ? `WASM compile error: ${wasmError}`
              : 'Live JPEG XL bitstream metrics from libjxl WASM'
          }
        >
          <span
            className={`budget-dot ${wasmError ? 'error' : wasmBusy ? 'compiling' : ''}`}
          />
          <span className="budget-metric">
            <span className="budget-value bytes">
              {actualBytes !== null ? formatBytes(actualBytes) : '…'}
            </span>
            <span>.jxl</span>
          </span>
          <span className="budget-sep" />
          <span className="budget-metric">
            <span className="budget-value ratio">{ratio !== null ? `${ratio}×` : '—'}</span>
            <span>vs raw</span>
          </span>
          <span className="budget-sep" />
          <span className="budget-metric">
            <span className="budget-value">{compiled.nodeCount}</span>
            <span>nodes</span>
          </span>
          {wasmResult && (
            <>
              <span className="budget-sep" />
              <span className="budget-metric">
                <span className="budget-value">{Math.round(wasmResult.compileMs)}</span>
                <span>ms</span>
              </span>
            </>
          )}
        </div>

        {show16Overflow && (
          <button
            className="overflow-chip"
            onClick={onSwitchTo32Bit}
            title="Raw integer values exceed 16-bit [-32768, 32767]. Click to switch bufferMode to 32-bit."
          >
            <AlertTriangle size={12} />
            16-bit Overflow ({evalResult.overflow16Count}) → 32-bit
          </button>
        )}
      </div>

      <div className="topbar-right">
        <button
          className="btn btn-icon"
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Cmd/Ctrl+Z)"
          aria-label="Undo"
        >
          <Undo2 size={14} />
        </button>
        <button
          className="btn btn-icon"
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y)"
          aria-label="Redo"
        >
          <Redo2 size={14} />
        </button>
        <button
          className="btn btn-sm"
          onClick={onReset}
          disabled={!canReset}
          title="Reset to last loaded preset, starter, or import (undoable)"
        >
          <RotateCcw size={12} />
          Reset
        </button>

        <RandomControl
          settings={randomSettings}
          lastSeed={lastRandomSeed}
          onSettingsChange={onRandomSettingsChange}
          onRoll={onRandomRoll}
        />

        <button
          className={`btn ${studioMode === 'enigma' ? 'btn-accent-violet' : 'btn-primary'}`}
          onClick={onToggleStudioMode}
          title={
            studioMode === 'enigma'
              ? 'Open the Hood — inspect and edit the full rule tree & codec settings'
              : 'Return to Enigma Surface — art-first Live Nerves & XY Pad'
          }
        >
          {studioMode === 'enigma' ? <Wrench size={13} /> : <Sparkles size={13} />}
          <span>{studioMode === 'enigma' ? 'Open the Hood' : 'Enigma Surface'}</span>
        </button>

        {studioMode === 'classic' && (
          <>
            <button
              className={`btn btn-icon desktop-focus-btn ${canvasFocus ? 'btn-active' : ''}`}
              onClick={onToggleCanvasFocus}
              title={canvasFocus ? 'Exit Canvas Focus' : 'Expand Canvas Focus'}
              aria-label={canvasFocus ? 'Exit Canvas Focus' : 'Expand Canvas Focus'}
            >
              {canvasFocus ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button
              className={`btn btn-sm tablet-settings-btn ${tabletDrawerOpen ? 'btn-active' : ''}`}
              onClick={onToggleTabletDrawer}
              title="Toggle Rule Benders settings drawer"
              aria-label="Settings"
            >
              <SlidersHorizontal size={12} />
              Settings
            </button>
          </>
        )}
        <button className="btn" onClick={onShare} title="Share studio or januschka zcode URL">
          <Share2 size={13} />
          <span className="hide-compact">Share</span>
        </button>
        <button
          className="btn"
          onClick={onDownloadJxl}
          disabled={!wasmResult}
          title="Download real .jxl bitstream"
        >
          <Download size={13} />
          .jxl
        </button>
        <button className="btn" onClick={onDownloadPng} title="Download decoded PNG">
          <ImageIcon size={13} />
          .png
        </button>
      </div>
    </header>
  );
};
