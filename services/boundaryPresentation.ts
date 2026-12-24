/**
 * Pure boundary presentation helpers for the braided boundary rope and the
 * LED advertising perimeter ring (issue #38, Phase 3 slice).
 *
 * No React, no three.js, no DOM. Shared by components/CricketGround.tsx and
 * scripts/verify-boundary.mjs. All angles are in radians and all distances
 * in metres.
 */

/** Number of LED advertising boards placed around the perimeter ring. */
export const LED_BOARD_COUNT = 48;

/** Radius of the LED advertising ring in metres, just outside the 65 m rope. */
export const LED_RING_RADIUS_M = 66.2;

/** Height of a single LED board in metres. */
export const LED_BOARD_HEIGHT_M = 0.9;

/** Y of the ring bottom edge in metres; the ring sits just above the turf. */
export const LED_RING_BOTTOM_Y_M = 0.05;

/** Seconds for one full LED scroll cycle. */
export const LED_ANIMATION_PERIOD_S = 12;

/** Base emissive intensity multiplier of the LED ring material. */
export const LED_EMISSIVE_BASE = 1.4;

/** Number of braid twists drawn along the boundary rope texture. */
export const ROPE_BRAID_TWISTS = 24;

/** The two rope colours that alternate along the braid. */
export const ROPE_BRAID_COLORS = ['#f7f7f2', '#d8d2c4'] as const;

/** LED board palette cycled around the ring: deep blue, orange, cyan,
 *  near-white, green. */
export const LED_BOARD_PALETTE = ['#12306e', '#ff7a18', '#1fd2ff', '#f4f7ff', '#18c964'] as const;

/** One LED advertising board placed on the perimeter ring. */
export interface LedBoard {
  index: number;
  angle: number;
  x: number;
  z: number;
  color: string;
  widthM: number;
}

/** Arc length of one LED board: ring circumference divided by board count. */
export function ledBoardWidthM(): number {
  return (2 * Math.PI * LED_RING_RADIUS_M) / LED_BOARD_COUNT;
}

/** Palette colour for a board index; negative and large indices wrap. */
export function ledBoardColor(index: number): string {
  const n = LED_BOARD_PALETTE.length;
  return LED_BOARD_PALETTE[((index % n) + n) % n];
}

/** All LED boards around the ring, evenly spaced, cycling the palette. */
export function ledBoards(): LedBoard[] {
  const widthM = ledBoardWidthM();
  const boards: LedBoard[] = [];
  for (let index = 0; index < LED_BOARD_COUNT; index++) {
    const angle = (index * 2 * Math.PI) / LED_BOARD_COUNT;
    boards.push({
      index,
      angle,
      x: LED_RING_RADIUS_M * Math.cos(angle),
      z: LED_RING_RADIUS_M * Math.sin(angle),
      color: ledBoardColor(index),
      widthM,
    });
  }
  return boards;
}

/** Looping texture offset in board units, in [0, 1); negative time wraps. */
export function ledScrollOffset(seconds: number): number {
  return ((seconds / LED_ANIMATION_PERIOD_S) % 1 + 1) % 1;
}

/** Brightness pulse around 1, in [0.75, 1.25]; equals 1 at seconds = 0. */
export function ledPulse(seconds: number): number {
  return 1 + 0.25 * Math.sin((2 * Math.PI * seconds) / (LED_ANIMATION_PERIOD_S / 2));
}

/** Braid phase in twist units at a position along the rope. */
export function ropeBraidPhase(along: number): number {
  return along * ROPE_BRAID_TWISTS;
}

/** Braid stripe colour at a position along the rope; safe for negatives. */
export function ropeBraidColor(along: number): string {
  const stripe = Math.floor(ropeBraidPhase(along));
  const which = ((stripe % 2) + 2) % 2;
  return ROPE_BRAID_COLORS[which];
}