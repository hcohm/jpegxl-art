import { rctToRgb } from './directives';
import {
  INVALID_CONDITION_PROPERTIES,
  isValidConditionProperty,
  isValidPredictor,
} from './propertiesAndPredictors';
import type {
  JxlDirectives,
  PredictorName,
  RuleNode,
  StudioDocument,
  StudioLayer,
  StudioSpline,
} from './types';
import { DEFAULT_DIRECTIVES, uid } from './types';

/**
 * Tokenizes jxl_from_tree source:
 * - Strips accidental pasted `# ...` line comments gracefully (with warning)
 * - Handles whitespace-delimited `/* ... *\/` block comments accurately
 * - Also splits attached comments safely for pasted drafts
 */
function tokenize(code: string, warnings: string[]): string[] {
  const tokens: string[] = [];
  const lines = code.split(/\r?\n/);

  for (let li = 0; li < lines.length; li++) {
    let line = lines[li];
    const trimmed = line.trim();
    if (trimmed.startsWith('#')) {
      warnings.push(`Line ${li + 1}: stripped unsupported "#" comment (use /* ... */ instead).`);
      continue;
    }
    const parts = line.split(/\s+/).filter(Boolean);
    for (const part of parts) {
      tokens.push(part);
    }
  }

  // Strip /* ... */ token blocks
  const clean: string[] = [];
  let inComment = false;
  for (const tok of tokens) {
    if (inComment) {
      if (tok === '*/' || tok.endsWith('*/')) {
        inComment = false;
      }
      continue;
    }
    if (tok === '/*') {
      inComment = true;
      continue;
    }
    if (tok.startsWith('/*')) {
      if (!tok.endsWith('*/')) inComment = true;
      warnings.push(`Token "${tok}": libjxl requires whitespace around /* and */.`);
      continue;
    }
    clean.push(tok);
  }
  return clean;
}

function parseIntToken(tok: string | undefined, fallback = 0): number {
  if (!tok) return fallback;
  const n = Number.parseInt(tok, 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseFloatToken(tok: string | undefined, fallback = 0): number {
  if (!tok) return fallback;
  const n = Number.parseFloat(tok);
  return Number.isFinite(n) ? n : fallback;
}

function makeDefaultLeaf(offset = 0): RuleNode {
  return { kind: 'leaf', id: uid('l'), predictor: 'Set', offset };
}

function parseLeaf(tokens: string[], posRef: { i: number }, warnings: string[]): RuleNode {
  const predTok = tokens[posRef.i++];
  if (!predTok) {
    warnings.push('Unexpected EOF after "-".');
    return makeDefaultLeaf(0);
  }

  let predictor: PredictorName = 'Set';
  if (isValidPredictor(predTok)) {
    predictor = predTok;
  } else {
    warnings.push(`Unknown predictor "${predTok}" — defaulted to Set.`);
  }

  let offset = 0;
  const next = tokens[posRef.i];
  if (next === '+' || next === '-') {
    const sign = next === '-' ? -1 : 1;
    posRef.i++;
    offset = sign * parseIntToken(tokens[posRef.i++], 0);
  } else if (next !== undefined && /^[+-]?\d+$/.test(next)) {
    offset = parseIntToken(tokens[posRef.i++], 0);
  } else {
    warnings.push(`Missing integer offset for predictor "${predictor}" — assumed 0.`);
  }

  return {
    kind: 'leaf',
    id: uid('l'),
    predictor,
    offset,
  };
}

function autoFoldNode(node: RuleNode, directives: JxlDirectives): RuleNode {
  if (node.kind !== 'condition') return node;

  const thenBranch = autoFoldNode(node.thenBranch, directives);
  const elseBranch = autoFoldNode(node.elseBranch, directives);

  // Fold if c > 1 (Set v2) (if c > 0 (Set v1) (Set v0)) -> colorSwatch
  if (
    node.property === 'c' &&
    (node.op ?? '>') === '>' &&
    node.threshold === 1 &&
    thenBranch.kind === 'leaf' &&
    elseBranch.kind === 'condition' &&
    elseBranch.property === 'c' &&
    (elseBranch.op ?? '>') === '>' &&
    elseBranch.threshold === 0 &&
    elseBranch.thenBranch.kind === 'leaf' &&
    elseBranch.elseBranch.kind === 'leaf' &&
    thenBranch.predictor === 'Set' &&
    elseBranch.thenBranch.predictor === 'Set' &&
    elseBranch.elseBranch.predictor === 'Set'
  ) {
    const v0 = elseBranch.elseBranch.offset;
    const v1 = elseBranch.thenBranch.offset;
    const v2 = thenBranch.offset;
    let rgb: [number, number, number] = [v0, v1, v2];
    if (directives.colorSpace === 'RCT' && directives.rctIndex > 0) {
      rgb = rctToRgb(v0, v1, v2, directives.rctIndex);
    }
    return {
      kind: 'colorSwatch',
      id: uid('sw'),
      rgb,
      matchActiveColorSpace: true,
      predictor: 'Set',
    };
  }

  // Fold RangeBand: if P > lo-1 (if P > hi OUTSIDE INSIDE) OUTSIDE (when both outside leaves match)
  if (
    (node.op ?? '>') === '>' &&
    thenBranch.kind === 'condition' &&
    thenBranch.property === node.property &&
    (thenBranch.op ?? '>') === '>' &&
    thenBranch.threshold >= node.threshold + 1 &&
    thenBranch.thenBranch.kind === 'leaf' &&
    elseBranch.kind === 'leaf' &&
    thenBranch.thenBranch.predictor === elseBranch.predictor &&
    thenBranch.thenBranch.offset === elseBranch.offset
  ) {
    return {
      kind: 'rangeBand',
      id: uid('rb'),
      property: node.property,
      min: node.threshold + 1,
      max: thenBranch.threshold,
      inside: thenBranch.elseBranch,
      outside: elseBranch,
    };
  }

  return {
    ...node,
    thenBranch,
    elseBranch,
  };
}

export interface ParseResult {
  doc: StudioDocument;
  warnings: string[];
  errors: string[];
}

export function parseJxlTreeCode(code: string, autoFold = true): ParseResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const tokens = tokenize(code, warnings);

  const directives: JxlDirectives = {
    ...DEFAULT_DIRECTIVES,
    splines: [],
    extraLayers: [],
  };

  let notLastSeen = false;
  let pendingBlendMode: StudioLayer['blendMode'] = 'kReplace';
  let splineIdx = 1;
  const posRef = { i: 0 };

  function consumeDirective(tok: string): boolean {
    switch (tok) {
      case 'Width':
        directives.width = Math.max(1, parseIntToken(tokens[posRef.i++], 1024));
        return true;
      case 'Height':
        directives.height = Math.max(1, parseIntToken(tokens[posRef.i++], 1024));
        return true;
      case 'Bitdepth':
        directives.bitdepth = Math.max(1, Math.min(32, parseIntToken(tokens[posRef.i++], 8)));
        return true;
      case 'FloatExpBits':
        posRef.i++;
        warnings.push('FloatExpBits parsed (stored for raw export only; integer preview used).');
        return true;
      case '16BitBuffers':
        directives.bufferMode = '16bit';
        return true;
      case '32BitBuffers':
        directives.bufferMode = '32bit';
        return true;
      case 'Orientation': {
        const ori = parseIntToken(tokens[posRef.i++], 1);
        directives.orientation = Math.max(1, Math.min(8, ori)) as JxlDirectives['orientation'];
        return true;
      }
      case 'GroupShift': {
        const gs = parseIntToken(tokens[posRef.i++], 3);
        directives.groupShift = Math.max(0, Math.min(3, gs)) as JxlDirectives['groupShift'];
        return true;
      }
      case 'Alpha':
        directives.alpha = true;
        return true;
      case 'HiddenChannel': {
        const nch = parseIntToken(tokens[posRef.i++], 1);
        directives.hiddenChannel = nch > 0;
        return true;
      }
      case 'RCT':
        directives.colorSpace = 'RCT';
        directives.rctIndex = Math.max(0, Math.min(41, parseIntToken(tokens[posRef.i++], 0)));
        if (directives.rctIndex === 0) directives.colorSpace = 'RGB';
        return true;
      case 'XYB':
        directives.colorSpace = 'XYB';
        return true;
      case 'XYBFactors': {
        const fx = parseFloatToken(tokens[posRef.i++], 4096);
        const fy = parseFloatToken(tokens[posRef.i++], 512);
        const fb = parseFloatToken(tokens[posRef.i++], 256);
        directives.xybFactors = [fx, fy, fb];
        return true;
      }
      case 'CbYCr':
        directives.colorSpace = 'CbYCr';
        return true;
      case 'DeltaPalette':
        directives.deltaPalette = true;
        return true;
      case 'Squeeze':
        directives.squeeze = true;
        return true;
      case 'Gaborish':
        directives.gaborish = true;
        return true;
      case 'EPF': {
        const epf = parseIntToken(tokens[posRef.i++], 0);
        directives.epf = Math.max(0, Math.min(3, epf)) as JxlDirectives['epf'];
        return true;
      }
      case 'Noise': {
        const lut: number[] = [];
        for (let k = 0; k < 8; k++) {
          lut.push(parseFloatToken(tokens[posRef.i++], 0));
        }
        directives.noiseLut = lut as JxlDirectives['noiseLut'];
        return true;
      }
      case 'Upsample': {
        const u = parseIntToken(tokens[posRef.i++], 1);
        directives.upsample = ([1, 2, 4, 8].includes(u) ? u : 1) as JxlDirectives['upsample'];
        return true;
      }
      case 'Upsample_EC': {
        const u = parseIntToken(tokens[posRef.i++], 1);
        directives.upsampleEc = ([1, 2, 4, 8].includes(u) ? u : 1) as JxlDirectives['upsampleEc'];
        return true;
      }
      case 'FramePos': {
        const x0 = parseIntToken(tokens[posRef.i++], 0);
        const y0 = parseIntToken(tokens[posRef.i++], 0);
        directives.framePos = [x0, y0];
        return true;
      }
      case 'PQ':
        directives.transferFunction = 'PQ';
        return true;
      case 'HLG':
        directives.transferFunction = 'HLG';
        return true;
      case 'Rec2100':
        directives.primaries = 'Rec2100';
        return true;
      case 'P3':
        directives.primaries = 'P3';
        return true;
      case 'NotLast':
        notLastSeen = true;
        return true;
      case 'Animation':
        warnings.push('Animation directive parsed (layering preview shows static composite).');
        return true;
      case 'AnimationFPS':
        posRef.i += 2;
        return true;
      case 'Duration':
        posRef.i += 1;
        return true;
      case 'BlendMode': {
        const bm = tokens[posRef.i++] as StudioLayer['blendMode'];
        if (['kReplace', 'kAdd', 'kBlend', 'kAlphaWeightedAdd', 'kMul'].includes(bm)) {
          pendingBlendMode = bm;
        } else {
          warnings.push(`Unknown BlendMode "${bm}".`);
        }
        return true;
      }
      case 'SplineQuantizationAdjustment':
        directives.splineQuantAdjust = parseIntToken(tokens[posRef.i++], 1);
        return true;
      case 'Spline': {
        const raw: number[] = [];
        for (let k = 0; k < 128 && posRef.i < tokens.length; k++) {
          if (tokens[posRef.i] === 'EndSpline') break;
          raw.push(parseFloatToken(tokens[posRef.i++], 0));
        }
        const points: Array<{ x: number; y: number }> = [];
        while (posRef.i < tokens.length && tokens[posRef.i] !== 'EndSpline') {
          const x = parseFloatToken(tokens[posRef.i++], 0);
          if (posRef.i >= tokens.length || tokens[posRef.i] === 'EndSpline') break;
          const y = parseFloatToken(tokens[posRef.i++], 0);
          points.push({ x, y });
        }
        if (tokens[posRef.i] === 'EndSpline') posRef.i++;
        if (raw.length === 128 && points.length > 0) {
          const rDct = raw.slice(0, 32);
          const gDct = raw.slice(32, 64);
          const bDct = raw.slice(64, 96);
          const sDct = raw.slice(96, 128);
          const spline: StudioSpline = {
            id: uid('sp'),
            name: `Spline ${splineIdx++}`,
            points,
            colorStart: [Math.round(rDct[0]), Math.round(gDct[0]), Math.round(bDct[0])],
            colorEnd: [Math.round(rDct[0]), Math.round(gDct[0]), Math.round(bDct[0])],
            colorWaveAmp: 0,
            colorWaveFreq: 1,
            sigmaBase: Math.max(0.5, sDct[0]),
            sigmaEnd: Math.max(0.5, sDct[0]),
            sigmaWaveAmp: 0,
            sigmaWaveFreq: 1,
            rawDct: [rDct, gDct, bDct, sDct],
          };
          directives.splines.push(spline);
        } else {
          errors.push(`Spline block incomplete (${raw.length} DCT floats, ${points.length} points).`);
        }
        return true;
      }
      case 'EndSpline':
        return true;
      default:
        return false;
    }
  }

  function parseNode(): RuleNode {
    while (posRef.i < tokens.length) {
      const tok = tokens[posRef.i++];
      if (consumeDirective(tok)) continue;

      if (tok === 'if') {
        const propTok = tokens[posRef.i++] ?? 'x';
        if (INVALID_CONDITION_PROPERTIES.has(propTok)) {
          errors.push(`Invalid condition property "${propTok}" in parsed code.`);
        } else if (!isValidConditionProperty(propTok)) {
          warnings.push(`Unknown condition property "${propTok}".`);
        }
        const opTok = tokens[posRef.i];
        if (opTok === '>') {
          posRef.i++;
        } else {
          warnings.push(`Expected ">" after "if ${propTok}", found "${opTok ?? 'EOF'}".`);
        }
        const threshold = parseIntToken(tokens[posRef.i++], 0);
        const thenBranch = parseNode();
        const elseBranch = parseNode();
        return {
          kind: 'condition',
          id: uid('c'),
          property: propTok,
          op: '>',
          threshold,
          thenBranch,
          elseBranch,
        };
      }

      if (tok === '-') {
        return parseLeaf(tokens, posRef, warnings);
      }

      warnings.push(`Unexpected token "${tok}" ignored.`);
    }

    warnings.push('Reached EOF before completing branch — inserted "- Set 0".');
    return makeDefaultLeaf(0);
  }

  const frameRoots: Array<{ root: RuleNode; blendMode: StudioLayer['blendMode'] }> = [];
  let guard = 0;
  while (posRef.i < tokens.length && guard++ < 16) {
    notLastSeen = false;
    pendingBlendMode = 'kReplace';
    const root = parseNode();
    frameRoots.push({ root, blendMode: pendingBlendMode });
    if (!notLastSeen) break;
  }

  let mainRoot: RuleNode = frameRoots[0]?.root ?? makeDefaultLeaf(0);
  if (autoFold) {
    mainRoot = autoFoldNode(mainRoot, directives);
  }

  for (let idx = 1; idx < frameRoots.length; idx++) {
    let layerRoot = frameRoots[idx].root;
    if (autoFold) layerRoot = autoFoldNode(layerRoot, directives);
    directives.extraLayers.push({
      id: uid('lyr'),
      name: `Layer ${idx + 1}`,
      blendMode: frameRoots[idx].blendMode,
      root: layerRoot,
    });
  }

  return {
    doc: {
      version: 1,
      title: 'Imported JXL Art',
      directives,
      functions: [],
      root: mainRoot,
    },
    warnings,
    errors,
  };
}
