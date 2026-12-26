import { compileDocument } from './compiler';
import { parseJxlTreeCode } from './parser';
import type { JxlImportFitOptions, RuleNode, StudioDocument } from './types';
import { DEFAULT_DIRECTIVES, uid } from './types';

const EXPORT_CACHE_STORAGE_KEY = 'jxl-art-studio:exported-jxl:v1';
const MAX_EXPORT_CACHE_ENTRIES = 64;

const memoryExportCache = new Map<string, string>();

function fnv1a32(bytes: Uint8Array, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function hashJxlBytes(bytes: Uint8Array): string {
  const h1 = fnv1a32(bytes, 0x811c9dc5).toString(16).padStart(8, '0');
  const h2 = fnv1a32(bytes, 0x9e3779b9).toString(16).padStart(8, '0');
  return `${bytes.byteLength}:${h1}${h2}`;
}

function readSessionCache(): Record<string, string> {
  try {
    if (typeof sessionStorage === 'undefined') return {};
    const raw = sessionStorage.getItem(EXPORT_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeSessionCache(cache: Record<string, string>): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(EXPORT_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // ignore quota errors
  }
}

function isValidStudioDocument(value: unknown): value is StudioDocument {
  if (!value || typeof value !== 'object') return false;
  const doc = value as Partial<StudioDocument>;
  return (
    doc.version === 1 &&
    !!doc.directives &&
    typeof doc.directives === 'object' &&
    typeof doc.directives.width === 'number' &&
    typeof doc.directives.height === 'number' &&
    !!doc.root &&
    typeof doc.root === 'object' &&
    typeof (doc.root as { kind?: unknown }).kind === 'string'
  );
}

/**
 * Records a mapping from raw exported `.jxl` bytes (byte-length + dual FNV-1a hash)
 * to its exact StudioDocument in memory and sessionStorage for lossless re-import.
 */
export function registerExportedJxl(jxlBytes: Uint8Array, doc: StudioDocument): void {
  if (!jxlBytes || jxlBytes.byteLength === 0) return;
  const key = hashJxlBytes(jxlBytes);
  const serialized = JSON.stringify(doc);

  if (memoryExportCache.has(key)) memoryExportCache.delete(key);
  memoryExportCache.set(key, serialized);
  while (memoryExportCache.size > MAX_EXPORT_CACHE_ENTRIES) {
    const oldest = memoryExportCache.keys().next().value;
    if (oldest === undefined) break;
    memoryExportCache.delete(oldest);
  }

  const stored = readSessionCache();
  delete stored[key];
  stored[key] = serialized;
  const keys = Object.keys(stored);
  while (keys.length > MAX_EXPORT_CACHE_ENTRIES) {
    const drop = keys.shift();
    if (drop) delete stored[drop];
  }
  writeSessionCache(stored);
}

/**
 * Looks up a previously exported `.jxl` file's exact StudioDocument losslessly.
 */
export function lookupExportedJxl(jxlBytes: Uint8Array): StudioDocument | null {
  if (!jxlBytes || jxlBytes.byteLength === 0) return null;
  const key = hashJxlBytes(jxlBytes);
  let serialized = memoryExportCache.get(key);
  if (!serialized) {
    const stored = readSessionCache();
    serialized = stored[key];
    if (serialized) memoryExportCache.set(key, serialized);
  }
  if (!serialized) return null;
  try {
    const parsed = JSON.parse(serialized) as unknown;
    return isValidStudioDocument(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function isJxlRawCodestream(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0x0a;
}

function isJxlContainer(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x0c &&
    bytes[4] === 0x4a && // 'J'
    bytes[5] === 0x58 && // 'X'
    bytes[6] === 0x4c && // 'L'
    bytes[7] === 0x20 && // ' '
    bytes[8] === 0x0d &&
    bytes[9] === 0x0a &&
    bytes[10] === 0x87 &&
    bytes[11] === 0x0a
  );
}

function extractJxlaBoxPayload(bytes: Uint8Array): Uint8Array | null {
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const boxSize32 = readUint32BE(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    let headerSize = 8;
    let totalSize = boxSize32;

    if (boxSize32 === 1) {
      if (offset + 16 > bytes.length) break;
      const hi = readUint32BE(bytes, offset + 8);
      const lo = readUint32BE(bytes, offset + 12);
      totalSize = hi * 0x100000000 + lo;
      headerSize = 16;
    } else if (boxSize32 === 0) {
      totalSize = bytes.length - offset;
    }

    if (totalSize < headerSize || offset + totalSize > bytes.length) break;
    if (type === 'jxla') {
      return bytes.subarray(offset + headerSize, offset + totalSize);
    }
    offset += totalSize;
  }
  return null;
}

function looksLikeUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  const sampleLen = Math.min(bytes.length, 256);
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return false;
  }
  return true;
}

/**
 * Attempts to restore a StudioDocument from:
 *  1. Studio export lookup (for raw `.jxl` files downloaded from this studio)
 *  2. ISO/IEC 18181-2 container with an embedded `jxla` box holding UTF-8 Studio JSON
 *  3. UTF-8 Studio JSON (`version: 1`, `directives`, `root`)
 *  4. UTF-8 raw `jxl_from_tree` source parsed with `parseJxlTreeCode(..., true)`
 */
export function tryExtractEmbeddedOrTextDocument(
  bytes: Uint8Array,
  fileName?: string
): StudioDocument | null {
  if (!bytes || bytes.length === 0) return null;

  // Check lossless export registry first
  const cached = lookupExportedJxl(bytes);
  if (cached) return cached;

  // Check ISO/IEC 18181-2 container for embedded `jxla` JSON box
  if (isJxlContainer(bytes)) {
    const payload = extractJxlaBoxPayload(bytes);
    if (payload) {
      try {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(payload);
        const parsed = JSON.parse(text) as unknown;
        if (isValidStudioDocument(parsed)) {
          return parsed;
        }
      } catch {
        // invalid embedded JSON — caller can fall back to pixel decoding
      }
    }
    return null;
  }

  // Raw binary codestream (0xFF 0x0A) has no embedded Studio JSON or text tree
  if (isJxlRawCodestream(bytes)) return null;
  if (!looksLikeUtf8Text(bytes)) return null;

  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
  if (!text) return null;

  // Try Studio JSON
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (isValidStudioDocument(parsed)) {
        return parsed;
      }
    } catch {
      // fall through
    }
  }

  // Try raw jxl_from_tree text source
  const lowerName = (fileName ?? '').toLowerCase();
  const isTreeExt = lowerName.endsWith('.tree') || lowerName.endsWith('.txt');
  const hasTreeSyntax =
    /\b(Width|Height|Bitdepth)\s+\d+/.test(text) ||
    /\bif\s+[A-Za-z0-9|+-]+\s*>\s*-?\d+/.test(text) ||
    /^\s*-\s*(Set|W|N|Gradient|Weighted|Select|NE|NW|WW|Avg)/m.test(text);

  if (isTreeExt || hasTreeSyntax) {
    const parsed = parseJxlTreeCode(text, true);
    if (parsed.errors.length === 0) {
      const compiled = compileDocument(parsed.doc);
      if (compiled.errors.length === 0) {
        const title = fileName
          ? fileName.replace(/\.(tree|txt|jxl|json)$/i, '')
          : 'Imported Tree';
        return {
          ...parsed.doc,
          title: title || 'Imported Tree',
        };
      }
    }
  }

  return null;
}

interface SatData {
  w: number;
  h: number;
  r: Float64Array;
  g: Float64Array;
  b: Float64Array;
  r2: Float64Array;
  g2: Float64Array;
  b2: Float64Array;
}

function downsampleRgba(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  if (srcW === dstW && srcH === dstH) return rgba;
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = Math.floor((dy * srcH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * srcH) / dstH));
    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = Math.floor((dx * srcW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * srcW) / dstW));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1 && sy < srcH; sy++) {
        for (let sx = sx0; sx < sx1 && sx < srcW; sx++) {
          const i = (sy * srcW + sx) * 4;
          sr += rgba[i];
          sg += rgba[i + 1];
          sb += rgba[i + 2];
          sa += rgba[i + 3];
          count++;
        }
      }
      const di = (dy * dstW + dx) * 4;
      const inv = count > 0 ? 1 / count : 0;
      out[di] = Math.round(sr * inv);
      out[di + 1] = Math.round(sg * inv);
      out[di + 2] = Math.round(sb * inv);
      out[di + 3] = Math.round(sa * inv);
    }
  }
  return out;
}

function buildSat(rgba: Uint8ClampedArray, w: number, h: number): SatData {
  const stride = w + 1;
  const len = stride * (h + 1);
  const r = new Float64Array(len);
  const g = new Float64Array(len);
  const b = new Float64Array(len);
  const r2 = new Float64Array(len);
  const g2 = new Float64Array(len);
  const b2 = new Float64Array(len);

  for (let y = 0; y < h; y++) {
    let rowR = 0;
    let rowG = 0;
    let rowB = 0;
    let rowR2 = 0;
    let rowG2 = 0;
    let rowB2 = 0;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < w; x++) {
      const si = (y * w + x) * 4;
      const pr = rgba[si];
      const pg = rgba[si + 1];
      const pb = rgba[si + 2];
      rowR += pr;
      rowG += pg;
      rowB += pb;
      rowR2 += pr * pr;
      rowG2 += pg * pg;
      rowB2 += pb * pb;
      const di = dstRow + x + 1;
      const pi = prevRow + x + 1;
      r[di] = r[pi] + rowR;
      g[di] = g[pi] + rowG;
      b[di] = b[pi] + rowB;
      r2[di] = r2[pi] + rowR2;
      g2[di] = g2[pi] + rowG2;
      b2[di] = b2[pi] + rowB2;
    }
  }

  return { w, h, r, g, b, r2, g2, b2 };
}

function satRectSum(arr: Float64Array, stride: number, x0: number, y0: number, x1: number, y1: number): number {
  const a = y0 * stride + x0;
  const b = y0 * stride + (x1 + 1);
  const c = (y1 + 1) * stride + x0;
  const d = (y1 + 1) * stride + (x1 + 1);
  return arr[d] - arr[b] - arr[c] + arr[a];
}

function regionStats(
  sat: SatData,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { mean: [number, number, number]; sse: number; area: number } {
  const area = Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1));
  const stride = sat.w + 1;
  const sr = satRectSum(sat.r, stride, x0, y0, x1, y1);
  const sg = satRectSum(sat.g, stride, x0, y0, x1, y1);
  const sb = satRectSum(sat.b, stride, x0, y0, x1, y1);
  const sr2 = satRectSum(sat.r2, stride, x0, y0, x1, y1);
  const sg2 = satRectSum(sat.g2, stride, x0, y0, x1, y1);
  const sb2 = satRectSum(sat.b2, stride, x0, y0, x1, y1);
  const sse = Math.max(
    0,
    sr2 - (sr * sr) / area + (sg2 - (sg * sg) / area) + (sb2 - (sb * sb) / area)
  );
  return {
    mean: [
      Math.max(0, Math.min(255, Math.round(sr / area))),
      Math.max(0, Math.min(255, Math.round(sg / area))),
      Math.max(0, Math.min(255, Math.round(sb / area))),
    ],
    sse,
    area,
  };
}

interface RegionNode {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  ox0: number;
  oy0: number;
  ox1: number;
  oy1: number;
  mean: [number, number, number];
  sse: number;
  bestSplit: {
    axis: 'x' | 'y';
    satSplit: number;
    outSplit: number;
    gain: number;
    left: { x0: number; y0: number; x1: number; y1: number; ox0: number; oy0: number; ox1: number; oy1: number; mean: [number, number, number]; sse: number };
    right: { x0: number; y0: number; x1: number; y1: number; ox0: number; oy0: number; ox1: number; oy1: number; mean: [number, number, number]; sse: number };
  } | null;
  axis?: 'x' | 'y';
  splitOut?: number;
  left?: RegionNode;
  right?: RegionNode;
}

function findBestSplit(
  sat: SatData,
  outW: number,
  outH: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  ox0: number,
  oy0: number,
  ox1: number,
  oy1: number,
  parentSse: number
): RegionNode['bestSplit'] {
  let best: RegionNode['bestSplit'] = null;
  const maxSamples = 32;

  // Test vertical splits (axis = 'x')
  if (x1 > x0 && ox1 > ox0) {
    const span = x1 - x0;
    const step = span > maxSamples ? span / maxSamples : 1;
    let lastSatSplit = -1;
    for (let s = 0; s < span; s += step) {
      const sx = x0 + Math.floor(s);
      if (sx === lastSatSplit || sx < x0 || sx >= x1) continue;
      lastSatSplit = sx;
      const outSplit = Math.max(
        ox0,
        Math.min(ox1 - 1, Math.round(((sx + 1) / sat.w) * outW) - 1)
      );
      if (outSplit < ox0 || outSplit >= ox1) continue;

      const lSt = regionStats(sat, x0, y0, sx, y1);
      const rSt = regionStats(sat, sx + 1, y0, x1, y1);
      const gain = parentSse - (lSt.sse + rSt.sse);
      if (gain > 0 && (!best || gain > best.gain)) {
        best = {
          axis: 'x',
          satSplit: sx,
          outSplit,
          gain,
          left: { x0, y0, x1: sx, y1, ox0, oy0, ox1: outSplit, oy1, mean: lSt.mean, sse: lSt.sse },
          right: { x0: sx + 1, y0, x1, y1, ox0: outSplit + 1, oy0, ox1, oy1, mean: rSt.mean, sse: rSt.sse },
        };
      }
    }
  }

  // Test horizontal splits (axis = 'y')
  if (y1 > y0 && oy1 > oy0) {
    const span = y1 - y0;
    const step = span > maxSamples ? span / maxSamples : 1;
    let lastSatSplit = -1;
    for (let s = 0; s < span; s += step) {
      const sy = y0 + Math.floor(s);
      if (sy === lastSatSplit || sy < y0 || sy >= y1) continue;
      lastSatSplit = sy;
      const outSplit = Math.max(
        oy0,
        Math.min(oy1 - 1, Math.round(((sy + 1) / sat.h) * outH) - 1)
      );
      if (outSplit < oy0 || outSplit >= oy1) continue;

      const tSt = regionStats(sat, x0, y0, x1, sy);
      const bSt = regionStats(sat, x0, sy + 1, x1, y1);
      const gain = parentSse - (tSt.sse + bSt.sse);
      if (gain > 0 && (!best || gain > best.gain)) {
        best = {
          axis: 'y',
          satSplit: sy,
          outSplit,
          gain,
          left: { x0, y0, x1, y1: sy, ox0, oy0, ox1, oy1: outSplit, mean: tSt.mean, sse: tSt.sse },
          right: { x0, y0: sy + 1, x1, y1, ox0, oy0: outSplit + 1, ox1, oy1, mean: bSt.mean, sse: bSt.sse },
        };
      }
    }
  }

  return best;
}

function colorDist(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function makeSwatch(rgb: [number, number, number]): RuleNode {
  return {
    kind: 'colorSwatch',
    id: uid('sw'),
    rgb: [
      Math.max(0, Math.min(255, Math.round(rgb[0]))),
      Math.max(0, Math.min(255, Math.round(rgb[1]))),
      Math.max(0, Math.min(255, Math.round(rgb[2]))),
    ],
    matchActiveColorSpace: true,
    predictor: 'Set',
  };
}

function buildLeafForRegion(
  sat: SatData,
  region: RegionNode,
  style: 'swatches' | 'ramps' | 'painterly',
  remainingRampBudget: { count: number },
  rampSteps: number
): RuleNode {
  if (style === 'swatches' || remainingRampBudget.count <= 0) {
    return makeSwatch(region.mean);
  }

  const w = region.x1 - region.x0 + 1;
  const h = region.y1 - region.y0 + 1;
  if (w < 4 && h < 4) return makeSwatch(region.mean);

  // Measure linear slope along X vs Y using edge bands
  const bandX = Math.max(1, Math.floor(w / 4));
  const bandY = Math.max(1, Math.floor(h / 4));

  let xDist = 0;
  let leftMean = region.mean;
  let rightMean = region.mean;
  if (w >= 4 && region.ox1 - region.ox0 >= rampSteps) {
    leftMean = regionStats(sat, region.x0, region.y0, region.x0 + bandX - 1, region.y1).mean;
    rightMean = regionStats(sat, region.x1 - bandX + 1, region.y0, region.x1, region.y1).mean;
    xDist = colorDist(leftMean, rightMean);
  }

  let yDist = 0;
  let topMean = region.mean;
  let botMean = region.mean;
  if (h >= 4 && region.oy1 - region.oy0 >= rampSteps) {
    topMean = regionStats(sat, region.x0, region.y0, region.x1, region.y0 + bandY - 1).mean;
    botMean = regionStats(sat, region.x0, region.y1 - bandY + 1, region.x1, region.y1).mean;
    yDist = colorDist(topMean, botMean);
  }

  const bestAxis = xDist >= yDist ? 'x' : 'y';
  const bestDist = bestAxis === 'x' ? xDist : yDist;
  const minVal = bestAxis === 'x' ? region.ox0 : region.oy0;
  const maxVal = bestAxis === 'x' ? region.ox1 : region.oy1;
  const startColor = bestAxis === 'x' ? leftMean : topMean;
  const endColor = bestAxis === 'x' ? rightMean : botMean;

  // Upgrade to smooth 2-stop paletteMap when gradient span is noticeable
  if (bestDist >= 22 && maxVal - minVal >= rampSteps && region.sse > 4000) {
    remainingRampBudget.count--;
    return {
      kind: 'paletteMap',
      id: uid('pm'),
      property: bestAxis,
      min: minVal,
      max: maxVal,
      steps: rampSteps,
      stops: [startColor, endColor],
      matchActiveColorSpace: true,
      predictor: 'Set',
    };
  }

  return makeSwatch(region.mean);
}

function regionToRuleNode(
  sat: SatData,
  node: RegionNode,
  style: 'swatches' | 'ramps' | 'painterly',
  remainingRampBudget: { count: number },
  rampSteps: number
): RuleNode {
  if (!node.left || !node.right || !node.axis || node.splitOut === undefined) {
    return buildLeafForRegion(sat, node, style, remainingRampBudget, rampSteps);
  }
  // `prop > splitOut` -> right/bottom branch, else left/top branch
  return {
    kind: 'condition',
    id: uid('c'),
    property: node.axis,
    op: '>',
    threshold: node.splitOut,
    thenBranch: regionToRuleNode(sat, node.right, style, remainingRampBudget, rampSteps),
    elseBranch: regionToRuleNode(sat, node.left, style, remainingRampBudget, rampSteps),
  };
}

/**
 * Fits an arbitrary RGBA image into a compact, ISO/IEC 18181-1 valid StudioDocument
 * using 2D summed-area tables and a max-error priority queue.
 */
export function fitRgbaToStudioDocument(
  rgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  options?: JxlImportFitOptions
): StudioDocument {
  const safeSrcW = Math.max(1, Math.trunc(srcWidth));
  const safeSrcH = Math.max(1, Math.trunc(srcHeight));
  const maxRules = Math.max(8, Math.min(320, Math.round(options?.maxRules ?? 64)));
  const style = options?.style ?? 'swatches';
  const targetMaxDim = Math.max(128, Math.min(1024, Math.round(options?.targetMaxDim ?? 512)));

  const largest = Math.max(safeSrcW, safeSrcH);
  const outScale = largest > targetMaxDim ? targetMaxDim / largest : 1;
  const outW = Math.max(8, Math.round(safeSrcW * outScale));
  const outH = Math.max(8, Math.round(safeSrcH * outScale));

  // Build fast SAT grid capped at 256px for instant interactive refitting
  const satMaxDim = Math.min(targetMaxDim, 256);
  const satScale = largest > satMaxDim ? satMaxDim / largest : 1;
  const satW = Math.max(4, Math.round(safeSrcW * satScale));
  const satH = Math.max(4, Math.round(safeSrcH * satScale));
  const satRgba = downsampleRgba(rgba, safeSrcW, safeSrcH, satW, satH);
  const sat = buildSat(satRgba, satW, satH);

  const rootStats = regionStats(sat, 0, 0, satW - 1, satH - 1);
  const root: RegionNode = {
    x0: 0,
    y0: 0,
    x1: satW - 1,
    y1: satH - 1,
    ox0: 0,
    oy0: 0,
    ox1: outW - 1,
    oy1: outH - 1,
    mean: rootStats.mean,
    sse: rootStats.sse,
    bestSplit: findBestSplit(
      sat,
      outW,
      outH,
      0,
      0,
      satW - 1,
      satH - 1,
      0,
      0,
      outW - 1,
      outH - 1,
      rootStats.sse
    ),
  };

  const leaves: RegionNode[] = [root];
  while (leaves.length < maxRules) {
    let bestIdx = -1;
    let bestGain = 1;
    for (let i = 0; i < leaves.length; i++) {
      const sp = leaves[i].bestSplit;
      if (sp && sp.gain > bestGain) {
        bestGain = sp.gain;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;

    const target = leaves[bestIdx];
    const sp = target.bestSplit!;
    const leftNode: RegionNode = {
      ...sp.left,
      bestSplit: findBestSplit(
        sat,
        outW,
        outH,
        sp.left.x0,
        sp.left.y0,
        sp.left.x1,
        sp.left.y1,
        sp.left.ox0,
        sp.left.oy0,
        sp.left.ox1,
        sp.left.oy1,
        sp.left.sse
      ),
    };
    const rightNode: RegionNode = {
      ...sp.right,
      bestSplit: findBestSplit(
        sat,
        outW,
        outH,
        sp.right.x0,
        sp.right.y0,
        sp.right.x1,
        sp.right.y1,
        sp.right.ox0,
        sp.right.oy0,
        sp.right.ox1,
        sp.right.oy1,
        sp.right.sse
      ),
    };

    target.axis = sp.axis;
    target.splitOut = sp.outSplit;
    target.left = leftNode;
    target.right = rightNode;
    target.bestSplit = null;

    leaves.splice(bestIdx, 1, leftNode, rightNode);
  }

  // Budget paletteMap upgrades so total compiled MA tree always fits comfortably under 2048 nodes
  const leafCount = leaves.length;
  const rampSteps = leafCount <= 48 ? 3 : 2;
  const baseNodes = leafCount * 6 - 1;
  const extraPerRamp = rampSteps * 6;
  const remainingRampBudget = {
    count:
      style === 'swatches'
        ? 0
        : Math.max(0, Math.floor((1820 - baseNodes) / Math.max(1, extraPerRamp))),
  };

  const ruleRoot = regionToRuleNode(sat, root, style, remainingRampBudget, rampSteps);

  return {
    version: 1,
    title: options?.title ?? 'Imported JXL',
    directives: {
      ...DEFAULT_DIRECTIVES,
      width: outW,
      height: outH,
      bitdepth: 8,
      bufferMode: 'auto',
      groupShift: 3,
      colorSpace: 'RGB',
      rctIndex: 0,
      epf: style === 'painterly' ? 2 : 0,
      gaborish: style === 'painterly',
      splines: [],
      extraLayers: [],
    },
    functions: [],
    root: ruleRoot,
  };
}

/**
 * Creates clean, valid 512×512 starter documents for the "New" action.
 */
export function createStarterDocument(
  template: 'blank' | 'split' | 'quadrants' | 'horizon' = 'blank'
): StudioDocument {
  const baseDirectives = {
    ...DEFAULT_DIRECTIVES,
    width: 512,
    height: 512,
    bitdepth: 8,
    bufferMode: 'auto' as const,
    groupShift: 3 as const,
    splines: [],
    extraLayers: [],
  };

  switch (template) {
    case 'split':
      return {
        version: 1,
        title: 'Split Horizon',
        directives: baseDirectives,
        functions: [],
        root: {
          kind: 'condition',
          id: uid('c'),
          label: 'Sky / Sea Split',
          property: 'y',
          op: '>',
          threshold: 255,
          thenBranch: makeSwatch([26, 78, 114]),
          elseBranch: makeSwatch([236, 174, 118]),
        },
      };

    case 'quadrants':
      return {
        version: 1,
        title: '4-Quadrant Grid',
        directives: baseDirectives,
        functions: [],
        root: {
          kind: 'condition',
          id: uid('c'),
          label: 'Horizontal Split',
          property: 'x',
          op: '>',
          threshold: 255,
          thenBranch: {
            kind: 'condition',
            id: uid('c'),
            label: 'Right Column',
            property: 'y',
            op: '>',
            threshold: 255,
            thenBranch: makeSwatch([231, 181, 86]),
            elseBranch: makeSwatch([62, 146, 168]),
          },
          elseBranch: {
            kind: 'condition',
            id: uid('c'),
            label: 'Left Column',
            property: 'y',
            op: '>',
            threshold: 255,
            thenBranch: makeSwatch([212, 92, 74]),
            elseBranch: makeSwatch([34, 48, 72]),
          },
        },
      };

    case 'horizon':
      return {
        version: 1,
        title: 'Smooth Gradient',
        directives: baseDirectives,
        functions: [],
        root: {
          kind: 'condition',
          id: uid('c'),
          label: 'Horizon Line',
          property: 'y',
          op: '>',
          threshold: 295,
          thenBranch: {
            kind: 'paletteMap',
            id: uid('pm'),
            label: 'Deep Water Gradient',
            property: 'y',
            min: 296,
            max: 511,
            steps: 5,
            stops: [
              [38, 110, 142],
              [14, 34, 62],
            ],
            matchActiveColorSpace: true,
            predictor: 'Set',
          },
          elseBranch: {
            kind: 'paletteMap',
            id: uid('pm'),
            label: 'Dusk Sky Gradient',
            property: 'y',
            min: 0,
            max: 295,
            steps: 6,
            stops: [
              [28, 36, 78],
              [134, 84, 138],
              [244, 168, 108],
            ],
            matchActiveColorSpace: true,
            predictor: 'Set',
          },
        },
      };

    case 'blank':
    default:
      return {
        version: 1,
        title: 'Blank Canvas',
        directives: baseDirectives,
        functions: [],
        root: makeSwatch([32, 38, 48]),
      };
  }
}
