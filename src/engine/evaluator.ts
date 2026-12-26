import { compileDocument } from './compiler';
import { deltaPaletteIndexToRgb, rctToRgb } from './directives';
import { PROPERTY_BY_INDEX, getPropertyIndex } from './propertiesAndPredictors';
import type {
  BlockCoverageStats,
  CompiledProgram,
  EvalOptions,
  EvaluationResult,
  FlatTreeNode,
  HistogramData,
  PixelTraceResult,
  PixelTraceStep,
  PredictorName,
  StudioDocument,
} from './types';

function clampedGradient(w: number, n: number, nw: number): number {
  const minWN = w < n ? w : n;
  const maxWN = w > n ? w : n;
  const g = w + n - nw;
  if (g < minWN) return minWN;
  if (g > maxWN) return maxWN;
  return g;
}

/** Division-free-inspired WP subpredictor weight table (matching libjxl's 64-entry divlookup scale). */
const WP_DIVLOOKUP = new Float64Array(64);
for (let i = 0; i < 64; i++) {
  WP_DIVLOOKUP[i] = Math.floor((1 << 24) / (i + 1));
}
const WP_BASE_W = [13, 12, 12, 12];

interface GroupWpState {
  err: Int32Array;
  absErr0: Int32Array;
  absErr1: Int32Array;
  absErr2: Int32Array;
  absErr3: Int32Array;
  width: number;
}

function createWpState(width: number): GroupWpState {
  const len = width * 2;
  return {
    err: new Int32Array(len),
    absErr0: new Int32Array(len),
    absErr1: new Int32Array(len),
    absErr2: new Int32Array(len),
    absErr3: new Int32Array(len),
    width,
  };
}

function resetWpState(wp: GroupWpState): void {
  wp.err.fill(0);
  wp.absErr0.fill(0);
  wp.absErr1.fill(0);
  wp.absErr2.fill(0);
  wp.absErr3.fill(0);
}

interface WpStepResult {
  pred8: number;
  pred: number;
  wgh: number;
  p0: number;
  p1: number;
  p2: number;
  p3: number;
}

function computeWp(
  wp: GroupWpState,
  x: number,
  y: number,
  w: number,
  n: number,
  _nw: number,
  ne: number
): WpStepResult {
  const gw = wp.width;
  const curRow = (y & 1) * gw;
  const prevRow = ((y - 1) & 1) * gw;

  const teW = x > 0 ? wp.err[curRow + x - 1] : 0;
  const teN = y > 0 ? wp.err[prevRow + x] : teW;
  const teNW = x > 0 && y > 0 ? wp.err[prevRow + x - 1] : teW;
  const teNE = y > 0 && x + 1 < gw ? wp.err[prevRow + x + 1] : teN;

  // WGH: signed error with largest absolute value among {teW, teN, teNW, teNE}
  let maxErr = teW;
  if (Math.abs(teN) > Math.abs(maxErr)) maxErr = teN;
  if (Math.abs(teNW) > Math.abs(maxErr)) maxErr = teNW;
  if (Math.abs(teNE) > Math.abs(maxErr)) maxErr = teNE;

  const w8 = w << 3;
  const n8 = n << 3;
  const ne8 = ne << 3;

  const p0 = w8 + ne8 - n8;
  const p1 = n8 - (((teW + teN + teNE) * 16) >> 5);
  const p2 = w8 - (((teW + teN + teNW) * 10) >> 5);
  const p3 = n8 - (((7 * teNW + 7 * teN + 7 * teNE) >> 5));

  const sumErr = (arr: Int32Array): number => {
    const eN = y > 0 ? arr[prevRow + x] : 0;
    const eNW = x > 0 && y > 0 ? arr[prevRow + x - 1] : eN;
    const eNE = y > 0 && x + 1 < gw ? arr[prevRow + x + 1] : eN;
    const eW = x > 0 ? arr[curRow + x - 1] : eN;
    const raw = eN + eNW + eNE + eW;
    return raw > 0 ? raw : 0;
  };

  const getWeight = (i: number, errSum: number): number => {
    const shifted = Math.min(63, errSum >> 3);
    return Math.max(1, Math.round((WP_BASE_W[i] * WP_DIVLOOKUP[shifted]) / 65536));
  };

  const w0 = getWeight(0, sumErr(wp.absErr0));
  const w1 = getWeight(1, sumErr(wp.absErr1));
  const w2 = getWeight(2, sumErr(wp.absErr2));
  const w3 = getWeight(3, sumErr(wp.absErr3));
  const sumW = w0 + w1 + w2 + w3;

  let pred8 = Math.trunc((w0 * p0 + w1 * p1 + w2 * p2 + w3 * p3 + (sumW >> 1)) / sumW);

  // Sign-based clamping: skip clamp when teN, teW, teNW all share the same sign
  const mixedSign = ((teN ^ teW) | (teN ^ teNW)) < 0;
  if (mixedSign) {
    const mn = Math.min(w8, ne8, n8);
    const mx = Math.max(w8, ne8, n8);
    if (pred8 < mn) pred8 = mn;
    if (pred8 > mx) pred8 = mx;
  }

  return {
    pred8,
    pred: (pred8 + 3) >> 3,
    wgh: maxErr,
    p0,
    p1,
    p2,
    p3,
  };
}

function updateWp(wp: GroupWpState, x: number, y: number, val: number, step: WpStepResult): void {
  const curRow = (y & 1) * wp.width + x;
  const val8 = val << 3;
  wp.err[curRow] = step.pred8 - val8;
  wp.absErr0[curRow] = Math.abs(step.p0 - val8);
  wp.absErr1[curRow] = Math.abs(step.p1 - val8);
  wp.absErr2[curRow] = Math.abs(step.p2 - val8);
  wp.absErr3[curRow] = Math.abs(step.p3 - val8);
}

function predictOne(
  predictor: PredictorName,
  W: number,
  N: number,
  NW: number,
  NE: number,
  WW: number,
  NN: number,
  NEE: number,
  wpPred: number
): number {
  switch (predictor) {
    case 'Set':
      return 0;
    case 'W':
      return W;
    case 'N':
      return N;
    case 'AvgW+N':
      return Math.trunc((W + N) / 2);
    case 'Select':
      return Math.abs(N - NW) < Math.abs(W - NW) ? W : N;
    case 'Gradient':
      return clampedGradient(W, N, NW);
    case 'Weighted':
      return wpPred;
    case 'NE':
      return NE;
    case 'NW':
      return NW;
    case 'WW':
      return WW;
    case 'AvgW+NW':
      return Math.trunc((W + NW) / 2);
    case 'AvgN+NW':
      return Math.trunc((N + NW) / 2);
    case 'AvgN+NE':
      return Math.trunc((N + NE) / 2);
    case 'AvgAll':
      return Math.trunc((6 * N - 2 * NN + 7 * W + WW + NEE + 3 * NE + 8) / 16);
  }
}

function getPropertyValue(
  propIdx: number,
  c: number,
  g: number,
  y: number,
  x: number,
  W: number,
  N: number,
  NW: number,
  NE: number,
  WW: number,
  NN: number,
  prop8: number,
  prop9: number,
  wgh: number,
  prevVals: Int32Array | null,
  prevErrs: Int32Array | null
): number {
  switch (propIdx) {
    case 0: return c;
    case 1: return g;
    case 2: return y;
    case 3: return x;
    case 4: return Math.abs(N);
    case 5: return Math.abs(W);
    case 6: return N;
    case 7: return W;
    case 8: return prop8;
    case 9: return prop9;
    case 10: return W - NW;
    case 11: return NW - N;
    case 12: return N - NE;
    case 13: return N - NN;
    case 14: return W - WW;
    case 15: return wgh;
    default: {
      if (propIdx >= 16 && prevVals && prevErrs) {
        const k = (propIdx - 16) >> 2;
        const sub = (propIdx - 16) & 3;
        if (k < prevVals.length) {
          const pv = prevVals[k];
          const pe = prevErrs[k];
          if (sub === 0) return Math.abs(pv);
          if (sub === 1) return pv;
          if (sub === 2) return Math.abs(pe);
          return pe;
        }
      }
      return 0;
    }
  }
}

function ycbcrToRgb(y: number, cb: number, cr: number, maxVal: number): [number, number, number] {
  const half = maxVal / 2;
  const c = cb - half;
  const d = cr - half;
  const r = Math.round(y + 1.402 * d);
  const g = Math.round(y - 0.344136 * c - 0.714136 * d);
  const b = Math.round(y + 1.772 * c);
  return [r, g, b];
}

function xybApproxToRgb(x: number, y: number, b: number, maxVal: number): [number, number, number] {
  const scale = maxVal > 0 ? maxVal : 255;
  const xn = x / scale;
  const yn = y / scale;
  const bn = b / scale;
  const bias = 0.00379307325527544933;
  const cbrtBias = Math.cbrt(bias);
  const lg = xn + yn + cbrtBias;
  const mg = yn - xn + cbrtBias;
  const sg = bn + yn + cbrtBias;
  const lm = Math.max(0, lg * lg * lg - bias);
  const mm = Math.max(0, mg * mg * mg - bias);
  const sm = Math.max(0, sg * sg * sg - bias);
  const rl = 11.0315669 * lm - 9.8669439 * mm - 0.164623 * sm;
  const gl = -3.2541474 * lm + 4.4187704 * mm - 0.164623 * sm;
  const bl = -3.6588513 * lm + 2.712923 * mm + 1.9459282 * sm;
  return [Math.round(rl * scale), Math.round(gl * scale), Math.round(bl * scale)];
}

function convertSampleToRgb(
  c0: number,
  c1: number,
  c2: number,
  doc: StudioDocument,
  maxVal: number
): [number, number, number] {
  const d = doc.directives;
  if (d.deltaPalette) {
    return deltaPaletteIndexToRgb(c0, maxVal);
  }
  if (d.colorSpace === 'RCT' && d.rctIndex > 0) {
    return rctToRgb(c0, c1, c2, d.rctIndex);
  }
  if (d.colorSpace === 'CbYCr') {
    return ycbcrToRgb(c0, c1, c2, maxVal);
  }
  if (d.colorSpace === 'XYB') {
    return xybApproxToRgb(c0, c1, c2, maxVal);
  }
  return [c0, c1, c2];
}

function clampByte(val: number, maxVal: number): number {
  if (maxVal === 255) return val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
  const scaled = (val * 255) / maxVal;
  return scaled < 0 ? 0 : scaled > 255 ? 255 : Math.round(scaled);
}

function applyOrientationAndCrop(
  srcRgba: Uint8ClampedArray,
  evalW: number,
  evalH: number,
  originX: number,
  originY: number,
  canvasEvalW: number,
  canvasEvalH: number,
  orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
): { rgba: Uint8ClampedArray; outW: number; outH: number } {
  const cropW = Math.max(1, canvasEvalW);
  const cropH = Math.max(1, canvasEvalH);
  const cropped = new Uint8ClampedArray(cropW * cropH * 4);

  for (let cy = 0; cy < cropH; cy++) {
    const sy = cy - originY;
    if (sy < 0 || sy >= evalH) continue;
    for (let cx = 0; cx < cropW; cx++) {
      const sx = cx - originX;
      if (sx < 0 || sx >= evalW) continue;
      const si = (sy * evalW + sx) * 4;
      const di = (cy * cropW + cx) * 4;
      cropped[di] = srcRgba[si];
      cropped[di + 1] = srcRgba[si + 1];
      cropped[di + 2] = srcRgba[si + 2];
      cropped[di + 3] = srcRgba[si + 3];
    }
  }

  if (orientation === 1) {
    return { rgba: cropped, outW: cropW, outH: cropH };
  }

  const swap = orientation >= 5;
  const outW = swap ? cropH : cropW;
  const outH = swap ? cropW : cropH;
  const out = new Uint8ClampedArray(outW * outH * 4);

  for (let sy = 0; sy < cropH; sy++) {
    for (let sx = 0; sx < cropW; sx++) {
      let dx = sx;
      let dy = sy;
      switch (orientation) {
        case 2: dx = cropW - 1 - sx; dy = sy; break;
        case 3: dx = cropW - 1 - sx; dy = cropH - 1 - sy; break;
        case 4: dx = sx; dy = cropH - 1 - sy; break;
        case 5: dx = sy; dy = sx; break;
        case 6: dx = cropH - 1 - sy; dy = sx; break;
        case 7: dx = cropH - 1 - sy; dy = cropW - 1 - sx; break;
        case 8: dx = sy; dy = cropW - 1 - sx; break;
      }
      const si = (sy * cropW + sx) * 4;
      const di = (dy * outW + dx) * 4;
      out[di] = cropped[si];
      out[di + 1] = cropped[si + 1];
      out[di + 2] = cropped[si + 2];
      out[di + 3] = cropped[si + 3];
    }
  }
  return { rgba: out, outW, outH };
}

function inverseOrientationCoord(
  dx: number,
  dy: number,
  cropW: number,
  cropH: number,
  orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
): [number, number] {
  switch (orientation) {
    case 1: return [dx, dy];
    case 2: return [cropW - 1 - dx, dy];
    case 3: return [cropW - 1 - dx, cropH - 1 - dy];
    case 4: return [dx, cropH - 1 - dy];
    case 5: return [dy, dx];
    case 6: return [dy, cropH - 1 - dx];
    case 7: return [cropW - 1 - dy, cropH - 1 - dx];
    case 8: return [cropW - 1 - dy, dx];
  }
}

function ensureStat(
  stats: Record<string, BlockCoverageStats>,
  blockId: string
): BlockCoverageStats {
  let s = stats[blockId];
  if (!s) {
    s = {
      blockId,
      hitCount: 0,
      trueCount: 0,
      falseCount: 0,
      totalSamples: 0,
      minValue: Infinity,
      maxValue: -Infinity,
      overflow16Count: 0,
      outOfBitdepthCount: 0,
    };
    stats[blockId] = s;
  }
  return s;
}

export function evaluateDocument(
  doc: StudioDocument,
  opts?: EvalOptions & { compiled?: CompiledProgram }
): EvaluationResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const compiled = opts?.compiled ?? compileDocument(doc);
  const flatNodes = compiled.flatNodes;
  const maxDim = opts?.maxDim ?? 256;

  const frameWidth = compiled.frameWidth;
  const frameHeight = compiled.frameHeight;
  const largest = Math.max(frameWidth, frameHeight);
  const downFactor = largest > maxDim ? largest / maxDim : 1;

  const evalWidth = Math.max(1, Math.round(frameWidth / downFactor));
  const evalHeight = Math.max(1, Math.round(frameHeight / downFactor));
  const scaleX = frameWidth / evalWidth;
  const scaleY = frameHeight / evalHeight;

  const groupSize = compiled.groupSize;
  const evalGroupSize = Math.max(1, Math.round(groupSize / downFactor));
  const groupsX = Math.max(1, Math.ceil(frameWidth / groupSize));
  const groupsY = Math.max(1, Math.ceil(frameHeight / groupSize));

  const channels = compiled.channelCount;
  const bitdepth = Math.max(1, Math.min(32, Math.round(doc.directives.bitdepth)));
  const maxSampleValue = bitdepth >= 31 ? 0x7fffffff : (1 << bitdepth) - 1;
  const bufferBits = compiled.bufferBits;

  const pixelCount = evalWidth * evalHeight;
  const rawChannels: Int32Array[] = Array.from(
    { length: channels },
    () => new Int32Array(pixelCount)
  );
  const leafOwner = new Int32Array(channels * pixelCount);
  const blockStats: Record<string, BlockCoverageStats> = {};
  const minByChannel = new Array<number>(channels).fill(Infinity);
  const maxByChannel = new Array<number>(channels).fill(-Infinity);
  let overflow16Count = 0;
  let outOfBitdepthCount = 0;

  const usesWp = compiled.usesWeighted;
  const usesPrev = compiled.usesPrevChannels;
  const prevVals = usesPrev ? new Int32Array(Math.min(19, channels)) : null;
  const prevErrs = usesPrev ? new Int32Array(Math.min(19, channels)) : null;

  const totalSamples = channels * pixelCount;

  // Evaluate in exact group-planar raster order: group -> c -> y -> x
  for (let gyIdx = 0; gyIdx < groupsY; gyIdx++) {
    const gStartY = Math.floor((gyIdx * groupSize) / scaleY);
    const gEndY = Math.min(evalHeight, Math.ceil(((gyIdx + 1) * groupSize) / scaleY));
    const gh = gEndY - gStartY;
    if (gh <= 0) continue;

    for (let gxIdx = 0; gxIdx < groupsX; gxIdx++) {
      const gStartX = Math.floor((gxIdx * groupSize) / scaleX);
      const gEndX = Math.min(evalWidth, Math.ceil(((gxIdx + 1) * groupSize) / scaleX));
      const gw = gEndX - gStartX;
      if (gw <= 0) continue;

      const streamId = 21 + (gyIdx * groupsX + gxIdx);
      const wpState = usesWp ? createWpState(gw) : null;

      for (let c = 0; c < channels; c++) {
        const chBuf = rawChannels[c];
        const ownerOffset = c * pixelCount;
        if (wpState) resetWpState(wpState);

        for (let ly = 0; ly < gh; ly++) {
          const ey = gStartY + ly;
          const modelY = Math.min(
            groupSize - 1,
            Math.floor(ey * scaleY) - gyIdx * groupSize
          );
          const rowBase = ey * evalWidth;
          const prevRowBase = (ey - 1) * evalWidth;
          const prev2RowBase = (ey - 2) * evalWidth;
          let prevProp9 = 0;

          for (let lx = 0; lx < gw; lx++) {
            const ex = gStartX + lx;
            const modelX = Math.min(
              groupSize - 1,
              Math.floor(ex * scaleX) - gxIdx * groupSize
            );
            const idx = rowBase + ex;

            // Exact libjxl boundary fallbacks inside group bounds
            const W = lx > 0 ? chBuf[idx - 1] : ly > 0 ? chBuf[prevRowBase + ex] : 0;
            const N = ly > 0 ? chBuf[prevRowBase + ex] : W;
            const NW = lx > 0 && ly > 0 ? chBuf[prevRowBase + ex - 1] : W;
            const NE = ly > 0 && lx + 1 < gw ? chBuf[prevRowBase + ex + 1] : N;
            const WW = lx > 1 ? chBuf[idx - 2] : W;
            const NN = ly > 1 ? chBuf[prev2RowBase + ex] : N;
            const NEE = ly > 0 && lx + 2 < gw ? chBuf[prevRowBase + ex + 2] : NE;

            const prop9 = W + N - NW;
            const prop8 = W - prevProp9;
            prevProp9 = prop9;

            const wpStep = wpState ? computeWp(wpState, lx, ly, W, N, NW, NE) : null;
            const wgh = wpStep ? wpStep.wgh : 0;
            const wpPred = wpStep ? wpStep.pred : 0;

            if (usesPrev && prevVals && prevErrs) {
              for (let k = 0; k < c && k < 19; k++) {
                const refBuf = rawChannels[c - 1 - k];
                const rv = refBuf[idx];
                // PrecomputeReferences exact edge rule: vleft = 0 at x=0!
                const vleft = lx > 0 ? refBuf[idx - 1] : 0;
                const vtop = ly > 0 ? refBuf[prevRowBase + ex] : vleft;
                const vtopleft = lx > 0 && ly > 0 ? refBuf[prevRowBase + ex - 1] : vleft;
                const vpred = clampedGradient(vleft, vtop, vtopleft);
                prevVals[k] = rv;
                prevErrs[k] = rv - vpred;
              }
            }

            // Walk flat compiled MA tree
            let nodeIdx = 0;
            let safety = 0;
            while (safety++ < 128) {
              const node = flatNodes[nodeIdx];
              if (!node) break;
              if (node.kind === 'leaf') {
                const pred = predictOne(
                  node.predictor,
                  W,
                  N,
                  NW,
                  NE,
                  WW,
                  NN,
                  NEE,
                  wpPred
                );
                const val = (pred + node.offset) | 0;
                chBuf[idx] = val;
                leafOwner[ownerOffset + idx] = nodeIdx;

                if (val < minByChannel[c]) minByChannel[c] = val;
                if (val > maxByChannel[c]) maxByChannel[c] = val;
                const isOver16 = val < -32768 || val > 32767;
                const isOutBd = val < 0 || val > maxSampleValue;
                if (isOver16) overflow16Count++;
                if (isOutBd) outOfBitdepthCount++;

                const lStat = ensureStat(blockStats, node.sourceBlockId);
                lStat.hitCount++;
                if (val < lStat.minValue) lStat.minValue = val;
                if (val > lStat.maxValue) lStat.maxValue = val;
                if (isOver16) lStat.overflow16Count++;
                if (isOutBd) lStat.outOfBitdepthCount++;

                if (wpState && wpStep) {
                  updateWp(wpState, lx, ly, val, wpStep);
                }
                break;
              }

              const pv = getPropertyValue(
                node.propertyIndex,
                c,
                streamId,
                modelY,
                modelX,
                W,
                N,
                NW,
                NE,
                WW,
                NN,
                prop8,
                prop9,
                wgh,
                prevVals,
                prevErrs
              );

              const condTrue = pv > node.threshold;
              const cStat = ensureStat(blockStats, node.sourceBlockId);
              cStat.hitCount++;
              if (condTrue) {
                cStat.trueCount++;
                nodeIdx = node.trueIndex;
              } else {
                cStat.falseCount++;
                nodeIdx = node.falseIndex;
              }
            }
          }
        }
      }
    }
  }

  for (const key in blockStats) {
    blockStats[key].totalSamples = totalSamples;
    if (blockStats[key].minValue === Infinity) blockStats[key].minValue = 0;
    if (blockStats[key].maxValue === -Infinity) blockStats[key].maxValue = 0;
  }

  // Convert planar raw channels -> preview RGBA (uncropped frame)
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  const c0Buf = rawChannels[0];
  const c1Buf = rawChannels[1];
  const c2Buf = rawChannels[2];
  const alphaBuf = doc.directives.alpha && channels >= 4 ? rawChannels[3] : null;

  for (let i = 0; i < pixelCount; i++) {
    const [r, g, b] = convertSampleToRgb(
      c0Buf[i],
      c1Buf[i],
      c2Buf[i],
      doc,
      maxSampleValue
    );
    const di = i * 4;
    rgba[di] = clampByte(r, maxSampleValue);
    rgba[di + 1] = clampByte(g, maxSampleValue);
    rgba[di + 2] = clampByte(b, maxSampleValue);
    rgba[di + 3] = alphaBuf ? clampByte(alphaBuf[i], maxSampleValue) : 255;
  }

  const originEvalX = Math.round(compiled.frameOriginX / scaleX);
  const originEvalY = Math.round(compiled.frameOriginY / scaleY);
  const canvasEvalW = Math.max(1, Math.round(compiled.canvasWidth / scaleX));
  const canvasEvalH = Math.max(1, Math.round(compiled.canvasHeight / scaleY));

  const oriented = applyOrientationAndCrop(
    rgba,
    evalWidth,
    evalHeight,
    originEvalX,
    originEvalY,
    canvasEvalW,
    canvasEvalH,
    doc.directives.orientation
  );

  // Swap canvasWidth/Height for orientation 5..8 so callers see final display dims
  const swap = doc.directives.orientation >= 5;
  const finalCanvasW = swap ? compiled.canvasHeight : compiled.canvasWidth;
  const finalCanvasH = swap ? compiled.canvasWidth : compiled.canvasHeight;

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  // Ensure unused evalGroupSize warning avoided cleanly
  void evalGroupSize;

  return {
    frameWidth,
    frameHeight,
    evalWidth,
    evalHeight,
    scaleX,
    scaleY,
    canvasWidth: finalCanvasW,
    canvasHeight: finalCanvasH,
    canvasEvalWidth: oriented.outW,
    canvasEvalHeight: oriented.outH,
    frameOriginX: compiled.frameOriginX,
    frameOriginY: compiled.frameOriginY,
    groupSize,
    groupsX,
    groupsY,
    channels,
    bitdepth,
    maxSampleValue,
    bufferBits,
    rawChannels,
    rgba,
    canvasRgba: oriented.rgba,
    leafOwner,
    blockStats,
    minByChannel: minByChannel.map((v) => (v === Infinity ? 0 : v)),
    maxByChannel: maxByChannel.map((v) => (v === -Infinity ? 0 : v)),
    overflow16Count,
    outOfBitdepthCount,
    evalMs: t1 - t0,
    compiled,
  };
}

export interface BranchMaskResult {
  width: number;
  height: number;
  mask: Uint8Array;
  hitCount: number;
  totalPixels: number;
}

/**
 * Returns a per-pixel binary mask (evalWidth × evalHeight) marking pixels whose
 * MA decision path traversed the specified RuleNode blockId.
 */
export function computeBranchMask(
  evalResult: EvaluationResult,
  blockId: string
): BranchMaskResult {
  const { evalWidth, evalHeight, channels, leafOwner, compiled } = evalResult;
  const pixelCount = evalWidth * evalHeight;
  const mask = new Uint8Array(pixelCount);
  const matchingLeaves = new Uint8Array(compiled.flatNodes.length);

  for (let i = 0; i < compiled.flatNodes.length; i++) {
    const node = compiled.flatNodes[i];
    if (node.kind === 'leaf' && node.sourceBlockIds.includes(blockId)) {
      matchingLeaves[i] = 1;
    }
  }

  let hitCount = 0;
  for (let i = 0; i < pixelCount; i++) {
    let hit = 0;
    for (let c = 0; c < channels; c++) {
      const leafIdx = leafOwner[c * pixelCount + i];
      if (matchingLeaves[leafIdx] === 1) {
        hit = 1;
        break;
      }
    }
    if (hit) {
      mask[i] = 1;
      hitCount++;
    }
  }

  return { width: evalWidth, height: evalHeight, mask, hitCount, totalPixels: pixelCount };
}

/**
 * Computes a value histogram of raw unclipped integer outputs emitted by `blockId`
 * (or across the whole image when `blockId` is null).
 */
export function computeNodeHistogram(
  evalResult: EvaluationResult,
  blockId: string | null,
  bins = 32
): HistogramData {
  const { evalWidth, evalHeight, channels, rawChannels, leafOwner, compiled, maxSampleValue } =
    evalResult;
  const pixelCount = evalWidth * evalHeight;
  const numBins = Math.max(4, Math.min(256, Math.round(bins)));
  const matchingLeaves = blockId
    ? new Uint8Array(compiled.flatNodes.length)
    : null;

  if (matchingLeaves && blockId) {
    for (let i = 0; i < compiled.flatNodes.length; i++) {
      const node = compiled.flatNodes[i];
      if (node.kind === 'leaf' && node.sourceBlockIds.includes(blockId)) {
        matchingLeaves[i] = 1;
      }
    }
  }

  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  let overflow16Count = 0;
  let outOfBitdepthCount = 0;

  for (let c = 0; c < channels; c++) {
    const chBuf = rawChannels[c];
    const base = c * pixelCount;
    for (let i = 0; i < pixelCount; i++) {
      if (matchingLeaves && matchingLeaves[leafOwner[base + i]] !== 1) continue;
      const v = chBuf[i];
      if (v < min) min = v;
      if (v > max) max = v;
      if (v < -32768 || v > 32767) overflow16Count++;
      if (v < 0 || v > maxSampleValue) outOfBitdepthCount++;
      count++;
    }
  }

  const binArr = new Array<number>(numBins).fill(0);
  if (count === 0) {
    return {
      blockId,
      bins: binArr,
      min: 0,
      max: 0,
      count: 0,
      overflow16Count: 0,
      outOfBitdepthCount: 0,
    };
  }

  const span = max === min ? 1 : max - min;
  for (let c = 0; c < channels; c++) {
    const chBuf = rawChannels[c];
    const base = c * pixelCount;
    for (let i = 0; i < pixelCount; i++) {
      if (matchingLeaves && matchingLeaves[leafOwner[base + i]] !== 1) continue;
      const v = chBuf[i];
      const bi = Math.min(numBins - 1, Math.floor(((v - min) / span) * numBins));
      binArr[bi]++;
    }
  }

  return {
    blockId,
    bins: binArr,
    min,
    max,
    count,
    overflow16Count,
    outOfBitdepthCount,
  };
}

/**
 * Traces the exact MA decision path, neighbors, predictor output, WGH, and properties
 * for a single pixel at display canvas coordinates `(canvasX, canvasY)` and `channel`.
 */
export function tracePixel(
  evalResult: EvaluationResult,
  canvasX: number,
  canvasY: number,
  channel = 0,
  orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 = 1
): PixelTraceResult | null {
  const {
    evalWidth,
    evalHeight,
    scaleX,
    scaleY,
    groupSize,
    groupsX,
    rawChannels,
    compiled,
    maxSampleValue,
    rgba,
  } = evalResult;
  const ch = Math.max(0, Math.min(evalResult.channels - 1, Math.trunc(channel)));

  const cropEvalW = Math.max(1, Math.round(compiled.canvasWidth / scaleX));
  const cropEvalH = Math.max(1, Math.round(compiled.canvasHeight / scaleY));
  const [unrotX, unrotY] = inverseOrientationCoord(
    Math.floor(canvasX / scaleX),
    Math.floor(canvasY / scaleY),
    cropEvalW,
    cropEvalH,
    orientation
  );

  const originEvalX = Math.round(compiled.frameOriginX / scaleX);
  const originEvalY = Math.round(compiled.frameOriginY / scaleY);
  const ex = Math.max(0, Math.min(evalWidth - 1, unrotX - originEvalX));
  const ey = Math.max(0, Math.min(evalHeight - 1, unrotY - originEvalY));

  const frameX = Math.min(evalResult.frameWidth - 1, Math.floor(ex * scaleX));
  const frameY = Math.min(evalResult.frameHeight - 1, Math.floor(ey * scaleY));
  const gxIdx = Math.floor(frameX / groupSize);
  const gyIdx = Math.floor(frameY / groupSize);
  const groupX = frameX - gxIdx * groupSize;
  const groupY = frameY - gyIdx * groupSize;
  const groupIndex = gyIdx * groupsX + gxIdx;
  const streamId = 21 + groupIndex;

  const gStartX = Math.floor((gxIdx * groupSize) / scaleX);
  const gEndX = Math.min(evalWidth, Math.ceil(((gxIdx + 1) * groupSize) / scaleX));
  const gStartY = Math.floor((gyIdx * groupSize) / scaleY);
  const gw = Math.max(1, gEndX - gStartX);
  const lx = ex - gStartX;
  const ly = ey - gStartY;

  const chBuf = rawChannels[ch];
  const idx = ey * evalWidth + ex;
  const prevRowBase = (ey - 1) * evalWidth;
  const prev2RowBase = (ey - 2) * evalWidth;

  const W = lx > 0 ? chBuf[idx - 1] : ly > 0 ? chBuf[prevRowBase + ex] : 0;
  const N = ly > 0 ? chBuf[prevRowBase + ex] : W;
  const NW = lx > 0 && ly > 0 ? chBuf[prevRowBase + ex - 1] : W;
  const NE = ly > 0 && lx + 1 < gw ? chBuf[prevRowBase + ex + 1] : N;
  const WW = lx > 1 ? chBuf[idx - 2] : W;
  const NN = ly > 1 ? chBuf[prev2RowBase + ex] : N;
  const NEE = ly > 0 && lx + 2 < gw ? chBuf[prevRowBase + ex + 2] : NE;

  // Compute exact prevProp9 at column lx
  let prevProp9 = 0;
  for (let px = 0; px < lx; px++) {
    const pex = gStartX + px;
    const pidx = ey * evalWidth + pex;
    const pW = px > 0 ? chBuf[pidx - 1] : ly > 0 ? chBuf[prevRowBase + pex] : 0;
    const pN = ly > 0 ? chBuf[prevRowBase + pex] : pW;
    const pNW = px > 0 && ly > 0 ? chBuf[prevRowBase + pex - 1] : pW;
    prevProp9 = pW + pN - pNW;
  }
  const prop9 = W + N - NW;
  const prop8 = W - prevProp9;

  // Recompute WP state for this pixel if needed
  let wgh = 0;
  let wpPred = 0;
  if (compiled.usesWeighted) {
    const wp = createWpState(gw);
    for (let py = 0; py <= ly; py++) {
      const pey = gStartY + py;
      const pEndX = py === ly ? lx : gw - 1;
      for (let px = 0; px <= pEndX; px++) {
        const pex = gStartX + px;
        const pidx = pey * evalWidth + pex;
        const pr1 = (pey - 1) * evalWidth;
        const pW = px > 0 ? chBuf[pidx - 1] : py > 0 ? chBuf[pr1 + pex] : 0;
        const pN = py > 0 ? chBuf[pr1 + pex] : pW;
        const pNW = px > 0 && py > 0 ? chBuf[pr1 + pex - 1] : pW;
        const pNE = py > 0 && px + 1 < gw ? chBuf[pr1 + pex + 1] : pN;
        const step = computeWp(wp, px, py, pW, pN, pNW, pNE);
        if (py === ly && px === lx) {
          wgh = step.wgh;
          wpPred = step.pred;
        } else {
          updateWp(wp, px, py, chBuf[pidx], step);
        }
      }
    }
  }

  const prevVals = new Int32Array(19);
  const prevErrs = new Int32Array(19);
  for (let k = 0; k < ch && k < 19; k++) {
    const refBuf = rawChannels[ch - 1 - k];
    const rv = refBuf[idx];
    const vleft = lx > 0 ? refBuf[idx - 1] : 0;
    const vtop = ly > 0 ? refBuf[prevRowBase + ex] : vleft;
    const vtopleft = lx > 0 && ly > 0 ? refBuf[prevRowBase + ex - 1] : vleft;
    const vpred = clampedGradient(vleft, vtop, vtopleft);
    prevVals[k] = rv;
    prevErrs[k] = rv - vpred;
  }

  const properties: Record<string, number> = {};
  for (let pi = 0; pi < 24; pi++) {
    const meta = PROPERTY_BY_INDEX[pi];
    if (!meta) continue;
    const val = getPropertyValue(
      pi,
      ch,
      streamId,
      groupY,
      groupX,
      W,
      N,
      NW,
      NE,
      WW,
      NN,
      prop8,
      prop9,
      wgh,
      prevVals,
      prevErrs
    );
    properties[meta.name] = val;
    if (meta.aliases) {
      for (const a of meta.aliases) properties[a] = val;
    }
  }

  const steps: PixelTraceStep[] = [];
  const flatNodes: FlatTreeNode[] = compiled.flatNodes;
  let nodeIdx = 0;
  let leafNodeIdx = 0;
  let leafBlockId = '';
  let leafSourceBlockIds: string[] = [];
  let predictor: PredictorName = 'Set';
  let offset = 0;
  let predictedValue = 0;
  let rawOutput = chBuf[idx];

  let safety = 0;
  while (safety++ < 128) {
    const node = flatNodes[nodeIdx];
    if (!node) break;
    if (node.kind === 'leaf') {
      leafNodeIdx = nodeIdx;
      leafBlockId = node.sourceBlockId;
      leafSourceBlockIds = node.sourceBlockIds;
      predictor = node.predictor;
      offset = node.offset;
      predictedValue = predictOne(predictor, W, N, NW, NE, WW, NN, NEE, wpPred);
      rawOutput = (predictedValue + offset) | 0;
      break;
    }

    const pIdx = node.propertyIndex >= 0 ? node.propertyIndex : getPropertyIndex(node.property);
    const val = getPropertyValue(
      pIdx,
      ch,
      streamId,
      groupY,
      groupX,
      W,
      N,
      NW,
      NE,
      WW,
      NN,
      prop8,
      prop9,
      wgh,
      prevVals,
      prevErrs
    );
    const taken = val > node.threshold ? 'then' : 'else';
    steps.push({
      flatNodeIndex: nodeIdx,
      blockId: node.sourceBlockId,
      sourceBlockIds: node.sourceBlockIds,
      property: node.property,
      propertyIndex: pIdx,
      threshold: node.threshold,
      value: val,
      taken,
      trueIndex: node.trueIndex,
      falseIndex: node.falseIndex,
    });
    nodeIdx = taken === 'then' ? node.trueIndex : node.falseIndex;
  }

  const ri = idx * 4;
  return {
    canvasX,
    canvasY,
    frameX,
    frameY,
    groupX,
    groupY,
    groupIndex,
    streamId,
    channel: ch,
    steps,
    leafNodeIndex: leafNodeIdx,
    leafBlockId,
    leafSourceBlockIds,
    predictor,
    predictedValue,
    offset,
    rawOutput,
    rgb: [rgba[ri], rgba[ri + 1], rgba[ri + 2]],
    alpha: rgba[ri + 3],
    neighbors: { W, N, NW, NE, WW, NN, NEE },
    properties,
    wgh,
    overflow16: rawOutput < -32768 || rawOutput > 32767,
    outOfBitdepth: rawOutput < 0 || rawOutput > maxSampleValue,
  };
}
