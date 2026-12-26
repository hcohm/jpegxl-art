import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CORE_PROPERTIES,
  DEFAULT_DIRECTIVES,
  DELTA_PALETTE_COLORS,
  JXL_DIRECTIVES,
  MAX_COMPILED_NODES,
  PREDICTORS,
  VALID_PROPERTIES,
  compileDocument,
  computeBranchMask,
  computeNodeHistogram,
  decodeStudioUrl,
  decodeZcodeUrl,
  encodeStudioUrl,
  encodeZcodeUrl,
  evaluateDocument,
  getRctInfo,
  isValidConditionProperty,
  nearestDeltaPaletteIndex,
  parseJxlTreeCode,
  rctToRgb,
  rgbToRct,
  synthesizeSplineDct,
  tracePixel,
  unrollMacroNode,
} from '../src/engine';
import type { RuleNode, StudioDocument, StudioFunctionDef } from '../src/engine/types';

function makeDoc(root: RuleNode, overrides?: Partial<StudioDocument['directives']>, functions: StudioFunctionDef[] = []): StudioDocument {
  return {
    version: 1,
    title: 'Test Doc',
    directives: {
      ...DEFAULT_DIRECTIVES,
      width: 32,
      height: 32,
      ...overrides,
    },
    functions,
    root,
  };
}

function readPpmPixel(ppmPath: string, x: number, y: number): [number, number, number] {
  const buf = readFileSync(ppmPath);
  let i = 0;
  const tokens: string[] = [];
  while (tokens.length < 4) {
    while (i < buf.length && buf[i] <= 32) i++;
    if (buf[i] === 35) {
      while (i < buf.length && buf[i] !== 10) i++;
      continue;
    }
    let s = '';
    while (i < buf.length && buf[i] > 32) s += String.fromCharCode(buf[i++]);
    tokens.push(s);
  }
  // PPM P6 has exactly one single whitespace byte after maxval!
  i++;
  const width = Number(tokens[1]);
  const idx = (y * width + x) * 3;
  return [buf[i + idx], buf[i + idx + 1], buf[i + idx + 2]];
}

const HAS_CLI =
  existsSync('/usr/local/bin/jxl_from_tree') && existsSync('/usr/local/bin/djxl');

const tempDir = mkdtempSync(join(tmpdir(), 'jxl-art-test-'));

function compileAndDecodeCli(name: string, code: string): { size: number; ppmPath: string } {
  const safe = name.replace(/[^a-z0-9_-]/gi, '_');
  const treePath = join(tempDir, `${safe}.tree`);
  const jxlPath = join(tempDir, `${safe}.jxl`);
  const ppmPath = join(tempDir, `${safe}.ppm`);
  writeFileSync(treePath, code, 'utf8');
  execFileSync('/usr/local/bin/jxl_from_tree', [treePath, jxlPath], { stdio: 'pipe' });
  execFileSync('/usr/local/bin/djxl', [jxlPath, ppmPath], { stdio: 'pipe' });
  const size = readFileSync(jxlPath).byteLength;
  return { size, ppmPath };
}

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('Directives, Properties & Predictors metadata', () => {
  it('exposes all 34 verified directives, 92 properties, and 14 predictors', () => {
    expect(JXL_DIRECTIVES.length).toBe(34);
    expect(VALID_PROPERTIES.length).toBe(92);
    expect(VALID_PROPERTIES[0].index).toBe(0);
    expect(VALID_PROPERTIES[91].index).toBe(91);
    expect(CORE_PROPERTIES.length).toBe(24);
    expect(PREDICTORS.length).toBe(14);
  });

  it('rejects invalid standalone condition properties NW, NE, NN, WW', () => {
    for (const bad of ['NW', 'NE', 'NN', 'WW']) {
      expect(isValidConditionProperty(bad)).toBe(false);
    }
    expect(isValidConditionProperty('W-NW')).toBe(true);
    expect(isValidConditionProperty('N-NE')).toBe(true);
    expect(isValidConditionProperty('WGH')).toBe(true);
    expect(isValidConditionProperty('Prev19Err')).toBe(true);
    expect(isValidConditionProperty('Prev')).toBe(true);
    expect(isValidConditionProperty('PPrev')).toBe(true);
  });

  it('verifies RCT 0..41 exact lossless forward/inverse integer math', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [213, 87, 42],
      [13, 240, 199],
      [-50, 128, 300],
    ];
    for (let rct = 0; rct <= 41; rct++) {
      for (const [r, g, b] of samples) {
        const [c0, c1, c2] = rgbToRct(r, g, b, rct);
        const [rr, gg, bb] = rctToRgb(c0, c1, c2, rct);
        expect([rr, gg, bb]).toEqual([r, g, b]);
      }
    }
    expect(getRctInfo(6).label).toContain('YCoCg-R');
    expect(getRctInfo(10).label).toContain('SubtractGreen');
    expect(getRctInfo(17).label).toContain('NOT YCgCo-R');
    // Match verified libjxl CLI values
    expect(rctToRgb(128, 60, -40, 6)).toEqual([178, 108, 118]);
    expect(rctToRgb(100, 20, 50, 10)).toEqual([150, 100, 120]);
    expect(rctToRgb(100, 20, 50, 17)).toEqual([120, 150, 100]);
  });

  it('matches libjxl 0.11.0 implicit 189-color DeltaPalette table', () => {
    expect(DELTA_PALETTE_COLORS.length).toBe(189);
    expect(DELTA_PALETTE_COLORS[0]).toEqual([32, 32, 32]);
    expect(DELTA_PALETTE_COLORS[1]).toEqual([95, 32, 32]);
    expect(DELTA_PALETTE_COLORS[63]).toEqual([223, 223, 223]);
    expect(DELTA_PALETTE_COLORS[64]).toEqual([0, 0, 0]);
    expect(DELTA_PALETTE_COLORS[65]).toEqual([63, 0, 0]);
    expect(DELTA_PALETTE_COLORS[188]).toEqual([255, 255, 255]);
    expect(nearestDeltaPaletteIndex(255, 255, 255)).toBe(188);
    expect(nearestDeltaPaletteIndex(0, 0, 0)).toBe(64);
  });
});

describe('Compiler: all 12 RuleNode kinds, CompareOps & safety caps', () => {
  it('compiles every CompareOp accurately', () => {
    const ops: Array<{ op: '>' | '>=' | '<' | '<=' | '==' | '!='; expected: (x: number) => number }> = [
      { op: '>', expected: (x) => (x > 10 ? 200 : 20) },
      { op: '>=', expected: (x) => (x >= 10 ? 200 : 20) },
      { op: '<', expected: (x) => (x < 10 ? 200 : 20) },
      { op: '<=', expected: (x) => (x <= 10 ? 200 : 20) },
      { op: '==', expected: (x) => (x === 10 ? 200 : 20) },
      { op: '!=', expected: (x) => (x !== 10 ? 200 : 20) },
    ];
    for (const { op, expected } of ops) {
      const doc = makeDoc(
        {
          kind: 'condition',
          id: 'c1',
          property: 'x',
          op,
          threshold: 10,
          thenBranch: { kind: 'leaf', id: 'l1', predictor: 'Set', offset: 200 },
          elseBranch: { kind: 'leaf', id: 'l2', predictor: 'Set', offset: 20 },
        },
        { width: 20, height: 4 }
      );
      const res = evaluateDocument(doc);
      for (const x of [0, 9, 10, 11, 19]) {
        expect(res.rawChannels[0][x]).toBe(expected(x));
      }
    }
  });

  it('compiles colorSwatch, paletteMap, channelSplit, rangeBand, repeatLoop, causalLoop, logicGroup, boxFrame, functionCall, slotPlaceholder', () => {
    const motifFn: StudioFunctionDef = {
      id: 'stripeFn',
      name: 'Stripe',
      slotNames: ['fill'],
      body: {
        kind: 'condition',
        id: 'fn_c',
        property: 'x',
        threshold: 8,
        thenBranch: { kind: 'slotPlaceholder', id: 'fn_s', slotIndex: 0 },
        elseBranch: {
          kind: 'functionCall',
          id: 'fn_self',
          fnId: 'stripeFn',
          slotArgs: [{ kind: 'leaf', id: 'fn_arg', predictor: 'Set', offset: 60 }],
          offsetShift: 20,
          thresholdShift: 4,
          recursionDepth: 2,
          recursionBase: { kind: 'leaf', id: 'fn_base', predictor: 'Set', offset: 10 },
        },
      },
    };

    const doc = makeDoc(
      {
        kind: 'channelSplit',
        id: 'cs',
        channels: {
          c0: {
            kind: 'boxFrame',
            id: 'bf',
            shape: 'rect',
            xMin: 2,
            xMax: 29,
            yMin: 2,
            yMax: 29,
            rings: 2,
            ringStep: 4,
            inside: {
              kind: 'logicGroup',
              id: 'lg',
              logic: 'XOR',
              propA: 'x',
              thresholdA: 15,
              propB: 'y',
              thresholdB: 15,
              passBranch: {
                kind: 'repeatLoop',
                id: 'rl',
                property: 'x',
                start: 0,
                end: 31,
                count: 5,
                distribution: 'even',
                mode: 'alternating',
                slots: [
                  { kind: 'leaf', id: 'r1', predictor: 'Set', offset: 220 },
                  { kind: 'leaf', id: 'r2', predictor: 'Set', offset: 40 },
                ],
              },
              failBranch: {
                kind: 'causalLoop',
                id: 'cl',
                variant: 'sawtooth',
                direction: 'W',
                step: 12,
                maxVal: 200,
                resetVal: 10,
              },
            },
            altRing: {
              kind: 'functionCall',
              id: 'fc',
              fnId: 'stripeFn',
              slotArgs: [{ kind: 'leaf', id: 'arg0', predictor: 'Set', offset: 180 }],
              offsetShift: 15,
              thresholdShift: 3,
              recursionDepth: 3,
              recursionBase: { kind: 'leaf', id: 'rb0', predictor: 'Set', offset: 20 },
            },
            outside: {
              kind: 'rangeBand',
              id: 'rb',
              property: 'y',
              min: 0,
              max: 1,
              inside: { kind: 'leaf', id: 'l_in', predictor: 'Set', offset: 99 },
              outside: { kind: 'leaf', id: 'l_out', predictor: 'Set', offset: 5 },
            },
          },
          c1: {
            kind: 'paletteMap',
            id: 'pm',
            property: 'x',
            min: 0,
            max: 31,
            steps: 4,
            stops: [
              [20, 40, 120],
              [240, 180, 60],
            ],
            matchActiveColorSpace: true,
          },
          c2: {
            kind: 'colorSwatch',
            id: 'sw',
            rgb: [12, 180, 220],
            matchActiveColorSpace: true,
          },
        },
      },
      { width: 32, height: 32, colorSpace: 'RCT', rctIndex: 6 },
      [motifFn]
    );

    const compiled = compileDocument(doc);
    expect(compiled.errors).toEqual([]);
    expect(compiled.ifCount + 1).toBe(compiled.leafCount);
    expect(compiled.code).not.toContain('#');
    expect(compiled.spatialHandles.length).toBeGreaterThan(0);

    // Real libjxl CLI check (runs locally when binaries exist)
    if (HAS_CLI) {
      const { size } = compileAndDecodeCli('all_nodes', compiled.code);
      expect(size).toBeGreaterThan(15);
    }

    // Ensure unrollMacroNode produces pure condition/leaf tree
    const unrolled = unrollMacroNode(
      {
        kind: 'causalLoop',
        id: 'cl_p',
        variant: 'turbulence',
        direction: 'NE',
        step: 10,
        maxVal: 180,
        resetVal: 0,
        wghThreshold: 2,
        exciteOffset: 25,
        dampOffset: -8,
      },
      doc
    );
    expect(unrolled.kind).toBe('condition');
  });

  it('caps runaway recursion & oversized repeatLoops at MAX_COMPILED_NODES while staying valid', () => {
    const deepLoop: RuleNode = {
      kind: 'repeatLoop',
      id: 'big_outer',
      property: 'x',
      start: 0,
      end: 1023,
      count: 64,
      distribution: 'even',
      mode: 'alternating',
      slots: [
        {
          kind: 'repeatLoop',
          id: 'big_inner',
          property: 'y',
          start: 0,
          end: 1023,
          count: 64,
          distribution: 'golden',
          mode: 'stepped',
          slots: [],
          stepWave: 'sine',
          stepBase: 120,
          stepDelta: 80,
        },
      ],
    };
    const compiled = compileDocument(makeDoc(deepLoop, { width: 64, height: 64 }));
    expect(compiled.truncated).toBe(true);
    expect(compiled.nodeCount).toBeLessThanOrEqual(MAX_COMPILED_NODES);
    expect(compiled.ifCount + 1).toBe(compiled.leafCount);
    expect(compiled.warnings.length).toBeGreaterThan(0);
  });

  it('flags invalid condition properties like NW without crashing', () => {
    const compiled = compileDocument(
      makeDoc({
        kind: 'condition',
        id: 'bad',
        property: 'NW',
        threshold: 0,
        thenBranch: { kind: 'leaf', id: 'a', predictor: 'Set', offset: 1 },
        elseBranch: { kind: 'leaf', id: 'b', predictor: 'Set', offset: 0 },
      })
    );
    expect(compiled.errors.some((e) => e.includes('NW'))).toBe(true);
  });

  it('supports causalLoop variants (pingPong, delayCounter, turbulence) and boxFrame diamond', () => {
    const variants: Array<RuleNode> = [
      { kind: 'causalLoop', id: 'c1', variant: 'pingPong', direction: 'N', step: 8, maxVal: 200, resetVal: 20 },
      { kind: 'causalLoop', id: 'c2', variant: 'delayCounter', direction: 'N', step: 20, maxVal: 220, resetVal: -5000, startNegative: -4000 },
      { kind: 'causalLoop', id: 'c3', variant: 'turbulence', direction: 'NW', step: 5, maxVal: 200, resetVal: 0 },
      {
        kind: 'boxFrame',
        id: 'bf_d',
        shape: 'diamond',
        xMin: 2,
        xMax: 30,
        yMin: 2,
        yMax: 30,
        rings: 4,
        ringStep: 2,
        inside: { kind: 'leaf', id: 'li', predictor: 'Set', offset: 200 },
        altRing: { kind: 'leaf', id: 'la_alt', predictor: 'Set', offset: 80 },
        outside: { kind: 'leaf', id: 'lo', predictor: 'Set', offset: 10 },
      },
      // Contradictory nested x splits must be pruned automatically for ISO/IEC 18181-1 validity
      {
        kind: 'condition',
        id: 'outer_x',
        property: 'x',
        threshold: 20,
        thenBranch: {
          kind: 'condition',
          id: 'inner_x_redundant',
          property: 'x',
          threshold: 10,
          thenBranch: { kind: 'leaf', id: 'ix_t', predictor: 'Set', offset: 200 },
          elseBranch: { kind: 'leaf', id: 'ix_f', predictor: 'Set', offset: 10 },
        },
        elseBranch: { kind: 'leaf', id: 'ox_f', predictor: 'Set', offset: 50 },
      },
      { kind: 'logicGroup', id: 'lg_and', logic: 'AND', propA: 'x', thresholdA: 10, propB: 'y', thresholdB: 10, passBranch: { kind: 'leaf', id: 'la', predictor: 'Set', offset: 240 }, failBranch: { kind: 'leaf', id: 'lb', predictor: 'Set', offset: 0 } },
      { kind: 'logicGroup', id: 'lg_or', logic: 'OR', propA: 'x', thresholdA: 20, propB: 'y', thresholdB: 20, passBranch: { kind: 'leaf', id: 'lc', predictor: 'Set', offset: 180 }, failBranch: { kind: 'leaf', id: 'ld', predictor: 'Set', offset: 30 } },
    ];
    for (let i = 0; i < variants.length; i++) {
      const c = compileDocument(makeDoc(variants[i]));
      expect(c.errors).toEqual([]);
      expect(c.ifCount + 1).toBe(c.leafCount);
      if (HAS_CLI) {
        compileAndDecodeCli(`variant_${i}`, c.code);
      }
    }
  });
});

describe('Parser round-trip, autoFold, splines & multi-layer', () => {
  it('parses directives, auto-folds colorSwatch + rangeBand, strips # lines, preserves rawDct spline', () => {
    const raw = `
# Accidental hash comment
Bitdepth 8
Width 64
Height 64
32BitBuffers
HiddenChannel 1
Noise 0.01 0.02 0.03 0.04 0.05 0.06 0.07 0.08
Upsample 2
Upsample_EC 2
SplineQuantizationAdjustment 0
Spline
  ${new Array(32).fill(0).map((_, i) => (i === 0 ? 400 : 0)).join(' ')}
  ${new Array(32).fill(0).map((_, i) => (i === 0 ? 150 : 0)).join(' ')}
  ${new Array(32).fill(0).map((_, i) => (i === 0 ? 50 : 0)).join(' ')}
  ${new Array(32).fill(0).map((_, i) => (i === 0 ? 4 : 0)).join(' ')}
  10 10
  50 50
EndSpline
/* valid comment */
if x > 9
  if x > 20
    - Set 10
    if c > 1
      - Set 255
      if c > 0
        - Set 128
        - Set 64
  - Set 10
`;
    const parsed = parseJxlTreeCode(raw, true);
    expect(parsed.errors).toEqual([]);
    expect(parsed.warnings.some((w) => w.includes('#'))).toBe(true);
    expect(parsed.doc.directives.bufferMode).toBe('32bit');
    expect(parsed.doc.directives.hiddenChannel).toBe(true);
    expect(parsed.doc.directives.upsample).toBe(2);
    expect(parsed.doc.directives.upsampleEc).toBe(2);
    expect(parsed.doc.directives.noiseLut).toHaveLength(8);
    expect(parsed.doc.directives.splines).toHaveLength(1);
    expect(parsed.doc.directives.splines[0].rawDct?.[0][0]).toBe(400);
    expect(parsed.doc.root.kind).toBe('rangeBand');
    if (parsed.doc.root.kind === 'rangeBand') {
      expect(parsed.doc.root.min).toBe(10);
      expect(parsed.doc.root.max).toBe(20);
      expect(parsed.doc.root.inside.kind).toBe('colorSwatch');
    }

    const recompiled = compileDocument(parsed.doc);
    expect(recompiled.errors).toEqual([]);
    // Note: local libjxl CLI v0.11.0 rejects 32BitBuffers (newer jxl.wasm supports it)
    if (HAS_CLI) {
      compileAndDecodeCli('parsed_full', recompiled.code.replace(/^32BitBuffers\n/m, ''));
    }
  });

  it('parses NotLast multi-layer documents with BlendMode', () => {
    const code = `
Bitdepth 8
Width 32
Height 32
NotLast
- Set 100
BlendMode kAdd
- Set 50
`;
    const parsed = parseJxlTreeCode(code, false);
    expect(parsed.doc.directives.extraLayers).toHaveLength(1);
    expect(parsed.doc.directives.extraLayers[0].blendMode).toBe('kAdd');
    const recompiled = compileDocument(parsed.doc);
    if (HAS_CLI) {
      compileAndDecodeCli('multilayer', recompiled.code);
    }
  });

  it('synthesizes valid DCT-32 spline curves cleanly', () => {
    const dct = synthesizeSplineDct({
      id: 'sp1',
      name: 'Wave',
      points: [
        { x: 4, y: 16 },
        { x: 28, y: 16 },
      ],
      colorStart: [200, 100, 20],
      colorEnd: [40, 180, 220],
      colorWaveAmp: 30,
      colorWaveFreq: 2,
      sigmaBase: 2,
      sigmaEnd: 5,
      sigmaWaveAmp: 1,
      sigmaWaveFreq: 3,
    });
    expect(dct).toHaveLength(4);
    for (const row of dct) expect(row).toHaveLength(32);
  });
});

describe('Evaluator: coverage, masks, histograms, traces, Orientation & FramePos', () => {
  it('computes exact pixels, branch masks, histograms, and pixel traces', () => {
    const doc = makeDoc(
      {
        kind: 'condition',
        id: 'split_x',
        property: 'x',
        threshold: 15,
        thenBranch: { kind: 'leaf', id: 'right', predictor: 'Set', offset: 220 },
        elseBranch: { kind: 'leaf', id: 'left', predictor: 'W', offset: 2 },
      },
      { width: 32, height: 16, groupShift: 0 }
    );
    const ev = evaluateDocument(doc);
    expect(ev.blockStats['split_x'].trueCount).toBe(16 * 16 * 3);
    expect(ev.blockStats['split_x'].falseCount).toBe(16 * 16 * 3);
    expect(ev.rawChannels[0][0]).toBe(2); // x=0 -> W=0 + 2
    expect(ev.rawChannels[0][15]).toBe(32); // x=15 -> 16 * 2
    expect(ev.rawChannels[0][16]).toBe(220);

    const mask = computeBranchMask(ev, 'right');
    expect(mask.hitCount).toBe(16 * 16);

    const hist = computeNodeHistogram(ev, 'left', 16);
    expect(hist.count).toBe(16 * 16 * 3);
    expect(hist.min).toBe(2);
    // At x=0, y>0 libjxl falls back W=N, so (0,1)=4 ... (0,15)=32 ... (15,15)=62
    expect(hist.max).toBe(62);

    const trace = tracePixel(ev, 20, 4, 0, 1);
    expect(trace).not.toBeNull();
    expect(trace!.steps).toHaveLength(1);
    expect(trace!.steps[0].taken).toBe('then');
    expect(trace!.rawOutput).toBe(220);
    expect(trace!.streamId).toBe(21);
  });

  it('detects 16-bit overflow without clamping raw output (info.clamp = false)', () => {
    const doc = makeDoc(
      { kind: 'leaf', id: 'over', predictor: 'Set', offset: 40000 },
      { width: 8, height: 8, bitdepth: 8, bufferMode: '16bit' }
    );
    const ev = evaluateDocument(doc);
    expect(ev.rawChannels[0][0]).toBe(40000);
    expect(ev.overflow16Count).toBe(8 * 8 * 3);
    expect(ev.outOfBitdepthCount).toBe(8 * 8 * 3);
  });

  it('handles multi-group g=21+group_id resets, Orientation 7 swap, and FramePos crop', () => {
    const doc = makeDoc(
      {
        kind: 'condition',
        id: 'grp',
        property: 'g',
        threshold: 21,
        thenBranch: { kind: 'leaf', id: 'g1', predictor: 'Set', offset: 200 },
        elseBranch: { kind: 'leaf', id: 'g0', predictor: 'Set', offset: 40 },
      },
      { width: 256, height: 128, groupShift: 0, framePos: [-16, -8], orientation: 7 }
    );
    const ev = evaluateDocument(doc, { maxDim: 256 });
    expect(ev.groupsX).toBe(2);
    expect(ev.canvasWidth).toBe(120); // swapped! (128 - 8)
    expect(ev.canvasHeight).toBe(240); // (256 - 16)
    expect(ev.rawChannels[0][0]).toBe(40); // group 0 (g=21)
    expect(ev.rawChannels[0][128]).toBe(200); // group 1 (g=22)
  });

  it.skipIf(!HAS_CLI)('matches real libjxl CLI decoded pixels for RCT 6 and DeltaPalette', () => {
    const rctDoc = makeDoc(
      {
        kind: 'colorSwatch',
        id: 'sw_rct',
        rgb: [210, 95, 45],
        matchActiveColorSpace: true,
      },
      { width: 8, height: 8, colorSpace: 'RCT', rctIndex: 6 }
    );
    const rctComp = compileDocument(rctDoc);
    const rctEv = evaluateDocument(rctDoc);
    const { ppmPath: rctPpm } = compileAndDecodeCli('rct_match', rctComp.code);
    const cliRctPx = readPpmPixel(rctPpm, 0, 0);
    expect(cliRctPx).toEqual([rctEv.rgba[0], rctEv.rgba[1], rctEv.rgba[2]]);

    const dpDoc = makeDoc(
      {
        kind: 'condition',
        id: 'dp_c',
        property: 'x',
        threshold: 3,
        thenBranch: { kind: 'leaf', id: 'dp1', predictor: 'Set', offset: 65 },
        elseBranch: { kind: 'leaf', id: 'dp0', predictor: 'Set', offset: 1 },
      },
      { width: 8, height: 8, deltaPalette: true }
    );
    const dpComp = compileDocument(dpDoc);
    const dpEv = evaluateDocument(dpDoc);
    const { ppmPath: dpPpm } = compileAndDecodeCli('dp_match', dpComp.code);
    expect(readPpmPixel(dpPpm, 1, 0)).toEqual([dpEv.rgba[4], dpEv.rgba[5], dpEv.rgba[6]]);
    expect(readPpmPixel(dpPpm, 5, 0)).toEqual([dpEv.rgba[20], dpEv.rgba[21], dpEv.rgba[22]]);
  });
});

describe('Sharing URL codecs', () => {
  it('round-trips ?zcode= and ?studio= cleanly', () => {
    const code = 'Bitdepth 8\nWidth 64\nHeight 64\nif c > 0\n  - W 1\n  - Set 200\n';
    const zurl = encodeZcodeUrl(code, 'https://example.com/');
    expect(zurl).toContain('?zcode=');
    expect(decodeZcodeUrl(zurl)).toBe(code);

    const doc = makeDoc({ kind: 'leaf', id: 'l', predictor: 'Gradient', offset: 1 });
    const surl = encodeStudioUrl(doc, 'https://example.com/');
    expect(surl).toContain('?studio=');
    expect(decodeStudioUrl(surl)).toEqual(doc);
  });
});
