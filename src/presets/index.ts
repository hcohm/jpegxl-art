import type { PresetEntry } from '../engine/types';
import { PRESETS } from './gallery';
import { MOTIF_TEMPLATES } from './motifs';

export interface TierMeta {
  tier: 1 | 2 | 3 | 4;
  title: string;
  subtitle: string;
  accent: string;
}

export const TIERS: TierMeta[] = [
  {
    tier: 1,
    title: 'First Steps',
    subtitle: 'Palettes, woven loops, golden proportions, and concentric geometry you can tweak in seconds.',
    accent: '#38bdf8',
  },
  {
    tier: 2,
    title: 'Loops, Palettes & Functions',
    subtitle: 'Rules that nest, fold across quadrants, step through sine waves, and recurse cleanly.',
    accent: '#fbbf24',
  },
  {
    tier: 3,
    title: 'Zero-Byte Feedback Loops',
    subtitle: 'Causal ramps, XOR fractals, hidden negative countdown timers, and edge-directed wavefolders.',
    accent: '#34d399',
  },
  {
    tier: 4,
    title: 'Codec Rule-Benders',
    subtitle: 'Weighted error turbulence, DeltaPalette + Squeeze mosaics, vector splines, and additive photon-grain layers.',
    accent: '#a78bfa',
  },
];

export function getPresetById(id: string): PresetEntry | undefined {
  return PRESETS.find((preset) => preset.id === id);
}

export { PRESETS, MOTIF_TEMPLATES };
