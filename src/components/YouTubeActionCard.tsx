import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Mic,
  MicOff,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Smartphone,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  LanguageCode,
  PendingYouTubeAction,
  YouTubeCandidate,
  YouTubeControlSignal,
} from '../types';
import { ensureYouTubeIframeApi, type YTPlayerInstance } from '../utils/youtube';

interface YouTubeActionCardProps {
  language: LanguageCode;
  action: PendingYouTubeAction;
  controlSignal?: YouTubeControlSignal | null;
  volume: number;
  onVolumeChange: (nextVolume: number) => void;
  isLiveAssistantActive?: boolean;
  assistantName?: string;
  onToggleLiveAssistant?: () => void;
  onDismiss: () => void;
  onBeforeExternalLaunch?: () => void;
}

export function YouTubeActionCard({
  language,
  action,
  controlSignal,
  volume,
  onVolumeChange,
  isLiveAssistantActive = false,
  assistantName = 'Archer AI',
  onToggleLiveAssistant,
  onDismiss,
  onBeforeExternalLaunch,
}: YouTubeActionCardProps) {
  const isBn = language === 'bn';
  const rawId = useId();
  const iframeId = `yt-player-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}-${action.id}`;
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const lastHandledNonceRef = useRef<number>(0);

  const candidateItems: YouTubeCandidate[] = useMemo(() => {
    const map = new Map<string, YouTubeCandidate>();
    for (const item of action.candidates || []) {
      if (item.videoId && !map.has(item.videoId)) {
        map.set(item.videoId, item);
      }
    }
    if (action.videoId && !map.has(action.videoId)) {
      map.set(action.videoId, {
        videoId: action.videoId,
        title: action.videoTitle || action.query || 'YouTube',
      });
    }
    for (const id of action.fallbackVideoIds || []) {
      if (id && !map.has(id)) {
        map.set(id, { videoId: id, title: action.query || 'YouTube' });
      }
    }
    return Array.from(map.values());
  }, [action.candidates, action.fallbackVideoIds, action.query, action.videoId, action.videoTitle]);

  const [candidateIndex, setCandidateIndex] = useState(0);
  const activeItem = candidateItems[candidateIndex];
  const activeVideoId = activeItem?.videoId || '';
  const activeTitle = activeItem?.title || action.videoTitle || action.query || 'YouTube';

  const [playerState, setPlayerState] = useState<'loading' | 'playing' | 'paused' | 'needsTap' | 'error'>(
    activeVideoId ? 'loading' : 'error',
  );
  const [isMuted, setIsMuted] = useState(false);

  useEffect(() => {
    setCandidateIndex(0);
  }, [action.id]);

  useEffect(() => {
    if (!activeVideoId) {
      setPlayerState('error');
      return;
    }

    let cancelled = false;
    setPlayerState('loading');

    const unmuteAndPlay = (target: YTPlayerInstance) => {
      try {
        target.unMute();
        target.setVolume(Math.max(0, Math.min(100, volumeRef.current)));
        target.playVideo();
      } catch {
        // ignore if player not ready yet
      }
    };

    const fallbackTimer = window.setTimeout(() => {
      if (cancelled) return;
      const p = playerRef.current;
      if (p) {
        unmuteAndPlay(p);
        const rawState = p.getPlayerState?.();
        if (rawState === 1 || rawState === 3) {
          return;
        }
      }
      setPlayerState((prev) => (prev === 'loading' ? 'needsTap' : prev));
    }, 4200);

    void ensureYouTubeIframeApi().then((YT) => {
      if (cancelled || !YT || !document.getElementById(iframeId)) return;
      try {
        const player = new YT.Player(iframeId, {
          events: {
            onReady: (event) => {
              if (cancelled) return;
              unmuteAndPlay(event.target);
            },
            onStateChange: (event) => {
              if (cancelled) return;
              if (event.data === YT.PlayerState.PLAYING) {
                if (typeof event.target.isMuted === 'function' && event.target.isMuted()) {
                  unmuteAndPlay(event.target);
                } else {
                  try {
                    event.target.setVolume(Math.max(0, Math.min(100, volumeRef.current)));
                  } catch {
                    // ignore
                  }
                }
                setIsMuted(false);
                setPlayerState('playing');
              } else if (event.data === YT.PlayerState.PAUSED) {
                setPlayerState('paused');
              } else if (event.data === YT.PlayerState.BUFFERING) {
                if (typeof event.target.isMuted === 'function' && event.target.isMuted()) {
                  unmuteAndPlay(event.target);
                }
              } else if (event.data === YT.PlayerState.CUED) {
                unmuteAndPlay(event.target);
              } else if (event.data === YT.PlayerState.ENDED) {
                if (candidateItems.length > 1) {
                  setCandidateIndex((prev) => (prev + 1) % candidateItems.length);
                }
              }
            },
            onError: () => {
              if (cancelled) return;
              if (candidateIndex + 1 < candidateItems.length) {
                setCandidateIndex((prev) => prev + 1);
              } else {
                setPlayerState('error');
              }
            },
          },
        });
        playerRef.current = player;
      } catch {
        if (!cancelled) setPlayerState('error');
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      try {
        playerRef.current?.stopVideo();
        playerRef.current?.destroy?.();
      } catch {
        // ignore destroy errors
      }
      playerRef.current = null;
    };
  }, [action.id, activeVideoId, candidateIndex, candidateItems.length, iframeId]);

  const applyVolume = (nextVol: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVol)));
    onVolumeChange(clamped);
    const p = playerRef.current;
    if (p) {
      try {
        if (clamped === 0) {
          setIsMuted(true);
        } else {
          p.unMute();
          setIsMuted(false);
        }
        p.setVolume(clamped);
      } catch {
        // ignore
      }
    }
  };

  const handleNextTrack = () => {
    if (candidateItems.length <= 1) return;
    setCandidateIndex((prev) => (prev + 1) % candidateItems.length);
  };

  const handlePrevTrack = () => {
    if (candidateItems.length <= 1) return;
    setCandidateIndex((prev) => (prev - 1 + candidateItems.length) % candidateItems.length);
  };

  const handleTogglePlayPause = () => {
    const p = playerRef.current;
    if (!p) return;
    try {
      if (playerState === 'playing') {
        p.pauseVideo();
        setPlayerState('paused');
      } else {
        p.unMute();
        p.setVolume(Math.max(5, volumeRef.current));
        p.playVideo();
        setIsMuted(false);
        setPlayerState('playing');
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!controlSignal || controlSignal.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = controlSignal.nonce;
    const cmd = controlSignal.command;
    const p = playerRef.current;

    if (cmd === 'next') {
      handleNextTrack();
    } else if (cmd === 'previous') {
      handlePrevTrack();
    } else if (cmd === 'volume_up') {
      applyVolume(volumeRef.current + 20);
    } else if (cmd === 'volume_down') {
      applyVolume(Math.max(5, volumeRef.current - 20));
    } else if (cmd === 'set_volume' && typeof controlSignal.volume === 'number') {
      applyVolume(controlSignal.volume);
    } else if (cmd === 'pause' && p) {
      try {
        p.pauseVideo();
        setPlayerState('paused');
      } catch {
        // ignore
      }
    } else if (cmd === 'play' && p) {
      try {
        p.unMute();
        p.setVolume(Math.max(5, volumeRef.current));
        p.playVideo();
        setIsMuted(false);
        setPlayerState('playing');
      } catch {
        // ignore
      }
    } else if (cmd === 'mute' && p) {
      try {
        p.setVolume(0);
        setIsMuted(true);
      } catch {
        // ignore
      }
    } else if (cmd === 'unmute' && p) {
      try {
        p.unMute();
        const restored = Math.max(20, volumeRef.current || 85);
        onVolumeChange(restored);
        p.setVolume(restored);
        setIsMuted(false);
      } catch {
        // ignore
      }
    }
  });

  const handleTapPlayUnmuted = () => {
    const p = playerRef.current;
    if (p) {
      try {
        p.unMute();
        p.setVolume(Math.max(5, volumeRef.current));
        p.playVideo();
        setIsMuted(false);
        setPlayerState('playing');
      } catch {
        setPlayerState('error');
      }
    }
  };

  const originParam =
    typeof window !== 'undefined' && window.location?.origin
      ? `&origin=${encodeURIComponent(window.location.origin)}`
      : '';

  const embedSrc = activeVideoId
    ? `https://www.youtube.com/embed/${activeVideoId}?autoplay=1&mute=0&playsinline=1&enablejsapi=1&rel=0&modestbranding=1${originParam}`
    : '';

  const activeWatchUrl = activeVideoId
    ? `https://www.youtube.com/watch?v=${activeVideoId}`
    : action.webUrl;
  const activeAppUrl = activeVideoId
    ? `vnd.youtube://watch?v=${activeVideoId}`
    : action.appUrl;

  return (
    <div className="rounded-2xl border border-rose-300 dark:border-rose-900/60 bg-rose-50/85 dark:bg-[#13192E] p-3.5 sm:p-4 space-y-3 shadow-sm">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
            <Play className="w-5 h-5 fill-current" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate">
                YouTube Player
              </p>
              {candidateItems.length > 1 && (
                <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 tabular-nums">
                  {candidateIndex + 1}/{candidateItems.length}
                </span>
              )}
            </div>
            <p className="text-xs text-rose-700 dark:text-rose-300 truncate">
              {activeTitle
                ? activeTitle
                : action.query
                  ? isBn
                    ? `চলছে: ${action.query}`
                    : `Playing: ${action.query}`
                  : isBn
                    ? 'YouTube হোমপেজ খোলার জন্য প্রস্তুত'
                    : 'Ready to open YouTube'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleLiveAssistant && (
            <button
              type="button"
              onClick={onToggleLiveAssistant}
              className={`min-h-[34px] px-2.5 py-1 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                isLiveAssistantActive
                  ? 'bg-violet-600 text-white'
                  : 'border border-violet-300 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300'
              }`}
            >
              {isLiveAssistantActive ? (
                <Mic className="w-3.5 h-3.5 animate-pulse" />
              ) : (
                <MicOff className="w-3.5 h-3.5" />
              )}
              <span>
                {isLiveAssistantActive
                  ? isBn
                    ? `${assistantName} শুনছে`
                    : `${assistantName} Active`
                  : isBn
                    ? `${assistantName} চালু করুন`
                    : `Start ${assistantName}`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {activeVideoId && playerState !== 'error' && (
        <div className="relative w-full aspect-video max-h-[260px] rounded-xl overflow-hidden bg-black">
          <iframe
            id={iframeId}
            key={`${action.id}-${activeVideoId}`}
            src={embedSrc}
            title={activeTitle || 'YouTube Player'}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            className="w-full h-full border-0"
          />
          {playerState === 'needsTap' && (
            <button
              type="button"
              onClick={handleTapPlayUnmuted}
              className="absolute inset-0 bg-black/55 hover:bg-black/45 text-white flex flex-col items-center justify-center gap-2 transition-colors"
            >
              <span className="w-14 h-14 rounded-full bg-rose-600 flex items-center justify-center shadow-lg">
                <Volume2 className="w-6 h-6" />
              </span>
              <span className="text-sm font-semibold">
                {isBn ? 'সরাসরি সাউন্ডসহ চালান' : 'Play with Sound'}
              </span>
            </button>
          )}
        </div>
      )}

      {activeVideoId && playerState !== 'error' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/80 dark:bg-[#0D1325] border border-rose-200/80 dark:border-[#1E2947] p-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePrevTrack}
              disabled={candidateItems.length <= 1}
              aria-label={isBn ? 'আগের গান' : 'Previous song'}
              className="min-h-[38px] min-w-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-[#1E2947] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#17203A] inline-flex items-center justify-center disabled:opacity-40"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleTogglePlayPause}
              aria-label={playerState === 'playing' ? 'Pause' : 'Play'}
              className="min-h-[38px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              {playerState === 'playing' ? (
                <>
                  <Pause className="w-4 h-4" />
                  <span>{isBn ? 'থামান' : 'Pause'}</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>{isBn ? 'চালান' : 'Play'}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleNextTrack}
              disabled={candidateItems.length <= 1}
              aria-label={isBn ? 'নেক্সট গান' : 'Next song'}
              className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-[#1E2947] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#17203A] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <span>{isBn ? 'নেক্সট' : 'Next'}</span>
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyVolume(Math.max(5, volume - 20))}
              aria-label={isBn ? 'সাউন্ড কমান' : 'Volume down'}
              className="min-h-[38px] min-w-[38px] px-2 rounded-lg border border-slate-200 dark:border-[#1E2947] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#17203A] inline-flex items-center justify-center"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4 text-rose-500" />
              ) : (
                <Volume1 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={isMuted ? 0 : volume}
              onChange={(e) => applyVolume(Number(e.target.value))}
              aria-label={isBn ? 'সাউন্ড লেভেল' : 'Volume'}
              className="w-20 sm:w-24 accent-rose-600 cursor-pointer"
            />
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 w-9 text-center tabular-nums">
              {isMuted ? 0 : volume}%
            </span>
            <button
              type="button"
              onClick={() => applyVolume(volume + 20)}
              aria-label={isBn ? 'সাউন্ড বাড়ান' : 'Volume up'}
              className="min-h-[38px] min-w-[38px] px-2 rounded-lg border border-slate-200 dark:border-[#1E2947] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#17203A] inline-flex items-center justify-center"
            >
              <Volume2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <a
          href={activeAppUrl}
          onClick={() => onBeforeExternalLaunch?.()}
          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
        >
          <Smartphone className="w-4 h-4" />
          <span>{isBn ? 'YouTube অ্যাপে খুলুন' : 'Open YouTube App'}</span>
        </a>
        <a
          href={activeWatchUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onBeforeExternalLaunch?.()}
          className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-rose-600/40 bg-white dark:bg-[#11182B] text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-[#17203A] text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
        >
          <ExternalLink className="w-4 h-4" />
          <span>{isBn ? 'নতুন ট্যাবে খুলুন' : 'Open in Tab'}</span>
        </a>
      </div>
    </div>
  );
}
