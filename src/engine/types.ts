export type PredictorName =
  | 'Set'
  | 'W'
  | 'N'
  | 'AvgW+N'
  | 'Select'
  | 'Gradient'
  | 'Weighted'
  | 'NE'
  | 'NW'
  | 'WW'
  | 'AvgW+NW'
  | 'AvgN+NW'
  | 'AvgN+NE'
  | 'AvgAll';

export type CompareOp = '>' | '>=' | '<' | '<=' | '==' | '!=';
export type LogicOp = 'AND' | 'OR' | 'XOR';

export interface StudioSpline {
  id: string;
  name: string;
  points: Array<{ x: number; y: number }>;
  colorStart: [number, number, number];
  colorEnd: [number, number, number];
  colorWaveAmp: number;
  colorWaveFreq: number;
  sigmaBase: number;
  sigmaEnd: number;
  sigmaWaveAmp: number;
  sigmaWaveFreq: number;
  subtractMode?: boolean;
  rawDct?: [number[], number[], number[], number[]];
}

export interface StudioLayer {
  id: string;
  name: string;
  blendMode: 'kReplace' | 'kAdd' | 'kBlend' | 'kAlphaWeightedAdd' | 'kMul';
  root: RuleNode;
}

export interface StudioFunctionDef {
  id: string;
  name: string;
  description?: string;
  slotNames: string[];
  body: RuleNode;
}

export interface JxlDirectives {
  width: number;
  height: number;
  bitdepth: number;
  bufferMode: 'auto' | '16bit' | '32bit';
  orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  groupShift: 0 | 1 | 2 | 3;
  alpha: boolean;
  hiddenChannel: boolean;
  colorSpace: 'RGB' | 'RCT' | 'XYB' | 'CbYCr';
  rctIndex: number;
  xybFactors?: [number, number, number];
  deltaPalette: boolean;
  squeeze: boolean;
  gaborish: boolean;
  epf: 0 | 1 | 2 | 3;
  noiseLut?: [number, number, number, number, number, number, number, number];
  upsample: 1 | 2 | 4 | 8;
  upsampleEc: 1 | 2 | 4 | 8;
  framePos?: [number, number];
  transferFunction: 'sRGB' | 'PQ' | 'HLG';
  primaries: 'sRGB' | 'P3' | 'Rec2100';
  splineQuantAdjust?: number;
  splines: StudioSpline[];
  extraLayers: StudioLayer[];
}

export type RuleNode =
  | {
      kind: 'condition';
      id: string;
      label?: string;
      collapsed?: boolean;
      property: string;
      op?: CompareOp;
      threshold: number;
      thenBranch: RuleNode;
      elseBranch: RuleNode;
    }
  | {
      kind: 'leaf';
      id: string;
      label?: string;
      predictor: PredictorName;
      offset: number;
    }
  | {
      kind: 'colorSwatch';
      id: string;
      label?: string;
      rgb: [number, number, number];
      alphaVal?: number;
      matchActiveColorSpace: boolean;
      predictor?: PredictorName;
    }
  | {
      kind: 'paletteMap';
      id: string;
      label?: string;
      collapsed?: boolean;
      property: string;
      min: number;
      max: number;
      steps: number;
      stops: Array<[number, number, number]>;
      matchActiveColorSpace: boolean;
      predictor?: PredictorName;
    }
  | {
      kind: 'channelSplit';
      id: string;
      label?: string;
      collapsed?: boolean;
      channels: {
        c0: RuleNode;
        c1: RuleNode;
        c2: RuleNode;
        alpha?: RuleNode;
        hidden?: RuleNode;
      };
    }
  | {
      kind: 'rangeBand';
      id: string;
      label?: string;
      collapsed?: boolean;
      property: string;
      min: number;
      max: number;
      inside: RuleNode;
      outside: RuleNode;
    }
  | {
      kind: 'repeatLoop';
      id: string;
      label?: string;
      collapsed?: boolean;
      property: string;
      start: number;
      end: number;
      count: number;
      distribution: 'even' | 'golden' | 'halving' | 'easeInOut';
      mode: 'alternating' | 'stepped';
      slots: RuleNode[];
      stepPredictor?: PredictorName;
      stepBase?: number;
      stepDelta?: number;
      stepWave?: 'linear' | 'triangle' | 'sine';
    }
  | {
      kind: 'causalLoop';
      id: string;
      label?: string;
      collapsed?: boolean;
      variant: 'sawtooth' | 'pingPong' | 'delayCounter' | 'turbulence';
      direction: 'W' | 'N' | 'NW' | 'NE';
      step: number;
      maxVal: number;
      resetVal: number;
      startNegative?: number;
      triggerBranch?: RuleNode;
      fallbackBranch?: RuleNode;
      wghThreshold?: number;
      exciteOffset?: number;
      dampOffset?: number;
    }
  | {
      kind: 'logicGroup';
      id: string;
      label?: string;
      collapsed?: boolean;
      logic: LogicOp;
      propA: string;
      opA?: CompareOp;
      thresholdA: number;
      propB: string;
      opB?: CompareOp;
      thresholdB: number;
      passBranch: RuleNode;
      failBranch: RuleNode;
    }
  | {
      kind: 'boxFrame';
      id: string;
      label?: string;
      collapsed?: boolean;
      shape?: 'rect' | 'diamond';
      xMin: number;
      xMax: number;
      yMin: number;
      yMax: number;
      rings: number;
      ringStep: number;
      inside: RuleNode;
      altRing?: RuleNode;
      outside: RuleNode;
    }
  | {
      kind: 'functionCall';
      id: string;
      label?: string;
      collapsed?: boolean;
      fnId: string;
      slotArgs: RuleNode[];
      offsetShift?: number;
      thresholdShift?: number;
      recursionDepth?: number;
      recursionBase?: RuleNode;
    }
  | {
      kind: 'slotPlaceholder';
      id: string;
      slotIndex: number;
    };

export interface StudioDocument {
  version: 1;
  title: string;
  directives: JxlDirectives;
  functions: StudioFunctionDef[];
  root: RuleNode;
}

export interface PresetEntry {
  id: string;
  title: string;
  subtitle: string;
  tier: 1 | 2 | 3 | 4;
  tags: string[];
  trickSummary: string;
  doc: StudioDocument;
}

export interface MotifTemplate {
  id: string;
  title: string;
  category: 'loop' | 'feedback' | 'spatial' | 'color' | 'logic';
  description: string;
  createNode: () => RuleNode;
}

export type FlatTreeNode =
  | {
      index: number;
      kind: 'if';
      property: string;
      propertyIndex: number;
      threshold: number;
      trueIndex: number;
      falseIndex: number;
      sourceBlockId: string;
      sourceBlockIds: string[];
      channelConstraint?: number;
    }
  | {
      index: number;
      kind: 'leaf';
      predictor: PredictorName;
      offset: number;
      sourceBlockId: string;
      sourceBlockIds: string[];
      channelConstraint?: number;
    };

export interface SpatialHandleDescriptor {
  id: string;
  blockId: string;
  kind: 'x-line' | 'y-line' | 'x-range-min' | 'x-range-max' | 'y-range-min' | 'y-range-max' | 'box';
  property?: 'x' | 'y';
  field?: 'threshold' | 'min' | 'max' | 'xMin' | 'xMax' | 'yMin' | 'yMax';
  value: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  label: string;
  channelConstraint?: number;
}

export interface CompiledLayer {
  id: string;
  name: string;
  blendMode: StudioLayer['blendMode'];
  flatNodes: FlatTreeNode[];
  nodeCount: number;
  leafCount: number;
  ifCount: number;
}

export interface CompiledProgram {
  code: string;
  flatNodes: FlatTreeNode[];
  extraLayers: CompiledLayer[];
  nodeCount: number;
  leafCount: number;
  ifCount: number;
  maxDepth: number;
  truncated: boolean;
  warnings: string[];
  errors: string[];
  spatialHandles: SpatialHandleDescriptor[];
  usesWeighted: boolean;
  usesPrevChannels: boolean;
  channelCount: number;
  frameWidth: number;
  frameHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  frameOriginX: number;
  frameOriginY: number;
  groupSize: number;
  bufferBits: 16 | 32;
  estimatedHeaderBytes: number;
}

export interface BlockCoverageStats {
  blockId: string;
  hitCount: number;
  trueCount: number;
  falseCount: number;
  totalSamples: number;
  minValue: number;
  maxValue: number;
  overflow16Count: number;
  outOfBitdepthCount: number;
}

export interface HistogramData {
  blockId: string | null;
  bins: number[];
  min: number;
  max: number;
  count: number;
  overflow16Count: number;
  outOfBitdepthCount: number;
}

export interface PixelTraceStep {
  flatNodeIndex: number;
  blockId: string;
  sourceBlockIds: string[];
  property: string;
  propertyIndex: number;
  threshold: number;
  value: number;
  taken: 'then' | 'else';
  trueIndex: number;
  falseIndex: number;
}

export interface PixelTraceResult {
  canvasX: number;
  canvasY: number;
  frameX: number;
  frameY: number;
  groupX: number;
  groupY: number;
  groupIndex: number;
  streamId: number;
  channel: number;
  steps: PixelTraceStep[];
  leafNodeIndex: number;
  leafBlockId: string;
  leafSourceBlockIds: string[];
  predictor: PredictorName;
  predictedValue: number;
  offset: number;
  rawOutput: number;
  rgb: [number, number, number];
  alpha: number;
  neighbors: {
    W: number;
    N: number;
    NW: number;
    NE: number;
    WW: number;
    NN: number;
    NEE: number;
  };
  properties: Record<string, number>;
  wgh: number;
  overflow16: boolean;
  outOfBitdepth: boolean;
}

export interface EvaluationResult {
  frameWidth: number;
  frameHeight: number;
  evalWidth: number;
  evalHeight: number;
  scaleX: number;
  scaleY: number;
  canvasWidth: number;
  canvasHeight: number;
  canvasEvalWidth: number;
  canvasEvalHeight: number;
  frameOriginX: number;
  frameOriginY: number;
  groupSize: number;
  groupsX: number;
  groupsY: number;
  channels: number;
  bitdepth: number;
  maxSampleValue: number;
  bufferBits: 16 | 32;
  rawChannels: Int32Array[];
  rgba: Uint8ClampedArray;
  canvasRgba: Uint8ClampedArray;
  leafOwner: Int32Array;
  blockStats: Record<string, BlockCoverageStats>;
  minByChannel: number[];
  maxByChannel: number[];
  overflow16Count: number;
  outOfBitdepthCount: number;
  evalMs: number;
  compiled: CompiledProgram;
}

export interface EvalOptions {
  maxDim?: number;
}

export interface WasmRenderResult {
  jxlBytes: Uint8Array;
  byteLength: number;
  pngBlobUrl: string;
  pngBytes?: Uint8Array;
  compileMs: number;
  decodeMs?: number;
}

export interface WasmDecodeResult {
  pngBytes: Uint8Array;
  pngBlobUrl: string;
  decodeMs: number;
}

export interface JxlImportFitOptions {
  title?: string;
  maxRules?: number;
  style?: 'swatches' | 'ramps' | 'painterly';
  targetMaxDim?: number;
}

export interface BoundedRandomOptions {
  /** 0.05..1.0 (<=0.30 Subtle Nudge, <=0.65 Creative Remix, >0.65 Fresh Discovery) */
  amount: number;
  lockStructure?: boolean;
  lockColors?: boolean;
  lockDirectives?: boolean;
  seed?: number;
}

export interface BoundedRandomResult {
  doc: StudioDocument;
  seed: number;
  modeLabel: 'Subtle Nudge' | 'Creative Remix' | 'Fresh Discovery';
}

export type NerveCategory = 'geometry' | 'feedback' | 'rhythm' | 'color' | 'overlay';

export interface LiveNerve {
  id: string;
  title: string;
  subtitle: string;
  category: NerveCategory;
  defaultValue: number;
  sweetMin: number;
  sweetMax: number;
  step: number;
  unit?: string;
  sensitivityScore: number;
  responseCurve: number[];
  impactHeatGrid: number[];
  /** Applies `nextValue` orthogonally onto ANY latest `currentDoc`. */
  apply: (currentDoc: StudioDocument, nextValue: number) => StudioDocument;
  /** Reads current value of this nerve from `currentDoc`. */
  read: (currentDoc: StudioDocument) => number;
}

export interface NerveSensitivityMask {
  width: number;
  height: number;
  /** 0..255 per-pixel visual response intensity in final oriented canvas space. */
  intensity: Uint8Array;
  activeFraction: number;
}

export interface DirectiveMeta {
  name: string;
  category: 'geometry' | 'color' | 'filter' | 'frame' | 'spline';
  arity: number | 'variadic';
  argsSyntax: string;
  defaultValue: string;
  validRange: string;
  description: string;
  helpCorrection?: string;
}

export interface PropertyMeta {
  index: number;
  name: string;
  aliases?: string[];
  category: 'meta' | 'coord' | 'neighbor' | 'diff' | 'feedback' | 'cross-channel';
  label: string;
  formula: string;
  stencilCoords?: Array<{ dx: number; dy: number; label: string; sign?: '+' | '-' }>;
  scaleNote?: string;
}

export interface PredictorMeta {
  id: number;
  name: PredictorName;
  label: string;
  formula: string;
  description: string;
  flowVector: [number, number];
  stencilCoords: Array<{ dx: number; dy: number; weight?: string }>;
}

export const DEFAULT_DIRECTIVES: JxlDirectives = {
  width: 256,
  height: 256,
  bitdepth: 8,
  bufferMode: 'auto',
  orientation: 1,
  groupShift: 3,
  alpha: false,
  hiddenChannel: false,
  colorSpace: 'RGB',
  rctIndex: 0,
  deltaPalette: false,
  squeeze: false,
  gaborish: false,
  epf: 0,
  upsample: 1,
  upsampleEc: 1,
  transferFunction: 'sRGB',
  primaries: 'sRGB',
  splines: [],
  extraLayers: [],
};

let uidCounter = 1;

export function uid(prefix = 'n'): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${uidCounter++}_${rand}`;
}
