/**
 * Broadcast post grade for issue #38 (Phase 2 slice: HDR bloom + vignette).
 *
 * Pure: no React, no three, no DOM and no clock. components/PostPipeline.tsx
 * reads the resolved settings and scripts/verify-post-grade.mjs checks the
 * table headlessly.
 *
 * The grade is tier-aware: the adaptive quality tier decides whether the
 * effect is on by default and how strong the bloom is, while the ?post= flag
 * can force it on or off regardless of the tier. The exposure follows the
 * lighting preset so the bloom threshold (strictly above 1.0) keeps working
 * against the linear HDR buffer instead of the tone-mapped output.
 */

export type PostGradeTier = 'high' | 'medium' | 'low';

export interface PostGradeSettings {
  enabled: boolean;
  exposure: number;
  bloom: { threshold: number; strength: number; radius: number };
  vignette: { offset: number; darkness: number };
}

/** Bloom threshold, strictly above 1.0: only linear-HDR pixels glow. */
export const BLOOM_THRESHOLD = 1.05;

/** UnrealBloomPass kernel spread: a mid blur reads as broadcast glow, not fog. */
export const BLOOM_RADIUS = 0.55;

export const BLOOM_STRENGTH_HIGH = 0.6;
export const BLOOM_STRENGTH_MEDIUM = 0.4;

export const VIGNETTE_OFFSET = 0.9;
export const VIGNETTE_DARKNESS = 0.45;

/** Tone-mapping exposure per lighting preset; anything else uses daylight. */
export const EXPOSURE_BY_PRESET: Record<'daylight' | 'golden' | 'night', number> = {
  daylight: 1,
  golden: 1.05,
  night: 1.15,
};

/**
 * Classic three.js vignette, shaped like a ShaderPass shader object: the
 * corners fade toward 1 - darkness while the centre stays untouched.
 */
export const VIGNETTE_SHADER = {
  uniforms: {
    offset: { value: VIGNETTE_OFFSET },
    darkness: { value: VIGNETTE_DARKNESS },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float offset;
    uniform float darkness;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec2 uv = (vUv - vec2(0.5)) * vec2(offset, offset);
      gl_FragColor = vec4(mix(texel.rgb, vec3(1.0 - darkness), dot(uv, uv)), texel.a);
    }
  `,
};

/**
 * Resolve the post grade for a tier, the active lighting preset and the URL
 * search string. The ?post= flag is read in the same tolerant style as the
 * ?light= flag: a leading '?' is optional and an empty or missing search is
 * fine. post=off disables the grade, post=on forces it on even on the low
 * tier; any other value counts as absent, in which case the tier decides.
 */
export function resolvePostGrade(
  tier: PostGradeTier,
  lighting: string | null | undefined,
  search: string | null | undefined,
): PostGradeSettings {
  let postValue: string | null = null;
  if (search) {
    const query = search.startsWith('?') ? search.slice(1) : search;
    postValue = new URLSearchParams(query).get('post');
  }
  const normalized = postValue === null ? '' : postValue.trim().toLowerCase();
  const forced = normalized === 'on' ? true : normalized === 'off' ? false : null;
  const enabled = forced !== null ? forced : tier !== 'low';

  const preset =
    lighting === 'daylight' || lighting === 'golden' || lighting === 'night'
      ? lighting
      : 'daylight';

  return {
    enabled,
    exposure: EXPOSURE_BY_PRESET[preset],
    bloom: {
      threshold: BLOOM_THRESHOLD,
      strength: tier === 'high' ? BLOOM_STRENGTH_HIGH : BLOOM_STRENGTH_MEDIUM,
      radius: BLOOM_RADIUS,
    },
    vignette: { offset: VIGNETTE_OFFSET, darkness: VIGNETTE_DARKNESS },
  };
}
