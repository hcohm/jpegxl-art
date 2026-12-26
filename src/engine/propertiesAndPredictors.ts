import type { PredictorMeta, PredictorName, PropertyMeta } from './types';

function buildProperties(): PropertyMeta[] {
  const props: PropertyMeta[] = [
    {
      index: 0,
      name: 'c',
      category: 'meta',
      label: 'Channel',
      formula: 'channel index (0=R/Y, 1=G/Co, 2=B/Cg, 3=A, 4+=hidden)',
    },
    {
      index: 1,
      name: 'g',
      category: 'meta',
      label: 'Group / Stream ID',
      formula: '21 + group_id (for 1 DC group, pass 0)',
    },
    {
      index: 2,
      name: 'y',
      category: 'coord',
      label: 'Row (group-local)',
      formula: 'y ∈ [0, group_h - 1] (resets at every group border)',
    },
    {
      index: 3,
      name: 'x',
      category: 'coord',
      label: 'Column (group-local)',
      formula: 'x ∈ [0, group_w - 1] (resets at every group border)',
    },
    {
      index: 4,
      name: '|N|',
      category: 'neighbor',
      label: '|North|',
      formula: 'abs(N)',
      stencilCoords: [{ dx: 0, dy: -1, label: 'N', sign: '+' }],
    },
    {
      index: 5,
      name: '|W|',
      category: 'neighbor',
      label: '|West|',
      formula: 'abs(W)',
      stencilCoords: [{ dx: -1, dy: 0, label: 'W', sign: '+' }],
    },
    {
      index: 6,
      name: 'N',
      category: 'neighbor',
      label: 'North',
      formula: 'pixel(x, y - 1)',
      stencilCoords: [{ dx: 0, dy: -1, label: 'N', sign: '+' }],
    },
    {
      index: 7,
      name: 'W',
      category: 'neighbor',
      label: 'West',
      formula: 'pixel(x - 1, y)',
      stencilCoords: [{ dx: -1, dy: 0, label: 'W', sign: '+' }],
    },
    {
      index: 8,
      name: 'W-WW-NW+NWW',
      category: 'diff',
      label: 'Prev Grad Err',
      formula: 'W - prev_col(W + N - NW) (equals W at x=0)',
      stencilCoords: [
        { dx: -1, dy: 0, label: 'W', sign: '+' },
        { dx: -2, dy: 0, label: 'WW', sign: '-' },
        { dx: -1, dy: -1, label: 'NW', sign: '-' },
        { dx: -2, dy: -1, label: 'NWW', sign: '+' },
      ],
    },
    {
      index: 9,
      name: 'W+N-NW',
      category: 'diff',
      label: 'Unclamped Gradient',
      formula: 'W + N - NW (unclamped)',
      stencilCoords: [
        { dx: -1, dy: 0, label: 'W', sign: '+' },
        { dx: 0, dy: -1, label: 'N', sign: '+' },
        { dx: -1, dy: -1, label: 'NW', sign: '-' },
      ],
    },
    {
      index: 10,
      name: 'W-NW',
      category: 'diff',
      label: 'W - NW',
      formula: 'W - NW (vertical edge left)',
      stencilCoords: [
        { dx: -1, dy: 0, label: 'W', sign: '+' },
        { dx: -1, dy: -1, label: 'NW', sign: '-' },
      ],
    },
    {
      index: 11,
      name: 'NW-N',
      category: 'diff',
      label: 'NW - N',
      formula: 'NW - N (row-above slope)',
      stencilCoords: [
        { dx: -1, dy: -1, label: 'NW', sign: '+' },
        { dx: 0, dy: -1, label: 'N', sign: '-' },
      ],
    },
    {
      index: 12,
      name: 'N-NE',
      category: 'diff',
      label: 'N - NE',
      formula: 'N - NE (enables right→left diagonal flow)',
      stencilCoords: [
        { dx: 0, dy: -1, label: 'N', sign: '+' },
        { dx: 1, dy: -1, label: 'NE', sign: '-' },
      ],
    },
    {
      index: 13,
      name: 'N-NN',
      category: 'diff',
      label: 'N - NN',
      formula: 'N - NN (vertical 2nd-order slope)',
      stencilCoords: [
        { dx: 0, dy: -1, label: 'N', sign: '+' },
        { dx: 0, dy: -2, label: 'NN', sign: '-' },
      ],
    },
    {
      index: 14,
      name: 'W-WW',
      category: 'diff',
      label: 'W - WW',
      formula: 'W - WW (horizontal 2nd-order slope)',
      stencilCoords: [
        { dx: -1, dy: 0, label: 'W', sign: '+' },
        { dx: -2, dy: 0, label: 'WW', sign: '-' },
      ],
    },
    {
      index: 15,
      name: 'WGH',
      category: 'feedback',
      label: 'Weighted Max Error',
      formula: 'signed max-abs among {teW, teN, teNW, teNE} (8× scale)',
      stencilCoords: [
        { dx: -1, dy: 0, label: 'eW', sign: '+' },
        { dx: 0, dy: -1, label: 'eN', sign: '+' },
        { dx: -1, dy: -1, label: 'eNW', sign: '+' },
        { dx: 1, dy: -1, label: 'eNE', sign: '+' },
      ],
      scaleNote: 'Measured in 8× fixed-point units (<< 3).',
    },
  ];

  // Indices 16..91: Prev1..Prev19 (4 properties each = 76 properties, total = 92 properties 0..91)
  for (let k = 0; k < 19; k++) {
    const n = k + 1;
    const base = 16 + k * 4;
    const aliasesAbs = k === 0 ? ['PrevAbs'] : k === 1 ? ['PPrevAbs'] : undefined;
    const aliasesVal = k === 0 ? ['Prev'] : k === 1 ? ['PPrev'] : undefined;
    const aliasesAbsErr = k === 0 ? ['PrevAbsErr'] : k === 1 ? ['PPrevAbsErr'] : undefined;
    const aliasesErr = k === 0 ? ['PrevErr'] : k === 1 ? ['PPrevErr'] : undefined;

    props.push(
      {
        index: base,
        name: `Prev${n}Abs`,
        aliases: aliasesAbs,
        category: 'cross-channel',
        label: `|Prev${n}|`,
        formula: `abs(channel[c-${n}][x, y])`,
      },
      {
        index: base + 1,
        name: `Prev${n}`,
        aliases: aliasesVal,
        category: 'cross-channel',
        label: `Prev${n}`,
        formula: `channel[c-${n}][x, y]`,
      },
      {
        index: base + 2,
        name: `Prev${n}AbsErr`,
        aliases: aliasesAbsErr,
        category: 'cross-channel',
        label: `|Prev${n} Err|`,
        formula: `abs(prev${n}[x,y] - ClampedGradient(vleft, vtop, vtopleft))`,
      },
      {
        index: base + 3,
        name: `Prev${n}Err`,
        aliases: aliasesErr,
        category: 'cross-channel',
        label: `Prev${n} Err`,
        formula: `prev${n}[x,y] - ClampedGradient(vleft, vtop, vtopleft)`,
      }
    );
  }

  return props;
}

/** All 92 valid jxl_from_tree condition properties (indices 0..91). Strictly NO NW, NE, NN, WW! */
export const VALID_PROPERTIES: PropertyMeta[] = buildProperties();

/** Convenience list of primary properties (0..15 + Prev/PPrev aliases). */
export const CORE_PROPERTIES: PropertyMeta[] = VALID_PROPERTIES.slice(0, 24);

export const PROPERTY_BY_NAME: Record<string, PropertyMeta> = {};
for (const prop of VALID_PROPERTIES) {
  PROPERTY_BY_NAME[prop.name] = prop;
  if (prop.aliases) {
    for (const alias of prop.aliases) {
      PROPERTY_BY_NAME[alias] = prop;
    }
  }
}

export const PROPERTY_BY_INDEX: Record<number, PropertyMeta> = Object.fromEntries(
  VALID_PROPERTIES.map((p) => [p.index, p])
);

/** Invalid tokens famously misdocumented in januschka's Help/autocomplete. */
export const INVALID_CONDITION_PROPERTIES = new Set(['NW', 'NE', 'NN', 'WW']);

export function getPropertyIndex(name: string): number {
  const meta = PROPERTY_BY_NAME[name];
  if (!meta) return -1;
  return meta.index;
}

export function isValidConditionProperty(name: string): boolean {
  return name in PROPERTY_BY_NAME;
}

/** Normalize canonical alias (e.g. Prev1 -> Prev1, Prev -> Prev1 index 17). */
export function resolvePropertyMeta(name: string): PropertyMeta | undefined {
  return PROPERTY_BY_NAME[name];
}

export const PREDICTORS: PredictorMeta[] = [
  {
    id: 0,
    name: 'Set',
    label: 'Set (Zero)',
    formula: '0 + offset',
    description: 'Constant signed integer value (literal offset).',
    flowVector: [0, 0],
    stencilCoords: [],
  },
  {
    id: 1,
    name: 'W',
    label: 'West (W)',
    formula: 'W + offset',
    description: 'Copies left neighbor; creates horizontal ramps and streams.',
    flowVector: [1, 0],
    stencilCoords: [{ dx: -1, dy: 0, weight: '1' }],
  },
  {
    id: 2,
    name: 'N',
    label: 'North (N)',
    formula: 'N + offset',
    description: 'Copies top neighbor; creates vertical ramps and drapes.',
    flowVector: [0, 1],
    stencilCoords: [{ dx: 0, dy: -1, weight: '1' }],
  },
  {
    id: 3,
    name: 'AvgW+N',
    label: 'Avg(W, N)',
    formula: 'trunc((W + N) / 2) + offset',
    description: 'Averages left and top neighbors (rounding toward zero).',
    flowVector: [0.7, 0.7],
    stencilCoords: [
      { dx: -1, dy: 0, weight: '1/2' },
      { dx: 0, dy: -1, weight: '1/2' },
    ],
  },
  {
    id: 4,
    name: 'Select',
    label: 'Select (WebP)',
    formula: '(|N-NW| < |W-NW| ? W : N) + offset',
    description: 'Lossless WebP edge-directed selector picking W or N.',
    flowVector: [0.6, 0.6],
    stencilCoords: [
      { dx: -1, dy: 0, weight: 'W' },
      { dx: 0, dy: -1, weight: 'N' },
      { dx: -1, dy: -1, weight: 'ref' },
    ],
  },
  {
    id: 5,
    name: 'Gradient',
    label: 'Gradient (Clamped)',
    formula: 'clamp(W + N - NW, min(W,N), max(W,N)) + offset',
    description: 'Planar predictor clamped to [min(W,N), max(W,N)] (not bitdepth!).',
    flowVector: [0.8, 0.8],
    stencilCoords: [
      { dx: -1, dy: 0, weight: '+' },
      { dx: 0, dy: -1, weight: '+' },
      { dx: -1, dy: -1, weight: '-' },
    ],
  },
  {
    id: 6,
    name: 'Weighted',
    label: 'Weighted (Adaptive)',
    formula: 'wp_ensemble(W, N, NW, NE, errors) + offset',
    description: 'Self-correcting 4-subpredictor ensemble with 8× rolling error feedback.',
    flowVector: [0.5, 0.8],
    stencilCoords: [
      { dx: -1, dy: 0, weight: 'WP' },
      { dx: 0, dy: -1, weight: 'WP' },
      { dx: -1, dy: -1, weight: 'WP' },
      { dx: 1, dy: -1, weight: 'WP' },
    ],
  },
  {
    id: 7,
    name: 'NE',
    label: 'North-East (NE)',
    formula: 'NE + offset',
    description: 'Right-to-left diagonal propagation down-left.',
    flowVector: [-0.7, 0.7],
    stencilCoords: [{ dx: 1, dy: -1, weight: '1' }],
  },
  {
    id: 8,
    name: 'NW',
    label: 'North-West (NW)',
    formula: 'NW + offset',
    description: 'Left-to-right diagonal propagation down-right.',
    flowVector: [0.7, 0.7],
    stencilCoords: [{ dx: -1, dy: -1, weight: '1' }],
  },
  {
    id: 9,
    name: 'WW',
    label: 'West-West (WW)',
    formula: 'WW + offset',
    description: 'Distance-2 horizontal copy; creates 2-px stripes & dithering.',
    flowVector: [1, 0],
    stencilCoords: [{ dx: -2, dy: 0, weight: '1' }],
  },
  {
    id: 10,
    name: 'AvgW+NW',
    label: 'Avg(W, NW)',
    formula: 'trunc((W + NW) / 2) + offset',
    description: 'Angled averaging biased ~22.5° W-NW.',
    flowVector: [0.92, 0.38],
    stencilCoords: [
      { dx: -1, dy: 0, weight: '1/2' },
      { dx: -1, dy: -1, weight: '1/2' },
    ],
  },
  {
    id: 11,
    name: 'AvgN+NW',
    label: 'Avg(N, NW)',
    formula: 'trunc((N + NW) / 2) + offset',
    description: 'Angled averaging biased ~67.5° N-NW.',
    flowVector: [0.38, 0.92],
    stencilCoords: [
      { dx: 0, dy: -1, weight: '1/2' },
      { dx: -1, dy: -1, weight: '1/2' },
    ],
  },
  {
    id: 12,
    name: 'AvgN+NE',
    label: 'Avg(N, NE)',
    formula: 'trunc((N + NE) / 2) + offset',
    description: 'Angled averaging sweeping gently down-left.',
    flowVector: [-0.38, 0.92],
    stencilCoords: [
      { dx: 0, dy: -1, weight: '1/2' },
      { dx: 1, dy: -1, weight: '1/2' },
    ],
  },
  {
    id: 13,
    name: 'AvgAll',
    label: 'AvgAll (6-tap)',
    formula: 'trunc((6N - 2NN + 7W + WW + NEE + 3NE + 8) / 16) + offset',
    description: '6-neighbor smooth stencil tuned for Delta Palette.',
    flowVector: [0.6, 0.8],
    stencilCoords: [
      { dx: 0, dy: -1, weight: '6/16' },
      { dx: 0, dy: -2, weight: '-2/16' },
      { dx: -1, dy: 0, weight: '7/16' },
      { dx: -2, dy: 0, weight: '1/16' },
      { dx: 1, dy: -1, weight: '3/16' },
      { dx: 2, dy: -1, weight: '1/16' },
    ],
  },
];

export const PREDICTOR_BY_NAME: Record<PredictorName, PredictorMeta> = Object.fromEntries(
  PREDICTORS.map((p) => [p.name, p])
) as Record<PredictorName, PredictorMeta>;

export function isValidPredictor(name: string): name is PredictorName {
  return name in PREDICTOR_BY_NAME;
}
