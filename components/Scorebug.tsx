import React, { useEffect, useState } from 'react';
import { BallRecord, DeliveryScript, GameMode, ResolvedTrackingMode, ShotResult, TrackingMode } from '../types';

interface ScorebugProps {
  gameMode: GameMode;
  score: number;
  history: BallRecord[];
  totalBalls: number;
  delivery: DeliveryScript;
  /** Last shot's speed (km/h) and distance (m); speed 0 means no shot yet. */
  lastShotSpeed: number;
  lastShotDistance: number;
  trackingMode: TrackingMode;
  activeMode: ResolvedTrackingMode;
  commentary: string;
}

const WIPE_MS = 1600;

const dotClass = (record: BallRecord | undefined, isCurrent: boolean): string => {
  if (record) {
    switch (record.result) {
      case ShotResult.SIX: return 'bg-green-400 border-green-300';
      case ShotResult.FOUR: return 'bg-emerald-600 border-emerald-400';
      case ShotResult.OUT: return 'bg-red-500 border-red-300';
      default: return 'bg-gray-400 border-gray-300';
    }
  }
  return isCurrent ? 'bg-transparent border-yellow-400 animate-pulse' : 'bg-transparent border-gray-500';
};

/**
 * Broadcast-style scorebug, docked bottom-left so the sightscreen and pitch
 * corridor stay clear. A 1.6 s lower-third announces each new delivery above
 * it, then slides away.
 */
export const Scorebug: React.FC<ScorebugProps> = ({
  gameMode, score, history, totalBalls, delivery, lastShotSpeed, lastShotDistance, trackingMode, activeMode, commentary,
}) => {
  const [wipe, setWipe] = useState(true);
  useEffect(() => {
    setWipe(true);
    const id = window.setTimeout(() => setWipe(false), WIPE_MS);
    return () => window.clearTimeout(id);
  }, [delivery.id]);

  const wickets = history.filter((b) => b.result === ShotResult.OUT).length;
  const ballNumber = Math.min(history.length + 1, totalBalls);
  const modeLabel = activeMode === TrackingMode.SITTING ? 'Sit mode' : 'Standing';

  return (
    <div className="absolute left-4 bottom-4 sm:left-6 sm:bottom-6 w-[calc(100vw-2rem)] sm:w-[26rem] pointer-events-none z-20 flex flex-col gap-2">
      <div
        aria-hidden={!wipe}
        className={`bg-yellow-500 text-black rounded-md px-3 py-2 text-xs font-black uppercase tracking-wider shadow-xl transition-all duration-500 ${
          wipe ? 'opacity-100 translate-x-0' : 'opacity-0 -translate-x-8'
        }`}
      >
        Ball {ballNumber}/{totalBalls} · {delivery.bowler}, {delivery.year} · {delivery.name} · {delivery.speedKmh} km/h
      </div>

      <div className="bg-black/80 backdrop-blur-md rounded-lg border border-white/15 shadow-xl overflow-hidden" role="group" aria-label="Scorebug">
        <div className="flex items-center gap-3 px-3 py-2">
          <span className="hidden sm:inline text-[10px] font-black text-yellow-400 tracking-widest uppercase whitespace-nowrap">AR Cricket</span>
          <span className="text-2xl font-black tabular-nums leading-none whitespace-nowrap" aria-label={`${score} runs, ${wickets} wickets`}>
            {score}<span className="text-gray-300 text-base"> / {wickets}w</span>
          </span>
          <span className="flex items-center gap-1" role="img" aria-label={`Ball ${ballNumber} of ${totalBalls}`}>
            {Array.from({ length: totalBalls }, (_, i) => (
              <span key={i} className={`w-2.5 h-2.5 rounded-full border ${dotClass(history[i], i === history.length)}`} />
            ))}
          </span>
          <span className="text-xs font-mono tabular-nums text-gray-200 whitespace-nowrap">Ball {ballNumber}/{totalBalls}</span>
          <span className="ml-auto text-[10px] font-bold px-1.5 py-0.5 rounded bg-white/10 text-gray-100">{gameMode === GameMode.PRO ? 'PRO' : 'EASY'}</span>
        </div>

        <div className="px-3 py-1 bg-white/5 text-[11px] text-gray-200 truncate">
          <span className="font-bold uppercase">{delivery.bowler} '{String(delivery.year).slice(-2)}</span>
          {' · '}{delivery.name}
          {' · '}<span className="tabular-nums">{delivery.speedKmh} km/h</span>
          {' · '}{modeLabel}{trackingMode === TrackingMode.AUTO ? ' (auto)' : ''}
          {lastShotSpeed > 0 && (
            <span className="text-green-300 tabular-nums"> · last shot {lastShotSpeed.toFixed(0)} km/h, {lastShotDistance.toFixed(0)} m</span>
          )}
        </div>

        <p className="px-3 py-1.5 text-xs italic text-blue-100 truncate" aria-live="polite">"{commentary}"</p>
      </div>
    </div>
  );
};
