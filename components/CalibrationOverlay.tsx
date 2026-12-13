import React, { useEffect, useRef, useState } from 'react';
import { GameMode, ResolvedTrackingMode, Stance, TrackingMode } from '../types';
import { CreaseCalibration, CreaseCalibrator, FramingStatus, HOLD_SECONDS } from '../services/creaseCalibration';

interface CalibrationOverlayProps {
  calibrator: CreaseCalibrator;
  stance: Stance;
  onStanceChange: (stance: Stance) => void;
  gameMode: GameMode;
  onGameModeChange: (mode: GameMode) => void;
  trackingMode: TrackingMode;
  activeMode: ResolvedTrackingMode;
  onTrackingModeChange: (mode: TrackingMode) => void;
  avatarSize: number;
  onAvatarSizeChange: (v: number) => void;
  avatarOffsetX: number;
  onAvatarOffsetXChange: (v: number) => void;
  avatarOffsetY: number;
  onAvatarOffsetYChange: (v: number) => void;
  /** Live calibration from the player's guard (size and shifts). */
  onCalibration: (calibration: CreaseCalibration) => void;
  /** Starts the innings. Called by PLAY BALL and when the guard hold locks. */
  onStart: () => void;
}

const FRAMING: Record<FramingStatus, { label: string; dot: string; text: string }> = {
  ready: { label: 'Ready: shoulders and wrists tracked', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  'raise-hands': { label: 'Raise your hands to your guard', dot: 'bg-amber-400', text: 'text-amber-300' },
  'step-in': { label: 'Step into the camera view', dot: 'bg-red-400', text: 'text-red-300' },
};

const RING_RADIUS = 34;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const POLL_MS = 100;

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-yellow-300';
const choice = (active: boolean, activeClass: string) =>
  `flex-1 min-h-[44px] px-3 rounded-lg font-bold transition-all text-sm ${FOCUS} ${
    active ? activeClass : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
  }`;

export const CalibrationOverlay: React.FC<CalibrationOverlayProps> = ({
  calibrator,
  stance,
  onStanceChange,
  gameMode,
  onGameModeChange,
  trackingMode,
  activeMode,
  onTrackingModeChange,
  avatarSize,
  onAvatarSizeChange,
  avatarOffsetX,
  onAvatarOffsetXChange,
  avatarOffsetY,
  onAvatarOffsetYChange,
  onCalibration,
  onStart,
}) => {
  const [progress, setProgress] = useState(0);
  const [framing, setFraming] = useState<FramingStatus>('step-in');
  const startedRef = useRef(false);
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;
  const live = useRef({ stance, armOnly: activeMode === TrackingMode.SITTING, onCalibration });
  live.current = { stance, armOnly: activeMode === TrackingMode.SITTING, onCalibration };

  // The pose callback writes into the calibrator at ~30 Hz without touching
  // React; the card samples it at 10 Hz so the page does not re-render per frame.
  useEffect(() => {
    const id = window.setInterval(() => {
      const c = calibrator;
      setProgress(c.progress);
      setFraming(c.framing);
      const r = c.result(live.current.stance, live.current.armOnly);
      if (r) live.current.onCalibration(r);
      if (c.locked && !startedRef.current) {
        startedRef.current = true;
        onStartRef.current();
      }
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [calibrator]);

  // Any pointer or key activity on the card pauses the hold, so clicking
  // Left Handed or PRO never starts the innings by accident.
  const interact = () => calibrator.notifyInteraction();
  const start = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    onStart();
  };

  const status = FRAMING[framing];
  const seconds = Math.min(HOLD_SECONDS, progress * HOLD_SECONDS);

  return (
    <div
      className="bg-black/85 p-5 sm:p-8 rounded-3xl border border-yellow-500/40 text-center w-full max-w-md shadow-2xl backdrop-blur-xl"
      onPointerMove={interact}
      onPointerDown={interact}
      onKeyDown={interact}
    >
      <h2 className="text-3xl sm:text-4xl font-extrabold text-yellow-500 italic tracking-tighter uppercase">Take Guard</h2>
      <p className="text-xs text-gray-300 mt-1 mb-4 uppercase tracking-widest">Then face 5 famous deliveries</p>

      <div role="status" aria-live="polite" className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-bold ${status.text}`}>
        <span className={`w-2 h-2 rounded-full ${status.dot}`} />
        {status.label}
      </div>

      <div className="flex items-center gap-4 mt-4 mb-5 text-left">
        <div className="relative w-20 h-20 shrink-0" role="progressbar" aria-label="Hold your batting guard to start" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
          <svg viewBox="0 0 80 80" className="w-full h-full -rotate-90">
            <circle cx="40" cy="40" r={RING_RADIUS} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="6" />
            <circle
              cx="40" cy="40" r={RING_RADIUS} fill="none"
              stroke={progress >= 1 ? '#10b981' : '#eab308'} strokeWidth="6" strokeLinecap="round"
              strokeDasharray={RING_LENGTH} strokeDashoffset={RING_LENGTH * (1 - progress)}
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center text-sm font-mono tabular-nums text-white">
            {seconds.toFixed(1)}s
          </div>
        </div>
        <p className="text-sm text-gray-200 leading-snug">
          Hold your batting guard steady in the camera for {HOLD_SECONDS} seconds to start, or press Play Ball.
          The avatar sizes itself to your reach.
        </p>
      </div>

      <div className="mb-4">
        <div className="text-xs text-gray-300 uppercase font-bold mb-2 tracking-widest">Stance</div>
        <div className="flex gap-2">
          <button onClick={() => onStanceChange(Stance.RIGHT)} aria-pressed={stance === Stance.RIGHT} className={choice(stance === Stance.RIGHT, 'bg-yellow-500 text-black')}>Right Handed</button>
          <button onClick={() => onStanceChange(Stance.LEFT)} aria-pressed={stance === Stance.LEFT} className={choice(stance === Stance.LEFT, 'bg-yellow-500 text-black')}>Left Handed</button>
        </div>
      </div>

      <div className="mb-4">
        <div className="text-xs text-gray-300 uppercase font-bold mb-2 tracking-widest">Difficulty</div>
        <div className="flex gap-2">
          <button onClick={() => onGameModeChange(GameMode.EASY)} aria-pressed={gameMode === GameMode.EASY} className={choice(gameMode === GameMode.EASY, 'bg-green-600 text-white')}>
            EASY <span className="block text-[10px] font-normal opacity-90">Large hitbox</span>
          </button>
          <button onClick={() => onGameModeChange(GameMode.PRO)} aria-pressed={gameMode === GameMode.PRO} className={choice(gameMode === GameMode.PRO, 'bg-red-600 text-white')}>
            PRO <span className="block text-[10px] font-normal opacity-90">Real physics</span>
          </button>
        </div>
      </div>

      <div className="mb-5">
        <div className="text-xs text-gray-300 uppercase font-bold mb-2 tracking-widest">Body tracking</div>
        <div className="flex gap-2">
          <button onClick={() => onTrackingModeChange(TrackingMode.STANDING)} aria-pressed={trackingMode === TrackingMode.STANDING} className={choice(trackingMode === TrackingMode.STANDING, 'bg-green-600 text-white')}>Standing</button>
          <button onClick={() => onTrackingModeChange(TrackingMode.SITTING)} aria-pressed={trackingMode === TrackingMode.SITTING} className={choice(trackingMode === TrackingMode.SITTING, 'bg-blue-600 text-white')}>Sitting</button>
          <button onClick={() => onTrackingModeChange(TrackingMode.AUTO)} aria-pressed={trackingMode === TrackingMode.AUTO} className={choice(trackingMode === TrackingMode.AUTO, 'bg-yellow-500 text-black')}>Auto</button>
        </div>
        <div className="text-[10px] text-gray-400 mt-2 uppercase tracking-widest">
          {trackingMode === TrackingMode.AUTO
            ? `Detected: ${activeMode === TrackingMode.SITTING ? 'sitting, upper-body tracking' : 'standing, full-body tracking'}`
            : trackingMode === TrackingMode.SITTING
              ? 'Upper-body tracking, legs follow shoulders'
              : 'Full-body tracking'}
        </div>
      </div>

      <button
        onClick={start}
        className={`w-full min-h-[56px] py-4 bg-gradient-to-r from-yellow-600 to-yellow-400 hover:from-yellow-500 hover:to-yellow-300 text-black font-black rounded-2xl text-2xl transition-all active:scale-95 shadow-2xl ${FOCUS}`}
      >
        PLAY BALL
      </button>

      <details className="mt-4 text-left bg-white/5 rounded-xl border border-white/10">
        <summary className={`cursor-pointer min-h-[44px] flex items-center px-4 text-xs text-gray-300 uppercase font-bold tracking-widest rounded-xl ${FOCUS}`}>
          Manual fine-tune
        </summary>
        <div className="px-4 pb-4 space-y-3">
          <label className="block text-[11px] text-gray-300 uppercase">
            Size {avatarSize.toFixed(2)}
            <input type="range" min="0.3" max="1.5" step="0.01" value={avatarSize}
              onChange={(e) => onAvatarSizeChange(parseFloat((e.target as HTMLInputElement).value))}
              className="block w-full h-11 accent-yellow-500" />
          </label>
          <label className="block text-[11px] text-gray-300 uppercase">
            Shift X {avatarOffsetX.toFixed(2)}
            <input type="range" min="-1.5" max="1.5" step="0.05" value={avatarOffsetX}
              onChange={(e) => onAvatarOffsetXChange(parseFloat((e.target as HTMLInputElement).value))}
              className="block w-full h-11 accent-yellow-500" />
          </label>
          <label className="block text-[11px] text-gray-300 uppercase">
            Shift Y {avatarOffsetY.toFixed(2)}
            <input type="range" min="-1.5" max="1.5" step="0.05" value={avatarOffsetY}
              onChange={(e) => onAvatarOffsetYChange(parseFloat((e.target as HTMLInputElement).value))}
              className="block w-full h-11 accent-yellow-500" />
          </label>
          <p className="text-[10px] text-gray-400">Your guard hold sets these. Change them only if the avatar still feels off.</p>
        </div>
      </details>
    </div>
  );
};
