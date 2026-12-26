import type { DirectiveMeta } from './types';

export const JXL_DIRECTIVES: DirectiveMeta[] = [
  // Geometry, Bitdepth, Buffers & Channels (10)
  {
    name: 'Width',
    category: 'geometry',
    arity: 1,
    argsSyntax: '<uint>',
    defaultValue: '1024',
    validRange: '1..65536 (codestream max 2^30)',
    description: 'Sets frame width W in pixels. Must precede Alpha.',
  },
  {
    name: 'Height',
    category: 'geometry',
    arity: 1,
    argsSyntax: '<uint>',
    defaultValue: '1024',
    validRange: '1..65536 (codestream max 2^30)',
    description: 'Sets frame height H in pixels. Must precede Alpha.',
  },
  {
    name: 'Bitdepth',
    category: 'geometry',
    arity: 1,
    argsSyntax: '<uint>',
    defaultValue: '8',
    validRange: '1..32',
    description: 'Sets bits_per_sample. Auto selects 16-bit buffers for single-frame <= 12-bit, else 32-bit. Must precede Alpha.',
    helpCorrection: 'Accepts 1–32 (not just 1–31).',
  },
  {
    name: 'FloatExpBits',
    category: 'geometry',
    arity: 1,
    argsSyntax: '<uint>',
    defaultValue: '0 (integer)',
    validRange: '1..8',
    description: 'Enables IEEE floating-point samples with the given exponent bit count.',
  },
  {
    name: '16BitBuffers',
    category: 'geometry',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'auto (<= 12-bit single-frame)',
    validRange: 'flag',
    description: 'Forces 16-bit int16_t internal buffers (range [-32768, 32767]).',
    helpCorrection: 'Lower range than 32-bit, NOT higher precision.',
  },
  {
    name: '32BitBuffers',
    category: 'geometry',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'auto (> 12-bit or multi-frame)',
    validRange: 'flag',
    description: 'Forces 32-bit int32_t internal buffers to prevent overflow on single-frame <= 12-bit art.',
  },
  {
    name: 'Orientation',
    category: 'geometry',
    arity: 1,
    argsSyntax: '<1-8>',
    defaultValue: '1',
    validRange: '1..8 (EXIF)',
    description: 'Applies EXIF rotation/flip on decode, rotating the causal scan direction.',
    helpCorrection: 'EXIF values are 1–8 (not 0–7).',
  },
  {
    name: 'GroupShift',
    category: 'geometry',
    arity: 1,
    argsSyntax: '<0-3>',
    defaultValue: '3 (1024×1024)',
    validRange: '0..3 → 128, 256, 512, 1024 px',
    description: 'Sets Modular group dimension = 128 << shift. x, y, and neighbors reset at each group border.',
  },
  {
    name: 'Alpha',
    category: 'geometry',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off',
    validRange: 'flag',
    description: 'Adds alpha extra channel at c = 3 using current Width, Height, and Bitdepth.',
  },
  {
    name: 'HiddenChannel',
    category: 'geometry',
    arity: 1,
    argsSyntax: '<nch>',
    defaultValue: '0',
    validRange: '1..9 (single-digit safest due to libjxl bug)',
    description: 'Adds invisible kOptional scratch channels readable by subsequent channels via Prev*.',
  },

  // Color Spaces, Primaries, HDR & Palette (9)
  {
    name: 'RCT',
    category: 'color',
    arity: 1,
    argsSyntax: '<0-41>',
    defaultValue: '0 (RGB identity)',
    validRange: '0..41 (6 permutations × 7 transforms)',
    description: 'Reversible Color Transform: perm = floor(n/7), type = n%7. 6 = RGB YCoCg-R, 10 = GBR SubtractGreen.',
    helpCorrection: 'Valid indices are 0–41. 6 = YCoCg-R; 17 = BRG+3 (NOT YCgCo-R).',
  },
  {
    name: 'XYB',
    category: 'color',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off',
    validRange: 'flag',
    description: 'Encodes samples directly in perceptual XYB opponent space.',
    helpCorrection: 'Does NOT require Gaborish in jxl_from_tree.',
  },
  {
    name: 'XYBFactors',
    category: 'color',
    arity: 3,
    argsSyntax: '<fx> <fy> <fb>',
    defaultValue: 'libjxl defaults',
    validRange: '3 floats',
    description: 'Sets manual XYB scaling multipliers (e.g. XYBFactors 4096 512 256).',
  },
  {
    name: 'CbYCr',
    category: 'color',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off',
    validRange: 'flag',
    description: 'Uses JFIF YCbCr color transform.',
  },
  {
    name: 'DeltaPalette',
    category: 'color',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off',
    validRange: 'flag',
    description: 'Enables zero-explicit-color Delta Palette: >= 0 maps to 189 implicit RGB colors, < 0 maps to 143 implicit delta vectors.',
  },
  {
    name: 'PQ',
    category: 'color',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'sRGB (255 nits)',
    validRange: 'flag',
    description: 'Sets HDR10 Perceptual Quantizer transfer function (10000 nits).',
  },
  {
    name: 'HLG',
    category: 'color',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'sRGB (255 nits)',
    validRange: 'flag',
    description: 'Sets Hybrid Log-Gamma HDR transfer function (1000 nits).',
  },
  {
    name: 'Rec2100',
    category: 'color',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'sRGB primaries',
    validRange: 'flag',
    description: 'Uses BT.2020 / Rec.2100 wide-gamut primaries.',
  },
  {
    name: 'P3',
    category: 'color',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'sRGB primaries',
    validRange: 'flag',
    description: 'Uses Display P3 wide-gamut primaries.',
  },

  // Transforms, Restoration Filters, Noise & Upsampling (6)
  {
    name: 'Squeeze',
    category: 'filter',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off',
    validRange: 'flag',
    description: 'Applies modified nonlinear Haar wavelet pyramid; MA tree fills base + residual subbands.',
  },
  {
    name: 'Gaborish',
    category: 'filter',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off',
    validRange: 'flag',
    description: 'Applies decode-side 3×3 symmetric Gaborish blur across group borders.',
  },
  {
    name: 'EPF',
    category: 'filter',
    arity: 1,
    argsSyntax: '<0-3>',
    defaultValue: '0',
    validRange: '0..3',
    description: 'Edge-preserving bilateral-like smoothing iterations (0=off, 1–3=increasing).',
  },
  {
    name: 'Noise',
    category: 'filter',
    arity: 8,
    argsSyntax: '<f0> <f1> <f2> <f3> <f4> <f5> <f6> <f7>',
    defaultValue: 'off',
    validRange: '8 floats in [0.0, 0.9995116]',
    description: '8-point luma-modulated Laplacian photon-noise LUT. Cleared between NotLast frames.',
  },
  {
    name: 'Upsample',
    category: 'filter',
    arity: 1,
    argsSyntax: '<1|2|4|8>',
    defaultValue: '1',
    validRange: '1, 2, 4, 8',
    description: '5×5 non-separable upsampling factor for main color channels.',
  },
  {
    name: 'Upsample_EC',
    category: 'filter',
    arity: 1,
    argsSyntax: '<1|2|4|8>',
    defaultValue: '1',
    validRange: '1, 2, 4, 8',
    description: '5×5 non-separable upsampling factor for extra channels (e.g. alpha).',
  },

  // Multi-frame, Cropping, Layering & Animation (6)
  {
    name: 'FramePos',
    category: 'frame',
    arity: 2,
    argsSyntax: '<x0> <y0>',
    defaultValue: '0 0',
    validRange: 'signed integers',
    description: 'Offsets frame origin; negative values crop bootstrap initialization borders off-canvas.',
  },
  {
    name: 'NotLast',
    category: 'frame',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off (single frame)',
    validRange: 'flag',
    description: 'Marks current frame as non-final, saving it in ref slot 1 for subsequent blended layers.',
  },
  {
    name: 'Animation',
    category: 'frame',
    arity: 0,
    argsSyntax: '',
    defaultValue: 'off',
    validRange: 'flag',
    description: 'Enables animation mode (default 1000/1 tps, duration 100).',
  },
  {
    name: 'AnimationFPS',
    category: 'frame',
    arity: 2,
    argsSyntax: '<num> <den>',
    defaultValue: '1000 1',
    validRange: '2 positive uints',
    description: 'Sets animation ticks-per-second rational num/den.',
  },
  {
    name: 'Duration',
    category: 'frame',
    arity: 1,
    argsSyntax: '<ticks>',
    defaultValue: '0 (100 if Animation)',
    validRange: 'uint',
    description: 'Frame duration in animation ticks (0 = static composite layer).',
  },
  {
    name: 'BlendMode',
    category: 'frame',
    arity: 1,
    argsSyntax: '<kReplace|kAdd|kBlend|kAlphaWeightedAdd|kMul>',
    defaultValue: 'kReplace',
    validRange: 'kReplace, kAdd, kBlend, kAlphaWeightedAdd, kMul',
    description: 'Frame compositing blend mode over the saved reference frame.',
  },

  // Vector Splines (3)
  {
    name: 'SplineQuantizationAdjustment',
    category: 'spline',
    arity: 1,
    argsSyntax: '<int>',
    defaultValue: '1',
    validRange: 'signed int',
    description: 'Adjusts spline DCT quantization fineness (0 or negative = finer).',
  },
  {
    name: 'Spline',
    category: 'spline',
    arity: 'variadic',
    argsSyntax: '<128 DCT floats> <x y>+',
    defaultValue: 'none',
    validRange: '4×32 floats + >= 1 (x, y) control point pairs',
    description: 'Starts an additive centripetal Catmull-Rom spline with DCT-32 color & Gaussian Sigma width.',
  },
  {
    name: 'EndSpline',
    category: 'spline',
    arity: 0,
    argsSyntax: '',
    defaultValue: '',
    validRange: 'delimiter',
    description: 'Closes the active Spline block.',
  },
];

export const DIRECTIVE_MAP: Record<string, DirectiveMeta> = Object.fromEntries(
  JXL_DIRECTIVES.map((d) => [d.name, d])
);

export const RCT_PERMUTATIONS = ['RGB', 'GBR', 'BRG', 'RBG', 'GRB', 'BGR'] as const;

export const RCT_TYPE_NAMES = [
  'Identity',
  'C-A',
  'B-A',
  'SubtractA (B-A, C-A)',
  'B-Avg(A,C)',
  'B-Avg(A,C), C-A',
  'YCoCg-R',
] as const;

export interface RctInfo {
  index: number;
  permIndex: number;
  permName: (typeof RCT_PERMUTATIONS)[number];
  typeIndex: number;
  typeName: string;
  label: string;
  channelLabels: [string, string, string];
  note?: string;
}

export function getRctInfo(rctIndex: number): RctInfo {
  const idx = Math.max(0, Math.min(41, Math.trunc(rctIndex)));
  const permIndex = Math.floor(idx / 7);
  const typeIndex = idx % 7;
  const permName = RCT_PERMUTATIONS[permIndex];
  const [a, b, c] = permName.split('') as [string, string, string];

  let channelLabels: [string, string, string];
  switch (typeIndex) {
    case 0:
      channelLabels = [a, b, c];
      break;
    case 1:
      channelLabels = [a, b, `${c}-${a}`];
      break;
    case 2:
      channelLabels = [a, `${b}-${a}`, c];
      break;
    case 3:
      channelLabels = [a, `${b}-${a}`, `${c}-${a}`];
      break;
    case 4:
      channelLabels = [a, `${b}-(${a}+${c})/2`, c];
      break;
    case 5:
      channelLabels = [a, `${b}-(${a}+${c})/2`, `${c}-${a}`];
      break;
    case 6:
    default:
      channelLabels = ['Y', 'Co', 'Cg'];
      break;
  }

  let note: string | undefined;
  if (idx === 0) note = 'Identity RGB';
  else if (idx === 6) note = 'RGB YCoCg-R (luma + signed chroma)';
  else if (idx === 10) note = 'GBR SubtractGreen (G, B-G, R-G)';
  else if (idx === 12) note = 'GBR + type 5 (popular in JXL Art)';
  else if (idx === 17) note = 'BRG + type 3 (B, R-B, G-B) — NOT YCgCo-R';
  else if (typeIndex === 6) note = `${permName} YCoCg-R`;

  return {
    index: idx,
    permIndex,
    permName,
    typeIndex,
    typeName: RCT_TYPE_NAMES[typeIndex],
    label: note ? `RCT ${idx} — ${note}` : `RCT ${idx} (${permName} / ${RCT_TYPE_NAMES[typeIndex]})`,
    channelLabels,
    note,
  };
}

export const ALL_RCT_INFOS: RctInfo[] = Array.from({ length: 42 }, (_, i) => getRctInfo(i));

/** Apply permutation index 0..5 to [r, g, b] -> [a, b, c] */
function permuteRgb(r: number, g: number, b: number, perm: number): [number, number, number] {
  switch (perm) {
    case 0: return [r, g, b]; // RGB
    case 1: return [g, b, r]; // GBR
    case 2: return [b, r, g]; // BRG
    case 3: return [r, b, g]; // RBG
    case 4: return [g, r, b]; // GRB
    case 5: return [b, g, r]; // BGR
    default: return [r, g, b];
  }
}

/** Inverse permutation index 0..5 from [a, b, c] -> [r, g, b] */
function unpermuteRgb(a: number, b: number, c: number, perm: number): [number, number, number] {
  switch (perm) {
    case 0: return [a, b, c]; // RGB
    case 1: return [c, a, b]; // GBR -> R=c, G=a, B=b
    case 2: return [b, c, a]; // BRG -> R=b, G=c, B=a
    case 3: return [a, c, b]; // RBG -> R=a, G=c, B=b
    case 4: return [b, a, c]; // GRB -> R=b, G=a, B=c
    case 5: return [c, b, a]; // BGR -> R=c, G=b, B=a
    default: return [a, b, c];
  }
}

/**
 * Forward Reversible Color Transform (RGB -> Modular RCT channels c0, c1, c2).
 * Matches libjxl's exact integer arithmetic (arithmetic right shift >> 1).
 */
export function rgbToRct(
  r: number,
  g: number,
  b: number,
  rctIndex: number
): [number, number, number] {
  const idx = Math.max(0, Math.min(41, Math.trunc(rctIndex)));
  const perm = Math.floor(idx / 7);
  const type = idx % 7;
  const [A, B, C] = permuteRgb(Math.trunc(r), Math.trunc(g), Math.trunc(b), perm);

  switch (type) {
    case 0:
      return [A, B, C];
    case 1:
      return [A, B, C - A];
    case 2:
      return [A, B - A, C];
    case 3:
      return [A, B - A, C - A];
    case 4:
      return [A, B - ((A + C) >> 1), C];
    case 5:
      return [A, B - ((A + C) >> 1), C - A];
    case 6: {
      // YCoCg-R: t = C + ((A - C) >> 1); Y = t + ((B - t) >> 1); Co = A - C; Cg = B - t
      const co = A - C;
      const t = C + (co >> 1);
      const cg = B - t;
      const y = t + (cg >> 1);
      return [y, co, cg];
    }
    default:
      return [A, B, C];
  }
}

/**
 * Inverse Reversible Color Transform (Modular RCT channels c0, c1, c2 -> RGB).
 * Exact integer inverse of rgbToRct matching libjxl's rct.cc.
 */
export function rctToRgb(
  c0: number,
  c1: number,
  c2: number,
  rctIndex: number
): [number, number, number] {
  const idx = Math.max(0, Math.min(41, Math.trunc(rctIndex)));
  const perm = Math.floor(idx / 7);
  const type = idx % 7;
  const y = Math.trunc(c0);
  const u = Math.trunc(c1);
  const v = Math.trunc(c2);

  let A = y;
  let B = u;
  let C = v;

  switch (type) {
    case 0:
      break;
    case 1:
      C = v + y;
      break;
    case 2:
      B = u + y;
      break;
    case 3:
      B = u + y;
      C = v + y;
      break;
    case 4:
      B = u + ((y + v) >> 1);
      break;
    case 5:
      C = v + y;
      B = u + ((y + C) >> 1);
      break;
    case 6: {
      // Inverse YCoCg-R matching libjxl rct.cc:
      // tmp = Y - (Cg >> 1); B_val = Cg + tmp; C_val = tmp - (Co >> 1); A_val = Co + C_val
      const t = y - (v >> 1);
      B = v + t;
      C = t - (u >> 1);
      A = u + C;
      break;
    }
  }

  return unpermuteRgb(A, B, C, perm);
}

/**
 * 189 implicit RGB colors used by JPEG XL's DeltaPalette / Palette transform
 * (zero signaling bits): 4×4×4 (64) + 5×5×5 (125) uniform RGB cubes in 0..255.
 */
function buildDeltaPaletteColors(): Array<[number, number, number]> {
  const colors: Array<[number, number, number]> = [];
  // Verified directly against libjxl 0.11.0 (jxl_from_tree + djxl):
  // 0..63: 4×4×4 cube (r fastest), levels [32, 95, 159, 223]
  const kSmall = [32, 95, 159, 223];
  for (let b = 0; b < 4; b++) {
    for (let g = 0; g < 4; g++) {
      for (let r = 0; r < 4; r++) {
        colors.push([kSmall[r], kSmall[g], kSmall[b]]);
      }
    }
  }
  // 64..188: 5×5×5 cube (r fastest), levels [0, 63, 127, 191, 255]
  const kLarge = [0, 63, 127, 191, 255];
  for (let b = 0; b < 5; b++) {
    for (let g = 0; g < 5; g++) {
      for (let r = 0; r < 5; r++) {
        colors.push([kLarge[r], kLarge[g], kLarge[b]]);
      }
    }
  }
  return colors;
}

export const DELTA_PALETTE_COLORS: ReadonlyArray<readonly [number, number, number]> =
  buildDeltaPaletteColors();

/**
 * Finds the index (0..188) in DELTA_PALETTE_COLORS closest to an RGB triplet (0..255).
 */
export function nearestDeltaPaletteIndex(r: number, g: number, b: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < DELTA_PALETTE_COLORS.length; i++) {
    const [pr, pg, pb] = DELTA_PALETTE_COLORS[i];
    const dr = r - pr;
    const dg = g - pg;
    const db = b - pb;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Preview RGB value for a DeltaPalette index (0..188 -> implicit RGB cube, negative -> implicit delta approximation).
 */
export function deltaPaletteIndexToRgb(index: number, maxVal = 255): [number, number, number] {
  if (index >= 0 && index < DELTA_PALETTE_COLORS.length) {
    const [r, g, b] = DELTA_PALETTE_COLORS[index];
    if (maxVal === 255) return [r, g, b];
    const scale = maxVal / 255;
    return [Math.round(r * scale), Math.round(g * scale), Math.round(b * scale)];
  }
  if (index < 0) {
    // Deterministic preview mapping for implicit delta indices (-1..-143)
    const d = Math.abs(index) % 143;
    const dr = ((d * 53) % 256);
    const dg = ((d * 97) % 256);
    const db = ((d * 193) % 256);
    const scale = maxVal / 255;
    return [Math.round(dr * scale), Math.round(dg * scale), Math.round(db * scale)];
  }
  const wrapped = index % DELTA_PALETTE_COLORS.length;
  return deltaPaletteIndexToRgb(wrapped, maxVal);
}

export const NOISE_LUT_MAX = 1023.4999 / 1024.0;
export const ORIENTATION_LABELS: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, string> = {
  1: '1 — Normal (→ ↓)',
  2: '2 — Flip H (← ↓)',
  3: '3 — Rotate 180° (← ↑)',
  4: '4 — Flip V (→ ↑)',
  5: '5 — Transpose (↓ →)',
  6: '6 — Rotate 90° CW (↑ →)',
  7: '7 — Flip H + 90° CW (↑ ←)',
  8: '8 — Rotate 90° CCW (↓ ←)',
};
