import { useState } from 'react';

export type HologramVoiceStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'thinking';

interface AssistantAvatarProps {
  size?: 'sm' | 'md' | 'lg' | 'hero';
  alt?: string;
  voiceStatus?: HologramVoiceStatus;
  audioLevel?: number;
}

const HOLOGRAM_IMAGE_SRC = '/assets/aistudio/IMG_20261217_144705_123a0b01.jpg';

export function AssistantAvatar({
  size = 'md',
  alt = 'Archer AI — Animated Hologram AI Agent',
  voiceStatus = 'idle',
  audioLevel = 0,
}: AssistantAvatarProps) {
  const [failed, setFailed] = useState(false);

  const isHero = size === 'hero';
  const isSpeaking = voiceStatus === 'speaking';
  const isListening = voiceStatus === 'listening';
  const isThinking = voiceStatus === 'thinking' || voiceStatus === 'connecting';

  const outerDims = isHero
    ? 'w-44 h-44 sm:w-52 sm:h-52 rounded-full'
    : size === 'lg'
      ? 'w-16 h-16 rounded-2xl'
      : size === 'sm'
        ? 'w-10 h-10 rounded-xl'
        : 'w-14 h-14 rounded-2xl';

  const normalizedAudio = Math.min(1, Math.max(0, audioLevel / 100));
  const auraOpacity = isSpeaking
    ? 0.72
    : isListening
      ? 0.36 + normalizedAudio * 0.44
      : isThinking
        ? 0.56
        : 0.28;
  const auraScale = isSpeaking
    ? 1.07
    : isListening
      ? 1 + normalizedAudio * 0.08
      : 1;

  return (
    <div className={`relative inline-flex items-center justify-center shrink-0 select-none ${outerDims}`}>
      {/* Dynamic cyan holographic projection halo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-2 rounded-full bg-cyan-400/30 blur-xl transition-transform duration-150"
        style={{
          opacity: auraOpacity,
          transform: `scale(${auraScale})`,
        }}
      />

      {/* Concentric Archer AI HUD orbital rings (hero and lg sizes) */}
      {(isHero || size === 'lg') && (
        <svg
          aria-hidden="true"
          viewBox="0 0 200 200"
          className={`pointer-events-none absolute -inset-2.5 w-[calc(100%+20px)] h-[calc(100%+20px)] ${
            isThinking ? 'text-sky-300' : 'text-cyan-400/70'
          }`}
        >
          <circle
            cx="100"
            cy="100"
            r="94"
            fill="none"
            stroke="currentColor"
            strokeWidth={isHero ? '1.3' : '1.8'}
            strokeDasharray="24 10 6 10"
            className="origin-center jeni-holo-ring-cw"
          />
          <circle
            cx="100"
            cy="100"
            r="86"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.45"
            strokeWidth={isHero ? '1' : '1.4'}
            strokeDasharray="10 14"
            className="origin-center jeni-holo-ring-ccw"
          />
        </svg>
      )}

      {/* Obsidian Holographic Projection Chamber */}
      <div
        className={`relative w-full h-full overflow-hidden bg-[#030A16] border ${
          isSpeaking || isThinking
            ? 'border-cyan-300/80 shadow-[0_0_28px_rgba(34,211,238,0.45)]'
            : isListening
              ? 'border-cyan-400/60 shadow-[0_0_20px_rgba(6,182,212,0.32)]'
              : 'border-cyan-500/35 shadow-[0_0_14px_rgba(6,182,212,0.18)]'
        } ${isHero ? 'rounded-full' : outerDims}`}
      >
        {failed ? (
          <div
            className="w-full h-full flex items-center justify-center bg-gradient-to-b from-[#041428] to-[#020812] text-cyan-300"
            aria-label={alt}
          >
            <svg viewBox="0 0 64 64" className="w-2/3 h-2/3 jeni-holo-float" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="32" cy="23" r="10" />
              <path d="M14 54c0-9.94 8.06-18 18-18s18 8.06 18 18" />
            </svg>
          </div>
        ) : (
          <div
            className={`w-full h-full ${
              isSpeaking ? 'jeni-holo-speak' : 'jeni-holo-float'
            }`}
          >
            <img
              src={HOLOGRAM_IMAGE_SRC}
              alt={alt}
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
              className="w-full h-full object-cover object-[50%_15%] scale-[1.14]"
            />
          </div>
        )}

        {/* Radial vignette mask to blend outer & bottom edges seamlessly into the dark chamber */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 42%, rgba(3,10,22,0) 44%, rgba(3,10,22,0.65) 76%, rgba(3,10,22,0.98) 100%)',
          }}
        />

        {/* Subtle bottom fade to cleanly mask lower crop edge */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-[#030A16] via-[#030A16]/75 to-transparent"
        />

        {/* Subtle holographic horizontal scanlines */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.14]"
          style={{
            backgroundImage:
              'repeating-linear-gradient(to bottom, rgba(34,211,238,0.45) 0px, rgba(34,211,238,0.45) 1px, transparent 1px, transparent 4px)',
          }}
        />

        {/* Animated translucent scan-beam sweep */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 h-10 bg-gradient-to-b from-transparent via-cyan-300/25 to-transparent jeni-holo-scan"
        />

        {/* Live voice waveform bars at base of hologram when listening or speaking */}
        {isHero && (isListening || isSpeaking || isThinking) && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-3 flex items-end justify-center gap-1 h-5"
          >
            {[0.45, 0.78, 1, 0.85, 0.6, 0.92, 0.5].map((weight, idx) => {
              const dynamicScale = isSpeaking
                ? 0.4 + weight * 0.6
                : isThinking
                  ? 0.35 + weight * 0.35
                  : Math.max(0.22, Math.min(1, normalizedAudio * (0.65 + weight * 0.7)));
              return (
                <span
                  key={idx}
                  className={`w-1 rounded-full bg-cyan-300 ${
                    isSpeaking || isThinking ? 'jeni-wave-bar' : 'transition-transform duration-75'
                  }`}
                  style={{
                    height: '18px',
                    transform: `scaleY(${dynamicScale})`,
                    animationDelay: `${idx * 90}ms`,
                  }}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
