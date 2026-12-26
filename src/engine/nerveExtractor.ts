import { compileDocument } from './compiler';
import { evaluateDocument } from './evaluator';
import type {
  EvaluationResult,
  LiveNerve,
  NerveCategory,
  NerveSensitivityMask,
  RuleNode,
  StudioDocument,
} from './types';

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.round(clamp(v, lo, hi));
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = clamp(r / 255, 0, 1);
  const gn = clamp(g / 255, 0, 1);
  const bn = clamp(b / 255, 0, 1);
  const mx = Math.max(rn, gn, bn);
  const mn = Math.min(rn, gn, bn);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = 0;
  if (mx === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (mx === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 1);
  const ll = clamp(l, 0, 1);
  const c = (1 - Math.abs(2 * ll - 1)) * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = ll - c / 2;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hh < 60) [rp, gp, bp] = [c, x, 0];
  else if (hh < 120) [rp, gp, bp] = [x, c, 0];
  else if (hh < 180) [rp, gp, bp] = [0, c, x];
  else if (hh < 240) [rp, gp, bp] = [0, x, c];
  else if (hh < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return [
    clampInt((rp + m) * 255, 0, 255),
    clampInt((gp + m) * 255, 0, 255),
    clampInt((bp + m) * 255, 0, 255),
  ];
}

function circularDiffDeg(curr: number, base: number): number {
  let d = ((curr - base) % 360 + 540) % 360 - 180;
  if (d === -180 && curr > base) d = 180;
  return d;
}

/** Immutable recursive node patcher spanning root, functions, and extraLayers. */
function patchNodeInTree(
  node: RuleNode,
  targetId: string,
  updater: (n: RuleNode) => RuleNode
): RuleNode {
  if (node.id === targetId) {
    return updater(node);
  }
  switch (node.kind) {
    case 'condition': {
      const nextThen = patchNodeInTree(node.thenBranch, targetId, updater);
      const nextElse = patchNodeInTree(node.elseBranch, targetId, updater);
      if (nextThen === node.thenBranch && nextElse === node.elseBranch) return node;
      return { ...node, thenBranch: nextThen, elseBranch: nextElse };
    }
    case 'channelSplit': {
      const c0 = patchNodeInTree(node.channels.c0, targetId, updater);
      const c1 = patchNodeInTree(node.channels.c1, targetId, updater);
      const c2 = patchNodeInTree(node.channels.c2, targetId, updater);
      const alpha = node.channels.alpha
        ? patchNodeInTree(node.channels.alpha, targetId, updater)
        : undefined;
      const hidden = node.channels.hidden
        ? patchNodeInTree(node.channels.hidden, targetId, updater)
        : undefined;
      if (
        c0 === node.channels.c0 &&
        c1 === node.channels.c1 &&
        c2 === node.channels.c2 &&
        alpha === node.channels.alpha &&
        hidden === node.channels.hidden
      ) {
        return node;
      }
      return { ...node, channels: { c0, c1, c2, alpha, hidden } };
    }
    case 'rangeBand': {
      const inside = patchNodeInTree(node.inside, targetId, updater);
      const outside = patchNodeInTree(node.outside, targetId, updater);
      if (inside === node.inside && outside === node.outside) return node;
      return { ...node, inside, outside };
    }
    case 'repeatLoop': {
      let changed = false;
      const slots = node.slots.map((s) => {
        const next = patchNodeInTree(s, targetId, updater);
        if (next !== s) changed = true;
        return next;
      });
      return changed ? { ...node, slots } : node;
    }
    case 'causalLoop': {
      const triggerBranch = node.triggerBranch
        ? patchNodeInTree(node.triggerBranch, targetId, updater)
        : undefined;
      const fallbackBranch = node.fallbackBranch
        ? patchNodeInTree(node.fallbackBranch, targetId, updater)
        : undefined;
      if (
        triggerBranch === node.triggerBranch &&
        fallbackBranch === node.fallbackBranch
      ) {
        return node;
      }
      return { ...node, triggerBranch, fallbackBranch };
    }
    case 'logicGroup': {
      const passBranch = patchNodeInTree(node.passBranch, targetId, updater);
      const failBranch = patchNodeInTree(node.failBranch, targetId, updater);
      if (passBranch === node.passBranch && failBranch === node.failBranch) return node;
      return { ...node, passBranch, failBranch };
    }
    case 'boxFrame': {
      const inside = patchNodeInTree(node.inside, targetId, updater);
      const altRing = node.altRing
        ? patchNodeInTree(node.altRing, targetId, updater)
        : undefined;
      const outside = patchNodeInTree(node.outside, targetId, updater);
      if (inside === node.inside && altRing === node.altRing && outside === node.outside) {
        return node;
      }
      return { ...node, inside, altRing, outside };
    }
    case 'functionCall': {
      let changed = false;
      const slotArgs = node.slotArgs.map((s) => {
        const next = patchNodeInTree(s, targetId, updater);
        if (next !== s) changed = true;
        return next;
      });
      const recursionBase = node.recursionBase
        ? patchNodeInTree(node.recursionBase, targetId, updater)
        : undefined;
      if (recursionBase !== node.recursionBase) changed = true;
      return changed ? { ...node, slotArgs, recursionBase } : node;
    }
    default:
      return node;
  }
}

function patchDocNode(
  doc: StudioDocument,
  targetId: string,
  updater: (n: RuleNode) => RuleNode
): StudioDocument {
  const nextRoot = patchNodeInTree(doc.root, targetId, updater);
  let fnsChanged = false;
  const nextFns = doc.functions.map((fn) => {
    const nextBody = patchNodeInTree(fn.body, targetId, updater);
    if (nextBody !== fn.body) {
      fnsChanged = true;
      return { ...fn, body: nextBody };
    }
    return fn;
  });
  let layersChanged = false;
  const nextLayers = doc.directives.extraLayers.map((lyr) => {
    const nextLayerRoot = patchNodeInTree(lyr.root, targetId, updater);
    if (nextLayerRoot !== lyr.root) {
      layersChanged = true;
      return { ...lyr, root: nextLayerRoot };
    }
    return lyr;
  });

  if (nextRoot === doc.root && !fnsChanged && !layersChanged) return doc;
  return {
    ...doc,
    root: nextRoot,
    functions: fnsChanged ? nextFns : doc.functions,
    directives: layersChanged
      ? { ...doc.directives, extraLayers: nextLayers }
      : doc.directives,
  };
}

function findNodeInTree(node: RuleNode, targetId: string): RuleNode | null {
  if (node.id === targetId) return node;
  switch (node.kind) {
    case 'condition':
      return (
        findNodeInTree(node.thenBranch, targetId) ??
        findNodeInTree(node.elseBranch, targetId)
      );
    case 'channelSplit':
      return (
        findNodeInTree(node.channels.c0, targetId) ??
        findNodeInTree(node.channels.c1, targetId) ??
        findNodeInTree(node.channels.c2, targetId) ??
        (node.channels.alpha ? findNodeInTree(node.channels.alpha, targetId) : null) ??
        (node.channels.hidden ? findNodeInTree(node.channels.hidden, targetId) : null)
      );
    case 'rangeBand':
      return (
        findNodeInTree(node.inside, targetId) ??
        findNodeInTree(node.outside, targetId)
      );
    case 'repeatLoop':
      for (const s of node.slots) {
        const hit = findNodeInTree(s, targetId);
        if (hit) return hit;
      }
      return null;
    case 'causalLoop':
      return (
        (node.triggerBranch ? findNodeInTree(node.triggerBranch, targetId) : null) ??
        (node.fallbackBranch ? findNodeInTree(node.fallbackBranch, targetId) : null)
      );
    case 'logicGroup':
      return (
        findNodeInTree(node.passBranch, targetId) ??
        findNodeInTree(node.failBranch, targetId)
      );
    case 'boxFrame':
      return (
        findNodeInTree(node.inside, targetId) ??
        (node.altRing ? findNodeInTree(node.altRing, targetId) : null) ??
        findNodeInTree(node.outside, targetId)
      );
    case 'functionCall':
      for (const s of node.slotArgs) {
        const hit = findNodeInTree(s, targetId);
        if (hit) return hit;
      }
      return node.recursionBase ? findNodeInTree(node.recursionBase, targetId) : null;
    default:
      return null;
  }
}

function findDocNode(doc: StudioDocument, targetId: string): RuleNode | null {
  const fromRoot = findNodeInTree(doc.root, targetId);
  if (fromRoot) return fromRoot;
  for (const fn of doc.functions) {
    const hit = findNodeInTree(fn.body, targetId);
    if (hit) return hit;
  }
  for (const lyr of doc.directives.extraLayers) {
    const hit = findNodeInTree(lyr.root, targetId);
    if (hit) return hit;
  }
  return null;
}

function mapAllColorNodes(
  node: RuleNode,
  fn: (n: RuleNode) => RuleNode
): RuleNode {
  const mapped = fn(node);
  if (mapped !== node && (node.kind === 'colorSwatch' || node.kind === 'paletteMap' || node.kind === 'leaf')) {
    return mapped;
  }
  switch (node.kind) {
    case 'condition': {
      const thenBranch = mapAllColorNodes(node.thenBranch, fn);
      const elseBranch = mapAllColorNodes(node.elseBranch, fn);
      return thenBranch === node.thenBranch && elseBranch === node.elseBranch
        ? node
        : { ...node, thenBranch, elseBranch };
    }
    case 'channelSplit': {
      const c0 = mapAllColorNodes(node.channels.c0, fn);
      const c1 = mapAllColorNodes(node.channels.c1, fn);
      const c2 = mapAllColorNodes(node.channels.c2, fn);
      const alpha = node.channels.alpha ? mapAllColorNodes(node.channels.alpha, fn) : undefined;
      const hidden = node.channels.hidden ? mapAllColorNodes(node.channels.hidden, fn) : undefined;
      return c0 === node.channels.c0 &&
        c1 === node.channels.c1 &&
        c2 === node.channels.c2 &&
        alpha === node.channels.alpha &&
        hidden === node.channels.hidden
        ? node
        : { ...node, channels: { c0, c1, c2, alpha, hidden } };
    }
    case 'rangeBand': {
      const inside = mapAllColorNodes(node.inside, fn);
      const outside = mapAllColorNodes(node.outside, fn);
      return inside === node.inside && outside === node.outside
        ? node
        : { ...node, inside, outside };
    }
    case 'repeatLoop': {
      let changed = false;
      const slots = node.slots.map((s) => {
        const next = mapAllColorNodes(s, fn);
        if (next !== s) changed = true;
        return next;
      });
      return changed ? { ...node, slots } : node;
    }
    case 'causalLoop': {
      const triggerBranch = node.triggerBranch ? mapAllColorNodes(node.triggerBranch, fn) : undefined;
      const fallbackBranch = node.fallbackBranch ? mapAllColorNodes(node.fallbackBranch, fn) : undefined;
      return triggerBranch === node.triggerBranch && fallbackBranch === node.fallbackBranch
        ? node
        : { ...node, triggerBranch, fallbackBranch };
    }
    case 'logicGroup': {
      const passBranch = mapAllColorNodes(node.passBranch, fn);
      const failBranch = mapAllColorNodes(node.failBranch, fn);
      return passBranch === node.passBranch && failBranch === node.failBranch
        ? node
        : { ...node, passBranch, failBranch };
    }
    case 'boxFrame': {
      const inside = mapAllColorNodes(node.inside, fn);
      const altRing = node.altRing ? mapAllColorNodes(node.altRing, fn) : undefined;
      const outside = mapAllColorNodes(node.outside, fn);
      return inside === node.inside && altRing === node.altRing && outside === node.outside
        ? node
        : { ...node, inside, altRing, outside };
    }
    case 'functionCall': {
      let changed = false;
      const slotArgs = node.slotArgs.map((s) => {
        const next = mapAllColorNodes(s, fn);
        if (next !== s) changed = true;
        return next;
      });
      const recursionBase = node.recursionBase ? mapAllColorNodes(node.recursionBase, fn) : undefined;
      if (recursionBase !== node.recursionBase) changed = true;
      return changed ? { ...node, slotArgs, recursionBase } : node;
    }
    default:
      return mapped;
  }
}

function mapDocColorNodes(doc: StudioDocument, fn: (n: RuleNode) => RuleNode): StudioDocument {
  const root = mapAllColorNodes(doc.root, fn);
  let fnsChanged = false;
  const functions = doc.functions.map((f) => {
    const body = mapAllColorNodes(f.body, fn);
    if (body !== f.body) {
      fnsChanged = true;
      return { ...f, body };
    }
    return f;
  });
  let layersChanged = false;
  const extraLayers = doc.directives.extraLayers.map((l) => {
    const lr = mapAllColorNodes(l.root, fn);
    if (lr !== l.root) {
      layersChanged = true;
      return { ...l, root: lr };
    }
    return l;
  });
  if (root === doc.root && !fnsChanged && !layersChanged) return doc;
  return {
    ...doc,
    root,
    functions: fnsChanged ? functions : doc.functions,
    directives: layersChanged ? { ...doc.directives, extraLayers } : doc.directives,
  };
}

interface ColorAnchorEntry {
  nodeId: string;
  stopIdx: number; // -1 for colorSwatch or Set leaf
  kind: 'swatch' | 'stop' | 'setLeaf';
  h: number;
  s: number;
  l: number;
  rawOffset: number;
}

function captureColorAnchors(doc: StudioDocument): ColorAnchorEntry[] {
  const entries: ColorAnchorEntry[] = [];
  const seen = new Set<string>();

  function visit(node: RuleNode): void {
    const key = node.id;
    if (seen.has(key)) return;
    seen.add(key);

    if (node.kind === 'colorSwatch') {
      const [h, s, l] = rgbToHsl(node.rgb[0], node.rgb[1], node.rgb[2]);
      entries.push({ nodeId: node.id, stopIdx: -1, kind: 'swatch', h, s, l, rawOffset: 0 });
    } else if (node.kind === 'paletteMap') {
      node.stops.forEach((st, idx) => {
        const [h, s, l] = rgbToHsl(st[0], st[1], st[2]);
        entries.push({ nodeId: node.id, stopIdx: idx, kind: 'stop', h, s, l, rawOffset: 0 });
      });
    } else if (node.kind === 'leaf' && node.predictor === 'Set') {
      entries.push({ nodeId: node.id, stopIdx: -1, kind: 'setLeaf', h: 0, s: 0, l: 0, rawOffset: node.offset });
    }

    switch (node.kind) {
      case 'condition':
        visit(node.thenBranch);
        visit(node.elseBranch);
        break;
      case 'channelSplit':
        visit(node.channels.c0);
        visit(node.channels.c1);
        visit(node.channels.c2);
        if (node.channels.alpha) visit(node.channels.alpha);
        if (node.channels.hidden) visit(node.channels.hidden);
        break;
      case 'rangeBand':
        visit(node.inside);
        visit(node.outside);
        break;
      case 'repeatLoop':
        node.slots.forEach(visit);
        break;
      case 'causalLoop':
        if (node.triggerBranch) visit(node.triggerBranch);
        if (node.fallbackBranch) visit(node.fallbackBranch);
        break;
      case 'logicGroup':
        visit(node.passBranch);
        visit(node.failBranch);
        break;
      case 'boxFrame':
        visit(node.inside);
        if (node.altRing) visit(node.altRing);
        visit(node.outside);
        break;
      case 'functionCall':
        node.slotArgs.forEach(visit);
        if (node.recursionBase) visit(node.recursionBase);
        break;
    }
  }

  visit(doc.root);
  for (const fn of doc.functions) visit(fn.body);
  for (const lyr of doc.directives.extraLayers) visit(lyr.root);
  return entries;
}

interface RawCandidate {
  id: string;
  targetNodeId: string;
  title: string;
  subtitle: string;
  category: NerveCategory;
  defaultValue: number;
  candMin: number;
  candMax: number;
  step: number;
  unit?: string;
  priority: number;
  apply: (doc: StudioDocument, val: number) => StudioDocument;
  read: (doc: StudioDocument) => number;
}

interface AncestorBounds {
  propBounds: Map<string, [number, number]>;
}

function narrowBounds(b: AncestorBounds, prop: string, lo: number, hi: number): AncestorBounds {
  const next = new Map(Array.from(b.propBounds.entries()).map(([k, v]) => [k, [v[0], v[1]] as [number, number]]));
  const prev = next.get(prop) ?? [-Infinity, Infinity];
  next.set(prop, [Math.max(prev[0], lo), Math.min(prev[1], hi)]);
  return { propBounds: next };
}

function propWindow(
  prop: string,
  cur: number,
  bounds: AncestorBounds,
  groupW: number,
  groupH: number,
  maxSample: number
): [number, number] | null {
  const inherited = bounds.propBounds.get(prop) ?? [-Infinity, Infinity];
  let domLo = -Infinity;
  let domHi = Infinity;

  if (prop === 'x') {
    domLo = 2;
    domHi = groupW - 3;
  } else if (prop === 'y') {
    domLo = 2;
    domHi = groupH - 3;
  } else if (prop === 'c' || prop === 'g') {
    return null;
  } else if (prop === 'N' || prop === 'W' || prop === '|N|' || prop === '|W|' || prop === 'W+N-NW') {
    domLo = Math.max(8, Math.round(maxSample * 0.04));
    domHi = Math.min(maxSample - 8, Math.round(maxSample * 0.96));
  } else if (prop === 'W-NW' || prop === 'NW-N' || prop === 'N-NE' || prop === 'N-NN' || prop === 'W-WW') {
    domLo = -48;
    domHi = 48;
  } else if (prop === 'WGH') {
    domLo = -120;
    domHi = 120;
  } else if (prop.startsWith('Prev') || prop.startsWith('PPrev')) {
    if (prop.includes('Err')) {
      domLo = -48;
      domHi = 48;
    } else {
      domLo = 8;
      domHi = Math.max(16, maxSample - 8);
    }
  } else {
    return null;
  }

  const ancLo = Number.isFinite(inherited[0]) ? inherited[0] + 2 : -Infinity;
  const ancHi = Number.isFinite(inherited[1]) ? inherited[1] - 2 : Infinity;
  const lo = Math.max(domLo, ancLo);
  const hi = Math.min(domHi, ancHi);
  if (hi - lo < 4) return null;

  // Keep window centered around current value while staying within valid range
  if (prop === 'x' || prop === 'y') {
    return [Math.round(lo), Math.round(hi)];
  }
  const halfSpan = prop === 'WGH' ? 60 : prop.includes('-') ? 32 : Math.round(Math.min(120, (hi - lo) * 0.48));
  const wLo = Math.max(lo, cur - halfSpan);
  const wHi = Math.min(hi, cur + halfSpan);
  if (wHi - wLo < 4) return [Math.round(lo), Math.round(hi)];
  return [Math.round(wLo), Math.round(wHi)];
}

function propTitle(prop: string): { title: string; category: NerveCategory } {
  if (prop === 'y') return { title: 'Horizon Split', category: 'geometry' };
  if (prop === 'x') return { title: 'Vertical Divide', category: 'geometry' };
  if (prop === 'WGH') return { title: 'Ripple Tension', category: 'feedback' };
  if (prop === 'W-NW' || prop === 'NW-N' || prop === 'N-NE' || prop === 'N-NN' || prop === 'W-WW') {
    return { title: 'Slope Trigger', category: 'feedback' };
  }
  if (prop.startsWith('Prev') || prop.startsWith('PPrev')) {
    return { title: 'Channel Echo', category: 'color' };
  }
  return { title: 'Neighbor Gate', category: 'feedback' };
}

function buildActiveBlockSet(evalRes: EvaluationResult): Set<string> {
  const active = new Set<string>();
  const flat = evalRes.compiled.flatNodes;
  const owner = evalRes.leafOwner;
  for (let i = 0; i < owner.length; i++) {
    const leaf = flat[owner[i]];
    if (!leaf) continue;
    for (const bid of leaf.sourceBlockIds) {
      active.add(bid);
    }
  }
  return active;
}

function harvestCandidates(
  anchorDoc: StudioDocument,
  baselineEval: EvaluationResult
): RawCandidate[] {
  const candidates: RawCandidate[] = [];
  const d = anchorDoc.directives;
  const groupSize = 128 << d.groupShift;
  const groupW = Math.min(d.width, groupSize);
  const groupH = Math.min(d.height, groupSize);
  const maxSample = d.bitdepth >= 24 ? 16777215 : (1 << d.bitdepth) - 1;
  const activeBlocks = buildActiveBlockSet(baselineEval);
  const totalPixels = Math.max(1, baselineEval.evalWidth * baselineEval.evalHeight * baselineEval.channels);
  const pctFor = (id: string): string => {
    const st = baselineEval.blockStats[id];
    if (!st) return '';
    const pct = Math.round((st.hitCount / totalPixels) * 100);
    return pct > 0 ? ` · ${pct}% canvas` : '';
  };

  function visit(node: RuleNode, bounds: AncestorBounds, inFn = false): void {
    // Skip dead branches outside function bodies (function body nodes execute via callSite IDs)
    if (!inFn && !activeBlocks.has(node.id) && node.kind !== 'functionCall') {
      return;
    }

    switch (node.kind) {
      case 'condition': {
        const win = propWindow(node.property, node.threshold, bounds, groupW, groupH, maxSample);
        if (win) {
          const { title, category } = propTitle(node.property);
          candidates.push({
            id: `cond_${node.id}`,
            targetNodeId: node.id,
            title,
            subtitle: `${node.property} threshold${pctFor(node.id)}`,
            category,
            defaultValue: clampInt(node.threshold, win[0], win[1]),
            candMin: win[0],
            candMax: win[1],
            step: 1,
            unit: node.property === 'x' || node.property === 'y' ? 'px' : '',
            priority: node.property === 'x' || node.property === 'y' ? 4 : 3,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'condition' ? { ...n, threshold: clampInt(val, win[0], win[1]) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'condition' ? cur.threshold : node.threshold;
            },
          });
        }
        const thenB =
          node.op === '<' || node.op === '<='
            ? narrowBounds(bounds, node.property, -Infinity, node.threshold)
            : narrowBounds(bounds, node.property, node.threshold + 1, Infinity);
        const elseB =
          node.op === '<' || node.op === '<='
            ? narrowBounds(bounds, node.property, node.threshold + 1, Infinity)
            : narrowBounds(bounds, node.property, -Infinity, node.threshold);
        visit(node.thenBranch, thenB, inFn);
        visit(node.elseBranch, elseB, inFn);
        break;
      }

      case 'leaf': {
        if (node.predictor === 'Set') {
          const lo = Math.max(0, node.offset - 110);
          const hi = Math.min(maxSample, node.offset + 110);
          if (hi - lo >= 8) {
            candidates.push({
              id: `leaf_${node.id}`,
              targetNodeId: node.id,
              title: 'Tone Level',
              subtitle: `Set value${pctFor(node.id)}`,
              category: 'color',
              defaultValue: clampInt(node.offset, lo, hi),
              candMin: lo,
              candMax: hi,
              step: 1,
              priority: 2,
              apply: (doc, val) =>
                patchDocNode(doc, node.id, (n) =>
                  n.kind === 'leaf' ? { ...n, offset: clampInt(val, lo, hi) } : n
                ),
              read: (doc) => {
                const cur = findDocNode(doc, node.id);
                return cur && cur.kind === 'leaf' ? cur.offset : node.offset;
              },
            });
          }
        } else {
          const lo = Math.max(-24, node.offset - 16);
          const hi = Math.min(24, node.offset + 16);
          candidates.push({
            id: `leaf_${node.id}`,
            targetNodeId: node.id,
            title: node.predictor === 'Weighted' ? 'Turbulence Bias' : `${node.predictor} Drift`,
            subtitle: `${node.predictor} offset${pctFor(node.id)}`,
            category: 'feedback',
            defaultValue: clampInt(node.offset, lo, hi),
            candMin: lo,
            candMax: hi,
            step: 1,
            priority: 4,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'leaf' ? { ...n, offset: clampInt(val, lo, hi) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'leaf' ? cur.offset : node.offset;
            },
          });
        }
        break;
      }

      case 'causalLoop': {
        candidates.push({
          id: `cl_step_${node.id}`,
          targetNodeId: node.id,
          title: 'Wave Step',
          subtitle: `${node.variant} ${node.direction} step`,
          category: 'feedback',
          defaultValue: clampInt(node.step, 1, 28),
          candMin: 1,
          candMax: 28,
          step: 1,
          priority: 5,
          apply: (doc, val) =>
            patchDocNode(doc, node.id, (n) =>
              n.kind === 'causalLoop' ? { ...n, step: clampInt(val, 1, 28) } : n
            ),
          read: (doc) => {
            const cur = findDocNode(doc, node.id);
            return cur && cur.kind === 'causalLoop' ? cur.step : node.step;
          },
        });
        if (node.variant === 'turbulence') {
          const wgh = node.wghThreshold ?? 2;
          candidates.push({
            id: `cl_wgh_${node.id}`,
            targetNodeId: node.id,
            title: 'Ripple Tension',
            subtitle: 'WGH error threshold',
            category: 'feedback',
            defaultValue: clampInt(wgh, -120, 120),
            candMin: -60,
            candMax: 60,
            step: 1,
            priority: 5,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'causalLoop' ? { ...n, wghThreshold: clampInt(val, -120, 120) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'causalLoop' ? (cur.wghThreshold ?? 2) : wgh;
            },
          });
          const ex = node.exciteOffset ?? 20;
          candidates.push({
            id: `cl_ex_${node.id}`,
            targetNodeId: node.id,
            title: 'Storm Drive',
            subtitle: 'Weighted excite offset',
            category: 'feedback',
            defaultValue: clampInt(ex, 1, 48),
            candMin: 1,
            candMax: 48,
            step: 1,
            priority: 4,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'causalLoop' ? { ...n, exciteOffset: clampInt(val, 1, 48) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'causalLoop' ? (cur.exciteOffset ?? 20) : ex;
            },
          });
        } else if (node.variant === 'delayCounter') {
          const sn = node.startNegative ?? -4000;
          const snLo = Math.min(-600, sn - 2500);
          const snHi = Math.max(-100, Math.min(-40, sn + 2500));
          if (snHi > snLo) {
            candidates.push({
              id: `cl_sn_${node.id}`,
              targetNodeId: node.id,
              title: 'Timer Depth',
              subtitle: 'Delay countdown floor',
              category: 'rhythm',
              defaultValue: clampInt(sn, snLo, snHi),
              candMin: snLo,
              candMax: snHi,
              step: 20,
              priority: 5,
              apply: (doc, val) =>
                patchDocNode(doc, node.id, (n) =>
                  n.kind === 'causalLoop' ? { ...n, startNegative: Math.round(val) } : n
                ),
              read: (doc) => {
                const cur = findDocNode(doc, node.id);
                return cur && cur.kind === 'causalLoop' ? (cur.startNegative ?? sn) : sn;
              },
            });
          }
        } else {
          const mLo = Math.max(24, node.maxVal - 100);
          const mHi = Math.min(maxSample, node.maxVal + 100);
          if (mHi - mLo >= 12) {
            candidates.push({
              id: `cl_max_${node.id}`,
              targetNodeId: node.id,
              title: 'Peak Ceiling',
              subtitle: 'Wave wrap threshold',
              category: 'rhythm',
              defaultValue: clampInt(node.maxVal, mLo, mHi),
              candMin: mLo,
              candMax: mHi,
              step: 1,
              priority: 4,
              apply: (doc, val) =>
                patchDocNode(doc, node.id, (n) =>
                  n.kind === 'causalLoop' ? { ...n, maxVal: clampInt(val, mLo, mHi) } : n
                ),
              read: (doc) => {
                const cur = findDocNode(doc, node.id);
                return cur && cur.kind === 'causalLoop' ? cur.maxVal : node.maxVal;
              },
            });
          }
        }
        if (node.triggerBranch) visit(node.triggerBranch, bounds, inFn);
        if (node.fallbackBranch) visit(node.fallbackBranch, bounds, inFn);
        break;
      }

      case 'repeatLoop': {
        candidates.push({
          id: `rl_cnt_${node.id}`,
          targetNodeId: node.id,
          title: 'Band Rhythm',
          subtitle: `${node.property} repeat count`,
          category: 'rhythm',
          defaultValue: clampInt(node.count, 2, 18),
          candMin: 2,
          candMax: 18,
          step: 1,
          priority: 5,
          apply: (doc, val) =>
            patchDocNode(doc, node.id, (n) =>
              n.kind === 'repeatLoop' ? { ...n, count: clampInt(val, 2, 18) } : n
            ),
          read: (doc) => {
            const cur = findDocNode(doc, node.id);
            return cur && cur.kind === 'repeatLoop' ? cur.count : node.count;
          },
        });
        if (node.mode === 'stepped') {
          const sd = node.stepDelta ?? 12;
          candidates.push({
            id: `rl_sd_${node.id}`,
            targetNodeId: node.id,
            title: 'Step Slope',
            subtitle: `${node.stepWave ?? 'linear'} step amplitude`,
            category: 'feedback',
            defaultValue: clampInt(sd, -28, 28),
            candMin: -28,
            candMax: 28,
            step: 1,
            priority: 4,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'repeatLoop' ? { ...n, stepDelta: clampInt(val, -28, 28) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'repeatLoop' ? (cur.stepDelta ?? sd) : sd;
            },
          });
        }
        node.slots.forEach((s) => visit(s, bounds, inFn));
        break;
      }

      case 'rangeBand': {
        const width = Math.max(4, node.max - node.min);
        const dimMax = node.property === 'x' ? groupW - 1 : node.property === 'y' ? groupH - 1 : maxSample;
        const cLo = Math.round(width / 2);
        const cHi = Math.max(cLo + 4, dimMax - Math.round(width / 2));
        const centerDef = Math.round((node.min + node.max) / 2);
        if (node.property === 'x' || node.property === 'y' || node.property === 'N' || node.property === 'W') {
          candidates.push({
            id: `rb_ctr_${node.id}`,
            targetNodeId: node.id,
            title: node.property === 'y' ? 'Band Horizon' : 'Band Position',
            subtitle: `${node.property} range center`,
            category: 'geometry',
            defaultValue: clampInt(centerDef, cLo, cHi),
            candMin: cLo,
            candMax: cHi,
            step: 1,
            unit: node.property === 'x' || node.property === 'y' ? 'px' : '',
            priority: 4,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) => {
                if (n.kind !== 'rangeBand') return n;
                const w = Math.max(4, n.max - n.min);
                const half = Math.round(w / 2);
                const nc = clampInt(val, half, dimMax - half);
                return { ...n, min: nc - half, max: nc - half + w };
              }),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'rangeBand'
                ? Math.round((cur.min + cur.max) / 2)
                : centerDef;
            },
          });
          candidates.push({
            id: `rb_wid_${node.id}`,
            targetNodeId: node.id,
            title: 'Band Width',
            subtitle: `${node.property} range span`,
            category: 'geometry',
            defaultValue: width,
            candMin: 6,
            candMax: Math.max(12, Math.round(dimMax * 0.85)),
            step: 1,
            unit: node.property === 'x' || node.property === 'y' ? 'px' : '',
            priority: 3,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) => {
                if (n.kind !== 'rangeBand') return n;
                const ctr = Math.round((n.min + n.max) / 2);
                const half = Math.max(3, Math.round(val / 2));
                const minV = Math.max(0, ctr - half);
                const maxV = Math.min(dimMax, ctr + half);
                return { ...n, min: Math.min(minV, maxV - 2), max: Math.max(maxV, minV + 2) };
              }),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'rangeBand' ? cur.max - cur.min : width;
            },
          });
        }
        visit(node.inside, narrowBounds(bounds, node.property, node.min, node.max), inFn);
        visit(node.outside, bounds, inFn);
        break;
      }

      case 'boxFrame': {
        const spanW = Math.max(16, node.xMax - node.xMin);
        const spanH = Math.max(16, node.yMax - node.yMin);
        const cxDef = Math.round((node.xMin + node.xMax) / 2);
        const cyDef = Math.round((node.yMin + node.yMax) / 2);

        candidates.push({
          id: `bf_rings_${node.id}`,
          targetNodeId: node.id,
          title: 'Portal Rings',
          subtitle: `${node.shape ?? 'rect'} ring count`,
          category: 'rhythm',
          defaultValue: clampInt(node.rings, 1, 7),
          candMin: 1,
          candMax: 7,
          step: 1,
          priority: 5,
          apply: (doc, val) =>
            patchDocNode(doc, node.id, (n) =>
              n.kind === 'boxFrame' ? { ...n, rings: clampInt(val, 1, 7) } : n
            ),
          read: (doc) => {
            const cur = findDocNode(doc, node.id);
            return cur && cur.kind === 'boxFrame' ? cur.rings : node.rings;
          },
        });
        candidates.push({
          id: `bf_step_${node.id}`,
          targetNodeId: node.id,
          title: 'Ring Thickness',
          subtitle: 'Concentric ring step',
          category: 'geometry',
          defaultValue: clampInt(node.ringStep, 4, 64),
          candMin: 4,
          candMax: Math.max(12, Math.min(64, Math.round(Math.min(spanW, spanH) * 0.4))),
          step: 1,
          unit: 'px',
          priority: 4,
          apply: (doc, val) =>
            patchDocNode(doc, node.id, (n) =>
              n.kind === 'boxFrame' ? { ...n, ringStep: clampInt(val, 4, 64) } : n
            ),
          read: (doc) => {
            const cur = findDocNode(doc, node.id);
            return cur && cur.kind === 'boxFrame' ? cur.ringStep : node.ringStep;
          },
        });
        if (groupW - spanW >= 16) {
          const halfX = Math.round(spanW / 2);
          candidates.push({
            id: `bf_cx_${node.id}`,
            targetNodeId: node.id,
            title: 'Portal Center X',
            subtitle: 'Horizontal frame anchor',
            category: 'geometry',
            defaultValue: clampInt(cxDef, halfX, groupW - 1 - halfX),
            candMin: halfX,
            candMax: groupW - 1 - halfX,
            step: 1,
            unit: 'px',
            priority: 3,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) => {
                if (n.kind !== 'boxFrame') return n;
                const w = Math.max(16, n.xMax - n.xMin);
                const h = Math.round(w / 2);
                const nx = clampInt(val, h, groupW - 1 - h);
                return { ...n, xMin: nx - h, xMax: nx - h + w };
              }),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'boxFrame' ? Math.round((cur.xMin + cur.xMax) / 2) : cxDef;
            },
          });
        }
        if (groupH - spanH >= 16) {
          const halfY = Math.round(spanH / 2);
          candidates.push({
            id: `bf_cy_${node.id}`,
            targetNodeId: node.id,
            title: 'Portal Center Y',
            subtitle: 'Vertical frame anchor',
            category: 'geometry',
            defaultValue: clampInt(cyDef, halfY, groupH - 1 - halfY),
            candMin: halfY,
            candMax: groupH - 1 - halfY,
            step: 1,
            unit: 'px',
            priority: 3,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) => {
                if (n.kind !== 'boxFrame') return n;
                const hh = Math.max(16, n.yMax - n.yMin);
                const half = Math.round(hh / 2);
                const ny = clampInt(val, half, groupH - 1 - half);
                return { ...n, yMin: ny - half, yMax: ny - half + hh };
              }),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'boxFrame' ? Math.round((cur.yMin + cur.yMax) / 2) : cyDef;
            },
          });
        }
        visit(node.inside, bounds, inFn);
        if (node.altRing) visit(node.altRing, bounds, inFn);
        visit(node.outside, bounds, inFn);
        break;
      }

      case 'logicGroup': {
        const winA = propWindow(node.propA, node.thresholdA, bounds, groupW, groupH, maxSample);
        if (winA) {
          const { title, category } = propTitle(node.propA);
          candidates.push({
            id: `lg_a_${node.id}`,
            targetNodeId: node.id,
            title: `${node.logic} ${title}`,
            subtitle: `${node.propA} gate A`,
            category,
            defaultValue: clampInt(node.thresholdA, winA[0], winA[1]),
            candMin: winA[0],
            candMax: winA[1],
            step: 1,
            priority: 4,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'logicGroup' ? { ...n, thresholdA: clampInt(val, winA[0], winA[1]) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'logicGroup' ? cur.thresholdA : node.thresholdA;
            },
          });
        }
        const winB = propWindow(node.propB, node.thresholdB, bounds, groupW, groupH, maxSample);
        if (winB) {
          const { title, category } = propTitle(node.propB);
          candidates.push({
            id: `lg_b_${node.id}`,
            targetNodeId: node.id,
            title: `${node.logic} ${title}`,
            subtitle: `${node.propB} gate B`,
            category,
            defaultValue: clampInt(node.thresholdB, winB[0], winB[1]),
            candMin: winB[0],
            candMax: winB[1],
            step: 1,
            priority: 4,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'logicGroup' ? { ...n, thresholdB: clampInt(val, winB[0], winB[1]) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'logicGroup' ? cur.thresholdB : node.thresholdB;
            },
          });
        }
        visit(node.passBranch, bounds, inFn);
        visit(node.failBranch, bounds, inFn);
        break;
      }

      case 'functionCall': {
        candidates.push({
          id: `fc_ts_${node.id}`,
          targetNodeId: node.id,
          title: 'Fractal Shift',
          subtitle: 'Threshold recursion shift',
          category: 'geometry',
          defaultValue: clampInt(node.thresholdShift ?? 0, -80, 80),
          candMin: -80,
          candMax: 80,
          step: 2,
          priority: 5,
          apply: (doc, val) =>
            patchDocNode(doc, node.id, (n) =>
              n.kind === 'functionCall' ? { ...n, thresholdShift: clampInt(val, -80, 80) } : n
            ),
          read: (doc) => {
            const cur = findDocNode(doc, node.id);
            return cur && cur.kind === 'functionCall' ? (cur.thresholdShift ?? 0) : (node.thresholdShift ?? 0);
          },
        });
        candidates.push({
          id: `fc_os_${node.id}`,
          targetNodeId: node.id,
          title: 'Echo Offset',
          subtitle: 'Offset recursion shift',
          category: 'feedback',
          defaultValue: clampInt(node.offsetShift ?? 0, -32, 32),
          candMin: -32,
          candMax: 32,
          step: 1,
          priority: 4,
          apply: (doc, val) =>
            patchDocNode(doc, node.id, (n) =>
              n.kind === 'functionCall' ? { ...n, offsetShift: clampInt(val, -32, 32) } : n
            ),
          read: (doc) => {
            const cur = findDocNode(doc, node.id);
            return cur && cur.kind === 'functionCall' ? (cur.offsetShift ?? 0) : (node.offsetShift ?? 0);
          },
        });
        if ((node.recursionDepth ?? 0) > 0) {
          candidates.push({
            id: `fc_rd_${node.id}`,
            targetNodeId: node.id,
            title: 'Recursion Depth',
            subtitle: 'Self-nesting levels',
            category: 'rhythm',
            defaultValue: clampInt(node.recursionDepth ?? 1, 1, 5),
            candMin: 1,
            candMax: 5,
            step: 1,
            priority: 5,
            apply: (doc, val) =>
              patchDocNode(doc, node.id, (n) =>
                n.kind === 'functionCall' ? { ...n, recursionDepth: clampInt(val, 1, 5) } : n
              ),
            read: (doc) => {
              const cur = findDocNode(doc, node.id);
              return cur && cur.kind === 'functionCall' ? (cur.recursionDepth ?? 1) : 1;
            },
          });
        }
        node.slotArgs.forEach((s) => visit(s, bounds, inFn));
        if (node.recursionBase) visit(node.recursionBase, bounds, inFn);
        break;
      }

      case 'channelSplit':
        visit(node.channels.c0, bounds, inFn);
        visit(node.channels.c1, bounds, inFn);
        visit(node.channels.c2, bounds, inFn);
        if (node.channels.alpha) visit(node.channels.alpha, bounds, inFn);
        if (node.channels.hidden) visit(node.channels.hidden, bounds, inFn);
        break;

      case 'paletteMap': {
        candidates.push({
          id: `pm_steps_${node.id}`,
          targetNodeId: node.id,
          title: 'Gradient Bands',
          subtitle: `${node.property} palette steps`,
          category: 'rhythm',
          defaultValue: clampInt(node.steps, 2, 12),
          candMin: 2,
          candMax: 12,
          step: 1,
          priority: 4,
          apply: (doc, val) =>
            patchDocNode(doc, node.id, (n) =>
              n.kind === 'paletteMap' ? { ...n, steps: clampInt(val, 2, 12) } : n
            ),
          read: (doc) => {
            const cur = findDocNode(doc, node.id);
            return cur && cur.kind === 'paletteMap' ? cur.steps : node.steps;
          },
        });
        break;
      }

      case 'colorSwatch':
      case 'slotPlaceholder':
        break;
    }
  }

  visit(anchorDoc.root, { propBounds: new Map() });
  for (const lyr of anchorDoc.directives.extraLayers) {
    visit(lyr.root, { propBounds: new Map() }, true);
  }
  for (const fn of anchorDoc.functions) {
    visit(fn.body, { propBounds: new Map() }, true);
  }

  // Global orthogonal perceptual Color Nerves (always cleanly composable!)
  const colorAnchors = captureColorAnchors(anchorDoc);
  const rgbAnchors = colorAnchors.filter((e) => e.kind === 'swatch' || e.kind === 'stop');
  const chromaAnchors = rgbAnchors.filter((e) => e.s >= 0.1);
  const anchorByKey = new Map<string, ColorAnchorEntry>();
  for (const e of colorAnchors) {
    anchorByKey.set(`${e.nodeId}:${e.stopIdx}`, e);
  }

  const readHue = (doc: StudioDocument): number => {
    if (chromaAnchors.length === 0) return 0;
    let sum = 0;
    let count = 0;
    for (const a of chromaAnchors) {
      const node = findDocNode(doc, a.nodeId);
      if (!node) continue;
      const rgb =
        a.kind === 'swatch' && node.kind === 'colorSwatch'
          ? node.rgb
          : a.kind === 'stop' && node.kind === 'paletteMap'
          ? node.stops[a.stopIdx]
          : null;
      if (!rgb) continue;
      const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
      if (s < 0.05) continue;
      sum += circularDiffDeg(h, a.h);
      count++;
    }
    return count > 0 ? Math.round(sum / count) : 0;
  };

  const readLum = (doc: StudioDocument): number => {
    if (colorAnchors.length === 0) return 0;
    let sum = 0;
    let count = 0;
    for (const a of colorAnchors) {
      const node = findDocNode(doc, a.nodeId);
      if (!node) continue;
      if (a.kind === 'swatch' && node.kind === 'colorSwatch') {
        const [, , l] = rgbToHsl(node.rgb[0], node.rgb[1], node.rgb[2]);
        sum += (l - a.l) * 100;
        count++;
      } else if (a.kind === 'stop' && node.kind === 'paletteMap' && node.stops[a.stopIdx]) {
        const st = node.stops[a.stopIdx];
        const [, , l] = rgbToHsl(st[0], st[1], st[2]);
        sum += (l - a.l) * 100;
        count++;
      } else if (a.kind === 'setLeaf' && node.kind === 'leaf' && rgbAnchors.length === 0) {
        const scale = Math.max(1, maxSample / 100);
        sum += (node.offset - a.rawOffset) / scale;
        count++;
      }
    }
    return count > 0 ? clampInt(sum / count, -40, 40) : 0;
  };

  const readSat = (doc: StudioDocument): number => {
    if (rgbAnchors.length === 0) return 0;
    let sum = 0;
    let count = 0;
    for (const a of rgbAnchors) {
      const node = findDocNode(doc, a.nodeId);
      if (!node) continue;
      const rgb =
        a.kind === 'swatch' && node.kind === 'colorSwatch'
          ? node.rgb
          : a.kind === 'stop' && node.kind === 'paletteMap'
          ? node.stops[a.stopIdx]
          : null;
      if (!rgb) continue;
      const [, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
      sum += (s - a.s) * 100;
      count++;
    }
    return count > 0 ? clampInt(sum / count, -40, 40) : 0;
  };

  const applyColorTransform = (
    doc: StudioDocument,
    hueDeg: number,
    lumPct: number,
    satPct: number
  ): StudioDocument =>
    mapDocColorNodes(doc, (node) => {
      if (node.kind === 'colorSwatch') {
        const a = anchorByKey.get(`${node.id}:-1`);
        if (!a) return node;
        const rgb = hslToRgb(
          a.h + hueDeg,
          clamp(a.s + satPct / 100, 0, 1),
          clamp(a.l + lumPct / 100, 0.08, 0.92)
        );
        return { ...node, rgb };
      }
      if (node.kind === 'paletteMap') {
        const stops = node.stops.map((st, idx) => {
          const a = anchorByKey.get(`${node.id}:${idx}`);
          if (!a) return st;
          return hslToRgb(
            a.h + hueDeg,
            clamp(a.s + satPct / 100, 0, 1),
            clamp(a.l + lumPct / 100, 0.08, 0.92)
          );
        });
        return { ...node, stops };
      }
      if (node.kind === 'leaf' && node.predictor === 'Set' && rgbAnchors.length === 0) {
        const a = anchorByKey.get(`${node.id}:-1`);
        if (!a) return node;
        const shift = Math.round((lumPct / 100) * maxSample);
        return { ...node, offset: clampInt(a.rawOffset + shift, -maxSample, maxSample) };
      }
      return node;
    });

  if (chromaAnchors.length > 0) {
    candidates.push({
      id: 'global_hue_drift',
      targetNodeId: '__global_hue__',
      title: 'Chroma Drift',
      subtitle: `Global hue rotation (${chromaAnchors.length} colors)`,
      category: 'color',
      defaultValue: 0,
      candMin: -150,
      candMax: 150,
      step: 1,
      unit: '°',
      priority: 5,
      apply: (doc, val) => applyColorTransform(doc, val, readLum(doc), readSat(doc)),
      read: readHue,
    });
  }

  if (colorAnchors.length > 0) {
    candidates.push({
      id: 'global_lum_tilt',
      targetNodeId: '__global_lum__',
      title: 'Luminance Tilt',
      subtitle: rgbAnchors.length > 0 ? 'Global lightness shift' : 'Global tone shift',
      category: 'color',
      defaultValue: 0,
      candMin: -40,
      candMax: 40,
      step: 1,
      priority: 4,
      apply: (doc, val) => applyColorTransform(doc, readHue(doc), val, readSat(doc)),
      read: readLum,
    });
  }

  if (rgbAnchors.length > 0) {
    candidates.push({
      id: 'global_sat_push',
      targetNodeId: '__global_sat__',
      title: 'Color Richness',
      subtitle: 'Global saturation shift',
      category: 'color',
      defaultValue: 0,
      candMin: -35,
      candMax: 35,
      step: 1,
      priority: 3,
      apply: (doc, val) => applyColorTransform(doc, readHue(doc), readLum(doc), val),
      read: readSat,
    });
  }

  // Fallback only for pure grayscale single-swatch canvases where Hue/Sat are inert
  if (rgbAnchors.length === 1 && chromaAnchors.length === 0) {
    const sw = rgbAnchors[0];
    const channels: Array<[number, string]> = [[0, 'Red'], [1, 'Green'], [2, 'Blue']];
    for (const [ci, name] of channels) {
      const node = findDocNode(anchorDoc, sw.nodeId);
      if (!node || node.kind !== 'colorSwatch') continue;
      const curVal = node.rgb[ci];
      candidates.push({
        id: `sw_ch_${ci}_${sw.nodeId}`,
        targetNodeId: sw.nodeId,
        title: `${name} Balance`,
        subtitle: `Swatch channel ${ci}`,
        category: 'color',
        defaultValue: curVal,
        candMin: 0,
        candMax: 255,
        step: 1,
        priority: 2,
        apply: (doc, val) =>
          patchDocNode(doc, sw.nodeId, (n) => {
            if (n.kind !== 'colorSwatch') return n;
            const rgb: [number, number, number] = [...n.rgb];
            rgb[ci] = clampInt(val, 0, 255);
            return { ...n, rgb };
          }),
        read: (doc) => {
          const cur = findDocNode(doc, sw.nodeId);
          return cur && cur.kind === 'colorSwatch' ? cur.rgb[ci] : curVal;
        },
      });
    }
  }

  return candidates;
}

interface ProbeMetrics {
  safe: boolean;
  deltaL1: number;
  affectedFrac: number;
  heatGrid: number[];
}

function measureProbeDiff(
  base: EvaluationResult,
  probe: EvaluationResult,
  baseBuckets: number,
  baseNoise: number
): ProbeMetrics {
  const { compiled } = probe;
  if (compiled.errors.length > 0) {
    return { safe: false, deltaL1: 0, affectedFrac: 0, heatGrid: new Array(64).fill(0) };
  }
  if (probe.bufferBits === 16 && probe.overflow16Count > 0) {
    return { safe: false, deltaL1: 0, affectedFrac: 0, heatGrid: new Array(64).fill(0) };
  }

  const w = Math.min(base.evalWidth, probe.evalWidth);
  const h = Math.min(base.evalHeight, probe.evalHeight);
  const pxCount = Math.max(1, w * h);
  const buckets = new Set<number>();
  const heatSum = new Float64Array(64);
  const heatCount = new Float64Array(64);
  let diffSum = 0;
  let affected = 0;
  let noiseSum = 0;
  let noiseCount = 0;

  for (let y = 0; y < h; y++) {
    const gy = Math.min(7, Math.floor((y * 8) / h));
    for (let x = 0; x < w; x++) {
      const gx = Math.min(7, Math.floor((x * 8) / w));
      const bi = (y * base.evalWidth + x) * 4;
      const pi = (y * probe.evalWidth + x) * 4;
      const r = probe.rgba[pi];
      const g = probe.rgba[pi + 1];
      const b = probe.rgba[pi + 2];
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      const d =
        (Math.abs(base.rgba[bi] - r) +
          Math.abs(base.rgba[bi + 1] - g) +
          Math.abs(base.rgba[bi + 2] - b)) /
        3;
      diffSum += d;
      if (d > 2) affected++;
      const cell = gy * 8 + gx;
      heatSum[cell] += d;
      heatCount[cell]++;

      if (x + 1 < w) {
        const pi2 = pi + 4;
        noiseSum +=
          (Math.abs(r - probe.rgba[pi2]) +
            Math.abs(g - probe.rgba[pi2 + 1]) +
            Math.abs(b - probe.rgba[pi2 + 2])) /
          3;
        noiseCount++;
      }
    }
  }

  const adjNoise = noiseCount > 0 ? noiseSum / noiseCount : 0;
  const collapsed = baseBuckets >= 3 && buckets.size < 3;
  const staticExplosion = baseNoise <= 135 && adjNoise > 145;
  const heatGrid = Array.from({ length: 64 }, (_, i) =>
    heatCount[i] > 0 ? heatSum[i] / heatCount[i] : 0
  );

  return {
    safe: !collapsed && !staticExplosion,
    deltaL1: diffSum / pxCount,
    affectedFrac: affected / pxCount,
    heatGrid,
  };
}

function measureBasicStats(ev: EvaluationResult): { buckets: number; adjNoise: number } {
  const w = ev.evalWidth;
  const h = ev.evalHeight;
  const buckets = new Set<number>();
  let noiseSum = 0;
  let noiseCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = ev.rgba[i];
      const g = ev.rgba[i + 1];
      const b = ev.rgba[i + 2];
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      if (x + 1 < w) {
        const j = i + 4;
        noiseSum +=
          (Math.abs(r - ev.rgba[j]) + Math.abs(g - ev.rgba[j + 1]) + Math.abs(b - ev.rgba[j + 2])) / 3;
        noiseCount++;
      }
    }
  }
  return { buckets: buckets.size, adjNoise: noiseCount > 0 ? noiseSum / noiseCount : 0 };
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/**
 * Discovers up to `maxNerves` alive, bounded, orthogonal "Live Nerves" for any StudioDocument.
 * Trims each control to its largest contiguous safe sweet-spot segment, rejects dead knobs,
 * and ranks for responsiveness, progressive smoothness, spatial diversity, and category variety.
 */
export function discoverLiveNerves(doc: StudioDocument, maxNerves = 5): LiveNerve[] {
  const limit = clampInt(maxNerves, 1, 6);
  const initialEval = evaluateDocument(doc, { maxDim: 56 });
  let candidates = harvestCandidates(doc, initialEval);

  // Use smaller probe grid when harvesting large trees to keep sensing snappy (<100ms)
  const probeDim = candidates.length > 24 ? 40 : 56;
  const baseEval =
    probeDim === 56 ? initialEval : evaluateDocument(doc, { maxDim: probeDim });
  const baseStats = measureBasicStats(baseEval);

  // Cap probed candidates deterministically by priority while ensuring category variety
  if (candidates.length > 28) {
    candidates.sort((a, b) => b.priority - a.priority);
    candidates = candidates.slice(0, 28);
  }

  const scored: Array<LiveNerve & { targetNodeId: string }> = [];

  for (const cand of candidates) {
    if (cand.candMax <= cand.candMin) continue;

    // Build 5 evenly spaced sample values across [candMin, candMax]
    const rawSamples = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const v = cand.candMin + (cand.candMax - cand.candMin) * t;
      return Math.round(v / cand.step) * cand.step;
    });
    const sampleValues: number[] = [];
    for (const v of rawSamples) {
      const clampedVal = clamp(v, cand.candMin, cand.candMax);
      if (sampleValues.length === 0 || clampedVal !== sampleValues[sampleValues.length - 1]) {
        sampleValues.push(clampedVal);
      }
    }
    if (sampleValues.length < 2) continue;

    const results = sampleValues.map((v) => {
      const pDoc = cand.apply(doc, v);
      const compiled = compileDocument(pDoc);
      const ev = evaluateDocument(pDoc, { maxDim: probeDim, compiled });
      return { v, metrics: measureProbeDiff(baseEval, ev, baseStats.buckets, baseStats.adjNoise), ev };
    });

    // Find closest sample index to defaultValue
    let defIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < sampleValues.length; i++) {
      const dist = Math.abs(sampleValues[i] - cand.defaultValue);
      if (dist < bestDist) {
        bestDist = dist;
        defIdx = i;
      }
    }

    // Expand largest contiguous safe segment containing defaultValue
    if (!results[defIdx].metrics.safe) {
      // If rounded sample near default wasn't safe, try any safe segment
      const firstSafe = results.findIndex((r) => r.metrics.safe);
      if (firstSafe < 0) continue;
      defIdx = firstSafe;
    }

    let loIdx = defIdx;
    while (loIdx > 0 && results[loIdx - 1].metrics.safe) loIdx--;
    let hiIdx = defIdx;
    while (hiIdx < results.length - 1 && results[hiIdx + 1].metrics.safe) hiIdx++;

    const sweetMin = sampleValues[loIdx];
    const sweetMax = sampleValues[hiIdx];
    if (sweetMax <= sweetMin) continue;

    const safeSlice = results.slice(loIdx, hiIdx + 1);
    const maxDelta = Math.max(...safeSlice.map((r) => r.metrics.deltaL1));
    const maxAffected = Math.max(...safeSlice.map((r) => r.metrics.affectedFrac));

    // Also measure direct endpoint-to-endpoint difference (sweetMin vs sweetMax)
    const endLoEv = safeSlice[0].ev;
    const endHiEv = safeSlice[safeSlice.length - 1].ev;
    const endDiff = measureProbeDiff(endLoEv, endHiEv, 0, 0);

    // Reject dead knobs!
    if (Math.max(maxDelta, endDiff.deltaL1) < 1.5 || Math.max(maxAffected, endDiff.affectedFrac) < 0.005) {
      continue;
    }

    // Build 5-bar normalized response curve across safe segment
    const curveRaw = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const fi = t * (safeSlice.length - 1);
      const i0 = Math.floor(fi);
      const i1 = Math.min(safeSlice.length - 1, i0 + 1);
      const frac = fi - i0;
      const d0 = safeSlice[i0].metrics.deltaL1;
      const d1 = safeSlice[i1].metrics.deltaL1;
      return d0 + (d1 - d0) * frac;
    });
    const curveMax = Math.max(1e-4, ...curveRaw, endDiff.deltaL1 * 0.5);
    const responseCurve = curveRaw.map((v) => clamp(v / curveMax, 0.05, 1));

    // Normalize 64-element spatial delta vector from endpoint diff
    const heatMax = Math.max(1e-4, ...endDiff.heatGrid);
    const impactHeatGrid = endDiff.heatGrid.map((v) => clamp(v / heatMax, 0, 1));

    // Compute combined Responsiveness × Smoothness score
    const responsiveness = clamp(Math.max(maxDelta, endDiff.deltaL1) / 48, 0.05, 1);
    let stepVar = 0;
    if (safeSlice.length >= 3) {
      const diffs: number[] = [];
      for (let i = 1; i < safeSlice.length; i++) {
        diffs.push(Math.abs(safeSlice[i].metrics.deltaL1 - safeSlice[i - 1].metrics.deltaL1));
      }
      const meanD = diffs.reduce((a, b) => a + b, 0) / diffs.length;
      const normD = meanD > 0 ? diffs.map((x) => x / meanD) : diffs;
      stepVar = normD.reduce((a, x) => a + (x - 1) * (x - 1), 0) / normD.length;
    }
    const smoothness = clamp(1 / (1 + stepVar * 0.45), 0.2, 1);
    const sensitivityScore = clamp(responsiveness * 0.62 + smoothness * 0.38, 0.05, 1);

    scored.push({
      id: cand.id,
      targetNodeId: cand.targetNodeId,
      title: cand.title,
      subtitle: cand.subtitle,
      category: cand.category,
      defaultValue: clamp(cand.defaultValue, sweetMin, sweetMax),
      sweetMin,
      sweetMax,
      step: cand.step,
      unit: cand.unit,
      sensitivityScore,
      responseCurve,
      impactHeatGrid,
      apply: cand.apply,
      read: cand.read,
    });
  }

  // Greedy orthogonal diversity selection
  const selected: Array<LiveNerve & { targetNodeId: string }> = [];
  const usedCategories = new Set<NerveCategory>();
  const usedNodeIds = new Set<string>();
  const usedTitles = new Set<string>();
  const remaining = [...scored];

  while (selected.length < limit && remaining.length > 0) {
    let bestIdx = 0;
    let bestUtil = -Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      let maxSim = 0;
      for (const s of selected) {
        const sim = cosineSimilarity(cand.impactHeatGrid, s.impactHeatGrid);
        if (sim > maxSim) maxSim = sim;
      }
      const catBonus = usedCategories.has(cand.category) ? 0 : 0.24;
      const nodePenalty = usedNodeIds.has(cand.targetNodeId) ? 0.35 : 0;
      const titlePenalty = usedTitles.has(cand.title) ? 0.14 : 0;
      const simPenalty = maxSim > 0.88 ? 0.42 * ((maxSim - 0.88) / 0.12 + 0.3) : 0;
      const util = cand.sensitivityScore + catBonus - nodePenalty - titlePenalty - simPenalty;
      if (util > bestUtil) {
        bestUtil = util;
        bestIdx = i;
      }
    }

    const pick = remaining.splice(bestIdx, 1)[0];
    selected.push(pick);
    usedCategories.add(pick.category);
    usedNodeIds.add(pick.targetNodeId);
    usedTitles.add(pick.title);
  }

  return selected.map(({ targetNodeId: _drop, ...nerve }) => nerve);
}

/**
 * Evaluates `doc` at `v - δ` and `v + δ` within `[nerve.sweetMin, nerve.sweetMax]`
 * and returns a per-pixel 0..255 response glow map aligned to FINAL oriented canvas space
 * (`canvasEvalWidth × canvasEvalHeight`, matching `Orientation 1..8` and `FramePos`).
 */
export function computeNerveSensitivityMask(
  doc: StudioDocument,
  nerve: LiveNerve,
  maxDim = 160
): NerveSensitivityMask {
  const span = Math.max(nerve.step, nerve.sweetMax - nerve.sweetMin);
  const cur = clamp(nerve.read(doc), nerve.sweetMin, nerve.sweetMax);
  const delta = Math.max(nerve.step, span * 0.14);

  let vLo = Math.max(nerve.sweetMin, cur - delta);
  let vHi = Math.min(nerve.sweetMax, cur + delta);
  if (vHi - vLo < nerve.step) {
    vLo = nerve.sweetMin;
    vHi = nerve.sweetMax;
  }

  const evLo = evaluateDocument(nerve.apply(doc, vLo), { maxDim });
  const evHi = evaluateDocument(nerve.apply(doc, vHi), { maxDim });

  const width = evLo.canvasEvalWidth;
  const height = evLo.canvasEvalHeight;
  const count = width * height;
  const rawDiff = new Float32Array(count);
  let maxDiff = 0;
  let active = 0;

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const dr = evHi.canvasRgba[p] - evLo.canvasRgba[p];
    const dg = evHi.canvasRgba[p + 1] - evLo.canvasRgba[p + 1];
    const db = evHi.canvasRgba[p + 2] - evLo.canvasRgba[p + 2];
    const mag = (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
    rawDiff[i] = mag;
    if (mag > maxDiff) maxDiff = mag;
    if (mag > 2) active++;
  }

  const intensity = new Uint8Array(count);
  if (maxDiff > 0) {
    const inv = 255 / maxDiff;
    for (let i = 0; i < count; i++) {
      intensity[i] = Math.min(255, Math.round(Math.sqrt(rawDiff[i] * inv / 255) * 255));
    }
  }

  return {
    width,
    height,
    intensity,
    activeFraction: count > 0 ? active / count : 0,
  };
}
