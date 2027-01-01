import React, { useEffect } from 'react';

interface TungaLogoIntroProps {
  displayName: string;
  onFinish: () => void;
}

/**
 * Brisk (~1.3s) neon-backlit SVG outline drawing animation of the Tunga AI emblem
 * shown right after sign-in, then smoothly reveals the workspace.
 */
export function TungaLogoIntro({ displayName, onFinish }: TungaLogoIntroProps) {
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(onFinish, prefersReduced ? 280 : 1450);
    return () => window.clearTimeout(timer);
  }, [onFinish]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-50 px-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100 tunga-ambient-bg"
      role="status"
      aria-live="polite"
      onClick={onFinish}
    >
      <div className="relative flex items-center justify-center">
        {/* Soft diffused neon backlight halo */}
        <div
          className="animate-tunga-halo pointer-events-none absolute h-52 w-52 rounded-full bg-teal-400/25 blur-3xl dark:bg-teal-400/30"
          aria-hidden="true"
        />
        <div
          className="animate-tunga-halo pointer-events-none absolute h-40 w-40 rounded-full bg-indigo-500/20 blur-2xl dark:bg-indigo-400/25"
          aria-hidden="true"
        />

        {/* Animated SVG outline drawing of Tunga emblem */}
        <svg
          viewBox="0 0 180 180"
          className="relative h-40 w-40 drop-shadow-[0_0_14px_rgba(45,212,191,0.5)]"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="tungaNeonGrad" x1="0" y1="0" x2="180" y2="180" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#2dd4bf" />
              <stop offset="52%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="#6366f1" />
            </linearGradient>
          </defs>

          {/* Outer emblem ring */}
          <circle
            cx="90"
            cy="90"
            r="78"
            stroke="url(#tungaNeonGrad)"
            strokeWidth="2.4"
            strokeLinecap="round"
            style={{ ['--stroke-len' as string]: '495' }}
            className="animate-tunga-draw"
          />

          {/* Inner technical ring */}
          <circle
            cx="90"
            cy="90"
            r="64"
            stroke="#2dd4bf"
            strokeOpacity="0.65"
            strokeWidth="1.5"
            strokeLinecap="round"
            style={{ ['--stroke-len' as string]: '410' }}
            className="animate-tunga-draw-delay"
          />

          {/* Circuit accent arcs left & right */}
          <path
            d="M22 90 H44 M136 90 H158"
            stroke="#2dd4bf"
            strokeWidth="1.8"
            strokeLinecap="round"
            style={{ ['--stroke-len' as string]: '60' }}
            className="animate-tunga-draw-delay"
          />

          {/* Center circle */}
          <circle
            cx="90"
            cy="90"
            r="38"
            stroke="url(#tungaNeonGrad)"
            strokeWidth="2.2"
            strokeLinecap="round"
            style={{ ['--stroke-len' as string]: '245' }}
            className="animate-tunga-draw"
          />

          {/* Inner stylized "A / wave" mark mirroring Tunga emblem */}
          <path
            d="M66 96 C75 86, 84 86, 90 94 C96 102, 105 102, 114 92"
            stroke="#38bdf8"
            strokeWidth="2.4"
            strokeLinecap="round"
            style={{ ['--stroke-len' as string]: '90' }}
            className="animate-tunga-draw-delay"
          />
          <path
            d="M74 88 L90 62 L106 88"
            stroke="#2dd4bf"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ ['--stroke-len' as string]: '90' }}
            className="animate-tunga-draw-delay"
          />
        </svg>
      </div>

      <div className="animate-tunga-fade-up mt-6 text-center" style={{ animationDelay: '0.28s' }}>
        <p className="text-xs font-medium tracking-[0.22em] text-teal-700 dark:text-teal-300 uppercase">
          Tunga AI
        </p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Merhaba, {displayName}
        </h1>
        <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
          Çalışma alanınız hazırlanıyor...
        </p>
      </div>
    </div>
  );
}
