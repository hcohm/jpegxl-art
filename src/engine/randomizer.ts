import { compileDocument } from './compiler';
import { evaluateDocument } from './evaluator';
import type {
  BoundedRandomOptions,
  BoundedRandomResult,
  JxlDirectives,
  PredictorName,
  RuleNode,
  StudioDocument,
  StudioSpline,
} from './types';
import { uid } from './types';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.round(clamp(v, lo, hi));
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

function randInt(rng: () => number, lo: number, hi: number): number {
  if (hi <= lo) return lo;
  return lo + Math.floor(rng() * (hi - lo + 1));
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

type PaletteScheme =
  | 'analogous'
  | 'complementary'
  | 'triadic'
  | 'split'
  | 'warmDusk'
  | 'mineral'
  | 'cosmos';

function generateHarmoniousPalette(
  rng: () => number,
  count: number
): Array<[number, number, number]> {
  const scheme = pick<PaletteScheme>(rng, [
    'analogous',
    'complementary',
    'triadic',
    'split',
    'warmDusk',
    'mineral',
    'cosmos',
  ]);
  const baseHue = rng() * 360;
  const hueOffsets: number[] = (() => {
    switch (scheme) {
      case 'analogous':
        return [0, 24, -22, 42, -40, 14];
      case 'complementary':
        return [0, 180, 14, 194, -12, 168];
      case 'triadic':
        return [0, 120, 240, 18, 138, 258];
      case 'split':
        return [0, 150, 210, 18, 165, 225];
      case 'warmDusk':
        return [0, 18, 36, -24, 210, 228]; // anchored below
      case 'mineral':
        return [0, 15, 168, 184, 38, 196];
      case 'cosmos':
        return [0, 26, -34, 145, 58, -18];
    }
  })();

  const anchorHue =
    scheme === 'warmDusk'
      ? 22 + rng() * 24
      : scheme === 'mineral'
      ? 18 + rng() * 18
      : scheme === 'cosmos'
      ? 235 + rng() * 45
      : baseHue;

  const colors: Array<[number, number, number]> = [];
  const lumMin = 0.14;
  const lumMax = 0.84;
  for (let i = 0; i < count; i++) {
    const t = count <= 1 ? 0.5 : i / (count - 1);
    const l = lumMin + (lumMax - lumMin) * t + (rng() - 0.5) * 0.08;
    const s = 0.44 + rng() * 0.36;
    const h = anchorHue + hueOffsets[i % hueOffsets.length] + (rng() - 0.5) * 8;
    colors.push(hslToRgb(h, clamp(s, 0.32, 0.86), clamp(l, 0.12, 0.88)));
  }
  return colors;
}

function jitterColor(
  rng: () => number,
  rgb: [number, number, number],
  amount: number,
  maxVal: number
): [number, number, number] {
  const is8 = maxVal === 255 || (rgb[0] <= 255 && rgb[1] <= 255 && rgb[2] <= 255);
  const scale = is8 ? 1 : 255 / Math.max(1, maxVal);
  const [h, s, l] = rgbToHsl(rgb[0] * scale, rgb[1] * scale, rgb[2] * scale);
  const nextH = h + (rng() * 2 - 1) * (20 + amount * 140);
  const nextS = clamp(s + (rng() * 2 - 1) * (0.08 + amount * 0.24), 0.16, 0.9);
  const nextL = clamp(l + (rng() * 2 - 1) * (0.07 + amount * 0.22), 0.1, 0.9);
  const [nr, ng, nb] = hslToRgb(nextH, nextS, nextL);
  if (is8) return [nr, ng, nb];
  return [
    Math.round((nr / 255) * maxVal),
    Math.round((ng / 255) * maxVal),
    Math.round((nb / 255) * maxVal),
  ];
}

interface AncestorBounds {
  xLo: number;
  xHi: number;
  yLo: number;
  yHi: number;
  propBounds: Map<string, [number, number]>;
  channelContext: number | null;
  hasWeighted: boolean;
}

function cloneBounds(b: AncestorBounds): AncestorBounds {
  return {
    xLo: b.xLo,
    xHi: b.xHi,
    yLo: b.yLo,
    yHi: b.yHi,
    propBounds: new Map(Array.from(b.propBounds.entries()).map(([k, v]) => [k, [v[0], v[1]]])),
    channelContext: b.channelContext,
    hasWeighted: b.hasWeighted,
  };
}

function narrowPropBound(b: AncestorBounds, prop: string, lo: number, hi: number): AncestorBounds {
  const nb = cloneBounds(b);
  const prev = nb.propBounds.get(prop) ?? [-Infinity, Infinity];
  nb.propBounds.set(prop, [Math.max(prev[0], lo), Math.min(prev[1], hi)]);
  if (prop === 'x') {
    nb.xLo = Math.max(nb.xLo, lo);
    nb.xHi = Math.min(nb.xHi, hi);
  } else if (prop === 'y') {
    nb.yLo = Math.max(nb.yLo, lo);
    nb.yHi = Math.min(nb.yHi, hi);
  } else if (prop === 'c' && lo === hi && lo >= 0 && lo <= 4) {
    nb.channelContext = lo;
  }
  return nb;
}

function getSafeDomain(
  prop: string,
  bounds: AncestorBounds,
  maxSample: number
): [number, number] | null {
  const inherited = bounds.propBounds.get(prop) ?? [-Infinity, Infinity];
  let domLo = -Infinity;
  let domHi = Infinity;
  if (prop === 'x') {
    domLo = bounds.xLo + 6;
    domHi = bounds.xHi - 6;
  } else if (prop === 'y') {
    domLo = bounds.yLo + 6;
    domHi = bounds.yHi - 6;
  } else if (prop === 'c') {
    return null; // preserve structural channel splits
  } else if (prop === 'g') {
    return null;
  } else if (prop === 'N' || prop === 'W' || prop === '|N|' || prop === '|W|' || prop === 'W+N-NW') {
    domLo = Math.round(maxSample * 0.08);
    domHi = Math.round(maxSample * 0.92);
  } else if (prop === 'W-NW' || prop === 'NW-N' || prop === 'N-NE' || prop === 'N-NN' || prop === 'W-WW') {
    domLo = -36;
    domHi = 36;
  } else if (prop === 'WGH') {
    domLo = -96;
    domHi = 96;
  } else if (prop.startsWith('Prev') || prop.startsWith('PPrev')) {
    if (bounds.channelContext === null || bounds.channelContext <= 0) return null;
    domLo = prop.includes('Err') ? -36 : Math.round(maxSample * 0.08);
    domHi = prop.includes('Err') ? 36 : Math.round(maxSample * 0.92);
  } else {
    return null;
  }

  const lo = Math.max(domLo, Number.isFinite(inherited[0]) ? inherited[0] + 1 : -Infinity);
  const hi = Math.min(domHi, Number.isFinite(inherited[1]) ? inherited[1] - 1 : Infinity);
  if (hi <= lo) return null;
  return [Math.round(lo), Math.round(hi)];
}

const SAFE_NEIGHBOR_PREDICTORS: readonly PredictorName[] = [
  'W',
  'N',
  'AvgW+N',
  'Select',
  'Gradient',
  'AvgW+NW',
  'AvgN+NW',
  'AvgN+NE',
  'AvgAll',
];

function mutateNode(
  node: RuleNode,
  rng: () => number,
  amount: number,
  palette: Array<[number, number, number]>,
  bounds: AncestorBounds,
  maxSample: number,
  lockStructure: boolean,
  lockColors: boolean
): RuleNode {
  const isRemix = amount > 0.30;
  const maxOffset = amount <= 0.30 ? 8 : 20;

  switch (node.kind) {
    case 'leaf': {
      if (node.predictor === 'Set') {
        if (lockColors) return { ...node, id: uid('l') };
        const jitter = Math.round((rng() * 2 - 1) * (16 + amount * 64));
        return {
          ...node,
          id: uid('l'),
          offset: clampInt(node.offset + jitter, 0, maxSample),
        };
      }
      let nextPred: PredictorName = node.predictor;
      if (!lockStructure && isRemix && rng() < (amount - 0.25) * 0.45) {
        nextPred =
          node.predictor === 'Weighted' && rng() < 0.7
            ? 'Weighted'
            : pick(rng, SAFE_NEIGHBOR_PREDICTORS);
      }
      const nextOff = lockColors
        ? node.offset
        : clampInt(node.offset + Math.round((rng() * 2 - 1) * (2 + amount * 8)), -maxOffset, maxOffset);
      return {
        ...node,
        id: uid('l'),
        predictor: nextPred,
        offset: nextOff,
      };
    }

    case 'colorSwatch': {
      if (lockColors) return { ...node, id: uid('sw'), rgb: [...node.rgb] };
      const nextRgb =
        isRemix && rng() < amount * 0.7
          ? pick(rng, palette)
          : jitterColor(rng, node.rgb, amount, maxSample);
      return {
        ...node,
        id: uid('sw'),
        rgb: [nextRgb[0], nextRgb[1], nextRgb[2]],
      };
    }

    case 'paletteMap': {
      let nextStops = node.stops.map((s) => [...s] as [number, number, number]);
      if (!lockColors) {
        if (isRemix && rng() < amount * 0.75) {
          const stopCount = node.stops.length >= 3 ? 3 : 2;
          nextStops = palette.slice(0, stopCount).map((c) => [...c] as [number, number, number]);
        } else {
          nextStops = node.stops.map((s) => jitterColor(rng, s, amount, maxSample));
        }
      }
      const nextSteps =
        !lockStructure && isRemix && rng() < 0.45
          ? clampInt(node.steps + randInt(rng, -1, 2), 3, 8)
          : node.steps;
      return {
        ...node,
        id: uid('pm'),
        steps: nextSteps,
        stops: nextStops,
      };
    }

    case 'channelSplit':
      return {
        ...node,
        id: uid('cs'),
        channels: {
          c0: mutateNode(node.channels.c0, rng, amount, palette, { ...cloneBounds(bounds), channelContext: 0 }, maxSample, lockStructure, lockColors),
          c1: mutateNode(node.channels.c1, rng, amount, palette, { ...cloneBounds(bounds), channelContext: 1 }, maxSample, lockStructure, lockColors),
          c2: mutateNode(node.channels.c2, rng, amount, palette, { ...cloneBounds(bounds), channelContext: 2 }, maxSample, lockStructure, lockColors),
          alpha: node.channels.alpha
            ? mutateNode(node.channels.alpha, rng, amount, palette, { ...cloneBounds(bounds), channelContext: 3 }, maxSample, lockStructure, lockColors)
            : undefined,
          hidden: node.channels.hidden
            ? mutateNode(node.channels.hidden, rng, amount, palette, { ...cloneBounds(bounds), channelContext: 4 }, maxSample, lockStructure, lockColors)
            : undefined,
        },
      };

    case 'condition': {
      let nextThresh = node.threshold;
      const dom = getSafeDomain(node.property, bounds, maxSample);
      if (dom) {
        const span = dom[1] - dom[0];
        const maxStep = Math.max(1, Math.round(span * (0.08 + amount * 0.35)));
        nextThresh = clampInt(node.threshold + Math.round((rng() * 2 - 1) * maxStep), dom[0], dom[1]);
      }

      const thenBounds = narrowPropBound(bounds, node.property, nextThresh + 1, Infinity);
      const elseBounds = narrowPropBound(bounds, node.property, -Infinity, nextThresh);

      return {
        ...node,
        id: uid('c'),
        threshold: nextThresh,
        thenBranch: mutateNode(node.thenBranch, rng, amount, palette, thenBounds, maxSample, lockStructure, lockColors),
        elseBranch: mutateNode(node.elseBranch, rng, amount, palette, elseBounds, maxSample, lockStructure, lockColors),
      };
    }

    case 'rangeBand': {
      let nextMin = node.min;
      let nextMax = node.max;
      const dom = getSafeDomain(node.property, bounds, maxSample);
      if (dom && dom[1] - dom[0] >= 12) {
        const span = dom[1] - dom[0];
        const shift = Math.round((rng() * 2 - 1) * span * (0.05 + amount * 0.16));
        const width = clampInt(node.max - node.min, 8, Math.max(8, Math.floor(span * 0.7)));
        nextMin = clampInt(node.min + shift, dom[0], dom[1] - width);
        nextMax = nextMin + width;
      }
      const inBounds = narrowPropBound(bounds, node.property, nextMin, nextMax);
      return {
        ...node,
        id: uid('rb'),
        min: nextMin,
        max: nextMax,
        inside: mutateNode(node.inside, rng, amount, palette, inBounds, maxSample, lockStructure, lockColors),
        outside: mutateNode(node.outside, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors),
      };
    }

    case 'repeatLoop': {
      const nextCount =
        !lockStructure && isRemix && rng() < 0.65
          ? clampInt(node.count + randInt(rng, -2, 3), 2, 12)
          : node.count;
      const nextDist =
        !lockStructure && isRemix && rng() < 0.45
          ? pick(rng, ['even', 'golden', 'halving', 'easeInOut'] as const)
          : node.distribution;
      const nextWave =
        !lockStructure && isRemix && node.mode === 'stepped' && rng() < 0.5
          ? pick(rng, ['linear', 'triangle', 'sine'] as const)
          : node.stepWave;
      const nextStepBase =
        !lockColors && node.mode === 'stepped'
          ? clampInt((node.stepBase ?? 60) + randInt(rng, -18, 18), 0, maxSample)
          : node.stepBase;
      const nextStepDelta =
        !lockColors && node.mode === 'stepped'
          ? clampInt((node.stepDelta ?? 12) + randInt(rng, -6, 6), -20, 20)
          : node.stepDelta;
      return {
        ...node,
        id: uid('rl'),
        count: nextCount,
        distribution: nextDist,
        stepWave: nextWave,
        stepBase: nextStepBase,
        stepDelta: nextStepDelta,
        slots: node.slots.map((s) =>
          mutateNode(s, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors)
        ),
      };
    }

    case 'causalLoop': {
      const nextStep = clampInt(
        node.step + Math.round((rng() * 2 - 1) * (2 + amount * 6)),
        1,
        Math.min(20, maxOffset)
      );
      const nextWgh =
        node.variant === 'turbulence'
          ? clampInt((node.wghThreshold ?? 2) + randInt(rng, -4, 4), -48, 48)
          : node.wghThreshold;
      const nextExcite =
        node.variant === 'turbulence' && !lockColors
          ? clampInt((node.exciteOffset ?? 14) + randInt(rng, -6, 6), -maxOffset, maxOffset)
          : node.exciteOffset;
      const nextDamp =
        node.variant === 'turbulence' && !lockColors
          ? clampInt((node.dampOffset ?? -6) + randInt(rng, -4, 4), -maxOffset, maxOffset)
          : node.dampOffset;
      return {
        ...node,
        id: uid('cl'),
        step: nextStep,
        wghThreshold: nextWgh,
        exciteOffset: nextExcite,
        dampOffset: nextDamp,
        triggerBranch: node.triggerBranch
          ? mutateNode(node.triggerBranch, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors)
          : undefined,
        fallbackBranch: node.fallbackBranch
          ? mutateNode(node.fallbackBranch, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors)
          : undefined,
      };
    }

    case 'logicGroup': {
      const nextLogic =
        !lockStructure && isRemix && rng() < 0.4
          ? pick(rng, ['AND', 'OR', 'XOR'] as const)
          : node.logic;
      const domA = getSafeDomain(node.propA, bounds, maxSample);
      const domB = getSafeDomain(node.propB, bounds, maxSample);
      const threshA = domA
        ? clampInt(node.thresholdA + Math.round((rng() * 2 - 1) * Math.max(2, (domA[1] - domA[0]) * amount * 0.25)), domA[0], domA[1])
        : node.thresholdA;
      const threshB = domB
        ? clampInt(node.thresholdB + Math.round((rng() * 2 - 1) * Math.max(2, (domB[1] - domB[0]) * amount * 0.25)), domB[0], domB[1])
        : node.thresholdB;
      return {
        ...node,
        id: uid('lg'),
        logic: nextLogic,
        thresholdA: threshA,
        thresholdB: threshB,
        passBranch: mutateNode(node.passBranch, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors),
        failBranch: mutateNode(node.failBranch, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors),
      };
    }

    case 'boxFrame': {
      const nextRings =
        !lockStructure && isRemix && rng() < 0.55
          ? clampInt(node.rings + randInt(rng, -1, 1), 2, 5)
          : clampInt(node.rings, 1, 5);
      const nextShape =
        !lockStructure && isRemix && rng() < 0.35
          ? (node.shape === 'diamond' ? 'rect' : 'diamond')
          : node.shape;
      const dx = Math.round((rng() * 2 - 1) * 18 * amount);
      const dy = Math.round((rng() * 2 - 1) * 18 * amount);
      const xMin = clampInt(node.xMin + dx, bounds.xLo, bounds.xHi - 24);
      const xMax = clampInt(node.xMax - dx, xMin + 24, bounds.xHi);
      const yMin = clampInt(node.yMin + dy, bounds.yLo, bounds.yHi - 24);
      const yMax = clampInt(node.yMax - dy, yMin + 24, bounds.yHi);
      return {
        ...node,
        id: uid('bf'),
        shape: nextShape,
        rings: nextRings,
        xMin,
        xMax,
        yMin,
        yMax,
        inside: mutateNode(node.inside, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors),
        altRing: node.altRing
          ? mutateNode(node.altRing, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors)
          : undefined,
        outside: mutateNode(node.outside, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors),
      };
    }

    case 'functionCall':
      return {
        ...node,
        id: uid('fc'),
        offsetShift: lockColors
          ? node.offsetShift
          : clampInt((node.offsetShift ?? 12) + randInt(rng, -6, 6), -20, 20),
        slotArgs: node.slotArgs.map((s) =>
          mutateNode(s, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors)
        ),
        recursionBase: node.recursionBase
          ? mutateNode(node.recursionBase, rng, amount, palette, cloneBounds(bounds), maxSample, lockStructure, lockColors)
          : undefined,
      };

    case 'slotPlaceholder':
      return { ...node, id: uid('sp') };
  }
}

function makeSw(rgb: [number, number, number]): RuleNode {
  return {
    kind: 'colorSwatch',
    id: uid('sw'),
    rgb: [rgb[0], rgb[1], rgb[2]],
    matchActiveColorSpace: true,
    predictor: 'Set',
  };
}

function buildArchetypeDocument(
  baseDoc: StudioDocument,
  rng: () => number,
  amount: number,
  lockColors: boolean,
  lockDirectives: boolean
): StudioDocument {
  const directives: JxlDirectives = lockDirectives
    ? { ...baseDoc.directives, splines: [...baseDoc.directives.splines], extraLayers: [...baseDoc.directives.extraLayers] }
    : {
        ...baseDoc.directives,
        width: baseDoc.directives.width >= 64 ? baseDoc.directives.width : 512,
        height: baseDoc.directives.height >= 64 ? baseDoc.directives.height : 512,
        bitdepth: 8,
        bufferMode: 'auto',
        groupShift: 3,
        alpha: false,
        hiddenChannel: false,
        deltaPalette: false,
        squeeze: false,
        colorSpace: 'RGB',
        rctIndex: 0,
        orientation: 1,
        epf: rng() < 0.45 ? (pick(rng, [0, 1, 2]) as 0 | 1 | 2) : 0,
        gaborish: rng() < 0.3,
        splines: [],
        extraLayers: [],
      };

  const w = directives.width;
  const h = directives.height;
  const palette = lockColors
    ? [
        [34, 48, 72] as [number, number, number],
        [72, 134, 152] as [number, number, number],
        [218, 168, 92] as [number, number, number],
        [232, 108, 84] as [number, number, number],
        [242, 232, 208] as [number, number, number],
      ]
    : generateHarmoniousPalette(rng, 5);

  const archetype = pick(rng, [
    'horizon',
    'tartan',
    'quadrant',
    'portal',
    'turbulence',
    'sierpinski',
    'mondrian',
  ] as const);

  let title = 'Fresh Discovery';
  let root: RuleNode;

  switch (archetype) {
    case 'horizon': {
      title = 'Horizon & Causal Waves';
      const hy = clampInt(h * (0.42 + rng() * 0.24), Math.floor(h * 0.2), Math.floor(h * 0.8));
      root = {
        kind: 'condition',
        id: uid('c'),
        label: 'Horizon',
        property: 'y',
        op: '>',
        threshold: hy,
        elseBranch: {
          kind: 'paletteMap',
          id: uid('pm'),
          property: 'y',
          min: 0,
          max: hy,
          steps: randInt(rng, 4, 7),
          stops: [palette[0], palette[2], palette[4]],
          matchActiveColorSpace: true,
        },
        thenBranch: {
          kind: 'channelSplit',
          id: uid('cs'),
          channels: {
            c0: {
              kind: 'causalLoop',
              id: uid('cl'),
              variant: 'sawtooth',
              direction: 'W',
              step: randInt(rng, 2, 7),
              maxVal: randInt(rng, 150, 210),
              resetVal: randInt(rng, 20, 60),
            },
            c1: makeSw(palette[1]),
            c2: {
              kind: 'paletteMap',
              id: uid('pm'),
              property: 'y',
              min: hy + 1,
              max: h - 1,
              steps: 4,
              stops: [palette[1], palette[0]],
              matchActiveColorSpace: true,
            },
          },
        },
      };
      break;
    }

    case 'tartan': {
      title = 'Woven Repeat Tartan';
      const countX = randInt(rng, 4, Math.min(10, Math.round(4 + amount * 6)));
      const countY = randInt(rng, 4, Math.min(10, Math.round(4 + amount * 6)));
      root = {
        kind: 'repeatLoop',
        id: uid('rl'),
        property: 'x',
        start: 0,
        end: w - 1,
        count: countX,
        distribution: pick(rng, ['even', 'golden', 'easeInOut'] as const),
        mode: 'alternating',
        slots: [
          {
            kind: 'repeatLoop',
            id: uid('rl'),
            property: 'y',
            start: 0,
            end: h - 1,
            count: countY,
            distribution: pick(rng, ['even', 'halving', 'easeInOut'] as const),
            mode: 'alternating',
            slots: [makeSw(palette[0]), makeSw(palette[2]), makeSw(palette[3])],
          },
          {
            kind: 'repeatLoop',
            id: uid('rl'),
            property: 'y',
            start: 0,
            end: h - 1,
            count: countY,
            distribution: 'even',
            mode: 'alternating',
            slots: [makeSw(palette[1]), makeSw(palette[4])],
          },
        ],
      };
      break;
    }

    case 'quadrant': {
      title = 'Quadrant XOR Mirror';
      const sx = clampInt(w * (0.35 + rng() * 0.3), 16, w - 16);
      const sy = clampInt(h * (0.35 + rng() * 0.3), 16, h - 16);
      root = {
        kind: 'logicGroup',
        id: uid('lg'),
        logic: 'XOR',
        propA: 'x',
        thresholdA: sx,
        propB: 'y',
        thresholdB: sy,
        passBranch: {
          kind: 'paletteMap',
          id: uid('pm'),
          property: 'x',
          min: 0,
          max: w - 1,
          steps: randInt(rng, 3, 6),
          stops: [palette[2], palette[4]],
          matchActiveColorSpace: true,
        },
        failBranch: {
          kind: 'boxFrame',
          id: uid('bf'),
          shape: pick(rng, ['rect', 'diamond'] as const),
          xMin: Math.round(w * 0.1),
          xMax: Math.round(w * 0.9),
          yMin: Math.round(h * 0.1),
          yMax: Math.round(h * 0.9),
          rings: randInt(rng, 2, 4),
          ringStep: Math.max(8, Math.round(Math.min(w, h) * 0.08)),
          inside: makeSw(palette[0]),
          altRing: makeSw(palette[3]),
          outside: makeSw(palette[1]),
        },
      };
      break;
    }

    case 'portal': {
      title = 'Concentric Portal';
      const rings = randInt(rng, 3, 5);
      const step = Math.max(10, Math.round(Math.min(w, h) * 0.075));
      root = {
        kind: 'boxFrame',
        id: uid('bf'),
        shape: pick(rng, ['rect', 'diamond'] as const),
        xMin: Math.round(w * 0.08),
        xMax: Math.round(w * 0.92),
        yMin: Math.round(h * 0.08),
        yMax: Math.round(h * 0.92),
        rings,
        ringStep: step,
        inside: {
          kind: 'paletteMap',
          id: uid('pm'),
          property: 'y',
          min: Math.round(h * 0.15),
          max: Math.round(h * 0.85),
          steps: randInt(rng, 4, 6),
          stops: [palette[1], palette[4]],
          matchActiveColorSpace: true,
        },
        altRing: makeSw(palette[2]),
        outside: makeSw(palette[0]),
      };
      break;
    }

    case 'turbulence': {
      title = 'Turbulence Cloudscape';
      if (!lockDirectives) {
        directives.colorSpace = 'RCT';
        directives.rctIndex = pick(rng, [0, 6, 10]);
        if (directives.rctIndex === 0) directives.colorSpace = 'RGB';
        directives.epf = 2;
      }
      root = {
        kind: 'channelSplit',
        id: uid('cs'),
        channels: {
          c0: {
            kind: 'causalLoop',
            id: uid('cl'),
            variant: 'turbulence',
            direction: 'W',
            step: randInt(rng, 2, 6),
            maxVal: 200,
            resetVal: 60,
            wghThreshold: randInt(rng, -12, 12),
            exciteOffset: randInt(rng, 6, 16),
            dampOffset: -randInt(rng, 4, 12),
          },
          c1: {
            kind: 'paletteMap',
            id: uid('pm'),
            property: 'y',
            min: 0,
            max: h - 1,
            steps: 4,
            stops: [palette[1], palette[3]],
            matchActiveColorSpace: true,
          },
          c2: makeSw(palette[0]),
        },
      };
      break;
    }

    case 'sierpinski': {
      title = 'Sierpinski Tapestry';
      root = {
        kind: 'condition',
        id: uid('c'),
        property: 'y',
        op: '>',
        threshold: 0,
        elseBranch: makeSw(palette[2]),
        thenBranch: {
          kind: 'logicGroup',
          id: uid('lg'),
          logic: 'XOR',
          propA: 'W',
          thresholdA: randInt(rng, 60, 140),
          propB: 'N',
          thresholdB: randInt(rng, 60, 140),
          passBranch: makeSw(palette[4]),
          failBranch: makeSw(palette[0]),
        },
      };
      break;
    }

    case 'mondrian':
    default: {
      title = 'Geometric Mondrian';
      const sx1 = clampInt(w * (0.25 + rng() * 0.2), 16, w - 32);
      const sx2 = clampInt(w * (0.62 + rng() * 0.18), sx1 + 16, w - 16);
      const sy1 = clampInt(h * (0.28 + rng() * 0.2), 16, h - 32);
      const sy2 = clampInt(h * (0.65 + rng() * 0.16), sy1 + 16, h - 16);

      if (!lockDirectives && rng() < 0.55) {
        const spline: StudioSpline = {
          id: uid('sp'),
          name: 'Accent Arc',
          points: [
            { x: Math.round(w * 0.12), y: Math.round(h * (0.25 + rng() * 0.5)) },
            { x: Math.round(w * 0.5), y: Math.round(h * (0.18 + rng() * 0.64)) },
            { x: Math.round(w * 0.88), y: Math.round(h * (0.25 + rng() * 0.5)) },
          ],
          colorStart: [160, 110, 40],
          colorEnd: [60, 130, 180],
          colorWaveAmp: 12,
          colorWaveFreq: 1,
          sigmaBase: 3.5,
          sigmaEnd: 2.0,
          sigmaWaveAmp: 0.6,
          sigmaWaveFreq: 2,
        };
        directives.splines = [spline];
      }

      root = {
        kind: 'condition',
        id: uid('c'),
        property: 'x',
        op: '>',
        threshold: sx1,
        elseBranch: {
          kind: 'condition',
          id: uid('c'),
          property: 'y',
          op: '>',
          threshold: sy1,
          thenBranch: makeSw(palette[3]),
          elseBranch: makeSw(palette[0]),
        },
        thenBranch: {
          kind: 'condition',
          id: uid('c'),
          property: 'x',
          op: '>',
          threshold: sx2,
          thenBranch: makeSw(palette[1]),
          elseBranch: {
            kind: 'condition',
            id: uid('c'),
            property: 'y',
            op: '>',
            threshold: sy2,
            thenBranch: makeSw(palette[4]),
            elseBranch: makeSw(palette[2]),
          },
        },
      };
      break;
    }
  }

  return {
    version: 1,
    title,
    directives,
    functions: [],
    root,
  };
}

function measureVisualQuality(doc: StudioDocument): {
  ok: boolean;
  distinctBuckets: number;
  lumStd: number;
  meanAdjNoise: number;
  nodeCount: number;
  overflow16: number;
  errors: number;
} {
  const compiled = compileDocument(doc);
  const ev = evaluateDocument(doc, { maxDim: 96, compiled });
  const { rgba, evalWidth, evalHeight } = ev;
  const pixelCount = evalWidth * evalHeight;
  const buckets = new Set<number>();
  let lumSum = 0;
  let lumSqSum = 0;
  let adjDiffSum = 0;
  let adjCount = 0;

  for (let y = 0; y < evalHeight; y++) {
    for (let x = 0; x < evalWidth; x++) {
      const i = (y * evalWidth + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      buckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      lumSum += lum;
      lumSqSum += lum * lum;
      if (x + 1 < evalWidth) {
        const j = i + 4;
        adjDiffSum +=
          (Math.abs(r - rgba[j]) + Math.abs(g - rgba[j + 1]) + Math.abs(b - rgba[j + 2])) / 3;
        adjCount++;
      }
      if (y + 1 < evalHeight) {
        const j = i + evalWidth * 4;
        adjDiffSum +=
          (Math.abs(r - rgba[j]) + Math.abs(g - rgba[j + 1]) + Math.abs(b - rgba[j + 2])) / 3;
        adjCount++;
      }
    }
  }

  const meanLum = pixelCount > 0 ? lumSum / pixelCount : 0;
  const variance = pixelCount > 0 ? Math.max(0, lumSqSum / pixelCount - meanLum * meanLum) : 0;
  const lumStd = Math.sqrt(variance);
  const meanAdjNoise = adjCount > 0 ? adjDiffSum / adjCount : 0;

  const ok =
    compiled.errors.length === 0 &&
    compiled.nodeCount <= 400 &&
    ev.overflow16Count === 0 &&
    buckets.size >= 4 &&
    lumStd >= 8 &&
    meanAdjNoise <= 125;

  return {
    ok,
    distinctBuckets: buckets.size,
    lumStd,
    meanAdjNoise,
    nodeCount: compiled.nodeCount,
    overflow16: ev.overflow16Count,
    errors: compiled.errors.length,
  };
}

/**
 * Generates a bounded, visually coherent randomized variation (or fresh archetype)
 * controlled continuously by `amount` (`0.05..1.0`) and lock toggles.
 */
export function generateBoundedRandomDocument(
  currentDoc: StudioDocument,
  options: BoundedRandomOptions
): BoundedRandomResult {
  const amount = clamp(Number.isFinite(options.amount) ? options.amount : 0.45, 0.05, 1.0);
  const modeLabel: BoundedRandomResult['modeLabel'] =
    amount <= 0.30 ? 'Subtle Nudge' : amount <= 0.65 ? 'Creative Remix' : 'Fresh Discovery';
  const baseSeed =
    options.seed !== undefined
      ? options.seed >>> 0
      : (Math.floor(Math.random() * 0xffffffff) ^ Date.now()) >>> 0;

  const lockStructure = !!options.lockStructure;
  const lockColors = !!options.lockColors;
  const lockDirectives = !!options.lockDirectives;
  const maxSample = Math.max(1, (1 << Math.min(24, currentDoc.directives.bitdepth)) - 1);

  let bestCandidate: StudioDocument = currentDoc;
  let bestScore = -Infinity;
  let usedSeed = baseSeed;

  const attempts = 6;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const seed = (baseSeed + attempt * 2654435761) >>> 0;
    const rng = mulberry32(seed);
    let candidate: StudioDocument;

    if (amount > 0.65 && !lockStructure) {
      candidate = buildArchetypeDocument(currentDoc, rng, amount, lockColors, lockDirectives);
    } else {
      const palette = generateHarmoniousPalette(rng, 6);
      const groupSize = 128 << currentDoc.directives.groupShift;
      const rootBounds: AncestorBounds = {
        xLo: 0,
        xHi: Math.min(currentDoc.directives.width, groupSize) - 1,
        yLo: 0,
        yHi: Math.min(currentDoc.directives.height, groupSize) - 1,
        propBounds: new Map(),
        channelContext: null,
        hasWeighted: false,
      };

      const nextDirectives: JxlDirectives = {
        ...currentDoc.directives,
        splines: currentDoc.directives.splines.map((s) => ({
          ...s,
          points: s.points.map((p) => ({ ...p })),
          colorStart: lockColors ? [...s.colorStart] : jitterColor(rng, s.colorStart, amount, 255),
          colorEnd: lockColors ? [...s.colorEnd] : jitterColor(rng, s.colorEnd, amount, 255),
        })),
        extraLayers: currentDoc.directives.extraLayers.map((l) => ({ ...l })),
      };

      // Explore safe codec settings during Creative Remix when directives aren't locked
      if (!lockDirectives && amount > 0.30 && currentDoc.directives.extraLayers.length === 0) {
        if (rng() < 0.35) {
          nextDirectives.orientation = pick(rng, [1, 2, 3, 4, 5, 6, 7, 8] as const);
        }
        if (rng() < 0.4) {
          nextDirectives.epf = pick(rng, [0, 1, 2, 3] as const);
        }
        if (rng() < 0.3) {
          nextDirectives.gaborish = rng() < 0.5;
        }
        if (!lockColors && currentDoc.directives.colorSpace === 'RCT' && rng() < 0.4) {
          const nextRct = pick(rng, [0, 6, 10]);
          nextDirectives.rctIndex = nextRct;
          nextDirectives.colorSpace = nextRct === 0 ? 'RGB' : 'RCT';
        }
        // Keep bufferMode safe for v0.11.0 CLI compatibility unless already 16bit/auto
        if (nextDirectives.bufferMode === '32bit') {
          nextDirectives.bufferMode = 'auto';
        }
      }

      const nextRoot = mutateNode(
        currentDoc.root,
        rng,
        amount,
        palette,
        rootBounds,
        maxSample,
        lockStructure,
        lockColors
      );

      candidate = {
        ...currentDoc,
        directives: nextDirectives,
        root: nextRoot,
      };
    }

    const q = measureVisualQuality(candidate);
    const score =
      (q.errors === 0 ? 1000 : -1000) +
      (q.overflow16 === 0 ? 400 : -400) +
      (q.nodeCount <= 400 ? 200 : -200) +
      Math.min(20, q.distinctBuckets) * 8 +
      Math.min(60, q.lumStd) * 2 -
      Math.max(0, q.meanAdjNoise - 100) * 3;

    if (score > bestScore) {
      bestScore = score;
      bestCandidate = candidate;
      usedSeed = seed;
    }

    if (q.ok) {
      return {
        doc: candidate,
        seed,
        modeLabel,
      };
    }
  }

  return {
    doc: bestCandidate,
    seed: usedSeed,
    modeLabel,
  };
}
