/**
 * Stadium lighting presets for issue #38 (Phase 2 slice: hemisphere light,
 * lighting presets and a shadow frustum cropped to the pitch).
 *
 * Pure: no React, no three, no DOM and no clock. Venue.tsx reads the values
 * from here and maps them to three.js light props.
 */

export type LightingPresetId = 'daylight' | 'golden' | 'night';

/** Gradient stops for the sky dome, drawn by Venue.tsx paint('sky'). */
export interface SkyGradient {
  /** Only daylight leaves the dome off: the Environment sky fills in behind. */
  visible: boolean;
  top: string;
  mid: string;
  bottom: string;
}

export interface StadiumLighting {
  id: LightingPresetId;
  label: string;
  sky: SkyGradient;
  /** Hemisphere light: sky tint from above, turf bounce from below. */
  hemisphere: { sky: string; ground: string; intensity: number };
  /** Primary shadow-casting light. */
  key: { color: string; intensity: number; position: [number, number, number] };
  /** Shadow-free fill light from the opposite side. */
  fill: { color: string; intensity: number; position: [number, number, number] };
  /** Orthographic shadow camera bounds (m): the pitch plus the creases. */
  shadow: { left: number; right: number; top: number; bottom: number; near: number; far: number };
}

export const LIGHTING_PRESET_IDS: readonly LightingPresetId[] = ['daylight', 'golden', 'night'];
export const DEFAULT_LIGHTING_PRESET: LightingPresetId = 'daylight';

/** Half-extent (m) of the square shadow camera box: 20.12 m pitch + margin. */
export const SHADOW_HALF_EXTENT_M = 14;
export const SHADOW_NEAR_M = 1;
export const SHADOW_FAR_M = 60;

const SHADOW_BOX = {
  left: -SHADOW_HALF_EXTENT_M,
  right: SHADOW_HALF_EXTENT_M,
  top: SHADOW_HALF_EXTENT_M,
  bottom: -SHADOW_HALF_EXTENT_M,
  near: SHADOW_NEAR_M,
  far: SHADOW_FAR_M,
};

export const LIGHTING_PRESETS: Record<LightingPresetId, StadiumLighting> = {
  daylight: {
    id: 'daylight',
    label: 'Daylight',
    sky: { visible: false, top: '#4f86c6', mid: '#a7c4dc', bottom: '#e8f1f8' },
    hemisphere: { sky: '#dff1ff', ground: '#3c6b2f', intensity: 0.7 },
    key: { color: '#fff8ec', intensity: 2.1, position: [10, 15, 10] },
    fill: { color: '#bcd7ff', intensity: 0.35, position: [-8, 6, -6] },
    shadow: { ...SHADOW_BOX },
  },
  golden: {
    id: 'golden',
    label: 'Golden Hour',
    sky: { visible: true, top: 'rgba(107,144,174,0)', mid: 'rgba(160,170,192,0.5)', bottom: '#ffc899' },
    hemisphere: { sky: '#b6d6ff', ground: '#5a4630', intensity: 0.55 },
    key: { color: '#ffcb96', intensity: 2, position: [-10, 8, 6] },
    fill: { color: '#9fb6d9', intensity: 0.25, position: [8, 5, -6] },
    shadow: { ...SHADOW_BOX },
  },
  night: {
    id: 'night',
    label: 'T20 Night Floodlights',
    sky: { visible: true, top: '#05070f', mid: '#101a2e', bottom: '#1d2b45' },
    hemisphere: { sky: '#a9c1ff', ground: '#20301f', intensity: 0.35 },
    key: { color: '#f2f6ff', intensity: 2.6, position: [0, 22, 4] },
    fill: { color: '#7f9bd0', intensity: 0.45, position: [10, 10, -10] },
    shadow: { ...SHADOW_BOX },
  },
};

/**
 * Reads the ?light= flag and returns a preset id.
 * daylight, golden and night pass through (case-insensitive).
 * The pre-preset value dusk maps to golden. Missing or unknown values
 * fall back to DEFAULT_LIGHTING_PRESET.
 */
export function parseLightingPreset(search: string | null | undefined): LightingPresetId {
  if (!search) return DEFAULT_LIGHTING_PRESET;
  const query = search.startsWith('?') ? search.slice(1) : search;
  const raw = new URLSearchParams(query).get('light');
  if (!raw) return DEFAULT_LIGHTING_PRESET;
  const value = raw.trim().toLowerCase();
  if (value === 'dusk') return 'golden';
  if (value === 'daylight' || value === 'golden' || value === 'night') return value;
  return DEFAULT_LIGHTING_PRESET;
}

/** Unknown or missing ids fall back to the daylight preset. */
export function lightingFor(id: LightingPresetId | string | null | undefined): StadiumLighting {
  if (id === 'daylight' || id === 'golden' || id === 'night') return LIGHTING_PRESETS[id];
  return LIGHTING_PRESETS[DEFAULT_LIGHTING_PRESET];
}
