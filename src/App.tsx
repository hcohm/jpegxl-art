import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, LayoutList, SlidersHorizontal, Sparkles, UploadCloud } from 'lucide-react';
import type { CampfireEntry } from './components/CampfireStrip';
import { EnigmaView } from './components/EnigmaView';
import { InteractiveCanvas } from './components/InteractiveCanvas';
import type { RandomControlSettings } from './components/RandomControl';
import { RuleBendersPanel } from './components/RuleBendersPanel';
import { RuleWorkspace, type WorkspaceViewMode } from './components/RuleWorkspace';
import { TopBar, type StarterTemplate } from './components/TopBar';
import {
  cloneNodeWithFreshIds,
  createFunctionFromNode,
  updateDocumentTree,
} from './components/treeUtils';
import { compileDocument } from './engine/compiler';
import { evaluateDocument, tracePixel } from './engine/evaluator';
import { createStarterDocument, registerExportedJxl } from './engine/jxlImporter';
import { getJxlWasmClient } from './engine/jxlWasmClient';
import { discoverLiveNerves } from './engine/nerveExtractor';
import { parseJxlTreeCode } from './engine/parser';
import { generateBoundedRandomDocument } from './engine/randomizer';
import {
  decodeStudioUrl,
  decodeZcodeUrl,
  loadDocumentFromStorage,
  saveDocumentToStorage,
} from './engine/sharing';
import type {
  JxlDirectives,
  LiveNerve,
  PixelTraceResult,
  PresetEntry,
  RuleNode,
  StudioDocument,
  StudioFunctionDef,
  WasmRenderResult,
} from './engine/types';
import { uid } from './engine/types';
import { PRESETS } from './presets';

const GalleryModal = React.lazy(() =>
  import('./components/GalleryModal').then((m) => ({ default: m.GalleryModal }))
);
const ImportJxlModal = React.lazy(() =>
  import('./components/ImportJxlModal').then((m) => ({ default: m.ImportJxlModal }))
);
const ShareModal = React.lazy(() =>
  import('./components/ShareModal').then((m) => ({ default: m.ShareModal }))
);
const AboutGuideModal = React.lazy(() =>
  import('./components/AboutGuideModal').then((m) => ({ default: m.AboutGuideModal }))
);

const MAX_HISTORY = 50;
const MAX_UNSTARRED_CAMPFIRES = 24;

interface WasmSnapshot {
  result: WasmRenderResult;
  doc: StudioDocument;
}

type MobileTab = 'canvas' | 'rules' | 'settings';
type StudioMode = 'enigma' | 'classic';

function loadInitialDocument(): StudioDocument {
  if (typeof window !== 'undefined' && window.location.search) {
    const params = new URLSearchParams(window.location.search);
    const studioParam = params.get('studio');
    if (studioParam) {
      const decoded = decodeStudioUrl(studioParam);
      if (decoded) return decoded;
    }
    const zcodeParam = params.get('zcode');
    if (zcodeParam) {
      const code = decodeZcodeUrl(zcodeParam);
      if (code) {
        const parsed = parseJxlTreeCode(code, true);
        if (parsed.errors.length === 0) {
          return { ...parsed.doc, title: 'Shared JXL Tree' };
        }
      }
    }
  }
  const stored = loadDocumentFromStorage();
  if (stored) return stored;
  return structuredClone(PRESETS[0].doc);
}

function renderCampfireThumbnail(targetDoc: StudioDocument): string {
  try {
    const res = evaluateDocument(targetDoc, { maxDim: 48 });
    const canvas = document.createElement('canvas');
    canvas.width = 44;
    canvas.height = 44;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    const src = document.createElement('canvas');
    src.width = res.canvasEvalWidth;
    src.height = res.canvasEvalHeight;
    const sctx = src.getContext('2d');
    if (!sctx) return '';
    const copy = new Uint8ClampedArray(res.canvasRgba.length);
    copy.set(res.canvasRgba);
    sctx.putImageData(new ImageData(copy, res.canvasEvalWidth, res.canvasEvalHeight), 0, 0);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, 0, 0, 44, 44);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

const ModalFallback: React.FC = () => (
  <div className="modal-backdrop">
    <div className="modal-loading-pill">Loading…</div>
  </div>
);

export const App: React.FC = () => {
  const [initialDoc] = useState<StudioDocument>(() => loadInitialDocument());
  const [doc, setDoc] = useState<StudioDocument>(initialDoc);
  const [baselineDoc, setBaselineDoc] = useState<StudioDocument>(initialDoc);
  const [studioMode, setStudioMode] = useState<StudioMode>('enigma');

  const docRef = useRef<StudioDocument>(doc);
  docRef.current = doc;

  const pastRef = useRef<StudioDocument[]>([]);
  const futureRef = useRef<StudioDocument[]>([]);
  const scrubStartDocRef = useRef<StudioDocument | null>(null);
  const titleEditStartDocRef = useRef<StudioDocument | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);

  // Live Nerves state (NEVER re-sensed during drag or pointer-up!)
  const [nerveAnchorDoc, setNerveAnchorDoc] = useState<StudioDocument>(initialDoc);
  const [nerveAnchorVersion, setNerveAnchorVersion] = useState(1);
  const [nerves, setNerves] = useState<LiveNerve[]>(() => discoverLiveNerves(initialDoc, 5));
  const [nerveEditsSinceSense, setNerveEditsSinceSense] = useState(0);
  const [xyBind, setXyBind] = useState<{ xId: string | null; yId: string | null }>(() => ({
    xId: null,
    yId: null,
  }));

  // Ensure initial XY bindings point to the first two sensed nerves
  useEffect(() => {
    setXyBind((prev) => {
      const validX = nerves.some((n) => n.id === prev.xId) ? prev.xId : nerves[0]?.id ?? null;
      const validY =
        nerves.some((n) => n.id === prev.yId) && prev.yId !== validX
          ? prev.yId
          : nerves.find((n) => n.id !== validX)?.id ?? null;
      if (validX === prev.xId && validY === prev.yId) return prev;
      return { xId: validX, yId: validY };
    });
  }, [nerves]);

  // Campfire Breadcrumb Trail state
  const [campfires, setCampfires] = useState<CampfireEntry[]>(() => {
    const id = uid('cf');
    return [
      {
        id,
        title: initialDoc.title,
        doc: structuredClone(initialDoc),
        thumbnailUrl: renderCampfireThumbnail(initialDoc),
        byteLength: null,
        starred: false,
        createdAt: Date.now(),
      },
    ];
  });
  const [activeCampfireId, setActiveCampfireId] = useState<string | null>(
    () => campfires[0]?.id ?? null
  );

  const [activeFnId, setActiveFnId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('visual');
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const [canvasFocus, setCanvasFocus] = useState(false);
  const [tabletDrawerOpen, setTabletDrawerOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>('canvas');

  const [offlineReady, setOfflineReady] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(window.__JXL_OFFLINE_READY__) : false
  );

  const [importFile, setImportFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [randomSettings, setRandomSettings] = useState<RandomControlSettings>({
    amount: 0.45,
    lockStructure: false,
    lockColors: false,
    lockDirectives: false,
  });
  const [lastRandomSeed, setLastRandomSeed] = useState<number | null>(null);

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hoveredMaskId, setHoveredMaskId] = useState<string | null>(null);
  const [pinnedMaskId, setPinnedMaskId] = useState<string | null>(null);
  const [pinnedCoord, setPinnedCoord] = useState<{ x: number; y: number; channel: number } | null>(
    null
  );

  const [wasmEntry, setWasmEntry] = useState<WasmSnapshot | null>(null);
  const [wasmBusy, setWasmBusy] = useState(false);
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const wasmResult = wasmEntry?.result ?? null;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((cur) => (cur === message ? null : cur));
    }, 2200);
  }, []);

  const senseNerves = useCallback((targetDoc: StudioDocument) => {
    const sensed = discoverLiveNerves(targetDoc, 5);
    setNerveAnchorDoc(targetDoc);
    setNerveAnchorVersion((v) => v + 1);
    setNerves(sensed);
    setNerveEditsSinceSense(0);
    setXyBind({
      xId: sensed[0]?.id ?? null,
      yId: sensed[1]?.id ?? null,
    });
  }, []);

  const dropCampfire = useCallback(
    (targetDoc: StudioDocument, titleOverride?: string, byteLength: number | null = null) => {
      const id = uid('cf');
      const entry: CampfireEntry = {
        id,
        title: titleOverride ?? targetDoc.title,
        doc: structuredClone(targetDoc),
        thumbnailUrl: renderCampfireThumbnail(targetDoc),
        byteLength,
        starred: false,
        createdAt: Date.now(),
      };
      setCampfires((prev) => {
        const next = [entry, ...prev];
        // Evict oldest unstarred entries beyond MAX_UNSTARRED_CAMPFIRES; never evict starred!
        let unstarredCount = next.filter((c) => !c.starred).length;
        if (unstarredCount <= MAX_UNSTARRED_CAMPFIRES) return next;
        const kept: CampfireEntry[] = [];
        for (let i = next.length - 1; i >= 0; i--) {
          const item = next[i];
          if (!item.starred && unstarredCount > MAX_UNSTARRED_CAMPFIRES) {
            unstarredCount--;
            continue;
          }
          kept.push(item);
        }
        return kept.reverse();
      });
      setActiveCampfireId(id);
    },
    []
  );

  // Listen for offline PWA readiness broadcast from src/main.tsx
  useEffect(() => {
    const onReady = () => setOfflineReady(true);
    window.addEventListener('jxl-offline-ready', onReady);
    return () => window.removeEventListener('jxl-offline-ready', onReady);
  }, []);

  const pushHistory = useCallback((snapshot: StudioDocument) => {
    pastRef.current.push(snapshot);
    if (pastRef.current.length > MAX_HISTORY) pastRef.current.shift();
    futureRef.current = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const commitDoc = useCallback(
    (updater: (prev: StudioDocument) => StudioDocument, recordUndo = true) => {
      const prev = docRef.current;
      const next = updater(prev);
      if (next === prev) return;
      if (recordUndo) {
        pushHistory(prev);
      }
      docRef.current = next;
      setDoc(next);
    },
    [pushHistory]
  );

  const handleScrubStart = useCallback(() => {
    if (!scrubStartDocRef.current) {
      scrubStartDocRef.current = docRef.current;
    }
    setIsScrubbing(true);
  }, []);

  const handleScrubEnd = useCallback(() => {
    setIsScrubbing(false);
    const startDoc = scrubStartDocRef.current;
    scrubStartDocRef.current = null;
    if (startDoc && startDoc !== docRef.current) {
      pushHistory(startDoc);
    }
  }, [pushHistory]);

  const handleNerveScrubEnd = useCallback(() => {
    const changed = Boolean(scrubStartDocRef.current && scrubStartDocRef.current !== docRef.current);
    handleScrubEnd();
    if (changed) {
      setNerveEditsSinceSense((n) => n + 1);
    }
  }, [handleScrubEnd]);

  const handleUndo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push(docRef.current);
    docRef.current = prev;
    setDoc(prev);
    setHistoryVersion((v) => v + 1);
  }, []);

  const handleRedo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(docRef.current);
    docRef.current = next;
    setDoc(next);
    setHistoryVersion((v) => v + 1);
  }, []);

  const handleReset = useCallback(() => {
    if (docRef.current === baselineDoc) return;
    const restored = structuredClone(baselineDoc);
    commitDoc(() => restored, true);
    setBaselineDoc(restored);
    senseNerves(restored);
    setActiveFnId(null);
    setPinnedMaskId(null);
    setPinnedCoord(null);
    showToast(`Reset to "${baselineDoc.title}"`);
  }, [baselineDoc, commitDoc, senseNerves, showToast]);

  // Keyboard shortcuts: Undo / Redo (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Cmd/Ctrl+Y) + Guide (?)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setGuideOpen((open) => !open);
        return;
      }

      if (e.key === 'Escape') {
        setTabletDrawerOpen(false);
        return;
      }

      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (key === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleUndo]);

  // Full-window drag-and-drop overlay for importing .jxl / .tree / .txt / .json
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFile(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDraggingFile(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        setImportFile(file);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // Persist to localStorage gently
  useEffect(() => {
    const timer = window.setTimeout(() => saveDocumentToStorage(doc), 500);
    return () => window.clearTimeout(timer);
  }, [doc]);

  // Compile & evaluate synchronously (adaptive maxDim while scrubbing for smooth 60fps interaction)
  const compiled = useMemo(() => compileDocument(doc), [doc]);
  const evalResult = useMemo(
    () => evaluateDocument(doc, { maxDim: isScrubbing ? 128 : 256 }),
    [doc, isScrubbing]
  );

  // Latest-wins debounced libjxl WASM compile + decode, bound to exact doc snapshot
  useEffect(() => {
    let active = true;
    const renderDocSnapshot = doc;
    setWasmBusy(true);
    setWasmError(null);
    getJxlWasmClient()
      .renderDebounced(compiled.code, isScrubbing ? 320 : 140)
      .then((res) => {
        if (!active) return;
        setWasmEntry({ result: res, doc: renderDocSnapshot });
        setWasmBusy(false);
        // Backfill real .jxl byte size onto the active campfire if it was dropped without bytes
        setCampfires((prev) =>
          prev.map((c) =>
            c.id === activeCampfireId && c.byteLength === null && c.title === renderDocSnapshot.title
              ? { ...c, byteLength: res.byteLength }
              : c
          )
        );
      })
      .catch((err: unknown) => {
        if (!active) return;
        setWasmError(err instanceof Error ? err.message : String(err));
        setWasmBusy(false);
      });
    return () => {
      active = false;
    };
  }, [activeCampfireId, compiled.code, doc, isScrubbing]);

  // Trace pinned pixel
  const pinnedTrace: PixelTraceResult | null = useMemo(() => {
    if (!pinnedCoord) return null;
    return tracePixel(
      evalResult,
      pinnedCoord.x,
      pinnedCoord.y,
      pinnedCoord.channel,
      doc.directives.orientation
    );
  }, [doc.directives.orientation, evalResult, pinnedCoord]);

  const activeTraceIds = useMemo(() => {
    const ids = new Set<string>();
    if (!pinnedTrace) return ids;
    for (const step of pinnedTrace.steps) {
      ids.add(step.blockId);
      for (const s of step.sourceBlockIds) ids.add(s);
    }
    ids.add(pinnedTrace.leafBlockId);
    for (const s of pinnedTrace.leafSourceBlockIds) ids.add(s);
    return ids;
  }, [pinnedTrace]);

  const activeMaskId = pinnedMaskId ?? hoveredMaskId;

  const handleUpdateNode = useCallback(
    (id: string, updater: (prev: RuleNode) => RuleNode) => {
      commitDoc(
        (prev) => updateDocumentTree(prev, activeFnId, id, updater),
        !scrubStartDocRef.current
      );
    },
    [activeFnId, commitDoc]
  );

  const handleUpdateDirectives = useCallback(
    (updater: (prev: JxlDirectives) => JxlDirectives) => {
      commitDoc(
        (prev) => ({ ...prev, directives: updater(prev.directives) }),
        !scrubStartDocRef.current
      );
    },
    [commitDoc]
  );

  const handleApplyNerve = useCallback(
    (nerve: LiveNerve, value: number) => {
      commitDoc((prev) => nerve.apply(prev, value), !scrubStartDocRef.current);
    },
    [commitDoc]
  );

  const handleApplyXY = useCallback(
    (nerveX: LiveNerve, valueX: number, nerveY: LiveNerve, valueY: number) => {
      commitDoc(
        (prev) => nerveY.apply(nerveX.apply(prev, valueX), valueY),
        !scrubStartDocRef.current
      );
    },
    [commitDoc]
  );

  const loadDocumentAsBaseline = useCallback(
    (nextDoc: StudioDocument, message: string, shouldDropCampfire = true) => {
      commitDoc(() => nextDoc, true);
      setBaselineDoc(nextDoc);
      senseNerves(nextDoc);
      if (shouldDropCampfire) {
        dropCampfire(nextDoc, nextDoc.title, null);
      }
      setActiveFnId(null);
      setPinnedMaskId(null);
      setPinnedCoord(null);
      showToast(message);
    },
    [commitDoc, dropCampfire, senseNerves, showToast]
  );

  const handleSelectPreset = (preset: PresetEntry) => {
    loadDocumentAsBaseline(structuredClone(preset.doc), `Loaded "${preset.title}"`, true);
  };

  const handleNewStarter = (template: StarterTemplate) => {
    const starter = createStarterDocument(template);
    loadDocumentAsBaseline(starter, `Started "${starter.title}"`, true);
  };

  const handleRandomRoll = useCallback(() => {
    const res = generateBoundedRandomDocument(docRef.current, {
      amount: randomSettings.amount,
      lockStructure: randomSettings.lockStructure,
      lockColors: randomSettings.lockColors,
      lockDirectives: randomSettings.lockDirectives,
    });
    commitDoc(() => res.doc, true);
    senseNerves(res.doc);
    dropCampfire(res.doc, `${res.doc.title} #${res.seed}`, null);
    setLastRandomSeed(res.seed);
    setActiveFnId(null);
    setPinnedMaskId(null);
    setPinnedCoord(null);
    showToast(`${res.modeLabel} · ${Math.round(randomSettings.amount * 100)}% (seed #${res.seed})`);
  }, [commitDoc, dropCampfire, randomSettings, senseNerves, showToast]);

  const handleSelectCampfire = useCallback(
    (entry: CampfireEntry) => {
      const copy = structuredClone(entry.doc);
      commitDoc(() => copy, true);
      setActiveCampfireId(entry.id);
      senseNerves(copy);
      setActiveFnId(null);
      setPinnedMaskId(null);
      setPinnedCoord(null);
      showToast(`Returned to campfire "${entry.title}"`);
    },
    [commitDoc, senseNerves, showToast]
  );

  const handleCreateFn = () => {
    const newFn: StudioFunctionDef = {
      id: uid('fn'),
      name: `RuleFn${doc.functions.length + 1}`,
      description: 'Reusable nested rule module',
      slotNames: ['Inner'],
      body: {
        kind: 'condition',
        id: uid('cond'),
        label: 'Split',
        property: 'x',
        op: '>',
        threshold: Math.floor(doc.directives.width / 2),
        thenBranch: { kind: 'colorSwatch', id: uid('sw'), rgb: [56, 189, 248], matchActiveColorSpace: true },
        elseBranch: { kind: 'slotPlaceholder', id: uid('slot'), slotIndex: 0 },
      },
    };
    commitDoc((prev) => ({ ...prev, functions: [...prev.functions, newFn] }), true);
    setActiveFnId(newFn.id);
  };

  const handlePromoteToFunction = (node: RuleNode) => {
    const { fn, callNode } = createFunctionFromNode(node, doc.functions.length);
    commitDoc((prev) => {
      const withFn: StudioDocument = { ...prev, functions: [...prev.functions, fn] };
      return updateDocumentTree(withFn, activeFnId, node.id, () => callNode);
    }, true);
    showToast(`Promoted to reusable function ƒ ${fn.name}`);
  };

  const handleUpdateFn = (fnId: string, updater: (fn: StudioFunctionDef) => StudioFunctionDef) => {
    commitDoc(
      (prev) => ({
        ...prev,
        functions: prev.functions.map((f) => (f.id === fnId ? updater(f) : f)),
      }),
      true
    );
  };

  const handleDuplicateFn = (fnId: string) => {
    const src = doc.functions.find((f) => f.id === fnId);
    if (!src) return;
    const copy: StudioFunctionDef = {
      ...src,
      id: uid('fn'),
      name: `${src.name}Copy`,
      body: cloneNodeWithFreshIds(src.body),
    };
    commitDoc((prev) => ({ ...prev, functions: [...prev.functions, copy] }), true);
    setActiveFnId(copy.id);
  };

  const handleDeleteFn = (fnId: string) => {
    commitDoc((prev) => ({ ...prev, functions: prev.functions.filter((f) => f.id !== fnId) }), true);
    if (activeFnId === fnId) setActiveFnId(null);
  };

  const handleJumpToRule = (blockId: string) => {
    setStudioMode('classic');
    setMobileTab('rules');
    if (canvasFocus) setCanvasFocus(false);
    window.setTimeout(() => {
      const el = document.getElementById(`rule-card-${blockId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setPinnedMaskId(blockId);
      }
    }, 30);
  };

  const handleDownloadJxl = () => {
    if (!wasmEntry) return;
    registerExportedJxl(wasmEntry.result.jxlBytes, wasmEntry.doc);
    const copy = new Uint8Array(wasmEntry.result.jxlBytes.length);
    copy.set(wasmEntry.result.jxlBytes);
    const blob = new Blob([copy], { type: 'image/jxl' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wasmEntry.doc.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'jxl-art'}.jxl`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPng = () => {
    if (wasmResult?.pngBlobUrl) {
      const a = document.createElement('a');
      a.href = wasmResult.pngBlobUrl;
      a.download = `${(wasmEntry?.doc.title ?? doc.title).toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'jxl-art'}.png`;
      a.click();
      return;
    }
    const c = document.createElement('canvas');
    c.width = evalResult.canvasEvalWidth;
    c.height = evalResult.canvasEvalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const copy = new Uint8ClampedArray(evalResult.canvasRgba.length);
    copy.set(evalResult.canvasRgba);
    ctx.putImageData(new ImageData(copy, c.width, c.height), 0, 0);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `${doc.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'jxl-art'}.png`;
    a.click();
  };

  void historyVersion;

  return (
    <div className="studio-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept=".jxl,.tree,.txt,.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) setImportFile(file);
          e.target.value = '';
        }}
      />

      <TopBar
        title={doc.title}
        studioMode={studioMode}
        onToggleStudioMode={() =>
          setStudioMode((m) => (m === 'enigma' ? 'classic' : 'enigma'))
        }
        onTitleFocus={() => {
          titleEditStartDocRef.current = docRef.current;
        }}
        onTitleChange={(title) => commitDoc((prev) => ({ ...prev, title }), false)}
        onTitleBlur={() => {
          const startDoc = titleEditStartDocRef.current;
          titleEditStartDocRef.current = null;
          if (startDoc && startDoc.title !== docRef.current.title) {
            pushHistory(startDoc);
          }
        }}
        onNewStarter={handleNewStarter}
        onOpenGallery={() => setGalleryOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
        onTriggerImport={() => fileInputRef.current?.click()}
        canUndo={pastRef.current.length > 0}
        canRedo={futureRef.current.length > 0}
        canReset={doc !== baselineDoc}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onReset={handleReset}
        randomSettings={randomSettings}
        lastRandomSeed={lastRandomSeed}
        onRandomSettingsChange={setRandomSettings}
        onRandomRoll={handleRandomRoll}
        canvasFocus={canvasFocus}
        onToggleCanvasFocus={() => setCanvasFocus((v) => !v)}
        tabletDrawerOpen={tabletDrawerOpen}
        onToggleTabletDrawer={() => setTabletDrawerOpen((v) => !v)}
        offlineReady={offlineReady}
        onShare={() => setShareOpen(true)}
        onDownloadJxl={handleDownloadJxl}
        onDownloadPng={handleDownloadPng}
        compiled={compiled}
        evalResult={evalResult}
        wasmResult={wasmResult}
        wasmBusy={wasmBusy}
        wasmError={wasmError}
        onSwitchTo32Bit={() => {
          commitDoc((prev) => ({
            ...prev,
            directives: { ...prev.directives, bufferMode: '32bit' },
          }));
          showToast('Switched bufferMode to 32-bit');
        }}
      />

      {studioMode === 'enigma' ? (
        <EnigmaView
          doc={doc}
          anchorDoc={nerveAnchorDoc}
          anchorVersion={nerveAnchorVersion}
          compiled={compiled}
          evalResult={evalResult}
          wasmResult={wasmResult}
          isScrubbing={isScrubbing}
          nerves={nerves}
          nerveEditsSinceSense={nerveEditsSinceSense}
          xyBind={xyBind}
          campfires={campfires}
          activeCampfireId={activeCampfireId}
          onBindX={(id) =>
            setXyBind((prev) => ({
              xId: id,
              yId: prev.yId === id ? prev.xId : prev.yId,
            }))
          }
          onBindY={(id) =>
            setXyBind((prev) => ({
              xId: prev.xId === id ? prev.yId : prev.xId,
              yId: id,
            }))
          }
          onApplyNerve={handleApplyNerve}
          onApplyXY={handleApplyXY}
          onResense={() => {
            senseNerves(docRef.current);
            showToast('Re-sensed Live Nerves around current artwork');
          }}
          onRandomRoll={handleRandomRoll}
          onOpenHood={() => setStudioMode('classic')}
          onScrubStart={handleScrubStart}
          onScrubEnd={handleNerveScrubEnd}
          onDropCampfire={() => {
            dropCampfire(
              docRef.current,
              docRef.current.title,
              wasmEntry?.doc === docRef.current ? wasmEntry.result.byteLength : null
            );
            showToast('Dropped campfire snapshot');
          }}
          onSelectCampfire={handleSelectCampfire}
          onToggleStarCampfire={(id) =>
            setCampfires((prev) =>
              prev.map((c) => (c.id === id ? { ...c, starred: !c.starred } : c))
            )
          }
          onRemoveCampfire={(id) =>
            setCampfires((prev) => prev.filter((c) => c.id !== id))
          }
        />
      ) : (
        <>
          <main
            className={`studio-main ${canvasFocus ? 'canvas-focus' : ''} ${
              tabletDrawerOpen ? 'drawer-open' : ''
            } mobile-tab-${mobileTab}`}
          >
            <RuleWorkspace
              doc={doc}
              activeFnId={activeFnId}
              onSelectFn={setActiveFnId}
              onCreateFn={handleCreateFn}
              onUpdateFn={handleUpdateFn}
              onDuplicateFn={handleDuplicateFn}
              onDeleteFn={handleDeleteFn}
              compiled={compiled}
              evalResult={evalResult}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              pinnedMaskId={pinnedMaskId}
              activeTraceIds={activeTraceIds}
              onHoverMask={setHoveredMaskId}
              onTogglePinMask={(id) => setPinnedMaskId((cur) => (cur === id ? null : id))}
              onUpdateNode={handleUpdateNode}
              onPromoteToFunction={handlePromoteToFunction}
              onImportDocument={(imported) => {
                loadDocumentAsBaseline(imported, 'Parsed & folded into Visual Rules', true);
              }}
              onScrubStart={handleScrubStart}
              onScrubEnd={handleScrubEnd}
            />

            <InteractiveCanvas
              directives={doc.directives}
              compiled={compiled}
              evalResult={evalResult}
              wasmResult={wasmResult}
              isScrubbing={isScrubbing}
              activeMaskId={activeMaskId}
              pinnedTrace={pinnedTrace}
              onPinPixel={(x, y, channel = 0) => setPinnedCoord({ x, y, channel })}
              onClearPin={() => setPinnedCoord(null)}
              onJumpToRule={handleJumpToRule}
              onUpdateNode={handleUpdateNode}
              onUpdateDirectives={handleUpdateDirectives}
              onScrubStart={handleScrubStart}
              onScrubEnd={handleScrubEnd}
            />

            {tabletDrawerOpen && (
              <div
                className="tablet-drawer-backdrop"
                onClick={() => setTabletDrawerOpen(false)}
              />
            )}

            <RuleBendersPanel
              directives={doc.directives}
              onUpdate={handleUpdateDirectives}
              onScrubStart={handleScrubStart}
              onScrubEnd={handleScrubEnd}
            />
          </main>

          {/* Mobile Bottom Navigation Bar (< 768px) */}
          <nav className="mobile-bottom-nav" aria-label="Studio sections">
            <button
              type="button"
              className={mobileTab === 'canvas' ? 'active' : ''}
              onClick={() => setMobileTab('canvas')}
            >
              <Sparkles size={16} />
              <span>Canvas</span>
            </button>
            <button
              type="button"
              className={mobileTab === 'rules' ? 'active' : ''}
              onClick={() => setMobileTab('rules')}
            >
              <LayoutList size={16} />
              <span>Rules</span>
            </button>
            <button
              type="button"
              className={mobileTab === 'settings' ? 'active' : ''}
              onClick={() => setMobileTab('settings')}
            >
              <SlidersHorizontal size={16} />
              <span>Settings</span>
            </button>
            <button type="button" onClick={() => setGalleryOpen(true)}>
              <LayoutGrid size={16} />
              <span>Gallery</span>
            </button>
          </nav>
        </>
      )}

      <Suspense fallback={<ModalFallback />}>
        {galleryOpen && (
          <GalleryModal
            onSelectPreset={handleSelectPreset}
            onClose={() => setGalleryOpen(false)}
          />
        )}

        {shareOpen && (
          <ShareModal
            doc={doc}
            compiledCode={compiled.code}
            onClose={() => setShareOpen(false)}
          />
        )}

        {guideOpen && (
          <AboutGuideModal
            offlineReady={offlineReady}
            onClose={() => setGuideOpen(false)}
          />
        )}

        {importFile && (
          <ImportJxlModal
            file={importFile}
            onImport={(importedDoc, sourceLabel) => {
              loadDocumentAsBaseline(importedDoc, sourceLabel, true);
            }}
            onClose={() => setImportFile(null)}
          />
        )}
      </Suspense>

      {isDraggingFile && (
        <div className="drop-overlay">
          <UploadCloud size={44} style={{ color: 'var(--accent-true)' }} />
          <div>Drop .jxl, .tree, or .json to import</div>
          <span>Embedded rules restore losslessly; binary .jxl images fit into Visual Rules</span>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

export default App;
