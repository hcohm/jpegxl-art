import type { RuleNode, StudioDocument, StudioFunctionDef } from '../engine/types';
import { uid } from '../engine/types';

export function rgbToHex([r, g, b]: [number, number, number]): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 0,
    parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

export function cloneNodeWithFreshIds(node: RuleNode): RuleNode {
  const newId = uid(node.kind.slice(0, 2));
  switch (node.kind) {
    case 'leaf':
      return { ...node, id: newId };
    case 'colorSwatch':
      return { ...node, id: newId, rgb: [...node.rgb] };
    case 'paletteMap':
      return { ...node, id: newId, stops: node.stops.map((s) => [...s] as [number, number, number]) };
    case 'slotPlaceholder':
      return { ...node, id: newId };
    case 'condition':
      return {
        ...node,
        id: newId,
        thenBranch: cloneNodeWithFreshIds(node.thenBranch),
        elseBranch: cloneNodeWithFreshIds(node.elseBranch),
      };
    case 'channelSplit':
      return {
        ...node,
        id: newId,
        channels: {
          c0: cloneNodeWithFreshIds(node.channels.c0),
          c1: cloneNodeWithFreshIds(node.channels.c1),
          c2: cloneNodeWithFreshIds(node.channels.c2),
          alpha: node.channels.alpha ? cloneNodeWithFreshIds(node.channels.alpha) : undefined,
          hidden: node.channels.hidden ? cloneNodeWithFreshIds(node.channels.hidden) : undefined,
        },
      };
    case 'rangeBand':
      return {
        ...node,
        id: newId,
        inside: cloneNodeWithFreshIds(node.inside),
        outside: cloneNodeWithFreshIds(node.outside),
      };
    case 'repeatLoop':
      return {
        ...node,
        id: newId,
        slots: node.slots.map(cloneNodeWithFreshIds),
      };
    case 'causalLoop':
      return {
        ...node,
        id: newId,
        triggerBranch: node.triggerBranch ? cloneNodeWithFreshIds(node.triggerBranch) : undefined,
        fallbackBranch: node.fallbackBranch ? cloneNodeWithFreshIds(node.fallbackBranch) : undefined,
      };
    case 'logicGroup':
      return {
        ...node,
        id: newId,
        passBranch: cloneNodeWithFreshIds(node.passBranch),
        failBranch: cloneNodeWithFreshIds(node.failBranch),
      };
    case 'boxFrame':
      return {
        ...node,
        id: newId,
        inside: cloneNodeWithFreshIds(node.inside),
        altRing: node.altRing ? cloneNodeWithFreshIds(node.altRing) : undefined,
        outside: cloneNodeWithFreshIds(node.outside),
      };
    case 'functionCall':
      return {
        ...node,
        id: newId,
        slotArgs: node.slotArgs.map(cloneNodeWithFreshIds),
        recursionBase: node.recursionBase ? cloneNodeWithFreshIds(node.recursionBase) : undefined,
      };
  }
}

export function replaceNodeById(
  root: RuleNode,
  targetId: string,
  updater: (node: RuleNode) => RuleNode
): RuleNode {
  if (root.id === targetId) {
    return updater(root);
  }
  switch (root.kind) {
    case 'condition': {
      const thenBranch = replaceNodeById(root.thenBranch, targetId, updater);
      const elseBranch = replaceNodeById(root.elseBranch, targetId, updater);
      if (thenBranch === root.thenBranch && elseBranch === root.elseBranch) return root;
      return { ...root, thenBranch, elseBranch };
    }
    case 'channelSplit': {
      const c0 = replaceNodeById(root.channels.c0, targetId, updater);
      const c1 = replaceNodeById(root.channels.c1, targetId, updater);
      const c2 = replaceNodeById(root.channels.c2, targetId, updater);
      const alpha = root.channels.alpha
        ? replaceNodeById(root.channels.alpha, targetId, updater)
        : undefined;
      const hidden = root.channels.hidden
        ? replaceNodeById(root.channels.hidden, targetId, updater)
        : undefined;
      if (
        c0 === root.channels.c0 &&
        c1 === root.channels.c1 &&
        c2 === root.channels.c2 &&
        alpha === root.channels.alpha &&
        hidden === root.channels.hidden
      ) {
        return root;
      }
      return { ...root, channels: { c0, c1, c2, alpha, hidden } };
    }
    case 'rangeBand': {
      const inside = replaceNodeById(root.inside, targetId, updater);
      const outside = replaceNodeById(root.outside, targetId, updater);
      if (inside === root.inside && outside === root.outside) return root;
      return { ...root, inside, outside };
    }
    case 'repeatLoop': {
      let changed = false;
      const slots = root.slots.map((s) => {
        const next = replaceNodeById(s, targetId, updater);
        if (next !== s) changed = true;
        return next;
      });
      return changed ? { ...root, slots } : root;
    }
    case 'causalLoop': {
      const triggerBranch = root.triggerBranch
        ? replaceNodeById(root.triggerBranch, targetId, updater)
        : undefined;
      const fallbackBranch = root.fallbackBranch
        ? replaceNodeById(root.fallbackBranch, targetId, updater)
        : undefined;
      if (triggerBranch === root.triggerBranch && fallbackBranch === root.fallbackBranch) {
        return root;
      }
      return { ...root, triggerBranch, fallbackBranch };
    }
    case 'logicGroup': {
      const passBranch = replaceNodeById(root.passBranch, targetId, updater);
      const failBranch = replaceNodeById(root.failBranch, targetId, updater);
      if (passBranch === root.passBranch && failBranch === root.failBranch) return root;
      return { ...root, passBranch, failBranch };
    }
    case 'boxFrame': {
      const inside = replaceNodeById(root.inside, targetId, updater);
      const altRing = root.altRing ? replaceNodeById(root.altRing, targetId, updater) : undefined;
      const outside = replaceNodeById(root.outside, targetId, updater);
      if (inside === root.inside && altRing === root.altRing && outside === root.outside) {
        return root;
      }
      return { ...root, inside, altRing, outside };
    }
    case 'functionCall': {
      let changed = false;
      const slotArgs = root.slotArgs.map((s) => {
        const next = replaceNodeById(s, targetId, updater);
        if (next !== s) changed = true;
        return next;
      });
      const recursionBase = root.recursionBase
        ? replaceNodeById(root.recursionBase, targetId, updater)
        : undefined;
      if (!changed && recursionBase === root.recursionBase) return root;
      return { ...root, slotArgs, recursionBase };
    }
    default:
      return root;
  }
}

export function findNodeById(root: RuleNode, targetId: string): RuleNode | null {
  if (root.id === targetId) return root;
  switch (root.kind) {
    case 'condition':
      return findNodeById(root.thenBranch, targetId) ?? findNodeById(root.elseBranch, targetId);
    case 'channelSplit':
      return (
        findNodeById(root.channels.c0, targetId) ??
        findNodeById(root.channels.c1, targetId) ??
        findNodeById(root.channels.c2, targetId) ??
        (root.channels.alpha ? findNodeById(root.channels.alpha, targetId) : null) ??
        (root.channels.hidden ? findNodeById(root.channels.hidden, targetId) : null)
      );
    case 'rangeBand':
      return findNodeById(root.inside, targetId) ?? findNodeById(root.outside, targetId);
    case 'repeatLoop':
      for (const s of root.slots) {
        const hit = findNodeById(s, targetId);
        if (hit) return hit;
      }
      return null;
    case 'causalLoop':
      return (
        (root.triggerBranch ? findNodeById(root.triggerBranch, targetId) : null) ??
        (root.fallbackBranch ? findNodeById(root.fallbackBranch, targetId) : null)
      );
    case 'logicGroup':
      return findNodeById(root.passBranch, targetId) ?? findNodeById(root.failBranch, targetId);
    case 'boxFrame':
      return (
        findNodeById(root.inside, targetId) ??
        (root.altRing ? findNodeById(root.altRing, targetId) : null) ??
        findNodeById(root.outside, targetId)
      );
    case 'functionCall':
      for (const s of root.slotArgs) {
        const hit = findNodeById(s, targetId);
        if (hit) return hit;
      }
      return root.recursionBase ? findNodeById(root.recursionBase, targetId) : null;
    default:
      return null;
  }
}

export function updateDocumentTree(
  doc: StudioDocument,
  activeFnId: string | null,
  targetId: string,
  updater: (node: RuleNode) => RuleNode
): StudioDocument {
  if (!activeFnId) {
    const nextRoot = replaceNodeById(doc.root, targetId, updater);
    return nextRoot === doc.root ? doc : { ...doc, root: nextRoot };
  }
  const nextFunctions = doc.functions.map((fn) => {
    if (fn.id !== activeFnId) return fn;
    const nextBody = replaceNodeById(fn.body, targetId, updater);
    return nextBody === fn.body ? fn : { ...fn, body: nextBody };
  });
  return { ...doc, functions: nextFunctions };
}

export function makeLeafFallback(offset = 128): RuleNode {
  return { kind: 'leaf', id: uid('lf'), predictor: 'Set', offset };
}

export type WrapTargetKind =
  | 'condition'
  | 'rangeBand'
  | 'repeatLoop'
  | 'logicGroup'
  | 'boxFrame'
  | 'functionCall';

export function wrapNode(
  node: RuleNode,
  wrapKind: WrapTargetKind,
  doc: StudioDocument
): RuleNode {
  const w = doc.directives.width;
  const h = doc.directives.height;
  switch (wrapKind) {
    case 'condition':
      return {
        kind: 'condition',
        id: uid('cond'),
        label: 'Split Rule',
        property: 'x',
        op: '>',
        threshold: Math.floor(w / 2),
        thenBranch: node,
        elseBranch: cloneNodeWithFreshIds(node),
      };
    case 'rangeBand':
      return {
        kind: 'rangeBand',
        id: uid('band'),
        label: 'Range Band',
        property: 'x',
        min: Math.floor(w * 0.25),
        max: Math.floor(w * 0.75),
        inside: node,
        outside: { kind: 'colorSwatch', id: uid('sw'), rgb: [20, 26, 44], matchActiveColorSpace: true },
      };
    case 'repeatLoop':
      return {
        kind: 'repeatLoop',
        id: uid('rep'),
        label: 'Repeat Loop',
        property: 'x',
        start: 0,
        end: Math.max(1, w - 1),
        count: 6,
        distribution: 'even',
        mode: 'alternating',
        slots: [
          node,
          { kind: 'colorSwatch', id: uid('sw'), rgb: [30, 41, 59], matchActiveColorSpace: true },
        ],
      };
    case 'logicGroup':
      return {
        kind: 'logicGroup',
        id: uid('lg'),
        label: 'Logic Gate',
        logic: 'XOR',
        propA: 'x',
        opA: '>',
        thresholdA: Math.floor(w / 2),
        propB: 'y',
        opB: '>',
        thresholdB: Math.floor(h / 2),
        passBranch: node,
        failBranch: { kind: 'colorSwatch', id: uid('sw'), rgb: [18, 24, 38], matchActiveColorSpace: true },
      };
    case 'boxFrame':
      return {
        kind: 'boxFrame',
        id: uid('box'),
        label: 'Frame Region',
        shape: 'rect',
        xMin: Math.floor(w * 0.2),
        xMax: Math.floor(w * 0.8),
        yMin: Math.floor(h * 0.2),
        yMax: Math.floor(h * 0.8),
        rings: 1,
        ringStep: 10,
        inside: node,
        outside: { kind: 'colorSwatch', id: uid('sw'), rgb: [15, 20, 34], matchActiveColorSpace: true },
      };
    case 'functionCall': {
      const fn = doc.functions[0];
      if (!fn) {
        return node;
      }
      return {
        kind: 'functionCall',
        id: uid('call'),
        label: fn.name,
        fnId: fn.id,
        slotArgs: fn.slotNames.map((_, idx) =>
          idx === 0
            ? node
            : { kind: 'colorSwatch', id: uid('sw'), rgb: [24, 32, 52], matchActiveColorSpace: true }
        ),
        offsetShift: 0,
        thresholdShift: 0,
        recursionDepth: 1,
      };
    }
  }
}

export function swapBranches(node: RuleNode): RuleNode {
  switch (node.kind) {
    case 'condition':
      return { ...node, thenBranch: node.elseBranch, elseBranch: node.thenBranch };
    case 'rangeBand':
      return { ...node, inside: node.outside, outside: node.inside };
    case 'logicGroup':
      return { ...node, passBranch: node.failBranch, failBranch: node.passBranch };
    case 'boxFrame':
      return { ...node, inside: node.outside, outside: node.inside };
    case 'repeatLoop':
      return { ...node, slots: [...node.slots].reverse() };
    case 'causalLoop':
      return node.triggerBranch && node.fallbackBranch
        ? { ...node, triggerBranch: node.fallbackBranch, fallbackBranch: node.triggerBranch }
        : node;
    default:
      return node;
  }
}

export function createFunctionFromNode(
  node: RuleNode,
  existingCount: number
): { fn: StudioFunctionDef; callNode: RuleNode } {
  const fnId = uid('fn');
  const rawLabel = 'label' in node ? node.label : undefined;
  const fnName = rawLabel?.trim()
    ? rawLabel.trim().replace(/\s+/g, '')
    : `CustomRule${existingCount + 1}`;
  const fn: StudioFunctionDef = {
    id: fnId,
    name: fnName,
    description: `Extracted from ${node.kind}`,
    slotNames: ['Inner'],
    body: {
      kind: 'condition',
      id: uid('cond'),
      label: fnName,
      property: 'x',
      op: '>',
      threshold: 128,
      thenBranch: cloneNodeWithFreshIds(node),
      elseBranch: { kind: 'slotPlaceholder', id: uid('slot'), slotIndex: 0 },
    },
  };
  const callNode: RuleNode = {
    kind: 'functionCall',
    id: uid('call'),
    label: fnName,
    fnId,
    slotArgs: [{ kind: 'colorSwatch', id: uid('sw'), rgb: [24, 32, 52], matchActiveColorSpace: true }],
    offsetShift: 0,
    thresholdShift: 0,
    recursionDepth: 1,
  };
  return { fn, callNode };
}

export function estimateRepeatLoopNodes(count: number, slotsLen: number, mode: 'alternating' | 'stepped'): number {
  const safeCount = Math.max(2, Math.min(32, Math.round(count)));
  if (mode === 'stepped') {
    return safeCount * 2 - 1;
  }
  const perSlot = Math.max(1, slotsLen > 0 ? 1 : 1);
  return (safeCount - 1) + safeCount * perSlot;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function summarizeNodeLabel(node: RuleNode): string {
  if ('label' in node && node.label) return node.label;
  switch (node.kind) {
    case 'condition':
      return `${node.property} ${node.op ?? '>'} ${node.threshold}`;
    case 'leaf':
      return `${node.predictor}${node.offset >= 0 ? ` +${node.offset}` : ` ${node.offset}`}`;
    case 'colorSwatch':
      return rgbToHex(node.rgb);
    case 'paletteMap':
      return `Palette(${node.property}, ${node.steps})`;
    case 'channelSplit':
      return 'Channels';
    case 'rangeBand':
      return `${node.property} [${node.min}..${node.max}]`;
    case 'repeatLoop':
      return `Loop ${node.property} ×${node.count}`;
    case 'causalLoop':
      return `${node.variant}(${node.direction})`;
    case 'logicGroup':
      return node.logic;
    case 'boxFrame':
      return node.shape === 'diamond' ? 'Diamond' : 'Box';
    case 'functionCall':
      return node.recursionDepth && node.recursionDepth > 1
        ? `Call ×${node.recursionDepth}`
        : 'Call';
    case 'slotPlaceholder':
      return `Slot #${node.slotIndex + 1}`;
  }
}

export function collectRuleMapSegments(
  root: RuleNode
): Array<{ id: string; label: string; color: string }> {
  const palette = ['#38bdf8', '#fbbf24', '#34d399', '#a78bfa', '#f472b6', '#22d3ee'];
  const items: Array<{ id: string; label: string; color: string }> = [];

  switch (root.kind) {
    case 'condition':
      items.push({ id: root.thenBranch.id, label: summarizeNodeLabel(root.thenBranch), color: '#38bdf8' });
      items.push({ id: root.elseBranch.id, label: summarizeNodeLabel(root.elseBranch), color: '#f472b6' });
      break;
    case 'rangeBand':
      items.push({ id: root.inside.id, label: summarizeNodeLabel(root.inside), color: '#38bdf8' });
      items.push({ id: root.outside.id, label: summarizeNodeLabel(root.outside), color: '#f472b6' });
      break;
    case 'logicGroup':
      items.push({ id: root.passBranch.id, label: summarizeNodeLabel(root.passBranch), color: '#38bdf8' });
      items.push({ id: root.failBranch.id, label: summarizeNodeLabel(root.failBranch), color: '#f472b6' });
      break;
    case 'channelSplit':
      items.push({ id: root.channels.c0.id, label: `Ch 0: ${summarizeNodeLabel(root.channels.c0)}`, color: '#fb7185' });
      items.push({ id: root.channels.c1.id, label: `Ch 1: ${summarizeNodeLabel(root.channels.c1)}`, color: '#34d399' });
      items.push({ id: root.channels.c2.id, label: `Ch 2: ${summarizeNodeLabel(root.channels.c2)}`, color: '#38bdf8' });
      if (root.channels.alpha) {
        items.push({ id: root.channels.alpha.id, label: `A: ${summarizeNodeLabel(root.channels.alpha)}`, color: '#e2e8f0' });
      }
      if (root.channels.hidden) {
        items.push({ id: root.channels.hidden.id, label: `H: ${summarizeNodeLabel(root.channels.hidden)}`, color: '#a78bfa' });
      }
      break;
    case 'repeatLoop':
      root.slots.forEach((slot, i) => {
        items.push({ id: slot.id, label: summarizeNodeLabel(slot), color: palette[i % palette.length] });
      });
      break;
    case 'boxFrame':
      items.push({ id: root.inside.id, label: `In: ${summarizeNodeLabel(root.inside)}`, color: '#22d3ee' });
      if (root.altRing) {
        items.push({ id: root.altRing.id, label: `Ring: ${summarizeNodeLabel(root.altRing)}`, color: '#fbbf24' });
      }
      items.push({ id: root.outside.id, label: `Out: ${summarizeNodeLabel(root.outside)}`, color: '#f472b6' });
      break;
    default:
      items.push({ id: root.id, label: summarizeNodeLabel(root), color: '#38bdf8' });
  }
  return items;
}
