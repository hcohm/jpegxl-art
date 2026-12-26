import {
  NOISE_LUT_MAX,
  nearestDeltaPaletteIndex,
  rgbToRct,
} from './directives';
import {
  INVALID_CONDITION_PROPERTIES,
  getPropertyIndex,
  isValidConditionProperty,
  isValidPredictor,
} from './propertiesAndPredictors';
import type {
  CompareOp,
  CompiledLayer,
  CompiledProgram,
  FlatTreeNode,
  JxlDirectives,
  PredictorName,
  RuleNode,
  SpatialHandleDescriptor,
  StudioDocument,
  StudioFunctionDef,
  StudioSpline,
} from './types';
import { uid } from './types';

export const MAX_COMPILED_NODES = 2048;

interface BBox {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

interface PropBound {
  min: number; // inclusive lower bound
  max: number; // inclusive upper bound
}

interface CompileContext {
  doc: StudioDocument;
  fnMap: Map<string, StudioFunctionDef>;
  flatNodes: FlatTreeNode[];
  warnings: string[];
  errors: string[];
  spatialHandles: SpatialHandleDescriptor[];
  truncated: boolean;
  maxDepth: number;
  usesWeighted: boolean;
  usesPrevChannels: boolean;
  frameWidth: number;
  frameHeight: number;
  groupSize: number;
  maxVal: number;
  recordHandles: boolean;
  activeCallStack: Map<string, number>;
  propBounds: Map<number, PropBound>;
  pendingBranches: number;
}

function clampInt(n: number, min: number, max: number): number {
  const v = Number.isFinite(n) ? Math.round(n) : min;
  return Math.max(min, Math.min(max, v));
}

function formatFloat(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 10000) / 10000;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/** Forward 1D DCT-II producing 32 floats matching libjxl's spline DCT convention. */
function computeDct32(samples: number[]): number[] {
  const N = 32;
  const out = new Array<number>(N).fill(0);
  for (let k = 0; k < N; k++) {
    let sum = 0;
    for (let n = 0; n < N; n++) {
      sum += samples[n] * Math.cos((Math.PI * k * (n + 0.5)) / N);
    }
    out[k] = k === 0 ? sum / N : (2 * sum) / N;
  }
  return out;
}

export function synthesizeSplineDct(spline: StudioSpline): [number[], number[], number[], number[]] {
  if (
    spline.rawDct &&
    spline.rawDct.length === 4 &&
    spline.rawDct.every((arr) => arr.length === 32)
  ) {
    return spline.rawDct;
  }

  const N = 32;
  const sign = spline.subtractMode ? -1 : 1;
  const ch: [number[], number[], number[], number[]] = [[], [], [], []];

  for (let n = 0; n < N; n++) {
    const t = (n + 0.5) / N;
    const waveC = spline.colorWaveAmp * Math.sin(2 * Math.PI * spline.colorWaveFreq * t);
    const waveS = spline.sigmaWaveAmp * Math.sin(2 * Math.PI * spline.sigmaWaveFreq * t);
    for (let c = 0; c < 3; c++) {
      const val = spline.colorStart[c] + (spline.colorEnd[c] - spline.colorStart[c]) * t + waveC;
      ch[c].push(sign * val);
    }
    const sigma = Math.max(
      0.1,
      spline.sigmaBase + (spline.sigmaEnd - spline.sigmaBase) * t + waveS
    );
    ch[3].push(sigma);
  }

  return [
    computeDct32(ch[0]),
    computeDct32(ch[1]),
    computeDct32(ch[2]),
    computeDct32(ch[3]),
  ];
}

function rgbToYCbCr(r: number, g: number, b: number, maxVal: number): [number, number, number] {
  const half = Math.round(maxVal / 2);
  const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  const cb = Math.round(-0.168736 * r - 0.331264 * g + 0.5 * b) + half;
  const cr = Math.round(0.5 * r - 0.418688 * g - 0.081312 * b) + half;
  return [y, cb, cr];
}

function rgbToXybApprox(r: number, g: number, b: number, maxVal: number): [number, number, number] {
  const scale = maxVal > 0 ? maxVal : 255;
  const rl = Math.max(0, r / scale);
  const gl = Math.max(0, g / scale);
  const bl = Math.max(0, b / scale);
  const bias = 0.00379307325527544933;
  const cbrtBias = Math.cbrt(bias);
  const lm = Math.cbrt(0.3 * rl + 0.622 * gl + 0.078 * bl + bias) - cbrtBias;
  const mm = Math.cbrt(0.23 * rl + 0.692 * gl + 0.078 * bl + bias) - cbrtBias;
  const sm = Math.cbrt(0.2434227 * rl + 0.2047674 * gl + 0.5518099 * bl + bias) - cbrtBias;
  const x = Math.round(((lm - mm) * 0.5) * scale);
  const y = Math.round(((lm + mm) * 0.5) * scale);
  const bb = Math.round((sm - (lm + mm) * 0.5) * scale);
  return [x, y, bb];
}

function swatchToChannelValues(
  rgb: [number, number, number],
  matchActiveColorSpace: boolean,
  directives: JxlDirectives,
  maxVal: number
): [number, number, number] {
  let [r, g, b] = rgb.map((v) => Math.round(v)) as [number, number, number];

  // If RGB values are in standard 8-bit range and doc bitdepth != 8, scale when matching color space
  const is8BitRange = r >= 0 && r <= 255 && g >= 0 && g <= 255 && b >= 0 && b <= 255;
  if (matchActiveColorSpace && directives.bitdepth !== 8 && is8BitRange && !directives.deltaPalette) {
    const scale = maxVal / 255;
    r = Math.round(r * scale);
    g = Math.round(g * scale);
    b = Math.round(b * scale);
  }

  if (!matchActiveColorSpace) {
    return [r, g, b];
  }

  if (directives.deltaPalette) {
    const r255 = is8BitRange ? r : Math.round((r / maxVal) * 255);
    const g255 = is8BitRange ? g : Math.round((g / maxVal) * 255);
    const b255 = is8BitRange ? b : Math.round((b / maxVal) * 255);
    const idx = nearestDeltaPaletteIndex(r255, g255, b255);
    return [idx, idx, idx];
  }

  if (directives.colorSpace === 'RCT' && directives.rctIndex > 0) {
    return rgbToRct(r, g, b, directives.rctIndex);
  }
  if (directives.colorSpace === 'CbYCr') {
    return rgbToYCbCr(r, g, b, maxVal);
  }
  if (directives.colorSpace === 'XYB') {
    return rgbToXybApprox(r, g, b, maxVal);
  }
  return [r, g, b];
}

function interpolateStops(
  stops: Array<[number, number, number]>,
  t: number
): [number, number, number] {
  if (stops.length === 0) return [0, 0, 0];
  if (stops.length === 1) return stops[0];
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const lo = Math.floor(scaled);
  const hi = Math.min(stops.length - 1, lo + 1);
  const frac = scaled - lo;
  return [
    Math.round(stops[lo][0] + (stops[hi][0] - stops[lo][0]) * frac),
    Math.round(stops[lo][1] + (stops[hi][1] - stops[lo][1]) * frac),
    Math.round(stops[lo][2] + (stops[hi][2] - stops[lo][2]) * frac),
  ];
}

function computeLoopThresholds(
  start: number,
  end: number,
  count: number,
  distribution: 'even' | 'golden' | 'halving' | 'easeInOut'
): number[] {
  const n = Math.max(1, Math.min(64, Math.round(count)));
  if (n <= 1) return [];
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const span = hi - lo;
  const thresholds: number[] = [];

  for (let i = 1; i < n; i++) {
    let t = i / n;
    if (distribution === 'golden') {
      const phi = 0.61803398875;
      const raw = (i * phi) % 1;
      t = raw;
    } else if (distribution === 'halving') {
      t = 1 - Math.pow(0.5, i);
    } else if (distribution === 'easeInOut') {
      t = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }
    thresholds.push(Math.round(lo + span * t));
  }

  // Sort ascending and deduplicate strictly
  thresholds.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const val of thresholds) {
    if (unique.length === 0 || val > unique[unique.length - 1]) {
      unique.push(val);
    }
  }
  return unique;
}

function makeLeaf(predictor: PredictorName, offset: number): RuleNode {
  return { kind: 'leaf', id: uid('l'), predictor, offset: Math.round(offset) };
}

function makeCond(
  property: string,
  threshold: number,
  thenBranch: RuleNode,
  elseBranch: RuleNode,
  op: CompareOp = '>'
): RuleNode {
  return {
    kind: 'condition',
    id: uid('c'),
    property,
    op,
    threshold: Math.round(threshold),
    thenBranch,
    elseBranch,
  };
}

function buildBalancedSplits(
  property: string,
  thresholds: number[],
  leaves: RuleNode[]
): RuleNode {
  if (leaves.length === 0) return makeLeaf('Set', 0);
  if (leaves.length === 1 || thresholds.length === 0) return leaves[0];

  const usableSplits = Math.min(thresholds.length, leaves.length - 1);
  const mid = Math.floor(usableSplits / 2);
  const splitThreshold = thresholds[mid];

  const leftThresholds = thresholds.slice(0, mid);
  const leftLeaves = leaves.slice(0, mid + 1);
  const rightThresholds = thresholds.slice(mid + 1, usableSplits);
  const rightLeaves = leaves.slice(mid + 1, usableSplits + 1);

  const lowNode = buildBalancedSplits(property, leftThresholds, leftLeaves);
  const highNode = buildBalancedSplits(property, rightThresholds, rightLeaves);
  // prop > threshold -> highNode, else lowNode
  return makeCond(property, splitThreshold, highNode, lowNode, '>');
}

function cloneAndShiftNode(
  node: RuleNode,
  offsetShift: number,
  thresholdShift: number,
  slotArgs: RuleNode[],
  recursionBase?: RuleNode,
  nextDepth?: number,
  selfFnId?: string
): RuleNode {
  switch (node.kind) {
    case 'slotPlaceholder': {
      const arg = slotArgs[node.slotIndex];
      if (arg) return cloneAndShiftNode(arg, 0, 0, []);
      if (recursionBase) return cloneAndShiftNode(recursionBase, 0, 0, []);
      return makeLeaf('Set', 0);
    }
    case 'leaf':
      return {
        ...node,
        id: uid('l'),
        offset: Math.round(node.offset + offsetShift),
      };
    case 'condition':
      return {
        ...node,
        id: uid('c'),
        threshold: Math.round(node.threshold + thresholdShift),
        thenBranch: cloneAndShiftNode(
          node.thenBranch,
          offsetShift,
          thresholdShift,
          slotArgs,
          recursionBase,
          nextDepth,
          selfFnId
        ),
        elseBranch: cloneAndShiftNode(
          node.elseBranch,
          offsetShift,
          thresholdShift,
          slotArgs,
          recursionBase,
          nextDepth,
          selfFnId
        ),
      };
    case 'colorSwatch':
      return { ...node, id: uid('sw'), rgb: [...node.rgb] };
    case 'paletteMap':
      return { ...node, id: uid('pm'), stops: node.stops.map((s) => [...s] as [number, number, number]) };
    case 'channelSplit':
      return {
        ...node,
        id: uid('cs'),
        channels: {
          c0: cloneAndShiftNode(node.channels.c0, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
          c1: cloneAndShiftNode(node.channels.c1, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
          c2: cloneAndShiftNode(node.channels.c2, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
          alpha: node.channels.alpha
            ? cloneAndShiftNode(node.channels.alpha, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
            : undefined,
          hidden: node.channels.hidden
            ? cloneAndShiftNode(node.channels.hidden, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
            : undefined,
        },
      };
    case 'rangeBand':
      return {
        ...node,
        id: uid('rb'),
        min: Math.round(node.min + thresholdShift),
        max: Math.round(node.max + thresholdShift),
        inside: cloneAndShiftNode(node.inside, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
        outside: cloneAndShiftNode(node.outside, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
      };
    case 'repeatLoop':
      return {
        ...node,
        id: uid('rl'),
        start: Math.round(node.start + thresholdShift),
        end: Math.round(node.end + thresholdShift),
        slots: node.slots.map((s) =>
          cloneAndShiftNode(s, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
        ),
      };
    case 'causalLoop':
      return {
        ...node,
        id: uid('cl'),
        maxVal: Math.round(node.maxVal + thresholdShift),
        triggerBranch: node.triggerBranch
          ? cloneAndShiftNode(node.triggerBranch, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
          : undefined,
        fallbackBranch: node.fallbackBranch
          ? cloneAndShiftNode(node.fallbackBranch, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
          : undefined,
      };
    case 'logicGroup':
      return {
        ...node,
        id: uid('lg'),
        thresholdA: Math.round(node.thresholdA + thresholdShift),
        thresholdB: Math.round(node.thresholdB + thresholdShift),
        passBranch: cloneAndShiftNode(node.passBranch, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
        failBranch: cloneAndShiftNode(node.failBranch, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
      };
    case 'boxFrame': {
      const nextXMin = Math.round(node.xMin + thresholdShift);
      const nextXMax = Math.round(node.xMax - thresholdShift);
      const nextYMin = Math.round(node.yMin + thresholdShift);
      const nextYMax = Math.round(node.yMax - thresholdShift);
      return {
        ...node,
        id: uid('bf'),
        xMin: nextXMin < nextXMax ? nextXMin : node.xMin,
        xMax: nextXMin < nextXMax ? nextXMax : node.xMax,
        yMin: nextYMin < nextYMax ? nextYMin : node.yMin,
        yMax: nextYMin < nextYMax ? nextYMax : node.yMax,
        inside: cloneAndShiftNode(node.inside, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
        altRing: node.altRing
          ? cloneAndShiftNode(node.altRing, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
          : undefined,
        outside: cloneAndShiftNode(node.outside, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId),
      };
    }
    case 'functionCall':
      return {
        ...node,
        id: uid('fc'),
        slotArgs: node.slotArgs.map((s) =>
          cloneAndShiftNode(s, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
        ),
        recursionDepth:
          selfFnId && node.fnId === selfFnId && nextDepth !== undefined
            ? nextDepth
            : node.recursionDepth,
        recursionBase: node.recursionBase
          ? cloneAndShiftNode(node.recursionBase, offsetShift, thresholdShift, slotArgs, recursionBase, nextDepth, selfFnId)
          : undefined,
      };
  }
}

function unrollColorSwatch(
  rgb: [number, number, number],
  matchActiveColorSpace: boolean,
  predictor: PredictorName | undefined,
  alphaVal: number | undefined,
  doc: StudioDocument
): RuleNode {
  const maxVal = Math.max(1, (1 << doc.directives.bitdepth) - 1);
  const pred: PredictorName = predictor ?? 'Set';
  const [v0, v1, v2] = swatchToChannelValues(rgb, matchActiveColorSpace, doc.directives, maxVal);

  if (doc.directives.deltaPalette && matchActiveColorSpace) {
    if (alphaVal !== undefined && doc.directives.alpha) {
      return makeCond('c', 2, makeLeaf('Set', alphaVal), makeLeaf(pred, v0));
    }
    return makeLeaf(pred, v0);
  }

  let base: RuleNode = makeCond(
    'c',
    1,
    makeLeaf(pred, v2),
    makeCond('c', 0, makeLeaf(pred, v1), makeLeaf(pred, v0))
  );
  if (alphaVal !== undefined && doc.directives.alpha) {
    base = makeCond('c', 2, makeLeaf('Set', alphaVal), base);
  }
  return base;
}

/**
 * Expands any macro RuleNode into pure binary `condition` and `leaf` RuleNodes.
 */
export function unrollMacroNode(node: RuleNode, doc: StudioDocument): RuleNode {
  const fnMap = new Map(doc.functions.map((f) => [f.id, f]));
  return unrollInner(node, doc, fnMap, new Map(), 0);
}

function unrollInner(
  node: RuleNode,
  doc: StudioDocument,
  fnMap: Map<string, StudioFunctionDef>,
  stack: Map<string, number>,
  depth: number
): RuleNode {
  if (depth > 32) {
    return makeLeaf('Set', 0);
  }

  switch (node.kind) {
    case 'leaf':
      return { ...node, id: uid('l') };
    case 'condition':
      return {
        ...node,
        id: uid('c'),
        thenBranch: unrollInner(node.thenBranch, doc, fnMap, stack, depth + 1),
        elseBranch: unrollInner(node.elseBranch, doc, fnMap, stack, depth + 1),
      };
    case 'slotPlaceholder':
      return makeLeaf('Set', 0);
    case 'colorSwatch':
      return unrollColorSwatch(
        node.rgb,
        node.matchActiveColorSpace,
        node.predictor,
        node.alphaVal,
        doc
      );
    case 'paletteMap': {
      const steps = Math.max(2, Math.min(32, Math.round(node.steps)));
      const thresholds = computeLoopThresholds(node.min, node.max, steps, 'even');
      const leafCount = thresholds.length + 1;
      const leaves: RuleNode[] = [];
      for (let i = 0; i < leafCount; i++) {
        const t = leafCount === 1 ? 0 : i / (leafCount - 1);
        const rgb = interpolateStops(node.stops, t);
        leaves.push(
          unrollColorSwatch(rgb, node.matchActiveColorSpace, node.predictor, undefined, doc)
        );
      }
      return buildBalancedSplits(node.property, thresholds, leaves);
    }
    case 'channelSplit': {
      const c0 = unrollInner(node.channels.c0, doc, fnMap, stack, depth + 1);
      const c1 = unrollInner(node.channels.c1, doc, fnMap, stack, depth + 1);
      const c2 = unrollInner(node.channels.c2, doc, fnMap, stack, depth + 1);
      let tree = makeCond('c', 1, c2, makeCond('c', 0, c1, c0));
      if (node.channels.alpha || doc.directives.alpha) {
        const alphaNode = node.channels.alpha
          ? unrollInner(node.channels.alpha, doc, fnMap, stack, depth + 1)
          : makeLeaf('Set', (1 << doc.directives.bitdepth) - 1);
        tree = makeCond('c', 2, alphaNode, tree);
      }
      if (node.channels.hidden || doc.directives.hiddenChannel) {
        const hiddenNode = node.channels.hidden
          ? unrollInner(node.channels.hidden, doc, fnMap, stack, depth + 1)
          : makeLeaf('Set', 0);
        tree = makeCond('c', 3, hiddenNode, tree);
      }
      return tree;
    }
    case 'rangeBand': {
      const lo = Math.min(node.min, node.max);
      const hi = Math.max(node.min, node.max);
      const inside = unrollInner(node.inside, doc, fnMap, stack, depth + 1);
      const outsideA = unrollInner(node.outside, doc, fnMap, stack, depth + 1);
      const outsideB = unrollInner(node.outside, doc, fnMap, stack, depth + 1);
      // prop >= lo && prop <= hi  <=>  if prop > lo-1 (if prop > hi outside else inside) else outside
      return makeCond(node.property, lo - 1, makeCond(node.property, hi, outsideA, inside), outsideB);
    }
    case 'repeatLoop': {
      const thresholds = computeLoopThresholds(
        node.start,
        node.end,
        node.count,
        node.distribution
      );
      const bucketCount = thresholds.length + 1;
      const leaves: RuleNode[] = [];
      for (let i = 0; i < bucketCount; i++) {
        if (node.mode === 'stepped') {
          const base = node.stepBase ?? 0;
          const delta = node.stepDelta ?? 16;
          const wave = node.stepWave ?? 'linear';
          const t = bucketCount <= 1 ? 0 : i / (bucketCount - 1);
          let val = base + delta * i;
          if (wave === 'triangle') {
            const tri = t <= 0.5 ? t * 2 : (1 - t) * 2;
            val = base + delta * tri * (bucketCount - 1);
          } else if (wave === 'sine') {
            val = base + delta * Math.sin(t * Math.PI * 2);
          }
          leaves.push(makeLeaf(node.stepPredictor ?? 'Set', Math.round(val)));
        } else {
          const slot = node.slots.length > 0 ? node.slots[i % node.slots.length] : makeLeaf('Set', 0);
          leaves.push(unrollInner(slot, doc, fnMap, stack, depth + 1));
        }
      }
      return buildBalancedSplits(node.property, thresholds, leaves);
    }
    case 'causalLoop': {
      const dirProp =
        node.direction === 'W'
          ? 'W'
          : node.direction === 'N'
          ? 'N'
          : node.direction === 'NW'
          ? 'W-NW'
          : 'N-NE';
      const dirPred: PredictorName =
        node.direction === 'W'
          ? 'W'
          : node.direction === 'N'
          ? 'N'
          : node.direction === 'NW'
          ? 'NW'
          : 'NE';

      if (node.variant === 'turbulence') {
        const thresh = node.wghThreshold ?? 2;
        const excite = node.exciteOffset ?? 30;
        const damp = node.dampOffset ?? -10;
        const thenB = node.triggerBranch
          ? unrollInner(node.triggerBranch, doc, fnMap, stack, depth + 1)
          : makeLeaf('Weighted', excite);
        const elseB = node.fallbackBranch
          ? unrollInner(node.fallbackBranch, doc, fnMap, stack, depth + 1)
          : makeLeaf('Weighted', damp);
        return makeCond('WGH', thresh, thenB, elseB);
      }

      if (node.variant === 'delayCounter') {
        const startNeg = Math.round(node.startNegative ?? -4000);
        const step = Math.max(1, Math.abs(Math.round(node.step || 20)));
        const resetAt = Math.round(node.resetVal);
        const trig = node.triggerBranch
          ? unrollInner(node.triggerBranch, doc, fnMap, stack, depth + 1)
          : makeLeaf('Set', Math.round(node.maxVal));
        const fall = node.fallbackBranch
          ? unrollInner(node.fallbackBranch, doc, fnMap, stack, depth + 1)
          : makeLeaf(dirPred, -step);
        // ISO/IEC 18181-1 valid countdown: count down while dirProp > startNeg, then trigger.
        // Only nest a second resetVal check when resetAt < startNeg (strictly reachable!).
        if (resetAt < startNeg) {
          return makeCond(
            dirProp,
            startNeg,
            fall,
            makeCond(dirProp, resetAt, trig, makeLeaf('Set', startNeg))
          );
        }
        return makeCond(dirProp, startNeg, fall, trig);
      }

      if (node.variant === 'pingPong') {
        const slopeProp = node.direction === 'W' ? 'W-WW' : 'N-NN';
        const step = Math.max(1, Math.abs(Math.round(node.step || 4)));
        const maxV = Math.round(node.maxVal);
        const minV = Math.round(node.resetVal);
        return makeCond(
          dirProp,
          maxV - 1,
          makeLeaf(dirPred, -step),
          makeCond(
            dirProp,
            minV,
            makeCond(slopeProp, -1, makeLeaf(dirPred, step), makeLeaf(dirPred, -step)),
            makeLeaf(dirPred, step)
          )
        );
      }

      // sawtooth
      const step = Math.round(node.step || 4);
      return makeCond(
        dirProp,
        Math.round(node.maxVal),
        makeLeaf('Set', Math.round(node.resetVal)),
        makeLeaf(dirPred, step)
      );
    }
    case 'logicGroup': {
      const passA = unrollInner(node.passBranch, doc, fnMap, stack, depth + 1);
      const failA = unrollInner(node.failBranch, doc, fnMap, stack, depth + 1);
      if (node.logic === 'AND') {
        return makeCond(
          node.propA,
          node.thresholdA,
          makeCond(node.propB, node.thresholdB, passA, failA, node.opB ?? '>'),
          unrollInner(node.failBranch, doc, fnMap, stack, depth + 1),
          node.opA ?? '>'
        );
      }
      if (node.logic === 'OR') {
        return makeCond(
          node.propA,
          node.thresholdA,
          passA,
          makeCond(
            node.propB,
            node.thresholdB,
            unrollInner(node.passBranch, doc, fnMap, stack, depth + 1),
            failA,
            node.opB ?? '>'
          ),
          node.opA ?? '>'
        );
      }
      // XOR
      return makeCond(
        node.propA,
        node.thresholdA,
        makeCond(
          node.propB,
          node.thresholdB,
          unrollInner(node.failBranch, doc, fnMap, stack, depth + 1),
          unrollInner(node.passBranch, doc, fnMap, stack, depth + 1),
          node.opB ?? '>'
        ),
        makeCond(node.propB, node.thresholdB, passA, failA, node.opB ?? '>'),
        node.opA ?? '>'
      );
    }
    case 'boxFrame': {
      const rings = Math.max(1, Math.min(8, Math.round(node.rings)));
      const ringStep = Math.max(1, Math.round(node.ringStep || 8));

      // Build strictly O(rings) concentric rings — each ring wraps `inner` EXACTLY ONCE!
      const buildRectRing = (
        xMin: number,
        xMax: number,
        yMin: number,
        yMax: number,
        center: RuleNode,
        bgFactory: () => RuleNode
      ): RuleNode =>
        makeCond(
          'x',
          xMin - 1,
          makeCond(
            'x',
            xMax,
            bgFactory(),
            makeCond(
              'y',
              yMin - 1,
              makeCond('y', yMax, bgFactory(), center),
              bgFactory()
            )
          ),
          bgFactory()
        );

      const buildOctagonRing = (
        xMin: number,
        xMax: number,
        yMin: number,
        yMax: number,
        center: RuleNode,
        fillFactory: () => RuleNode,
        bgFactory: () => RuleNode
      ): RuleNode => {
        const cx = Math.round((xMin + xMax) / 2);
        const cy = Math.round((yMin + yMax) / 2);
        const rx = Math.max(1, Math.round((xMax - xMin) / 2));
        const ry = Math.max(1, Math.round((yMax - yMin) / 2));
        const capXMin = cx - Math.round(rx * 0.52);
        const capXMax = cx + Math.round(rx * 0.52);
        const capYMin = cy - Math.round(ry * 0.52);
        const capYMax = cy + Math.round(ry * 0.52);
        const capBand = () =>
          makeCond(
            'x',
            capXMin - 1,
            makeCond('x', capXMax, bgFactory(), fillFactory()),
            bgFactory()
          );
        // Outside bounding rect -> bg; top/bottom caps -> narrow chamfered fill; middle band -> center (referenced ONCE)
        return makeCond(
          'x',
          xMin - 1,
          makeCond(
            'x',
            xMax,
            bgFactory(),
            makeCond(
              'y',
              yMin - 1,
              makeCond(
                'y',
                yMax,
                bgFactory(),
                makeCond(
                  'y',
                  capYMin - 1,
                  makeCond('y', capYMax, capBand(), center),
                  capBand()
                )
              ),
              bgFactory()
            )
          ),
          bgFactory()
        );
      };

      const ringFill = (r: number): RuleNode =>
        r % 2 === 1 && node.altRing
          ? unrollInner(node.altRing, doc, fnMap, stack, depth + 1)
          : unrollInner(node.inside, doc, fnMap, stack, depth + 1);

      const bgFor = (r: number): RuleNode =>
        r === 0
          ? unrollInner(node.outside, doc, fnMap, stack, depth + 1)
          : ringFill(r - 1);

      let acc: RuleNode = unrollInner(node.inside, doc, fnMap, stack, depth + 1);
      for (let r = rings - 1; r >= 0; r--) {
        const shrink = r * ringStep;
        const xMin = Math.round(node.xMin + shrink);
        const xMax = Math.round(node.xMax - shrink);
        const yMin = Math.round(node.yMin + shrink);
        const yMax = Math.round(node.yMax - shrink);
        if (xMin >= xMax || yMin >= yMax) continue;

        if (node.shape === 'diamond') {
          acc = buildOctagonRing(xMin, xMax, yMin, yMax, acc, () => ringFill(r), () => bgFor(r));
        } else {
          // For rect: ring r paints bg outside its rect, and passes acc (ring r+1) inside
          const centerNode = r === rings - 1 ? ringFill(r) : acc;
          acc = buildRectRing(xMin, xMax, yMin, yMax, centerNode, () => bgFor(r));
        }
      }
      return acc;
    }
    case 'functionCall': {
      const fnDef = fnMap.get(node.fnId);
      if (!fnDef) return makeLeaf('Set', 0);
      const maxRec = clampInt(node.recursionDepth ?? 0, 0, 5);
      const usedCount = stack.get(node.fnId) ?? 0;
      if (usedCount > maxRec) {
        return node.recursionBase
          ? unrollInner(node.recursionBase, doc, fnMap, stack, depth + 1)
          : makeLeaf('Set', 0);
      }

      const nextStack = new Map(stack);
      nextStack.set(node.fnId, usedCount + 1);
      const oShift = (node.offsetShift ?? 0) * (usedCount + 1);
      const tShift = (node.thresholdShift ?? 0) * (usedCount + 1);
      const substituted = cloneAndShiftNode(
        fnDef.body,
        oShift,
        tShift,
        node.slotArgs,
        node.recursionBase,
        maxRec > 0 ? maxRec - 1 : 0,
        fnDef.id
      );
      return unrollInner(substituted, doc, fnMap, nextStack, depth + 1);
    }
  }
}

/**
 * Compile a node directly into flatNodes with full ancestor provenance & spatial handles.
 */
function compileNode(
  node: RuleNode,
  ctx: CompileContext,
  ancestors: string[],
  depth: number,
  bbox: BBox,
  channelConstraint?: number
): number {
  if (depth > ctx.maxDepth) ctx.maxDepth = depth;
  const lineage = [...ancestors, node.id];

  // Reserve slots for every open branch so final nodeCount NEVER exceeds MAX_COMPILED_NODES
  if (ctx.flatNodes.length + ctx.pendingBranches >= MAX_COMPILED_NODES - 2 || depth > 96) {
    if (!ctx.truncated) {
      ctx.truncated = true;
      ctx.warnings.push(
        depth > 96
          ? 'Tree depth exceeded 96 — truncated branch with - Set 0.'
          : `Compiled tree exceeded ${MAX_COMPILED_NODES} node limit — truncated remaining branches.`
      );
    }
    return emitLeaf('Set', 0, ctx, node.id, lineage, channelConstraint);
  }

  switch (node.kind) {
    case 'leaf':
      return emitLeaf(node.predictor, node.offset, ctx, node.id, lineage, channelConstraint);

    case 'slotPlaceholder':
      ctx.warnings.push(`Unbound slotPlaceholder #${node.slotIndex} compiled as - Set 0.`);
      return emitLeaf('Set', 0, ctx, node.id, lineage, channelConstraint);

    case 'condition': {
      const op: CompareOp = node.op ?? '>';
      if (op === '>') {
        return emitRawCondition(
          node.property,
          node.threshold,
          (b, c) => compileNode(node.thenBranch, ctx, lineage, depth + 1, b, c),
          (b, c) => compileNode(node.elseBranch, ctx, lineage, depth + 1, b, c),
          ctx,
          node.id,
          lineage,
          bbox,
          channelConstraint,
          node.label ?? `${node.property} > ${node.threshold}`,
          true
        );
      }
      if (op === '>=') {
        return emitRawCondition(
          node.property,
          node.threshold - 1,
          (b, c) => compileNode(node.thenBranch, ctx, lineage, depth + 1, b, c),
          (b, c) => compileNode(node.elseBranch, ctx, lineage, depth + 1, b, c),
          ctx,
          node.id,
          lineage,
          bbox,
          channelConstraint,
          node.label ?? `${node.property} >= ${node.threshold}`,
          true
        );
      }
      if (op === '<') {
        return emitRawCondition(
          node.property,
          node.threshold - 1,
          (b, c) => compileNode(node.elseBranch, ctx, lineage, depth + 1, b, c),
          (b, c) => compileNode(node.thenBranch, ctx, lineage, depth + 1, b, c),
          ctx,
          node.id,
          lineage,
          bbox,
          channelConstraint,
          node.label ?? `${node.property} < ${node.threshold}`,
          true
        );
      }
      if (op === '<=') {
        return emitRawCondition(
          node.property,
          node.threshold,
          (b, c) => compileNode(node.elseBranch, ctx, lineage, depth + 1, b, c),
          (b, c) => compileNode(node.thenBranch, ctx, lineage, depth + 1, b, c),
          ctx,
          node.id,
          lineage,
          bbox,
          channelConstraint,
          node.label ?? `${node.property} <= ${node.threshold}`,
          true
        );
      }
      if (op === '==') {
        // prop > (T - 1) ? (prop > T ? else : then) : else
        return emitRawCondition(
          node.property,
          node.threshold - 1,
          (b, c) =>
            emitRawCondition(
              node.property,
              node.threshold,
              (b2, c2) => compileNode(node.elseBranch, ctx, lineage, depth + 2, b2, c2),
              (b2, c2) => compileNode(node.thenBranch, ctx, lineage, depth + 2, b2, c2),
              ctx,
              node.id,
              lineage,
              b,
              c,
              `${node.property} == ${node.threshold}`,
              false
            ),
          (b, c) => compileNode(node.elseBranch, ctx, lineage, depth + 1, b, c),
          ctx,
          node.id,
          lineage,
          bbox,
          channelConstraint,
          node.label ?? `${node.property} == ${node.threshold}`,
          false
        );
      }
      // != : prop > (T - 1) ? (prop > T ? then : else) : then
      return emitRawCondition(
        node.property,
        node.threshold - 1,
        (b, c) =>
          emitRawCondition(
            node.property,
            node.threshold,
            (b2, c2) => compileNode(node.thenBranch, ctx, lineage, depth + 2, b2, c2),
            (b2, c2) => compileNode(node.elseBranch, ctx, lineage, depth + 2, b2, c2),
            ctx,
            node.id,
            lineage,
            b,
            c,
            `${node.property} != ${node.threshold}`,
            false
          ),
        (b, c) => compileNode(node.thenBranch, ctx, lineage, depth + 1, b, c),
        ctx,
        node.id,
        lineage,
        bbox,
        channelConstraint,
        node.label ?? `${node.property} != ${node.threshold}`,
        false
      );
    }

    case 'colorSwatch': {
      const sw = unrollColorSwatch(
        node.rgb,
        node.matchActiveColorSpace,
        node.predictor,
        node.alphaVal,
        ctx.doc
      );
      return compileNode(sw, ctx, lineage, depth + 1, bbox, channelConstraint);
    }

    case 'paletteMap': {
      const pm = unrollInner(node, ctx.doc, ctx.fnMap, ctx.activeCallStack, 0);
      return compileNode(pm, ctx, lineage, depth + 1, bbox, channelConstraint);
    }

    case 'channelSplit': {
      const buildChannelTree = (
        cNode: RuleNode,
        targetC: number,
        b: BBox
      ): number => compileNode(cNode, ctx, lineage, depth + 1, b, targetC);

      const emitRgb = (b: BBox): number =>
        emitRawCondition(
          'c',
          1,
          (b2) => buildChannelTree(node.channels.c2, 2, b2),
          (b2) =>
            emitRawCondition(
              'c',
              0,
              (b3) => buildChannelTree(node.channels.c1, 1, b3),
              (b3) => buildChannelTree(node.channels.c0, 0, b3),
              ctx,
              node.id,
              lineage,
              b2,
              channelConstraint,
              'c > 0',
              false
            ),
          ctx,
          node.id,
          lineage,
          b,
          channelConstraint,
          'c > 1',
          false
        );

      const emitWithAlpha = (b: BBox): number => {
        if (node.channels.alpha || ctx.doc.directives.alpha) {
          const alphaNode =
            node.channels.alpha ?? makeLeaf('Set', ctx.maxVal);
          return emitRawCondition(
            'c',
            2,
            (b2) => buildChannelTree(alphaNode, 3, b2),
            (b2) => emitRgb(b2),
            ctx,
            node.id,
            lineage,
            b,
            channelConstraint,
            'c > 2',
            false
          );
        }
        return emitRgb(b);
      };

      if (node.channels.hidden || ctx.doc.directives.hiddenChannel) {
        const hiddenNode = node.channels.hidden ?? makeLeaf('Set', 0);
        return emitRawCondition(
          'c',
          3,
          (b2) => buildChannelTree(hiddenNode, 4, b2),
          (b2) => emitWithAlpha(b2),
          ctx,
          node.id,
          lineage,
          bbox,
          channelConstraint,
          'c > 3',
          false
        );
      }
      return emitWithAlpha(bbox);
    }

    case 'rangeBand': {
      const lo = Math.min(node.min, node.max);
      const hi = Math.max(node.min, node.max);
      if (ctx.recordHandles && (node.property === 'x' || node.property === 'y')) {
        ctx.spatialHandles.push(
          {
            id: `${node.id}_min`,
            blockId: node.id,
            kind: node.property === 'x' ? 'x-range-min' : 'y-range-min',
            property: node.property,
            field: 'min',
            value: lo,
            xMin: bbox.xMin,
            xMax: bbox.xMax,
            yMin: bbox.yMin,
            yMax: bbox.yMax,
            label: `${node.property} min=${lo}`,
            channelConstraint,
          },
          {
            id: `${node.id}_max`,
            blockId: node.id,
            kind: node.property === 'x' ? 'x-range-max' : 'y-range-max',
            property: node.property,
            field: 'max',
            value: hi,
            xMin: bbox.xMin,
            xMax: bbox.xMax,
            yMin: bbox.yMin,
            yMax: bbox.yMax,
            label: `${node.property} max=${hi}`,
            channelConstraint,
          }
        );
      }
      return emitRawCondition(
        node.property,
        lo - 1,
        (b, c) =>
          emitRawCondition(
            node.property,
            hi,
            (b2, c2) => compileNode(node.outside, ctx, lineage, depth + 2, b2, c2),
            (b2, c2) => compileNode(node.inside, ctx, lineage, depth + 2, b2, c2),
            ctx,
            node.id,
            lineage,
            b,
            c,
            `${node.property} <= ${hi}`,
            false
          ),
        (b, c) => compileNode(node.outside, ctx, lineage, depth + 1, b, c),
        ctx,
        node.id,
        lineage,
        bbox,
        channelConstraint,
        `${node.property} >= ${lo}`,
        false
      );
    }

    case 'repeatLoop': {
      const thresholds = computeLoopThresholds(
        node.start,
        node.end,
        node.count,
        node.distribution
      );
      const bucketCount = thresholds.length + 1;
      const leaves: RuleNode[] = [];
      for (let i = 0; i < bucketCount; i++) {
        if (node.mode === 'stepped') {
          const base = node.stepBase ?? 0;
          const delta = node.stepDelta ?? 16;
          const wave = node.stepWave ?? 'linear';
          const t = bucketCount <= 1 ? 0 : i / (bucketCount - 1);
          let val = base + delta * i;
          if (wave === 'triangle') {
            const tri = t <= 0.5 ? t * 2 : (1 - t) * 2;
            val = base + delta * tri * (bucketCount - 1);
          } else if (wave === 'sine') {
            val = base + delta * Math.sin(t * Math.PI * 2);
          }
          leaves.push(makeLeaf(node.stepPredictor ?? 'Set', Math.round(val)));
        } else {
          const slot = node.slots.length > 0 ? node.slots[i % node.slots.length] : makeLeaf('Set', 0);
          leaves.push(slot);
        }
      }
      const tree = buildBalancedSplits(node.property, thresholds, leaves);
      return compileNode(tree, ctx, lineage, depth + 1, bbox, channelConstraint);
    }

    case 'causalLoop': {
      const expanded = unrollInner(node, ctx.doc, ctx.fnMap, ctx.activeCallStack, 0);
      return compileNode(expanded, ctx, lineage, depth + 1, bbox, channelConstraint);
    }

    case 'logicGroup': {
      const opA = node.opA ?? '>';
      const opB = node.opB ?? '>';
      const condBPass = (thenB: RuleNode, elseB: RuleNode): RuleNode =>
        makeCond(node.propB, node.thresholdB, thenB, elseB, opB);

      let tree: RuleNode;
      if (node.logic === 'AND') {
        tree = makeCond(
          node.propA,
          node.thresholdA,
          condBPass(node.passBranch, node.failBranch),
          node.failBranch,
          opA
        );
      } else if (node.logic === 'OR') {
        tree = makeCond(
          node.propA,
          node.thresholdA,
          node.passBranch,
          condBPass(node.passBranch, node.failBranch),
          opA
        );
      } else {
        tree = makeCond(
          node.propA,
          node.thresholdA,
          condBPass(node.failBranch, node.passBranch),
          condBPass(node.passBranch, node.failBranch),
          opA
        );
      }
      return compileNode(tree, ctx, lineage, depth + 1, bbox, channelConstraint);
    }

    case 'boxFrame': {
      if (ctx.recordHandles) {
        ctx.spatialHandles.push({
          id: `${node.id}_box`,
          blockId: node.id,
          kind: 'box',
          value: node.xMin,
          xMin: node.xMin,
          xMax: node.xMax,
          yMin: node.yMin,
          yMax: node.yMax,
          label: node.label ?? `Box [${node.xMin}..${node.xMax}, ${node.yMin}..${node.yMax}]`,
          channelConstraint,
        });
      }
      const expanded = unrollInner(node, ctx.doc, ctx.fnMap, ctx.activeCallStack, 0);
      const savedHandles = ctx.recordHandles;
      ctx.recordHandles = false;
      const idx = compileNode(expanded, ctx, lineage, depth + 1, bbox, channelConstraint);
      ctx.recordHandles = savedHandles;
      return idx;
    }

    case 'functionCall': {
      const fnDef = ctx.fnMap.get(node.fnId);
      if (!fnDef) {
        ctx.warnings.push(`Missing function definition "${node.fnId}" — compiled as - Set 0.`);
        return emitLeaf('Set', 0, ctx, node.id, lineage, channelConstraint);
      }
      const maxRec = clampInt(node.recursionDepth ?? 0, 0, 5);
      const usedCount = ctx.activeCallStack.get(node.fnId) ?? 0;
      if (usedCount > maxRec) {
        if (node.recursionBase) {
          return compileNode(node.recursionBase, ctx, lineage, depth + 1, bbox, channelConstraint);
        }
        return emitLeaf('Set', 0, ctx, node.id, lineage, channelConstraint);
      }

      const prevCount = ctx.activeCallStack.get(node.fnId) ?? 0;
      ctx.activeCallStack.set(node.fnId, prevCount + 1);
      const oShift = (node.offsetShift ?? 0) * (prevCount + 1);
      const tShift = (node.thresholdShift ?? 0) * (prevCount + 1);
      const substituted = cloneAndShiftNode(
        fnDef.body,
        oShift,
        tShift,
        node.slotArgs,
        node.recursionBase,
        maxRec > 0 ? Math.max(0, maxRec - 1) : 0,
        fnDef.id
      );
      const idx = compileNode(substituted, ctx, lineage, depth + 1, bbox, channelConstraint);
      if (prevCount === 0) ctx.activeCallStack.delete(node.fnId);
      else ctx.activeCallStack.set(node.fnId, prevCount);
      return idx;
    }
  }
}

function emitLeaf(
  predictor: PredictorName,
  offset: number,
  ctx: CompileContext,
  sourceBlockId: string,
  sourceBlockIds: string[],
  channelConstraint?: number
): number {
  const safePred: PredictorName = isValidPredictor(predictor) ? predictor : 'Set';
  if (!isValidPredictor(predictor)) {
    ctx.errors.push(`Invalid predictor "${predictor}" — defaulted to Set.`);
  }
  if (safePred === 'Weighted') ctx.usesWeighted = true;

  const index = ctx.flatNodes.length;
  ctx.flatNodes.push({
    index,
    kind: 'leaf',
    predictor: safePred,
    offset: Math.round(Number.isFinite(offset) ? offset : 0),
    sourceBlockId,
    sourceBlockIds,
    channelConstraint,
  });
  return index;
}

function emitRawCondition(
  property: string,
  threshold: number,
  buildThen: (bbox: BBox, ch?: number) => number,
  buildElse: (bbox: BBox, ch?: number) => number,
  ctx: CompileContext,
  sourceBlockId: string,
  sourceBlockIds: string[],
  bbox: BBox,
  channelConstraint: number | undefined,
  label: string,
  recordHandle: boolean
): number {
  let prop = property;
  let propIdx = getPropertyIndex(prop);
  if (propIdx < 0) {
    if (INVALID_CONDITION_PROPERTIES.has(prop)) {
      ctx.errors.push(
        `Invalid condition property "${prop}" — libjxl does NOT allow standalone ${prop} in conditions (only diffs like W-NW, N-NE, N-NN, W-WW or leaf predictors).`
      );
    } else if (!isValidConditionProperty(prop)) {
      ctx.errors.push(`Unknown condition property "${prop}" — substituted with "x".`);
    }
    prop = 'x';
    propIdx = 3;
  }

  if (propIdx === 15) ctx.usesWeighted = true; // WGH enables WP
  if (propIdx >= 16) ctx.usesPrevChannels = true;

  const t = Math.round(Number.isFinite(threshold) ? threshold : 0);

  // Enforce ISO/IEC 18181-1 MA tree split consistency:
  // If an ancestor already proved prop > T_anc (min = T_anc + 1) or prop <= T_anc (max = T_anc),
  // prune contradictory/redundant splits so djxl never rejects the bitstream!
  const bound = ctx.propBounds.get(propIdx);
  if (bound) {
    if (t < bound.min) {
      // `prop > t` is ALWAYS true!
      return buildThen(bbox, channelConstraint);
    }
    if (t >= bound.max) {
      // `prop > t` is ALWAYS false!
      return buildElse(bbox, channelConstraint);
    }
  }

  if (recordHandle && ctx.recordHandles && (prop === 'x' || prop === 'y')) {
    ctx.spatialHandles.push({
      id: `${sourceBlockId}_${prop}`,
      blockId: sourceBlockId,
      kind: prop === 'x' ? 'x-line' : 'y-line',
      property: prop,
      field: 'threshold',
      value: t,
      xMin: bbox.xMin,
      xMax: bbox.xMax,
      yMin: bbox.yMin,
      yMax: bbox.yMax,
      label,
      channelConstraint,
    });
  }

  // If opening this split would risk exceeding MAX_COMPILED_NODES, short-circuit to leaf
  if (ctx.flatNodes.length + ctx.pendingBranches + 3 > MAX_COMPILED_NODES) {
    if (!ctx.truncated) {
      ctx.truncated = true;
      ctx.warnings.push(
        `Compiled tree exceeded ${MAX_COMPILED_NODES} node limit — truncated remaining branches.`
      );
    }
    return emitLeaf('Set', 0, ctx, sourceBlockId, sourceBlockIds, channelConstraint);
  }

  const index = ctx.flatNodes.length;
  const node: FlatTreeNode = {
    index,
    kind: 'if',
    property: prop,
    propertyIndex: propIdx,
    threshold: t,
    trueIndex: index + 1,
    falseIndex: index + 1,
    sourceBlockId,
    sourceBlockIds,
    channelConstraint,
  };
  ctx.flatNodes.push(node);

  // Split ancestor bbox for spatial handles
  let thenBbox = bbox;
  let elseBbox = bbox;
  let thenCh = channelConstraint;
  let elseCh = channelConstraint;
  if (prop === 'x') {
    thenBbox = { ...bbox, xMin: Math.max(bbox.xMin, t + 1) };
    elseBbox = { ...bbox, xMax: Math.min(bbox.xMax, t) };
  } else if (prop === 'y') {
    thenBbox = { ...bbox, yMin: Math.max(bbox.yMin, t + 1) };
    elseBbox = { ...bbox, yMax: Math.min(bbox.yMax, t) };
  } else if (prop === 'c' && t >= 0 && t <= 3) {
    if (channelConstraint === undefined) {
      thenCh = t + 1;
      elseCh = t;
    }
  }

  const prevBound = bound ? { ...bound } : undefined;
  const lo = bound ? bound.min : -Infinity;
  const hi = bound ? bound.max : Infinity;

  ctx.propBounds.set(propIdx, { min: Math.max(lo, t + 1), max: hi });
  ctx.pendingBranches++;
  const trueIndex = buildThen(thenBbox, thenCh);
  ctx.pendingBranches--;

  ctx.propBounds.set(propIdx, { min: lo, max: Math.min(hi, t) });
  const falseIndex = buildElse(elseBbox, elseCh);

  if (prevBound) ctx.propBounds.set(propIdx, prevBound);
  else ctx.propBounds.delete(propIdx);

  node.trueIndex = trueIndex;
  node.falseIndex = falseIndex;
  return index;
}

function serializeFlatTree(nodes: FlatTreeNode[], startIndex = 0): string {
  const lines: string[] = [];

  function walk(idx: number, indent: number): void {
    const node = nodes[idx];
    if (!node) return;
    const pad = '  '.repeat(indent);
    if (node.kind === 'if') {
      lines.push(`${pad}if ${node.property} > ${node.threshold}`);
      walk(node.trueIndex, indent + 1);
      walk(node.falseIndex, indent + 1);
    } else {
      const off = node.offset >= 0 ? ` ${node.offset}` : ` ${node.offset}`;
      lines.push(`${pad}- ${node.predictor}${off}`);
    }
  }

  walk(startIndex, 0);
  return lines.join('\n');
}

function emitDirectivesHeader(doc: StudioDocument): string[] {
  const d = doc.directives;
  const lines: string[] = [];

  const width = Math.max(1, Math.round(d.width));
  const height = Math.max(1, Math.round(d.height));
  const bitdepth = clampInt(d.bitdepth, 1, 32);

  lines.push(`Bitdepth ${bitdepth}`);
  lines.push(`Width ${width}`);
  lines.push(`Height ${height}`);

  if (d.bufferMode === '16bit') {
    lines.push('16BitBuffers');
  } else if (d.bufferMode === '32bit') {
    lines.push('32BitBuffers');
  }

  if (d.orientation !== 1) {
    lines.push(`Orientation ${clampInt(d.orientation, 1, 8)}`);
  }

  if (d.groupShift !== 3) {
    lines.push(`GroupShift ${clampInt(d.groupShift, 0, 3)}`);
  }

  if (d.alpha) {
    lines.push('Alpha');
  }

  if (d.hiddenChannel) {
    lines.push('HiddenChannel 1');
  }

  if (d.colorSpace === 'RCT' && d.rctIndex !== 0) {
    lines.push(`RCT ${clampInt(d.rctIndex, 0, 41)}`);
  } else if (d.colorSpace === 'XYB') {
    lines.push('XYB');
    if (d.xybFactors) {
      lines.push(
        `XYBFactors ${formatFloat(d.xybFactors[0])} ${formatFloat(d.xybFactors[1])} ${formatFloat(d.xybFactors[2])}`
      );
    }
  } else if (d.colorSpace === 'CbYCr') {
    lines.push('CbYCr');
  }

  if (d.deltaPalette) {
    lines.push('DeltaPalette');
  }
  if (d.squeeze) {
    lines.push('Squeeze');
  }
  if (d.gaborish) {
    lines.push('Gaborish');
  }
  if (d.epf > 0) {
    lines.push(`EPF ${clampInt(d.epf, 0, 3)}`);
  }
  if (d.noiseLut && d.noiseLut.length === 8) {
    const vals = d.noiseLut.map((v) =>
      formatFloat(Math.max(0, Math.min(NOISE_LUT_MAX, v)))
    );
    lines.push(`Noise ${vals.join(' ')}`);
  }
  if (d.upsample !== 1) {
    lines.push(`Upsample ${d.upsample}`);
  }
  if (d.upsampleEc !== 1) {
    lines.push(`Upsample_EC ${d.upsampleEc}`);
  }
  if (d.framePos && (d.framePos[0] !== 0 || d.framePos[1] !== 0)) {
    lines.push(`FramePos ${Math.round(d.framePos[0])} ${Math.round(d.framePos[1])}`);
  }
  if (d.transferFunction === 'PQ') {
    lines.push('PQ');
  } else if (d.transferFunction === 'HLG') {
    lines.push('HLG');
  }
  if (d.primaries === 'P3') {
    lines.push('P3');
  } else if (d.primaries === 'Rec2100') {
    lines.push('Rec2100');
  }

  if (d.splineQuantAdjust !== undefined && d.splines.length > 0) {
    lines.push(`SplineQuantizationAdjustment ${Math.round(d.splineQuantAdjust)}`);
  }

  for (const spline of d.splines) {
    if (spline.points.length === 0) continue;
    const dct = synthesizeSplineDct(spline);
    lines.push('Spline');
    for (let c = 0; c < 4; c++) {
      lines.push(`  ${dct[c].map(formatFloat).join(' ')}`);
    }
    for (const pt of spline.points) {
      lines.push(`  ${formatFloat(pt.x)} ${formatFloat(pt.y)}`);
    }
    lines.push('EndSpline');
  }

  return lines;
}

export function compileDocument(doc: StudioDocument): CompiledProgram {
  const d = doc.directives;
  const frameWidth = Math.max(1, Math.round(d.width));
  const frameHeight = Math.max(1, Math.round(d.height));
  const frameOriginX = d.framePos ? Math.round(d.framePos[0]) : 0;
  const frameOriginY = d.framePos ? Math.round(d.framePos[1]) : 0;
  const canvasWidth = Math.max(1, frameWidth + frameOriginX);
  const canvasHeight = Math.max(1, frameHeight + frameOriginY);
  const groupSize = 128 << clampInt(d.groupShift, 0, 3);
  const bitdepth = clampInt(d.bitdepth, 1, 32);
  const maxVal = bitdepth >= 31 ? 0x7fffffff : (1 << bitdepth) - 1;
  const hasExtraLayers = d.extraLayers.length > 0;
  const bufferBits: 16 | 32 =
    d.bufferMode === '16bit'
      ? 16
      : d.bufferMode === '32bit'
      ? 32
      : bitdepth <= 12 && !hasExtraLayers
      ? 16
      : 32;

  const channelCount = 3 + (d.alpha ? 1 : 0) + (d.hiddenChannel ? 1 : 0);
  const fnMap = new Map(doc.functions.map((f) => [f.id, f]));

  const ctx: CompileContext = {
    doc,
    fnMap,
    flatNodes: [],
    warnings: [],
    errors: [],
    spatialHandles: [],
    truncated: false,
    maxDepth: 0,
    usesWeighted: false,
    usesPrevChannels: false,
    frameWidth,
    frameHeight,
    groupSize,
    maxVal,
    recordHandles: true,
    activeCallStack: new Map(),
    propBounds: new Map(),
    pendingBranches: 1,
  };

  const fullBbox: BBox = {
    xMin: 0,
    xMax: Math.min(frameWidth, groupSize) - 1,
    yMin: 0,
    yMax: Math.min(frameHeight, groupSize) - 1,
  };

  compileNode(doc.root, ctx, [], 0, fullBbox);

  if (frameWidth > groupSize || frameHeight > groupSize) {
    ctx.warnings.push(
      `Canvas (${frameWidth}×${frameHeight}) exceeds group size (${groupSize}×${groupSize}) — x, y, and neighbors reset at group seams (g = 21 + group_id).`
    );
  }

  const headerLines = emitDirectivesHeader(doc);
  const bodySections: string[] = [];

  if (hasExtraLayers) {
    bodySections.push('NotLast');
  }
  bodySections.push(serializeFlatTree(ctx.flatNodes));

  const extraLayers: CompiledLayer[] = [];
  for (let i = 0; i < d.extraLayers.length; i++) {
    const layer = d.extraLayers[i];
    const layerCtx: CompileContext = {
      ...ctx,
      flatNodes: [],
      spatialHandles: [],
      recordHandles: false,
      activeCallStack: new Map(),
      propBounds: new Map(),
      pendingBranches: 1,
    };
    compileNode(layer.root, layerCtx, [], 0, fullBbox);
    const layerLeaves = layerCtx.flatNodes.filter((n) => n.kind === 'leaf').length;
    const layerIfs = layerCtx.flatNodes.length - layerLeaves;
    extraLayers.push({
      id: layer.id,
      name: layer.name,
      blendMode: layer.blendMode,
      flatNodes: layerCtx.flatNodes,
      nodeCount: layerCtx.flatNodes.length,
      leafCount: layerLeaves,
      ifCount: layerIfs,
    });
    const isLast = i === d.extraLayers.length - 1;
    bodySections.push(`BlendMode ${layer.blendMode}`);
    if (d.alpha) bodySections.push('Alpha');
    if (!isLast) bodySections.push('NotLast');
    bodySections.push(serializeFlatTree(layerCtx.flatNodes));
  }

  const leafCount = ctx.flatNodes.filter((n) => n.kind === 'leaf').length;
  const ifCount = ctx.flatNodes.length - leafCount;

  const estimatedHeaderBytes =
    6 +
    (d.alpha ? 2 : 0) +
    (d.colorSpace === 'RCT' && d.rctIndex !== 0 ? 1 : 0) +
    (d.colorSpace === 'XYB' ? 4 : 0) +
    (d.noiseLut ? 10 : 0) +
    d.splines.length * 16 +
    d.extraLayers.length * 6;

  return {
    code: `${headerLines.join('\n')}\n\n${bodySections.join('\n\n')}\n`,
    flatNodes: ctx.flatNodes,
    extraLayers,
    nodeCount: ctx.flatNodes.length,
    leafCount,
    ifCount,
    maxDepth: ctx.maxDepth,
    truncated: ctx.truncated,
    warnings: ctx.warnings,
    errors: ctx.errors,
    spatialHandles: ctx.spatialHandles,
    usesWeighted: ctx.usesWeighted,
    usesPrevChannels: ctx.usesPrevChannels,
    channelCount,
    frameWidth,
    frameHeight,
    canvasWidth,
    canvasHeight,
    frameOriginX,
    frameOriginY,
    groupSize,
    bufferBits,
    estimatedHeaderBytes,
  };
}
