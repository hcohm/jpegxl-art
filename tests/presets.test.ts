import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileDocument } from '../src/engine/compiler';
import { INVALID_CONDITION_PROPERTIES } from '../src/engine/propertiesAndPredictors';
import { DEFAULT_DIRECTIVES, type RuleNode, type StudioDocument } from '../src/engine/types';
import { MOTIF_TEMPLATES, PRESETS, TIERS, getPresetById } from '../src/presets';

const JXL_FROM_TREE = '/usr/local/bin/jxl_from_tree';
const DJXL = '/usr/local/bin/djxl';
const HAS_CLI = existsSync(JXL_FROM_TREE) && existsSync(DJXL);

const SYNTH_JARGON_RE = /\b(synth\s*rack|causal\s*synth|synth|vco|oscillator|cv)\b/i;

function collectConditionProps(node: RuleNode, out: string[] = []): string[] {
  switch (node.kind) {
    case 'condition':
      out.push(node.property);
      collectConditionProps(node.thenBranch, out);
      collectConditionProps(node.elseBranch, out);
      break;
    case 'paletteMap':
    case 'rangeBand':
    case 'repeatLoop':
      out.push(node.property);
      if (node.kind === 'rangeBand') {
        collectConditionProps(node.inside, out);
        collectConditionProps(node.outside, out);
      } else if (node.kind === 'repeatLoop') {
        node.slots.forEach((s) => collectConditionProps(s, out));
      }
      break;
    case 'channelSplit':
      collectConditionProps(node.channels.c0, out);
      collectConditionProps(node.channels.c1, out);
      collectConditionProps(node.channels.c2, out);
      if (node.channels.alpha) collectConditionProps(node.channels.alpha, out);
      if (node.channels.hidden) collectConditionProps(node.channels.hidden, out);
      break;
    case 'causalLoop':
      if (node.triggerBranch) collectConditionProps(node.triggerBranch, out);
      if (node.fallbackBranch) collectConditionProps(node.fallbackBranch, out);
      break;
    case 'logicGroup':
      out.push(node.propA, node.propB);
      collectConditionProps(node.passBranch, out);
      collectConditionProps(node.failBranch, out);
      break;
    case 'boxFrame':
      collectConditionProps(node.inside, out);
      if (node.altRing) collectConditionProps(node.altRing, out);
      collectConditionProps(node.outside, out);
      break;
    case 'functionCall':
      node.slotArgs.forEach((s) => collectConditionProps(s, out));
      if (node.recursionBase) collectConditionProps(node.recursionBase, out);
      break;
    case 'leaf':
    case 'colorSwatch':
    case 'slotPlaceholder':
      break;
  }
  return out;
}

function collectNodeIds(node: RuleNode, out: string[] = []): string[] {
  out.push(node.id);
  switch (node.kind) {
    case 'condition':
      collectNodeIds(node.thenBranch, out);
      collectNodeIds(node.elseBranch, out);
      break;
    case 'channelSplit':
      collectNodeIds(node.channels.c0, out);
      collectNodeIds(node.channels.c1, out);
      collectNodeIds(node.channels.c2, out);
      if (node.channels.alpha) collectNodeIds(node.channels.alpha, out);
      if (node.channels.hidden) collectNodeIds(node.channels.hidden, out);
      break;
    case 'rangeBand':
      collectNodeIds(node.inside, out);
      collectNodeIds(node.outside, out);
      break;
    case 'repeatLoop':
      node.slots.forEach((s) => collectNodeIds(s, out));
      break;
    case 'causalLoop':
      if (node.triggerBranch) collectNodeIds(node.triggerBranch, out);
      if (node.fallbackBranch) collectNodeIds(node.fallbackBranch, out);
      break;
    case 'logicGroup':
      collectNodeIds(node.passBranch, out);
      collectNodeIds(node.failBranch, out);
      break;
    case 'boxFrame':
      collectNodeIds(node.inside, out);
      if (node.altRing) collectNodeIds(node.altRing, out);
      collectNodeIds(node.outside, out);
      break;
    case 'functionCall':
      node.slotArgs.forEach((s) => collectNodeIds(s, out));
      if (node.recursionBase) collectNodeIds(node.recursionBase, out);
      break;
    case 'leaf':
    case 'colorSwatch':
    case 'paletteMap':
    case 'slotPlaceholder':
      break;
  }
  return out;
}

/**
 * Decode PPM (P6 binary) bytes to check non-zero pixel variance reliably without PNG deps.
 */
function ppmStats(ppm: Buffer): { width: number; height: number; uniqueSamples: number; variance: number; min: number; max: number } {
  let i = 0;
  const readToken = (): string => {
    while (i < ppm.length) {
      const ch = ppm[i];
      if (ch === 35 /* # */) {
        while (i < ppm.length && ppm[i] !== 10) i++;
      } else if (ch <= 32) {
        i++;
      } else {
        break;
      }
    }
    const start = i;
    while (i < ppm.length && ppm[i] > 32) i++;
    return ppm.subarray(start, i).toString('ascii');
  };

  const magic = readToken();
  expect(magic).toBe('P6');
  const width = Number(readToken());
  const height = Number(readToken());
  const maxVal = Number(readToken());
  // Skip single whitespace byte after maxVal
  if (ppm[i] <= 32) i++;

  const bytesPerChannel = maxVal > 255 ? 2 : 1;
  const pixelCount = width * height;
  const stride = Math.max(1, Math.floor(pixelCount / 4096));
  const seen = new Set<string>();
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  let min = maxVal;
  let max = 0;

  for (let p = 0; p < pixelCount; p += stride) {
    const base = i + p * 3 * bytesPerChannel;
    if (base + 3 * bytesPerChannel > ppm.length) break;
    const r = bytesPerChannel === 2 ? ppm.readUInt16BE(base) : ppm[base];
    const g = bytesPerChannel === 2 ? ppm.readUInt16BE(base + 2) : ppm[base + 1];
    const b = bytesPerChannel === 2 ? ppm.readUInt16BE(base + 4) : ppm[base + 2];
    seen.add(`${r},${g},${b}`);
    for (const v of [r, g, b]) {
      sum += v;
      sumSq += v * v;
      count++;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }

  const mean = count > 0 ? sum / count : 0;
  const variance = count > 0 ? sumSq / count - mean * mean : 0;
  return { width, height, uniqueSamples: seen.size, variance, min, max };
}

function compileAndVerifyCli(label: string, code: string) {
  const dir = mkdtempSync(join(tmpdir(), 'jxl-preset-'));
  try {
    const treePath = join(dir, 'in.tree');
    const jxlPath = join(dir, 'out.jxl');
    const pngPath = join(dir, 'out.png');
    const ppmPath = join(dir, 'out.ppm');

    writeFileSync(treePath, code, 'utf8');
    execFileSync(JXL_FROM_TREE, [treePath, jxlPath], { stdio: 'pipe' });
    const jxlBytes = readFileSync(jxlPath);

    // Decode to PNG (required check) and PPM (for pixel variance measurement)
    execFileSync(DJXL, [jxlPath, pngPath], { stdio: 'pipe' });
    const pngBytes = readFileSync(pngPath);
    execFileSync(DJXL, [jxlPath, ppmPath], { stdio: 'pipe' });
    const stats = ppmStats(readFileSync(ppmPath));

    return { label, jxlSize: jxlBytes.length, pngSize: pngBytes.length, stats };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('presets gallery and motifs metadata', () => {
  it('exports 16 presets across 4 balanced tiers and 12 motifs with clean terminology', () => {
    expect(PRESETS).toHaveLength(16);
    expect(MOTIF_TEMPLATES).toHaveLength(12);
    expect(TIERS).toHaveLength(4);

    for (const tier of [1, 2, 3, 4] as const) {
      expect(PRESETS.filter((p) => p.tier === tier)).toHaveLength(4);
    }

    const ids = new Set(PRESETS.map((p) => p.id));
    expect(ids.size).toBe(16);
    expect(getPresetById('prism-horizon')?.title).toBe('Prism Horizon');
    expect(getPresetById('missing')).toBeUndefined();

    for (const p of PRESETS) {
      const copy = [p.title, p.subtitle, p.trickSummary, ...p.tags].join(' ');
      expect(copy, `no synth jargon in ${p.id}`).not.toMatch(SYNTH_JARGON_RE);
    }
    for (const t of TIERS) {
      expect(`${t.title} ${t.subtitle}`).not.toMatch(SYNTH_JARGON_RE);
    }
    for (const m of MOTIF_TEMPLATES) {
      expect(`${m.title} ${m.description}`).not.toMatch(SYNTH_JARGON_RE);
    }
  });

  it('generates fresh unique node IDs on repeated motif instantiation', () => {
    for (const m of MOTIF_TEMPLATES) {
      const a = m.createNode();
      const b = m.createNode();
      const idsA = collectNodeIds(a);
      const idsB = collectNodeIds(b);
      expect(new Set(idsA).size, `${m.id} internal unique IDs`).toBe(idsA.length);
      for (const id of idsA) {
        expect(idsB, `${m.id} fresh ID across calls`).not.toContain(id);
      }
    }
  });
});

describe('all 16 presets compile, pass jxl_from_tree + djxl, and render non-blank output', () => {
  it.each(PRESETS.map((p) => [p.id, p] as const))('%s', (_id, preset) => {
    // Check zero invalid condition properties in AST and functions
    const props = collectConditionProps(preset.doc.root);
    for (const fn of preset.doc.functions) {
      collectConditionProps(fn.body, props);
    }
    for (const layer of preset.doc.directives.extraLayers) {
      collectConditionProps(layer.root, props);
    }
    for (const prop of props) {
      expect(
        INVALID_CONDITION_PROPERTIES.has(prop),
        `${preset.id} uses forbidden condition property "${prop}"`
      ).toBe(false);
    }

    const compiled = compileDocument(preset.doc);
    expect(compiled.errors, `${preset.id} compile errors`).toEqual([]);
    expect(compiled.truncated, `${preset.id} should not truncate at 2048 nodes`).toBe(false);
    expect(compiled.code, `${preset.id} must never emit # comments`).not.toMatch(/(^|\s)#/m);

    if (HAS_CLI) {
      const cli = compileAndVerifyCli(preset.id, compiled.code);
      expect(cli.jxlSize).toBeGreaterThan(20);
      expect(cli.pngSize).toBeGreaterThan(100);
      expect(cli.stats.variance, `${preset.id} non-blank variance`).toBeGreaterThan(1);
      expect(cli.stats.uniqueSamples, `${preset.id} unique colors`).toBeGreaterThan(1);

      console.info(
        `[preset] ${preset.id.padEnd(30)} tier=${preset.tier} nodes=${String(compiled.nodeCount).padStart(4)} jxl=${String(cli.jxlSize).padStart(4)}B png=${String(cli.pngSize).padStart(6)}B uniq=${String(cli.stats.uniqueSamples).padStart(4)} var=${cli.stats.variance.toFixed(1)}`
      );
    }
  });
});

describe('all 12 motifs compile, pass jxl_from_tree + djxl, and render cleanly', () => {
  it.each(MOTIF_TEMPLATES.map((m) => [m.id, m] as const))('%s', (_id, motif) => {
    const node = motif.createNode();
    const props = collectConditionProps(node);
    for (const prop of props) {
      expect(
        INVALID_CONDITION_PROPERTIES.has(prop),
        `${motif.id} uses forbidden condition property "${prop}"`
      ).toBe(false);
    }

    const doc: StudioDocument = {
      version: 1,
      title: motif.title,
      directives: {
        ...DEFAULT_DIRECTIVES,
        width: 256,
        height: 256,
        colorSpace: motif.category === 'feedback' || motif.id === 'sierpinski-xor-gate' ? 'RCT' : 'RGB',
        rctIndex: motif.category === 'feedback' || motif.id === 'sierpinski-xor-gate' ? 6 : 0,
        splines: [],
        extraLayers: [],
      },
      functions: [],
      root: node,
    };

    const compiled = compileDocument(doc);
    expect(compiled.errors, `${motif.id} compile errors`).toEqual([]);
    expect(compiled.truncated, `${motif.id} should not truncate`).toBe(false);

    if (HAS_CLI) {
      const cli = compileAndVerifyCli(motif.id, compiled.code);
      expect(cli.jxlSize).toBeGreaterThan(15);
      expect(cli.pngSize).toBeGreaterThan(100);

      console.info(
        `[motif]  ${motif.id.padEnd(30)} nodes=${String(compiled.nodeCount).padStart(4)} jxl=${String(cli.jxlSize).padStart(4)}B uniq=${String(cli.stats.uniqueSamples).padStart(4)} var=${cli.stats.variance.toFixed(1)}`
      );
    }
  });
});
