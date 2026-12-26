import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  compileDocument,
  createStarterDocument,
  evaluateDocument,
  fitRgbaToStudioDocument,
  generateBoundedRandomDocument,
  lookupExportedJxl,
  registerExportedJxl,
  tryExtractEmbeddedOrTextDocument,
} from '../src/engine';
import type { RuleNode, StudioDocument } from '../src/engine/types';

const HAS_CLI =
  existsSync('/usr/local/bin/jxl_from_tree') && existsSync('/usr/local/bin/djxl');

const tempDir = mkdtempSync(join(tmpdir(), 'jxl-art-rand-import-'));

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function compileAndDecodeCli(name: string, code: string): { jxlBytes: Uint8Array; ppmBuf: Buffer; width: number; height: number; pixelOffset: number } {
  const safe = name.replace(/[^a-z0-9_-]/gi, '_');
  const treePath = join(tempDir, `${safe}.tree`);
  const jxlPath = join(tempDir, `${safe}.jxl`);
  const ppmPath = join(tempDir, `${safe}.ppm`);
  writeFileSync(treePath, code, 'utf8');
  execFileSync('/usr/local/bin/jxl_from_tree', [treePath, jxlPath], { stdio: 'pipe' });
  execFileSync('/usr/local/bin/djxl', [jxlPath, ppmPath], { stdio: 'pipe' });
  const jxlBytes = new Uint8Array(readFileSync(jxlPath));
  const ppmBuf = readFileSync(ppmPath);

  let i = 0;
  const tokens: string[] = [];
  while (tokens.length < 4) {
    while (i < ppmBuf.length && ppmBuf[i] <= 32) i++;
    if (ppmBuf[i] === 35) {
      while (i < ppmBuf.length && ppmBuf[i] !== 10) i++;
      continue;
    }
    let s = '';
    while (i < ppmBuf.length && ppmBuf[i] > 32) s += String.fromCharCode(ppmBuf[i++]);
    tokens.push(s);
  }
  i++; // single whitespace byte after maxval
  return {
    jxlBytes,
    ppmBuf,
    width: Number(tokens[1]),
    height: Number(tokens[2]),
    pixelOffset: i,
  };
}

function ppmVariance(ppm: { ppmBuf: Buffer; width: number; height: number; pixelOffset: number }): number {
  const { ppmBuf, width, height, pixelOffset } = ppm;
  const stride = Math.max(1, Math.floor((width * height) / 4096));
  let sum = 0;
  let sqSum = 0;
  let n = 0;
  for (let p = 0; p < width * height; p += stride) {
    const idx = pixelOffset + p * 3;
    const lum = 0.299 * ppmBuf[idx] + 0.587 * ppmBuf[idx + 1] + 0.114 * ppmBuf[idx + 2];
    sum += lum;
    sqSum += lum * lum;
    n++;
  }
  const mean = n > 0 ? sum / n : 0;
  return n > 0 ? Math.max(0, sqSum / n - mean * mean) : 0;
}

function countNodeKinds(node: RuleNode): string {
  switch (node.kind) {
    case 'condition':
      return `cond(${countNodeKinds(node.thenBranch)},${countNodeKinds(node.elseBranch)})`;
    case 'rangeBand':
      return `rb(${countNodeKinds(node.inside)},${countNodeKinds(node.outside)})`;
    case 'logicGroup':
      return `lg(${countNodeKinds(node.passBranch)},${countNodeKinds(node.failBranch)})`;
    case 'boxFrame':
      return `bf(${countNodeKinds(node.inside)},${node.altRing ? countNodeKinds(node.altRing) : ''},${countNodeKinds(node.outside)})`;
    case 'repeatLoop':
      return `rl[${node.slots.map(countNodeKinds).join(',')}]`;
    case 'channelSplit':
      return `cs(${countNodeKinds(node.channels.c0)},${countNodeKinds(node.channels.c1)},${countNodeKinds(node.channels.c2)})`;
    default:
      return node.kind;
  }
}

function collectSwatchColors(node: RuleNode, out: Array<[number, number, number]> = []): Array<[number, number, number]> {
  switch (node.kind) {
    case 'colorSwatch':
      out.push([...node.rgb]);
      break;
    case 'condition':
      collectSwatchColors(node.thenBranch, out);
      collectSwatchColors(node.elseBranch, out);
      break;
    case 'rangeBand':
      collectSwatchColors(node.inside, out);
      collectSwatchColors(node.outside, out);
      break;
    case 'logicGroup':
      collectSwatchColors(node.passBranch, out);
      collectSwatchColors(node.failBranch, out);
      break;
    case 'boxFrame':
      collectSwatchColors(node.inside, out);
      if (node.altRing) collectSwatchColors(node.altRing, out);
      collectSwatchColors(node.outside, out);
      break;
    case 'repeatLoop':
      for (const s of node.slots) collectSwatchColors(s, out);
      break;
    case 'channelSplit':
      collectSwatchColors(node.channels.c0, out);
      collectSwatchColors(node.channels.c1, out);
      collectSwatchColors(node.channels.c2, out);
      break;
  }
  return out;
}

function makeJxlContainerWithJxla(jsonPayload: string): Uint8Array {
  const sig = new Uint8Array([0, 0, 0, 12, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
  const ftyp = new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x6a, 0x78, 0x6c, 0x20, 0, 0, 0, 0, 0x6a, 0x78, 0x6c, 0x20]);
  const body = new TextEncoder().encode(jsonPayload);
  const boxSize = 8 + body.length;
  const jxla = new Uint8Array(boxSize);
  jxla[0] = (boxSize >>> 24) & 0xff;
  jxla[1] = (boxSize >>> 16) & 0xff;
  jxla[2] = (boxSize >>> 8) & 0xff;
  jxla[3] = boxSize & 0xff;
  jxla[4] = 0x6a; // j
  jxla[5] = 0x78; // x
  jxla[6] = 0x6c; // l
  jxla[7] = 0x61; // a
  jxla.set(body, 8);

  const combined = new Uint8Array(sig.length + ftyp.length + jxla.length);
  combined.set(sig, 0);
  combined.set(ftyp, sig.length);
  combined.set(jxla, sig.length + ftyp.length);
  return combined;
}

function makeSyntheticImage(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const nx = x / (width - 1);
      const ny = y / (height - 1);
      if (y < height * 0.45) {
        // Smooth sunset sky gradient
        rgba[i] = Math.round(35 + 210 * ny);
        rgba[i + 1] = Math.round(52 + 120 * nx);
        rgba[i + 2] = Math.round(135 + 65 * (1 - ny));
      } else if (x > width * 0.28 && x < width * 0.72 && y > height * 0.55 && y < height * 0.85) {
        // Bright geometric island/sun block
        rgba[i] = 235;
        rgba[i + 1] = 190;
        rgba[i + 2] = 75;
      } else {
        // Deep teal sea gradient
        rgba[i] = Math.round(18 + 24 * nx);
        rgba[i + 1] = Math.round(70 + 75 * (1 - ny));
        rgba[i + 2] = Math.round(115 + 70 * (1 - ny));
      }
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe('Starter documents', () => {
  it('compiles and decodes all 4 starter templates cleanly via libjxl CLI', () => {
    const templates = ['blank', 'split', 'quadrants', 'horizon'] as const;
    for (const tpl of templates) {
      const doc = createStarterDocument(tpl);
      const compiled = compileDocument(doc);
      expect(compiled.errors).toEqual([]);
      expect(compiled.ifCount + 1).toBe(compiled.leafCount);
      if (HAS_CLI) {
        const ppm = compileAndDecodeCli(`starter_${tpl}`, compiled.code);
        expect(ppm.width).toBe(512);
        expect(ppm.height).toBe(512);
        if (tpl !== 'blank') {
          expect(ppmVariance(ppm)).toBeGreaterThan(20);
        }
      }
    }
  });
});

describe('Bounded adjustable randomizer', () => {
  it('generates 25+ valid, non-blank JXL rolls across all amount zones and lock combinations', () => {
    const base = createStarterDocument('horizon');
    const amounts = [0.1, 0.25, 0.5, 0.75, 1.0];
    const lockCases = [
      { lockStructure: false, lockColors: false, lockDirectives: false },
      { lockStructure: true, lockColors: false, lockDirectives: false },
      { lockStructure: false, lockColors: true, lockDirectives: false },
      { lockStructure: false, lockColors: false, lockDirectives: true },
      { lockStructure: true, lockColors: true, lockDirectives: true },
    ];

    let rollIdx = 0;
    for (const amount of amounts) {
      for (const locks of lockCases) {
        const res = generateBoundedRandomDocument(base, {
          amount,
          ...locks,
          seed: 1000 + rollIdx * 7919,
        });

        const expectedLabel =
          amount <= 0.3 ? 'Subtle Nudge' : amount <= 0.65 ? 'Creative Remix' : 'Fresh Discovery';
        expect(res.modeLabel).toBe(expectedLabel);

        const compiled = compileDocument(res.doc);
        expect(compiled.errors).toEqual([]);
        expect(compiled.nodeCount).toBeLessThanOrEqual(400);
        const ev = evaluateDocument(res.doc, { maxDim: 96, compiled });
        expect(ev.overflow16Count).toBe(0);

        if (HAS_CLI) {
          const ppm = compileAndDecodeCli(`rand_${rollIdx}`, compiled.code);
          expect(ppmVariance(ppm)).toBeGreaterThan(15);
        }

        if (locks.lockStructure) {
          expect(countNodeKinds(res.doc.root)).toBe(countNodeKinds(base.root));
        }
        if (locks.lockDirectives) {
          expect(res.doc.directives).toEqual(base.directives);
        }
        rollIdx++;
      }
    }
    expect(rollIdx).toBe(25);
  });

  it('produces reproducible output for the same seed and strictly respects lockColors', () => {
    const base = createStarterDocument('quadrants');
    const a = generateBoundedRandomDocument(base, { amount: 0.45, seed: 424242 });
    const b = generateBoundedRandomDocument(base, { amount: 0.45, seed: 424242 });
    expect(compileDocument(a.doc).code).toBe(compileDocument(b.doc).code);

    const lockedColors = generateBoundedRandomDocument(base, {
      amount: 0.55,
      lockColors: true,
      seed: 99999,
    });
    expect(collectSwatchColors(lockedColors.doc.root)).toEqual(collectSwatchColors(base.root));

    // Also test a few extra high-entropy Fresh Discovery rolls
    for (let i = 0; i < 6; i++) {
      const fresh = generateBoundedRandomDocument(base, { amount: 0.92, seed: 500 + i * 31337 });
      const comp = compileDocument(fresh.doc);
      expect(comp.errors).toEqual([]);
      if (HAS_CLI) {
        const ppm = compileAndDecodeCli(`fresh_${i}`, comp.code);
        expect(ppmVariance(ppm)).toBeGreaterThan(15);
      }
    }
  });
});

describe('Universal .jxl importer & adaptive tree fitter', () => {
  it('fits synthetic gradient & multi-region RGBA images across all 3 styles and decodes cleanly via CLI', () => {
    const w = 160;
    const h = 120;
    const rgba = makeSyntheticImage(w, h);
    const styles: Array<'swatches' | 'ramps' | 'painterly'> = ['swatches', 'ramps', 'painterly'];
    const ruleCounts = [16, 64, 160];

    for (const style of styles) {
      for (const maxRules of ruleCounts) {
        const fitted = fitRgbaToStudioDocument(rgba, w, h, {
          title: `Fit ${style} ${maxRules}`,
          maxRules,
          style,
          targetMaxDim: 160,
        });
        expect(fitted.directives.width).toBe(w);
        expect(fitted.directives.height).toBe(h);
        if (style === 'painterly') {
          expect(fitted.directives.epf).toBe(2);
          expect(fitted.directives.gaborish).toBe(true);
        }

        const compiled = compileDocument(fitted);
        expect(compiled.errors).toEqual([]);
        expect(compiled.ifCount + 1).toBe(compiled.leafCount);
        expect(compiled.truncated).toBe(false);

        if (HAS_CLI) {
          const ppm = compileAndDecodeCli(`fit_${style}_${maxRules}`, compiled.code);
          expect(ppm.width).toBe(w);
          expect(ppm.height).toBe(h);
          expect(ppmVariance(ppm)).toBeGreaterThan(50);
        }
      }
    }
  });

  it('supports lossless export registry and extracts JSON, tree text, and jxla container boxes', () => {
    const doc = createStarterDocument('horizon');
    const compiled = compileDocument(doc);
    const jxlBytes = HAS_CLI
      ? compileAndDecodeCli('registry_roundtrip', compiled.code).jxlBytes
      : new Uint8Array([0xff, 0x0a, 0x47, 0x40, 0x24, 0x08, 0x01, 0x02, 0x03, 0x04]);

    // Unregistered raw codestream returns null so caller falls back to WASM decode
    expect(lookupExportedJxl(jxlBytes)).toBeNull();
    expect(tryExtractEmbeddedOrTextDocument(jxlBytes, 'art.jxl')).toBeNull();

    // After registration, exact StudioDocument is restored losslessly
    registerExportedJxl(jxlBytes, doc);
    expect(lookupExportedJxl(jxlBytes)).toEqual(doc);
    expect(tryExtractEmbeddedOrTextDocument(jxlBytes, 'art.jxl')).toEqual(doc);

    // UTF-8 Studio JSON
    const jsonBytes = new TextEncoder().encode(JSON.stringify(doc));
    expect(tryExtractEmbeddedOrTextDocument(jsonBytes, 'doc.json')).toEqual(doc);

    // UTF-8 raw jxl_from_tree source
    const treeBytes = new TextEncoder().encode(compiled.code);
    const fromTree = tryExtractEmbeddedOrTextDocument(treeBytes, 'sample.tree') as StudioDocument | null;
    expect(fromTree).not.toBeNull();
    expect(fromTree!.title).toBe('sample');
    expect(compileDocument(fromTree!).errors).toEqual([]);

    // ISO/IEC 18181-2 container containing a `jxla` box
    const containerBytes = makeJxlContainerWithJxla(JSON.stringify(doc));
    expect(tryExtractEmbeddedOrTextDocument(containerBytes, 'wrapped.jxl')).toEqual(doc);
  });
});
