import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';

interface VideoPlayerProps {
  src: string;
  title: string;
  mode: 'video' | 'audio';
  webViewLink?: string;
  onFallbackDrivePreview?: () => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function VideoPlayer({
  src,
  title,
  mode,
  webViewLink,
  onFallbackDrivePreview,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const bumpControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (mode === 'video' && playing) {
      hideTimerRef.current = window.setTimeout(() => setShowControls(false), 2600);
    }
  }, [mode, playing]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {
        setMediaError('Browser blocked playback or format is unsupported.');
      });
    } else {
      el.pause();
    }
    bumpControls();
  }, [bumpControls]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = mediaRef.current;
      if (!el) return;
      el.currentTime = Math.max(0, Math.min(el.duration || duration || 0, el.currentTime + delta));
      bumpControls();
    },
    [duration, bumpControls]
  );

  const handleSeek = (ratio: number) => {
    const el = mediaRef.current;
    if (!el || !duration) return;
    el.currentTime = Math.max(0, Math.min(duration, ratio * duration));
    setCurrentTime(el.currentTime);
    bumpControls();
  };

  const cycleSpeed = useCallback(
    (dir: 1 | -1 = 1) => {
      const idx = SPEEDS.indexOf(speed as (typeof SPEEDS)[number]);
      const next = SPEEDS[(Math.max(0, idx) + dir + SPEEDS.length) % SPEEDS.length] ?? 1;
      setSpeed(next);
      if (mediaRef.current) mediaRef.current.playbackRate = next;
      bumpControls();
    },
    [speed, bumpControls]
  );

  const toggleMute = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
    bumpControls();
  }, [bumpControls]);

  const toggleFullscreen = useCallback(() => {
    if (mode !== 'video') return;
    const host = containerRef.current;
    if (!host) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void host.requestFullscreen?.().catch(() => {});
    }
  }, [mode]);

  const togglePiP = useCallback(() => {
    const el = mediaRef.current;
    if (!el || !(el instanceof HTMLVideoElement)) return;
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture?.();
    } else if (document.pictureInPictureEnabled) {
      void el.requestPictureInPicture?.().catch(() => {});
    }
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      seekBy(-10);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      seekBy(10);
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      toggleMute();
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    } else if (e.key === ']') {
      e.preventDefault();
      cycleSpeed(1);
    } else if (e.key === '[') {
      e.preventDefault();
      cycleSpeed(-1);
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  if (mediaError) {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-4"
        style={{ backgroundColor: 'var(--t-bg)', color: 'var(--t-ink-1)' }}
      >
        <div className="space-y-1.5 max-w-md">
          <div className="text-sm font-medium">Couldn&apos;t play this media natively</div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--t-ink-3)' }}>
            {mediaError} Some formats (like MKV or HEVC) play better inside Google Drive&apos;s transcoded preview.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onFallbackDrivePreview && (
            <button
              type="button"
              onClick={onFallbackDrivePreview}
              className="h-8 px-3.5 rounded-[7px] text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--t-accent)', color: 'var(--t-accent-fg)' }}
            >
              Use Drive preview
            </button>
          )}
          {webViewLink && (
            <a
              href={webViewLink}
              target="_blank"
              rel="noreferrer"
              className="h-8 px-3.5 rounded-[7px] text-xs flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--t-surface)', color: 'var(--t-ink-1)', border: '1px solid var(--t-line)' }}
            >
              <ExternalLink size={12} strokeWidth={1.5} />
              <span>Open in Drive</span>
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={bumpControls}
      onMouseLeave={() => {
        if (mode === 'video' && playing) setShowControls(false);
      }}
      className="relative w-full h-full flex flex-col items-center justify-center outline-none select-none overflow-hidden"
      style={{ backgroundColor: '#090807' }}
    >
      {mode === 'video' ? (
        <video
          ref={mediaRef as React.RefObject<HTMLVideoElement>}
          src={src}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onDoubleClick={toggleFullscreen}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            setShowControls(true);
          }}
          onWaiting={() => setWaiting(true)}
          onCanPlay={() => setWaiting(false)}
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration || 0);
            e.currentTarget.playbackRate = speed;
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
            const buf = e.currentTarget.buffered;
            if (buf.length > 0) setBufferedEnd(buf.end(buf.length - 1));
          }}
          onError={() => setMediaError('The browser could not decode this video stream.')}
          className="w-full h-full object-contain cursor-pointer"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-5 px-6 text-center max-w-md">
          <div
            className="w-20 h-20 rounded-full flex items-center justify-center"
            style={{
              backgroundColor: 'rgba(200, 169, 110, 0.12)',
              border: '1px solid rgba(200, 169, 110, 0.35)',
              color: 'var(--t-accent)',
            }}
          >
            <Music size={30} strokeWidth={1.5} />
          </div>
          <div className="space-y-1">
            <div className="text-[15px] font-medium break-words" style={{ color: '#f3f1ed' }}>
              {title}
            </div>
            <div className="text-xs font-mono-num" style={{ color: '#9c968d' }}>
              Audio stream · Space play/pause · Left/Right 10s
            </div>
          </div>
          <audio
            ref={mediaRef as React.RefObject<HTMLAudioElement>}
            src={src}
            preload="metadata"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onWaiting={() => setWaiting(true)}
            onCanPlay={() => setWaiting(false)}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration || 0);
              e.currentTarget.playbackRate = speed;
            }}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime);
              const buf = e.currentTarget.buffered;
              if (buf.length > 0) setBufferedEnd(buf.end(buf.length - 1));
            }}
            onError={() => setMediaError('The browser could not decode this audio stream.')}
          />
        </div>
      )}

      {/* Subtle center play button when paused or buffering */}
      {mode === 'video' && (!playing || waiting) && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? 'Pause' : 'Play'}
          className="absolute w-14 h-14 rounded-full flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
          style={{
            backgroundColor: 'rgba(15, 14, 13, 0.72)',
            border: '1px solid rgba(200, 169, 110, 0.45)',
            color: '#f3f1ed',
            backdropFilter: 'blur(8px)',
          }}
        >
          {waiting ? (
            <span
              className="w-5 h-5 rounded-full border-2 border-t-transparent animate-spin"
              style={{ borderColor: 'rgba(200,169,110,0.9)', borderTopColor: 'transparent' }}
            />
          ) : (
            <Play size={22} strokeWidth={1.75} className="ml-0.5" />
          )}
        </button>
      )}

      {/* Single translucent bottom control bar */}
      <div
        className="absolute inset-x-0 bottom-0 px-3 sm:px-5 pb-3.5 pt-8 transition-opacity duration-200"
        style={{
          opacity: mode === 'audio' || showControls || !playing ? 1 : 0,
          pointerEvents: mode === 'audio' || showControls || !playing ? 'auto' : 'none',
          background: 'linear-gradient(to top, rgba(9,8,7,0.92) 0%, rgba(9,8,7,0.45) 60%, transparent 100%)',
        }}
      >
        <div
          className="mx-auto max-w-4xl rounded-[10px] px-3.5 py-2.5 space-y-2"
          style={{
            backgroundColor: 'rgba(21, 20, 18, 0.78)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            backdropFilter: 'blur(12px)',
          }}
        >
          {/* Scrub bar */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Seek timeline"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              handleSeek((e.clientX - rect.left) / rect.width);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') seekBy(5);
              if (e.key === 'ArrowLeft') seekBy(-5);
            }}
            className="relative h-3 flex items-center cursor-pointer group"
          >
            <div className="w-full h-1 rounded-full overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.14)' }}>
              <div
                className="h-full absolute left-0 top-1 rounded-full"
                style={{ width: `${bufferedPct}%`, backgroundColor: 'rgba(255,255,255,0.26)' }}
              />
              <div
                className="h-full absolute left-0 top-1 rounded-full"
                style={{ width: `${progressPct}%`, backgroundColor: '#c8a96e' }}
              />
            </div>
            <span
              className="absolute w-2.5 h-2.5 rounded-full -ml-1.5 transition-transform group-hover:scale-125"
              style={{ left: `${progressPct}%`, backgroundColor: '#e5c98e' }}
            />
          </div>

          {/* Controls row */}
          <div className="flex items-center justify-between gap-2 text-[#f3f1ed]">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                className="h-8 w-8 rounded-[6px] flex items-center justify-center hover:bg-white/10 cursor-pointer"
                aria-label={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause size={16} strokeWidth={1.75} /> : <Play size={16} strokeWidth={1.75} />}
              </button>
              <button
                type="button"
                onClick={() => seekBy(-10)}
                className="h-8 w-8 rounded-[6px] flex items-center justify-center hover:bg-white/10 cursor-pointer"
                aria-label="Rewind 10 seconds"
                title="Back 10s (Left)"
              >
                <RotateCcw size={14} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => seekBy(10)}
                className="h-8 w-8 rounded-[6px] flex items-center justify-center hover:bg-white/10 cursor-pointer"
                aria-label="Forward 10 seconds"
                title="Forward 10s (Right)"
              >
                <RotateCw size={14} strokeWidth={1.5} />
              </button>

              <span className="text-[11px] font-mono-num whitespace-nowrap px-1" style={{ color: '#c4bfb7' }}>
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => cycleSpeed(1)}
                className="h-7 px-2 rounded-[6px] text-[11px] font-mono-num hover:bg-white/10 cursor-pointer"
                style={{ color: speed === 1 ? '#c4bfb7' : '#e5c98e' }}
                title="Playback speed ([ / ])"
              >
                {speed}x
              </button>

              <button
                type="button"
                onClick={toggleMute}
                className="h-8 w-8 rounded-[6px] flex items-center justify-center hover:bg-white/10 cursor-pointer"
                aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
              >
                {muted || volume === 0 ? <VolumeX size={15} strokeWidth={1.5} /> : <Volume2 size={15} strokeWidth={1.5} />}
              </button>

              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Volume"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  setMuted(v === 0);
                  if (mediaRef.current) {
                    mediaRef.current.volume = v;
                    mediaRef.current.muted = v === 0;
                  }
                }}
                className="hidden sm:block w-16 accent-[#c8a96e] cursor-pointer"
              />

              {mode === 'video' && (
                <>
                  <button
                    type="button"
                    onClick={togglePiP}
                    className="hidden sm:flex h-8 w-8 rounded-[6px] items-center justify-center hover:bg-white/10 cursor-pointer"
                    aria-label="Picture in picture"
                    title="Picture in picture"
                  >
                    <PictureInPicture2 size={14} strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="h-8 w-8 rounded-[6px] flex items-center justify-center hover:bg-white/10 cursor-pointer"
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                    title="Fullscreen (F)"
                  >
                    {isFullscreen ? <Minimize2 size={14} strokeWidth={1.5} /> : <Maximize2 size={14} strokeWidth={1.5} />}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
export default VideoPlayer;
