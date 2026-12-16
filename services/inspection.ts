import type { ReplayRecorder } from './replayRecorder';
import { CREASE_Z, type Vec3 } from './shotPhysics';

export interface LengthRecord {
  number: number;
  result: string;
  bounce: { x: number; z: number } | null;
}

export function retainLength(previous: LengthRecord[], result: string, bounce: LengthRecord['bounce']) {
  const number = (previous.at(-1)?.number ?? 0) + 1;
  return [...previous.slice(-5), { number, result, bounce: bounce && { x: bounce.x, z: bounce.z } }];
}

export interface ContactFrame {
  ms: number;
  ball: Vec3;
  blade: { grip: Vec3; toe: Vec3 } | null;
}

// Interpolate only between adjacent tracked samples. Never bridge tracking loss
// with an ideal pose or extrapolate past the end of the recorded swing.
function bladeAt(rec: ReplayRecorder, t: number): ContactFrame['blade'] {
  const b = rec.batTrack;
  for (let i = 0; i < rec.batCount; i++) {
    const hi = rec.batBase(i);
    if (b[hi + 6] < t) continue;
    if (b[hi + 6] !== t && !i) return null;
    const lo = b[hi + 6] === t ? hi : rec.batBase(i - 1);
    const gap = b[hi + 6] - b[lo + 6];
    if (gap > 80) return null;
    const u = gap ? (t - b[lo + 6]) / gap : 0;
    const value = (k: number) => b[lo + k] * (1 - u) + b[hi + k] * u;
    return {
      grip: { x: value(0), y: value(1), z: value(2) },
      toe: { x: value(3), y: value(4), z: value(5) },
    };
  }
  return null;
}

export function contactFrames(rec: ReplayRecorder, time: number, hit?: Vec3) {
  const frames: ContactFrame[] = [];
  const b = rec.ballTrack;
  for (let i = 0; i < rec.ballCount; i++) {
    const j = rec.ballBase(i);
    const t = b[j + 3];
    if (Math.abs(t - time) > 160) continue;
    if (!hit && i > 0 && t > time) {
      const prev = rec.ballBase(i - 1);
      if (b[prev + 3] < time) {
        const u = (time - b[prev + 3]) / (t - b[prev + 3]);
        frames.push({ ms: 0, blade: bladeAt(rec, time), ball: {
          x: b[prev] * (1 - u) + b[j] * u, y: b[prev + 1] * (1 - u) + b[j + 1] * u, z: CREASE_Z,
        } });
      }
    }
    const ball = hit && t === time ? hit : { x: b[j], y: b[j + 1], z: b[j + 2] };
    frames.push({ ms: t - time, ball, blade: bladeAt(rec, t) });
  }
  return frames;
}
