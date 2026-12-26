import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_DIRECTIVES,
  compileDocument,
  computeNerveSensitivityMask,
  createStarterDocument,
  discoverLiveNerves,
  evaluateDocument,
  generateBoundedRandomDocument,
} from '../src/engine';
import type { LiveNerve, StudioDocument } from '../src/engine/types';
import { PRESETS } from '../src/presets';

const HAS_CLI =
  existsSync('/usr/local/bin/jxl_from_tree') && existsSync('/usr/local/bin/djxl');
const tempDir = mkdtempSync(join(tmpdir(), 'jxl-art-nerves-'));

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function verifyCliDecode(name: string, code: string): void {
  if (!HAS_CLI) return;
  const safe = name.replace(/[^a-z0-9_-]/gi, '_');
  const treePath = join(tempDir, `${safe}.tree`);
  const jxlPath = join(tempDir, `${safe}.jxl`);
  const ppmPath = join(tempDir, `${safe}.ppm`);
  writeFileSync(treePath, code, 'utf8');
  execFileSync('/usr/local/bin/jxl_from_tree', [treePath, jxlPath], { stdio: 'pipe' });
  execFileSync('/usr/local/bin/djxl', [jxlPath, ppmPath], { stdio: 'pipe' });
  expect(readFileSync(jxlPath).byteLength).toBeGreaterThan(15);
}

function rgbDiff(docA: StudioDocument, docB: StudioDocument): number {
  const a = evaluateDocument(docA, { maxDim: 64 });
  const b = evaluateDocument(docB, { maxDim: 64 });
  const n = Math.min(a.evalWidth * a.evalHeight, b.evalWidth * b.evalHeight);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    sum +=
      (Math.abs(a.rgba[p] - b.rgba[p]) +
        Math.abs(a.rgba[p + 1] - b.rgba[p + 1]) +
        Math.abs(a.rgba[p + 2] - b.rgba[p + 2])) /
      3;
  }
  return n > 0 ? sum / n : 0;
}

function assertNervesHealthy(label: string, doc: StudioDocument, nerves: LiveNerve[], checkCli = true): void {
  expect(nerves.length, `${label} should discover >= 3 nerves`).toBeGreaterThanOrEqual(3);
  expect(nerves.length, `${label} should discover <= 5 nerves`).toBeLessThanOrEqual(5);
  expect(new Set(nerves.map((n) => n.id)).size, `${label} unique nerve ids`).toBe(nerves.length);

  for (const n of nerves) {
    expect(n.sweetMax, `${label}/${n.id} sweetMax > sweetMin`).toBeGreaterThan(n.sweetMin);
    expect(n.responseCurve).toHaveLength(5);
    expect(n.impactHeatGrid).toHaveLength(64);
    expect(n.sensitivityScore).toBeGreaterThan(0);
    expect(n.sensitivityScore).toBeLessThanOrEqual(1);

    const minDoc = n.apply(doc, n.sweetMin);
    const maxDoc = n.apply(doc, n.sweetMax);
    const midVal = Math.round(((n.sweetMin + n.sweetMax) / 2) / n.step) * n.step;
    const midDoc = n.apply(doc, midVal);

    expect(rgbDiff(minDoc, maxDoc), `${label}/${n.id} not a dead knob`).toBeGreaterThan(1.0);

    for (const [tag, variant] of [['min', minDoc], ['mid', midDoc], ['max', maxDoc]] as const) {
      const comp = compileDocument(variant);
      expect(comp.errors, `${label}/${n.id} ${tag} compile errors`).toEqual([]);
      if (checkCli && tag !== 'mid') {
        verifyCliDecode(`${label}_${n.id}_${tag}`, comp.code);
      } else if (checkCli) {
        verifyCliDecode(`${label}_${n.id}_mid`, comp.code);
      }
    }
  }

  // Orthogonal composition: applying Nerve 0 then Nerve 1 preserves both edits cleanly
  if (nerves.length >= 2) {
    const n0 = nerves[0];
    const n1 = nerves[1];
    const v0 = n0.sweetMax;
    const v1 = n1.sweetMin;
    const after0 = n0.apply(doc, v0);
    const after01 = n1.apply(after0, v1);
    expect(compileDocument(after01).errors).toEqual([]);
    // Applying n1 shouldn't revert n0 back to baseline (when targeting distinct fields)
    const r0 = n0.read(after0);
    const r0After1 = n0.read(after01);
    expect(Math.abs(r0After1 - r0)).toBeLessThanOrEqual(Math.max(n0.step * 2, (n0.sweetMax - n0.sweetMin) * 0.15));
  }
}

describe('Live Nerves sweet-spot discovery across presets, starters, and random rolls', () => {
  it.each(PRESETS.map((p) => [p.id, p.doc] as const))(
    'preset %s yields 3–5 alive, orthogonal, CLI-valid Nerves',
    (id, doc) => {
      const nerves = discoverLiveNerves(doc, 5);
      console.info(
        `[nerves] ${id.padEnd(30)} count=${nerves.length} -> ${nerves.map((n) => `${n.title}(${n.category})`).join(', ')}`
      );
      assertNervesHealthy(id, doc, nerves, true);
    }
  );

  it('starter templates (including blank) yield 3–5 alive Nerves', () => {
    for (const tpl of ['blank', 'split', 'quadrants', 'horizon'] as const) {
      const doc = createStarterDocument(tpl);
      const nerves = discoverLiveNerves(doc, 5);
      assertNervesHealthy(`starter_${tpl}`, doc, nerves, true);
    }
  });

  it('8 bounded random rolls yield 3–5 alive Nerves', () => {
    const base = createStarterDocument('horizon');
    const amounts = [0.15, 0.35, 0.5, 0.6, 0.72, 0.85, 0.92, 1.0];
    for (let i = 0; i < amounts.length; i++) {
      const rolled = generateBoundedRandomDocument(base, {
        amount: amounts[i],
        seed: 7001 + i * 1999,
      });
      const nerves = discoverLiveNerves(rolled.doc, 5);
      assertNervesHealthy(`rand_${i}`, rolled.doc, nerves, true);
    }
  });
});

describe('computeNerveSensitivityMask orientation alignment', () => {
  it('aligns mask dimensions with final oriented canvasEvalWidth × canvasEvalHeight (Orientation 7)', () => {
    const doc: StudioDocument = {
      version: 1,
      title: 'Oriented Horizon',
      directives: {
        ...DEFAULT_DIRECTIVES,
        width: 240,
        height: 120,
        orientation: 7,
        framePos: [-16, -8],
      },
      functions: [],
      root: {
        kind: 'condition',
        id: 'hy',
        property: 'y',
        op: '>',
        threshold: 60,
        thenBranch: { kind: 'colorSwatch', id: 's1', rgb: [24, 96, 168], matchActiveColorSpace: true },
        elseBranch: { kind: 'colorSwatch', id: 's2', rgb: [236, 162, 74], matchActiveColorSpace: true },
      },
    };
    const ev = evaluateDocument(doc, { maxDim: 160 });
    const nerves = discoverLiveNerves(doc, 5);
    expect(nerves.length).toBeGreaterThanOrEqual(3);

    const mask = computeNerveSensitivityMask(doc, nerves[0], 160);
    expect(mask.width).toBe(ev.canvasEvalWidth);
    expect(mask.height).toBe(ev.canvasEvalHeight);
    expect(mask.intensity.length).toBe(ev.canvasEvalWidth * ev.canvasEvalHeight);
    expect(mask.activeFraction).toBeGreaterThan(0);
    // Orientation 7 swaps width and height!
    expect(mask.height).toBeGreaterThan(mask.width);
  });
});
