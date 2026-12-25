import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Maximize2, Mic, MicOff, PhoneOff } from 'lucide-react';
import type { CallState } from '../types';
import { formatDuration, getInitials } from '../utils';

const PIP_POS_KEY = 'p2pmesh_pip_pos_v1';

interface NormalizedPos {
  rx: number;
  ry: number;
}

function loadPipPos(): NormalizedPos | null {
  try {
    const raw = localStorage.getItem(PIP_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NormalizedPos>;
    if (
      typeof parsed.rx === 'number' &&
      typeof parsed.ry === 'number' &&
      Number.isFinite(parsed.rx) &&
      Number.isFinite(parsed.ry)
    ) {
      return {
        rx: Math.min(1, Math.max(0, parsed.rx)),
        ry: Math.min(1, Math.max(0, parsed.ry)),
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function savePipPos(pos: NormalizedPos): void {
  try {
    localStorage.setItem(PIP_POS_KEY, JSON.stringify(pos));
  } catch {
    // Ignore storage errors
  }
}

function getViewportBounds(width: number, height: number) {
  const vv = window.visualViewport;
  const vw = vv?.width ?? window.innerWidth;
  const vh = vv?.height ?? window.innerHeight;
  const offsetLeft = vv?.offsetLeft ?? 0;
  const offsetTop = vv?.offsetTop ?? 0;
  const isDesktop = vw >= 1024;
  const padX = vw >= 640 ? 16 : 10;
  const minX = offsetLeft + padX;
  const maxX = Math.max(minX, offsetLeft + vw - width - padX);
  const minY = offsetTop + (isDesktop ? 64 : 60);
  const bottomPad = isDesktop ? 16 : 68;
  const maxY = Math.max(minY, offsetTop + vh - height - bottomPad);
  return { minX, maxX, minY, maxY, isDesktop };
}

interface CallPipProps {
  visible: boolean;
  callState: CallState;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  streamVersion: number;
  micEnabled: boolean;
  elapsedSeconds: number;
  audioSinkId?: string;
  getPeerName: (id: string) => string;
  onExpand: () => void;
  onHide: () => void;
  onToggleMic: () => void;
  onEndCall: () => void;
}

function HiddenRemoteAudio({ stream, audioSinkId }: { stream: MediaStream; audioSinkId?: string }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = ref.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }
    if (typeof el.setSinkId === 'function') {
      el.setSinkId(audioSinkId || '').catch(() => {});
    }
    el.play().catch(() => {});
  }, [stream, audioSinkId]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

export function CallPip({
  visible,
  callState,
  localStream,
  remoteStreams,
  streamVersion,
  micEnabled,
  elapsedSeconds,
  audioSinkId,
  getPeerName,
  onExpand,
  onHide,
  onToggleMic,
  onEndCall,
}: CallPipProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ratioRef = useRef<NormalizedPos | null>(null);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    width: number;
    height: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const hasLoadedRatioRef = useRef(false);

  const [isDragging, setIsDragging] = useState(false);

  if (!hasLoadedRatioRef.current) {
    hasLoadedRatioRef.current = true;
    ratioRef.current = loadPipPos();
  }

  const [hasFrame, setHasFrame] = useState(false);

  const remoteEntries = useMemo(() => Object.entries(remoteStreams), [remoteStreams]);
  const primaryRemote = remoteEntries[0] || null;
  const displayStream = primaryRemote ? primaryRemote[1] : localStream;

  const videoTrack = useMemo(() => {
    void streamVersion;
    if (!displayStream) return null;
    return displayStream.getVideoTracks().find((t) => t.readyState === 'live' && t.enabled) || null;
  }, [displayStream, streamVersion]);

  const videoTrackId = videoTrack?.id ?? null;

  useEffect(() => {
    if (!visible || !videoTrack) {
      setHasFrame(false);
      return;
    }
    const el = videoRef.current;
    if (
      el &&
      el.srcObject === displayStream &&
      el.videoWidth > 0 &&
      el.videoHeight > 0 &&
      el.readyState >= 2
    ) {
      setHasFrame(true);
    } else if (primaryRemote && videoTrack.muted) {
      setHasFrame(false);
    }
  }, [visible, displayStream, videoTrack, videoTrackId, primaryRemote]);

  const hasVideo = Boolean(videoTrack && (!primaryRemote || !videoTrack.muted || hasFrame));

  const handleVideoReady = () => {
    const el = videoRef.current;
    if (el && el.videoWidth > 0 && el.videoHeight > 0) {
      setHasFrame(true);
    }
  };

  useEffect(() => {
    if (!visible) return;
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== displayStream) {
      setHasFrame(false);
      el.srcObject = displayStream;
    }
    if (displayStream) {
      el.play()
        .then(() => {
          if (el.srcObject === displayStream && el.videoWidth > 0 && el.videoHeight > 0) {
            setHasFrame(true);
          }
        })
        .catch(() => {});
    }
  }, [displayStream, videoTrackId, streamVersion, visible]);

  const applyTransform = useCallback((x: number, y: number) => {
    posRef.current = { x, y };
    const el = wrapperRef.current;
    if (el) {
      el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    }
  }, []);

  const syncToViewport = useCallback(() => {
    const el = wrapperRef.current;
    if (!el || dragRef.current) return;
    const rect = el.getBoundingClientRect();
    const width = rect.width || 192;
    const height = rect.height || 152;
    const { minX, maxX, minY, maxY, isDesktop } = getViewportBounds(width, height);

    let x: number;
    let y: number;
    if (ratioRef.current) {
      x = minX + (maxX - minX) * ratioRef.current.rx;
      y = minY + (maxY - minY) * ratioRef.current.ry;
    } else {
      x = maxX;
      y = Math.max(minY, maxY - (isDesktop ? 76 : 68));
    }
    applyTransform(Math.min(maxX, Math.max(minX, x)), Math.min(maxY, Math.max(minY, y)));
  }, [applyTransform]);

  useLayoutEffect(() => {
    if (!visible) {
      setIsDragging(false);
      dragRef.current = null;
      return;
    }
    syncToViewport();
    if (wrapperRef.current) {
      wrapperRef.current.style.opacity = '1';
    }
    const vv = window.visualViewport;
    window.addEventListener('resize', syncToViewport);
    vv?.addEventListener('resize', syncToViewport);
    vv?.addEventListener('scroll', syncToViewport);
    return () => {
      window.removeEventListener('resize', syncToViewport);
      vv?.removeEventListener('resize', syncToViewport);
      vv?.removeEventListener('scroll', syncToViewport);
    };
  }, [visible, syncToViewport]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const el = wrapperRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const origin = posRef.current ?? { x: rect.left, y: rect.top };
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: origin.x,
      originY: origin.y,
      width: rect.width,
      height: rect.height,
      moved: false,
    };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
      setIsDragging(true);
    }
    if (!drag.moved) return;
    e.preventDefault();
    const { minX, maxX, minY, maxY } = getViewportBounds(drag.width, drag.height);
    const nx = Math.min(maxX, Math.max(minX, drag.originX + dx));
    const ny = Math.min(maxY, Math.max(minY, drag.originY + dy));
    applyTransform(nx, ny);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      wrapperRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
    if (drag.moved && posRef.current) {
      const { minX, maxX, minY, maxY } = getViewportBounds(drag.width, drag.height);
      const spanX = maxX - minX;
      const spanY = maxY - minY;
      const ratio: NormalizedPos = {
        rx: spanX > 0 ? Math.min(1, Math.max(0, (posRef.current.x - minX) / spanX)) : 1,
        ry: spanY > 0 ? Math.min(1, Math.max(0, (posRef.current.y - minY) / spanY)) : 1,
      };
      ratioRef.current = ratio;
      savePipPos(ratio);
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const label = primaryRemote
    ? `${getPeerName(primaryRemote[0])}${remoteEntries.length > 1 ? ` +${remoteEntries.length - 1}` : ''}`
    : callState.pendingIds.length > 0
      ? `Calling ${getPeerName(callState.pendingIds[0])}…`
      : 'In call';

  const initials = primaryRemote
    ? getInitials(getPeerName(primaryRemote[0]))
    : callState.pendingIds.length > 0
      ? getInitials(getPeerName(callState.pendingIds[0]))
      : '…';

  return (
    <>
      {/* Keep all remote audio playing seamlessly even when the mini video is hidden */}
      {remoteEntries.map(([id, stream]) => (
        <HiddenRemoteAudio key={id} stream={stream} audioSinkId={audioSinkId} />
      ))}

      {visible && (
        <div
          ref={wrapperRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          className="fixed left-0 top-0 z-[450] w-48 sm:w-56 opacity-0 touch-none select-none will-change-transform"
        >
          <div
            role="button"
            tabIndex={0}
            onClick={(e) => {
              if (suppressClickRef.current) return;
              if ((e.target as HTMLElement).closest('button')) return;
              onExpand();
            }}
            onKeyDown={(e) => {
              if ((e.target as HTMLElement).closest('button')) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onExpand();
              }
            }}
            aria-label="Floating call video. Drag to move or tap to return to call."
            className={`group overflow-hidden rounded-3xl bg-[#121620] border shadow-2xl animate-pop-in transition-transform duration-150 ${
              isDragging
                ? 'cursor-grabbing scale-[1.03] border-[var(--m3-primary)] shadow-black/70 ring-2 ring-[var(--m3-primary)]/40'
                : 'cursor-grab border-[var(--m3-primary)]/45 shadow-black/50'
            }`}
          >
            <div className="relative h-28 sm:h-32 w-full bg-[#0B0E14]">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                onLoadedData={handleVideoReady}
                onPlaying={handleVideoReady}
                onResize={handleVideoReady}
                onEmptied={() => setHasFrame(false)}
                className={`h-full w-full object-cover pointer-events-none ${
                  !primaryRemote ? '-scale-x-100' : ''
                } ${hasVideo ? 'opacity-100' : 'opacity-0'}`}
              />
              {!hasVideo && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <div className="grid h-11 w-11 place-items-center rounded-full bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] border border-white/10 font-display text-xs font-semibold">
                    {initials}
                  </div>
                </div>
              )}

              {/* Subtle drag handle */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1.5 left-1/2 -translate-x-1/2 h-1 w-7 rounded-full bg-white/40"
              />

              <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 via-black/30 to-transparent px-2 pt-2 pb-5 flex items-center justify-between gap-1 text-[10px] font-medium text-white">
                <span className="inline-flex items-center gap-1.5 pl-0.5 tabular-nums pointer-events-none">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {formatDuration(elapsedSeconds)}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onHide();
                    }}
                    aria-label="Hide floating video"
                    title="Hide mini video"
                    className="grid h-7 w-7 place-items-center rounded-xl bg-black/45 hover:bg-black/75 text-white/90 hover:text-white transition-colors cursor-pointer"
                  >
                    <EyeOff className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onExpand();
                    }}
                    aria-label="Return to call"
                    title="Return to call"
                    className="grid h-7 w-7 place-items-center rounded-xl bg-[var(--m3-primary-container)]/90 hover:bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] transition-colors cursor-pointer"
                  >
                    <Maximize2 className="h-3 w-3" strokeWidth={2} />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 px-2.5 py-2 bg-[#151A26] border-t border-white/[0.08] text-white">
              <span className="flex-1 min-w-0 truncate text-xs font-medium pointer-events-none">
                {label}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMic();
                }}
                aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
                className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl transition-colors cursor-pointer ${
                  micEnabled
                    ? 'bg-white/10 hover:bg-white/20 text-white'
                    : 'bg-red-500/25 text-red-400 hover:bg-red-500/35'
                }`}
              >
                {micEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onEndCall();
                }}
                aria-label="End call"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-red-600 hover:bg-red-500 text-white transition-colors cursor-pointer"
              >
                <PhoneOff className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
