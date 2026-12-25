import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  LayoutGrid,
  Link2,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Phone,
  PhoneOff,
  PictureInPicture2,
  Pin,
  PinOff,
  QrCode,
  RectangleHorizontal,
  RefreshCw,
  SlidersHorizontal,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import {
  RES_MAP,
  SIZE_PRESETS,
  VIDEO_QUALITIES,
  type CallQualityStats,
  type CallState,
  type ChatMessage,
  type ClipboardSnippet,
  type HistoryRequestPending,
  type IncomingFileOffer,
  type PeerInfo,
  type ReplyTarget,
  type Settings,
  type TilePreset,
  type TransferProgress,
  type VideoQuality,
} from '../types';
import { getInitials } from '../utils';
import { ChatView } from './ChatView';
import { Switch } from './Switch';

interface CallViewProps {
  myId: string;
  myName: string;
  callState: CallState | null;
  localStream: MediaStream | null;
  remoteStreams: Record<string, MediaStream>;
  streamVersion: number;
  previewStream: MediaStream | null;
  micEnabled: boolean;
  camEnabled: boolean;
  isScreenSharing: boolean;
  facingMode: 'user' | 'environment';
  settings: Settings;
  peers: PeerInfo[];
  dmIds: string[];
  messages: Record<string, ChatMessage[]>;
  unread: Record<string, number>;
  typingByThread: Record<string, string[]>;
  transfers: TransferProgress[];
  incomingOffers: IncomingFileOffer[];
  clipboardSnippets?: ClipboardSnippet[];
  incomingHistoryRequests?: HistoryRequestPending[];
  historyRequested?: boolean;
  historyReceivedFrom?: string | null;
  copiedInvite: boolean;
  isManualMode?: boolean;
  chatDrawerOpen: boolean;
  chatDrawerThread: string;
  onSetChatDrawerOpen: (open: boolean) => void;
  onSetChatDrawerThread: (thread: string) => void;
  getPeerName: (id: string) => string;
  getCallQualityStats?: () => Promise<CallQualityStats | null>;
  onStartPreview: () => void;
  onStopPreview: () => void;
  onStartCall: (peerId: string, video: boolean) => void;
  onEndCall: () => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onFlipCamera: () => void;
  onToggleScreenShare: () => void;
  onSetVideoQuality: (q: VideoQuality) => void;
  onUpdateSettings: (patch: Partial<Settings>) => void;
  onCopyInvite: () => void;
  onSendText: (thread: string, text: string, replyTo?: ReplyTarget | null) => void;
  onSendTyping: (thread: string, isTyping: boolean) => void;
  onSendFile: (thread: string, file: File, overrideName?: string) => Promise<void>;
  onReactMessage?: (thread: string, msgId: string, emoji: string) => void;
  onShareClipboard?: (text: string) => void;
  onRequestHistory?: () => void;
  onApproveHistory?: (requestId: string) => void;
  onDismissHistory?: (requestId: string) => void;
  onAcceptFileOffer: (key: string) => Promise<void>;
  onDeclineFileOffer: (key: string) => void;
  onCancelTransfer: (id: string) => void;
  onPauseTransfer: (id: string) => void;
  onResumeTransfer: (id: string) => void;
  onReselectResumeFile: (id: string, file: File) => void;
  onReleaseFile: (thread: string, messageId: string) => void;
  registerUrl: (url: string) => string;
  onZoomImage: (url: string, name: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

interface ParticipantTileData {
  id: string;
  name: string;
  stream: MediaStream | null;
  isMe: boolean;
  pending: boolean;
  micMuted?: boolean;
  camOff?: boolean;
}

function VideoTile({
  tile,
  streamVersion,
  mirror,
  contain,
  mutedMic,
  isScreenSharing,
  pinned,
  canPin,
  compact = false,
  edgeToEdge = false,
  audioSinkId,
  customStyle,
  onTogglePin,
}: {
  tile: ParticipantTileData;
  streamVersion: number;
  mirror: boolean;
  contain: boolean;
  mutedMic: boolean;
  isScreenSharing: boolean;
  pinned: boolean;
  canPin: boolean;
  compact?: boolean;
  edgeToEdge?: boolean;
  audioSinkId?: string;
  customStyle?: { width: number; aspectRatio: string };
  onTogglePin: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasFrame, setHasFrame] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);

  const videoTrack = useMemo(() => {
    void streamVersion;
    if (!tile.stream || tile.pending) return null;
    if (!tile.isMe && tile.camOff) return null;
    return tile.stream.getVideoTracks().find((t) => t.readyState === 'live' && t.enabled) || null;
  }, [tile.stream, tile.pending, tile.isMe, tile.camOff, streamVersion]);

  const videoTrackId = videoTrack?.id ?? null;

  useEffect(() => {
    if (!videoTrack) {
      setHasFrame(false);
      return;
    }
    const el = videoRef.current;
    if (
      el &&
      el.srcObject === tile.stream &&
      el.videoWidth > 0 &&
      el.videoHeight > 0 &&
      el.readyState >= 2
    ) {
      setHasFrame(true);
    } else if (!tile.isMe && videoTrack.muted) {
      setHasFrame(false);
    }
  }, [tile.stream, videoTrack, videoTrackId, tile.isMe]);

  const hasLiveVideo = Boolean(
    videoTrack && !playBlocked && (tile.isMe || !videoTrack.muted || hasFrame),
  );
  const waitingForVideo = Boolean(!tile.isMe && !tile.pending && videoTrack && !hasLiveVideo);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== tile.stream) {
      setHasFrame(false);
      el.srcObject = tile.stream;
    }
    if (!tile.stream) {
      setHasFrame(false);
      setPlayBlocked(false);
      return;
    }
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          setPlayBlocked(false);
          if (el.srcObject === tile.stream && el.videoWidth > 0 && el.videoHeight > 0) {
            setHasFrame(true);
          }
        })
        .catch((err: unknown) => {
          const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
          if (name === 'NotAllowedError') {
            setPlayBlocked(true);
          }
        });
    }
  }, [tile.stream, videoTrackId, streamVersion]);

  useEffect(() => {
    const el = videoRef.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || tile.isMe || typeof el.setSinkId !== 'function') return;
    el.setSinkId(audioSinkId || '').catch(() => {});
  }, [audioSinkId, tile.isMe, tile.stream]);

  const handleVideoReady = () => {
    const el = videoRef.current;
    if (el && el.videoWidth > 0 && el.videoHeight > 0) {
      setHasFrame(true);
      setPlayBlocked(false);
    }
  };

  const handleTap = () => {
    const el = videoRef.current;
    if (el && tile.stream && (el.paused || playBlocked)) {
      el.play()
        .then(() => {
          setPlayBlocked(false);
          if (el.videoWidth > 0 && el.videoHeight > 0) {
            setHasFrame(true);
          }
        })
        .catch(() => {});
    }
  };

  return (
    <div
      onClick={handleTap}
      onDoubleClick={canPin ? onTogglePin : undefined}
      style={
        customStyle
          ? {
              width: `${customStyle.width}px`,
              maxWidth: '100%',
              aspectRatio: customStyle.aspectRatio,
            }
          : undefined
      }
      className={`group relative overflow-hidden bg-[#121620] transition-colors ${
        edgeToEdge
          ? 'rounded-none border-0'
          : `rounded-2xl border ${pinned ? 'border-[var(--m3-primary)]' : 'border-white/[0.08]'}`
      } ${customStyle ? 'shrink-0' : 'h-full w-full min-h-0 min-w-0'}`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={tile.isMe}
        onLoadedData={handleVideoReady}
        onPlaying={handleVideoReady}
        onResize={handleVideoReady}
        onEmptied={() => setHasFrame(false)}
        className={`h-full w-full ${contain ? 'object-contain bg-black/50' : 'object-cover'} ${
          mirror ? '-scale-x-100' : ''
        } ${hasLiveVideo ? 'opacity-100' : 'opacity-0'}`}
      />

      {!hasLiveVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
          <div
            className={`grid place-items-center rounded-full bg-zinc-800 text-zinc-100 font-display font-semibold border border-white/[0.08] ${
              compact ? 'h-10 w-10 text-xs' : 'h-16 w-16 sm:h-20 sm:w-20 text-xl sm:text-2xl'
            } ${tile.pending || waitingForVideo || (!tile.isMe && !tile.stream && !tile.camOff) ? 'animate-pulse' : ''}`}
          >
            {getInitials(tile.name)}
          </div>
          {!compact && (
            <span className="mt-3 text-xs text-zinc-400">
              {tile.pending
                ? 'Ringing…'
                : playBlocked
                  ? videoTrack
                    ? 'Tap to play video'
                    : 'Tap to play audio'
                  : waitingForVideo
                    ? 'Connecting video…'
                    : tile.isMe || tile.camOff
                      ? 'Camera off'
                      : !tile.stream
                        ? 'Connecting…'
                        : 'Audio only'}
            </span>
          )}
        </div>
      )}

      {/* Pin control */}
      {canPin && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin();
          }}
          title={pinned ? 'Unpin' : 'Pin to stage'}
          aria-label={pinned ? `Unpin ${tile.name}` : `Pin ${tile.name}`}
          className={`absolute ${compact ? 'right-1.5 top-1.5 h-7 w-7' : 'right-2.5 top-2.5 h-8 w-8'} grid place-items-center rounded-lg bg-black/55 backdrop-blur-md text-white hover:bg-black/80 transition-opacity cursor-pointer ${
            pinned
              ? 'opacity-100'
              : 'opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100'
          }`}
        >
          {pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
        </button>
      )}

      {/* Measured contrast scrim + name label */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent flex items-center gap-1.5 ${
          compact ? 'px-2 pb-1.5 pt-5' : 'px-3 pb-2.5 pt-8 gap-2'
        }`}
      >
        <span className={`min-w-0 truncate font-medium text-white ${compact ? 'text-[11px]' : 'text-xs sm:text-[13px]'}`}>
          {tile.isMe ? (isScreenSharing ? 'You · Presenting' : 'You') : tile.name}
        </span>
        {mutedMic && (
          <MicOff className="h-3.5 w-3.5 shrink-0 text-red-400" aria-label="Muted" />
        )}
      </div>
    </div>
  );
}

const PRESETS: TilePreset[] = ['Auto', 'Fit', 'Compact', 'Balanced', 'Large', 'Full Width'];

export function CallView({
  myId,
  myName,
  callState,
  localStream,
  remoteStreams,
  streamVersion,
  previewStream,
  micEnabled,
  camEnabled,
  isScreenSharing,
  facingMode,
  settings,
  peers,
  dmIds,
  messages,
  unread,
  typingByThread,
  transfers,
  incomingOffers,
  clipboardSnippets = [],
  incomingHistoryRequests = [],
  historyRequested = false,
  historyReceivedFrom = null,
  copiedInvite,
  isManualMode = false,
  chatDrawerOpen,
  chatDrawerThread,
  onSetChatDrawerOpen,
  onSetChatDrawerThread,
  getPeerName,
  getCallQualityStats,
  onStartPreview,
  onStopPreview,
  onStartCall,
  onEndCall,
  onToggleMic,
  onToggleCam,
  onFlipCamera,
  onToggleScreenShare,
  onSetVideoQuality,
  onUpdateSettings,
  onCopyInvite,
  onSendText,
  onSendTyping,
  onSendFile,
  onReactMessage,
  onShareClipboard,
  onRequestHistory,
  onApproveHistory,
  onDismissHistory,
  onAcceptFileOffer,
  onDeclineFileOffer,
  onCancelTransfer,
  onPauseTransfer,
  onResumeTransfer,
  onReselectResumeFile,
  onReleaseFile,
  registerUrl,
  onZoomImage,
  onNotify,
}: CallViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const layoutTriggerRef = useRef<HTMLButtonElement | null>(null);
  const layoutPanelRef = useRef<HTMLDivElement | null>(null);
  const inviteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const invitePanelRef = useRef<HTMLDivElement | null>(null);

  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const [showInviteMenu, setShowInviteMenu] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [manualPip, setManualPip] = useState(false);
  const [callStats, setCallStats] = useState<CallQualityStats | null>(null);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);

  const canScreenShare = Boolean(
    typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia,
  );
  const totalUnread = Object.values(unread).reduce((sum, n) => sum + n, 0);

  // Sync idle preview stream to video element
  useEffect(() => {
    const el = previewVideoRef.current;
    if (!el) return;
    el.srcObject = previewStream;
    if (previewStream) el.play().catch(() => {});
  }, [previewStream]);

  // Stop idle preview if component unmounts
  useEffect(() => {
    return () => {
      onStopPreview();
    };
  }, [onStopPreview]);

  // Reset pinned / popovers / manualPiP when call ends
  useEffect(() => {
    if (!callState) {
      setPinnedId(null);
      setShowLayoutMenu(false);
      setShowInviteMenu(false);
      setManualPip(false);
      setCallStats(null);
    }
  }, [callState]);

  // Poll peer-connection telemetry every 2s during active call
  useEffect(() => {
    if (!callState || !getCallQualityStats) return;
    let active = true;
    const poll = () => {
      getCallQualityStats()
        .then((stats) => {
          if (active && stats) setCallStats(stats);
        })
        .catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [callState, getCallQualityStats]);

  // Enumerate available audio output devices for speaker/headset switching (Chromium setSinkId only)
  const supportsSetSinkId =
    typeof HTMLMediaElement !== 'undefined' &&
    typeof (HTMLMediaElement.prototype as HTMLMediaElement & { setSinkId?: unknown }).setSinkId === 'function';

  useEffect(() => {
    if (!callState || !supportsSetSinkId || !navigator.mediaDevices?.enumerateDevices) return;
    const refreshDevices = () => {
      navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
        })
        .catch(() => {});
    };
    refreshDevices();
    navigator.mediaDevices.addEventListener?.('devicechange', refreshDevices);
    return () => {
      navigator.mediaDevices.removeEventListener?.('devicechange', refreshDevices);
    };
  }, [callState, micEnabled, supportsSetSinkId]);

  // Exit manual PiP on Escape
  useEffect(() => {
    if (!manualPip) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setManualPip(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [manualPip]);

  // Fullscreen listener
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Close dock popovers on outside pointer press / Escape
  useEffect(() => {
    if (!showLayoutMenu && !showInviteMenu) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        showLayoutMenu &&
        !layoutTriggerRef.current?.contains(target) &&
        !layoutPanelRef.current?.contains(target)
      ) {
        setShowLayoutMenu(false);
      }
      if (
        showInviteMenu &&
        !inviteTriggerRef.current?.contains(target) &&
        !invitePanelRef.current?.contains(target)
      ) {
        setShowInviteMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowLayoutMenu(false);
        setShowInviteMenu(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showLayoutMenu, showInviteMenu]);

  const tiles: ParticipantTileData[] = useMemo(() => {
    if (!callState) return [];
    const list: ParticipantTileData[] = [];
    const seen = new Set<string>();

    const peerById = new Map(peers.map((p) => [p.id, p]));

    Object.entries(remoteStreams).forEach(([id, stream]) => {
      seen.add(id);
      const info = peerById.get(id);
      list.push({
        id,
        name: getPeerName(id),
        stream,
        isMe: false,
        pending: false,
        micMuted: Boolean(info?.micMuted),
        camOff: Boolean(info?.camOff),
      });
    });

    callState.activeIds.forEach((id) => {
      if (!seen.has(id)) {
        seen.add(id);
        const info = peerById.get(id);
        list.push({
          id,
          name: getPeerName(id),
          stream: null,
          isMe: false,
          pending: false,
          micMuted: Boolean(info?.micMuted),
          camOff: Boolean(info?.camOff),
        });
      }
    });

    callState.pendingIds.forEach((id) => {
      if (!seen.has(id)) {
        seen.add(id);
        list.push({
          id,
          name: getPeerName(id),
          stream: null,
          isMe: false,
          pending: true,
        });
      }
    });

    list.push({
      id: 'me',
      name: myName || 'You',
      stream: localStream,
      isMe: true,
      pending: false,
      micMuted: !micEnabled,
    });

    return list;
  }, [callState, remoteStreams, localStream, myName, getPeerName, peers, micEnabled]);

  // Clear pinnedId if that participant left
  const validPinnedId = pinnedId && tiles.some((t) => t.id === pinnedId) ? pinnedId : null;
  const useSpotlight = Boolean(validPinnedId || (settings.spot && tiles.length > 1));
  const primaryTile = useSpotlight
    ? tiles.find((t) => t.id === validPinnedId) || tiles[0]
    : null;
  const stripTiles = primaryTile ? tiles.filter((t) => t.id !== primaryTile.id) : [];

  const invitablePeers = useMemo(() => {
    if (!callState) return [];
    const inCall = new Set([...callState.activeIds, ...callState.pendingIds, ...Object.keys(remoteStreams)]);
    return peers.filter((p) => p.connected && !inCall.has(p.id));
  }, [callState, peers, remoteStreams]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      stageRef.current?.requestFullscreen?.().catch(() => {});
    }
  };

  const applyPreset = (preset: TilePreset) => {
    if (preset === 'Auto') {
      onUpdateSettings({ autoGrid: true });
      return;
    }
    const cfg = SIZE_PRESETS[preset];
    onUpdateSettings({ autoGrid: false, w: cfg.width, contain: cfg.contain, spot: false });
    setPinnedId(null);
  };

  const activePreset: TilePreset = useMemo(() => {
    if (settings.autoGrid !== false) return 'Auto';
    const match = (Object.entries(SIZE_PRESETS) as Array<[Exclude<TilePreset, 'Auto'>, { width: number; contain: boolean }]>).find(
      ([, cfg]) => cfg.width === settings.w && cfg.contain === settings.contain,
    );
    return match ? match[0] : 'Balanced';
  }, [settings.autoGrid, settings.w, settings.contain]);

  const getAutoGridClass = (count: number): string => {
    if (count <= 1) return 'max-w-4xl w-full mx-auto h-full grid grid-cols-1';
    if (count === 2) return 'w-full h-full grid grid-cols-1 md:grid-cols-2 gap-3 auto-rows-fr';
    if (count <= 4) return 'w-full h-full grid grid-cols-1 sm:grid-cols-2 gap-3 auto-rows-fr';
    if (count <= 6) return 'w-full h-full grid grid-cols-2 lg:grid-cols-3 gap-3 auto-rows-fr';
    return 'w-full h-full grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 auto-rows-fr overflow-y-auto thin-scroll';
  };

  // IDLE / PRE-CALL STUDIO
  if (!callState) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto thin-scroll bg-[#0B0E14] text-zinc-100 flex items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center animate-fade-in">
          {/* Local camera preview */}
          <div className="lg:col-span-7 space-y-4">
            <div className="relative aspect-video w-full overflow-hidden rounded-3xl bg-[#121620] border border-white/[0.1] shadow-2xl shadow-black/40">
              {previewStream ? (
                <>
                  <video
                    ref={previewVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="h-full w-full object-cover -scale-x-100"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-4 pb-3 pt-10 flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-white">Camera preview</span>
                    <button
                      type="button"
                      onClick={onStopPreview}
                      className="h-8 px-3 rounded-xl bg-white/15 hover:bg-white/25 backdrop-blur-md text-xs font-medium text-white transition-colors cursor-pointer"
                    >
                      Stop preview
                    </button>
                  </div>
                </>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                  <div className="grid h-16 w-16 place-items-center rounded-full bg-white/[0.08] border border-white/[0.1] font-display text-lg font-semibold text-zinc-100">
                    {getInitials(myName || 'You')}
                  </div>
                  <p className="mt-3 text-sm font-medium text-zinc-200">Camera preview is off</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Check your framing before starting a call.
                  </p>
                  <button
                    type="button"
                    onClick={onStartPreview}
                    className="m3-tonal-fab mt-4 h-10 px-4 rounded-2xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Camera className="h-3.5 w-3.5" strokeWidth={1.85} />
                    <span>Test camera</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-1.5">
                  <span className="text-xs text-zinc-400">Quality &amp; bitrate</span>
                  <span className="text-[11px] text-zinc-400 tabular-nums">
                    {RES_MAP[settings.q].detail}
                  </span>
                </div>
                <div className="grid grid-cols-2 min-[380px]:grid-cols-4 gap-1 rounded-2xl bg-white/[0.06] p-1 border border-white/[0.08]">
                  {VIDEO_QUALITIES.map((q) => {
                    const active = settings.q === q;
                    return (
                      <button
                        key={q}
                        type="button"
                        onClick={() => onSetVideoQuality(q)}
                        className={`min-h-[40px] px-2 py-1 rounded-xl flex flex-col items-center justify-center leading-tight transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold'
                            : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        <span className="text-xs font-medium tabular-nums">
                          {RES_MAP[q].label}
                        </span>
                        <span
                          className={`mt-0.5 text-[10px] tabular-nums ${
                            active ? 'opacity-80' : 'text-zinc-400'
                          }`}
                        >
                          {RES_MAP[q].bitrateLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="shrink-0">
                <div className="text-xs text-zinc-400 mb-1.5">Layout</div>
                <div className="grid grid-cols-2 sm:inline-grid rounded-2xl bg-white/[0.06] p-1 border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ spot: false })}
                    className={`min-h-[40px] px-3 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      !settings.spot
                        ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    <span>Grid</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ spot: true })}
                    className={`min-h-[40px] px-3 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      settings.spot
                        ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    <RectangleHorizontal className="h-3.5 w-3.5" />
                    <span>Spotlight</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Start a call list */}
          <div className="lg:col-span-5">
            <h2 className="font-display text-xl font-semibold tracking-tight text-white">
              Start a call
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Audio and video stream directly peer to peer.
            </p>

            {peers.length === 0 ? (
              <div className="mt-6 border-t border-white/[0.08] pt-5">
                <p className="text-sm text-zinc-400 leading-relaxed">
                  {isManualMode
                    ? 'No one is paired yet. Exchange a QR code or invite link to connect directly.'
                    : 'No one else has joined this room yet. Share the invite link to connect and ring them directly.'}
                </p>
                <button
                  type="button"
                  onClick={onCopyInvite}
                  className="m3-fab mt-4 h-10 px-4 rounded-2xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  {isManualMode ? (
                    <QrCode className="h-3.5 w-3.5" />
                  ) : copiedInvite ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isManualMode
                      ? 'Pair peer (QR / code)'
                      : copiedInvite
                        ? 'Invite link copied'
                        : 'Copy invite link'}
                  </span>
                </button>
              </div>
            ) : (
              <div className="mt-5 border-y border-white/[0.08] divide-y divide-white/[0.08] max-h-72 overflow-y-auto thin-scroll">
                {peers.map((peer) => (
                  <div key={peer.id} className="py-3 flex items-center gap-3">
                    <div className="relative grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.09] text-xs font-display font-semibold text-zinc-100">
                      {getInitials(peer.name)}
                      <span
                        className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#0B0E14] ${
                          peer.connected ? 'bg-emerald-500' : 'bg-zinc-500'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-zinc-100">{peer.name}</div>
                      <div className="text-xs text-zinc-400 tabular-nums">
                        {peer.connected ? (peer.rtt !== null ? `Ready · ${peer.rtt} ms` : 'Ready') : 'Connecting…'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={!peer.connected}
                        onClick={() => onStartCall(peer.id, false)}
                        aria-label={`Voice call ${peer.name}`}
                        title="Voice call"
                        className="grid h-10 w-10 place-items-center rounded-2xl bg-white/[0.08] text-zinc-100 hover:bg-white/[0.16] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
                      >
                        <Phone className="h-4 w-4" strokeWidth={1.85} />
                      </button>
                      <button
                        type="button"
                        disabled={!peer.connected}
                        onClick={() => onStartCall(peer.id, true)}
                        aria-label={`Video call ${peer.name}`}
                        title="Video call"
                        className="m3-fab grid h-10 w-10 place-items-center rounded-2xl disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                      >
                        <Video className="h-4 w-4" strokeWidth={1.85} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ACTIVE CALL STAGE
  const activeDrawerThread = chatDrawerThread || 'room';
  const drawerIsDm = activeDrawerThread !== 'room';
  const drawerLabel = drawerIsDm ? getPeerName(activeDrawerThread) : 'Shared Room';
  const drawerPeerOnline = !drawerIsDm || peers.some((p) => p.id === activeDrawerThread && p.connected);
  const customMode = !useSpotlight && settings.autoGrid === false;
  const remoteOnlyTiles = tiles.filter((t) => !t.isMe);

  if (manualPip) {
    return (
      <div
        ref={stageRef}
        className="fixed inset-0 z-[800] bg-[#0B0C0E] flex flex-col overflow-hidden"
      >
        <div className="flex-1 min-h-0 w-full h-full">
          {remoteOnlyTiles.length > 0 ? (
            <div
              className={`w-full h-full grid gap-px bg-black ${
                remoteOnlyTiles.length === 1
                  ? 'grid-cols-1'
                  : remoteOnlyTiles.length === 2
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-2'
              } auto-rows-fr`}
            >
              {remoteOnlyTiles.map((tile) => (
                <VideoTile
                  key={tile.id}
                  tile={tile}
                  streamVersion={streamVersion}
                  mirror={false}
                  contain={settings.contain}
                  mutedMic={Boolean(tile.micMuted)}
                  isScreenSharing={false}
                  pinned={false}
                  canPin={false}
                  edgeToEdge
                  audioSinkId={settings.audioSinkId}
                  onTogglePin={() => {}}
                />
              ))}
            </div>
          ) : (
            <div className="h-full w-full grid place-items-center text-xs text-zinc-400">
              Waiting for remote participant video…
            </div>
          )}
        </div>
        <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleMic}
            aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
            title={micEnabled ? 'Mute' : 'Unmute'}
            className={`grid h-8 w-8 place-items-center rounded-lg border text-white backdrop-blur-md transition-colors cursor-pointer ${
              micEnabled
                ? 'bg-black/65 hover:bg-black/85 border-white/15'
                : 'bg-red-600/85 hover:bg-red-500 border-red-400/40'
            }`}
          >
            {micEnabled ? <Mic className="h-3.5 w-3.5" strokeWidth={1.9} /> : <MicOff className="h-3.5 w-3.5" strokeWidth={1.9} />}
          </button>
          <button
            type="button"
            onClick={onEndCall}
            aria-label="End call"
            title="End call"
            className="grid h-8 w-8 place-items-center rounded-lg bg-red-600/90 hover:bg-red-500 border border-red-400/30 text-white backdrop-blur-md transition-colors cursor-pointer"
          >
            <PhoneOff className="h-3.5 w-3.5" strokeWidth={1.9} />
          </button>
          <button
            type="button"
            onClick={() => setManualPip(false)}
            aria-label="Exit Picture-in-Picture"
            className="h-8 px-2.5 rounded-lg bg-black/65 hover:bg-black/85 border border-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 backdrop-blur-md transition-colors cursor-pointer"
          >
            <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>Exit PiP</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={stageRef} className="flex-1 min-h-0 flex relative overflow-hidden bg-[#0B0E14]">
      {/* Primary video viewport */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
        {callStats && (
          <div className="hidden sm:flex items-center px-4 pt-2.5 shrink-0">
            <div className="inline-flex max-w-full items-center gap-2 rounded-2xl border border-white/[0.12] bg-[#0F131C]/90 px-3 py-1 text-[11px] font-mono tabular-nums text-zinc-300 truncate">
              <Activity className="h-3 w-3 text-emerald-400 shrink-0" strokeWidth={2} />
              <span>↑{callStats.txKbps} ↓{callStats.rxKbps} kbps</span>
              {callStats.rttMs !== null && <span>· {callStats.rttMs}ms</span>}
              {callStats.lossPct !== null && <span>· {callStats.lossPct.toFixed(1)}% loss</span>}
              {callStats.resolution && <span>· {callStats.resolution}</span>}
              {callStats.route && <span className="text-zinc-400 truncate">· {callStats.route}</span>}
            </div>
          </div>
        )}

        <div className={`flex-1 min-h-0 p-3 sm:p-4 pb-[88px] flex flex-col ${callStats ? 'sm:pt-2.5' : ''}`}>
          {useSpotlight && primaryTile ? (
            <>
              <div className="flex-1 min-h-0 w-full">
                <VideoTile
                  tile={primaryTile}
                  streamVersion={streamVersion}
                  mirror={primaryTile.isMe && facingMode === 'user' && !isScreenSharing}
                  contain={settings.contain || (primaryTile.isMe && isScreenSharing)}
                  mutedMic={primaryTile.isMe ? !micEnabled : Boolean(primaryTile.micMuted)}
                  isScreenSharing={primaryTile.isMe && isScreenSharing}
                  pinned={validPinnedId === primaryTile.id}
                  canPin={tiles.length > 1}
                  audioSinkId={settings.audioSinkId}
                  onTogglePin={() => {
                    if (validPinnedId === primaryTile.id) {
                      setPinnedId(null);
                      if (settings.spot) onUpdateSettings({ spot: false });
                    } else {
                      setPinnedId(primaryTile.id);
                    }
                  }}
                />
              </div>
              {stripTiles.length > 0 && (
                <div className="mt-3 h-24 sm:h-32 flex items-center justify-center gap-2.5 overflow-x-auto thin-scroll shrink-0">
                  {stripTiles.map((tile) => (
                    <div key={tile.id} className="h-full aspect-video shrink-0">
                      <VideoTile
                        tile={tile}
                        streamVersion={streamVersion}
                        mirror={tile.isMe && facingMode === 'user' && !isScreenSharing}
                        contain={settings.contain || (tile.isMe && isScreenSharing)}
                        mutedMic={tile.isMe ? !micEnabled : Boolean(tile.micMuted)}
                        isScreenSharing={tile.isMe && isScreenSharing}
                        pinned={false}
                        canPin
                        compact
                        audioSinkId={settings.audioSinkId}
                        onTogglePin={() => setPinnedId(tile.id)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : customMode ? (
            <div className="flex-1 min-h-0 overflow-y-auto thin-scroll flex flex-wrap items-start justify-center content-start gap-3">
              {tiles.map((tile) => (
                <VideoTile
                  key={tile.id}
                  tile={tile}
                  streamVersion={streamVersion}
                  mirror={tile.isMe && facingMode === 'user' && !isScreenSharing}
                  contain={settings.contain || (tile.isMe && isScreenSharing)}
                  mutedMic={tile.isMe ? !micEnabled : Boolean(tile.micMuted)}
                  isScreenSharing={tile.isMe && isScreenSharing}
                  pinned={false}
                  canPin={tiles.length > 1}
                  audioSinkId={settings.audioSinkId}
                  customStyle={{
                    width: settings.w,
                    aspectRatio: settings.ar.replace(':', '/'),
                  }}
                  onTogglePin={() => setPinnedId(tile.id)}
                />
              ))}
            </div>
          ) : (
            <div className={getAutoGridClass(tiles.length)}>
              {tiles.map((tile) => (
                <VideoTile
                  key={tile.id}
                  tile={tile}
                  streamVersion={streamVersion}
                  mirror={tile.isMe && facingMode === 'user' && !isScreenSharing}
                  contain={settings.contain || (tile.isMe && isScreenSharing)}
                  mutedMic={tile.isMe ? !micEnabled : Boolean(tile.micMuted)}
                  isScreenSharing={tile.isMe && isScreenSharing}
                  pinned={false}
                  canPin={tiles.length > 1}
                  audioSinkId={settings.audioSinkId}
                  onTogglePin={() => setPinnedId(tile.id)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Floating call control dock */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 sm:bottom-4 z-20 flex justify-center px-2 sm:px-3">
          <div className="pointer-events-auto relative flex items-center gap-0.5 sm:gap-1.5 rounded-[24px] bg-[#0F131C]/92 backdrop-blur-xl border border-white/[0.12] p-1.5 shadow-2xl shadow-black/60 max-w-full overflow-x-auto thin-scroll">
            {/* Mic */}
            <button
              type="button"
              onClick={onToggleMic}
              aria-label={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
              title={micEnabled ? 'Mute' : 'Unmute'}
              className={`grid h-10 w-10 sm:h-11 sm:w-11 shrink-0 place-items-center rounded-2xl transition-colors cursor-pointer ${
                micEnabled
                  ? 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
                  : 'bg-red-500/20 text-red-400 hover:bg-red-500/30 border border-red-500/30'
              }`}
            >
              {micEnabled ? <Mic className="h-[19px] w-[19px]" strokeWidth={1.85} /> : <MicOff className="h-[19px] w-[19px]" strokeWidth={1.85} />}
            </button>

            {/* Camera */}
            <button
              type="button"
              onClick={onToggleCam}
              aria-label={camEnabled ? 'Turn off camera' : 'Turn on camera'}
              title={camEnabled ? 'Camera off' : 'Camera on'}
              className={`grid h-10 w-10 sm:h-11 sm:w-11 shrink-0 place-items-center rounded-2xl transition-colors cursor-pointer ${
                camEnabled
                  ? 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
                  : 'bg-red-500/20 text-red-400 hover:bg-red-500/30 border border-red-500/30'
              }`}
            >
              {camEnabled ? <Video className="h-[19px] w-[19px]" strokeWidth={1.85} /> : <VideoOff className="h-[19px] w-[19px]" strokeWidth={1.85} />}
            </button>

            {/* Screen share */}
            {canScreenShare && (
              <button
                type="button"
                onClick={onToggleScreenShare}
                aria-label={isScreenSharing ? 'Stop sharing screen' : 'Share screen'}
                title={isScreenSharing ? 'Stop presenting' : 'Share screen'}
                className={`grid h-10 w-10 sm:h-11 sm:w-11 shrink-0 place-items-center rounded-2xl transition-colors cursor-pointer ${
                  isScreenSharing
                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                    : 'bg-white/[0.08] text-white hover:bg-white/[0.16]'
                }`}
              >
                <MonitorUp className="h-[19px] w-[19px]" strokeWidth={1.85} />
              </button>
            )}

            <div className="mx-0.5 h-6 w-px bg-white/[0.12] shrink-0" aria-hidden="true" />

            {/* Add peer to call */}
            {invitablePeers.length > 0 && (
              <button
                ref={inviteTriggerRef}
                type="button"
                onClick={() => {
                  setShowInviteMenu((v) => !v);
                  setShowLayoutMenu(false);
                }}
                aria-label="Add person to call"
                aria-expanded={showInviteMenu}
                title="Add person"
                className={`grid h-10 w-10 sm:h-11 sm:w-11 shrink-0 place-items-center rounded-2xl transition-colors cursor-pointer ${
                  showInviteMenu
                    ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)]'
                    : 'text-zinc-200 hover:bg-white/[0.1]'
                }`}
              >
                <UserPlus className="h-[18px] w-[18px]" strokeWidth={1.85} />
              </button>
            )}

            {/* Layout & quality trigger */}
            <button
              ref={layoutTriggerRef}
              type="button"
              onClick={() => {
                setShowLayoutMenu((v) => !v);
                setShowInviteMenu(false);
              }}
              aria-label="Layout and video quality"
              aria-expanded={showLayoutMenu}
              title="Layout & quality"
              className={`grid h-10 w-10 sm:h-11 sm:w-11 shrink-0 place-items-center rounded-2xl transition-colors cursor-pointer ${
                showLayoutMenu
                  ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)]'
                  : 'text-zinc-200 hover:bg-white/[0.1]'
              }`}
            >
              <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={1.85} />
            </button>

            {/* Companion chat drawer */}
            <button
              type="button"
              onClick={() => onSetChatDrawerOpen(!chatDrawerOpen)}
              aria-label={chatDrawerOpen ? 'Close side chat' : 'Open side chat'}
              title="In-call chat"
              className={`relative grid h-10 w-10 sm:h-11 sm:w-11 shrink-0 place-items-center rounded-2xl transition-colors cursor-pointer ${
                chatDrawerOpen
                  ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)]'
                  : 'text-zinc-200 hover:bg-white/[0.1]'
              }`}
            >
              <MessageSquare className="h-[18px] w-[18px]" strokeWidth={1.85} />
              {totalUnread > 0 && !chatDrawerOpen && (
                <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--m3-primary)] ring-2 ring-[#0F131C]" />
              )}
            </button>

            {/* Manual edge-to-edge PiP (remote video only) */}
            <button
              type="button"
              onClick={() => {
                setShowLayoutMenu(false);
                setShowInviteMenu(false);
                onSetChatDrawerOpen(false);
                setManualPip(true);
              }}
              aria-label="Picture-in-Picture (remote view)"
              title="Picture-in-Picture"
              className="grid h-10 w-10 sm:h-11 sm:w-11 shrink-0 place-items-center rounded-2xl text-zinc-200 hover:bg-white/[0.1] transition-colors cursor-pointer"
            >
              <PictureInPicture2 className="h-[18px] w-[18px]" strokeWidth={1.85} />
            </button>

            {/* Fullscreen */}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="hidden sm:grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-zinc-200 hover:bg-white/[0.1] transition-colors cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="h-[18px] w-[18px]" strokeWidth={1.85} /> : <Maximize2 className="h-[18px] w-[18px]" strokeWidth={1.85} />}
            </button>

            <div className="mx-0.5 h-6 w-px bg-white/[0.12] shrink-0" aria-hidden="true" />

            {/* End call */}
            <button
              type="button"
              onClick={onEndCall}
              aria-label="End call"
              className="h-10 px-3 sm:h-11 sm:px-4 shrink-0 rounded-2xl bg-red-600 hover:bg-red-500 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shadow-md shadow-red-950/40 transition-colors cursor-pointer"
            >
              <PhoneOff className="h-[18px] w-[18px]" strokeWidth={2} />
              <span className="hidden sm:inline">End</span>
            </button>
          </div>
        </div>

        {/* Mobile backdrop for in-call sheets (rendered outside backdrop-blur dock so fixed positioning spans the full viewport) */}
        {(showLayoutMenu || (showInviteMenu && invitablePeers.length > 0)) && (
          <div
            aria-hidden="true"
            onClick={() => {
              setShowLayoutMenu(false);
              setShowInviteMenu(false);
            }}
            className="fixed inset-0 z-[520] bg-black/60 backdrop-blur-[2px] sm:hidden animate-fade-in"
          />
        )}

        {/* Invite to call sheet / popover */}
        {showInviteMenu && invitablePeers.length > 0 && (
          <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[530] flex justify-center sm:absolute sm:bottom-20 sm:z-30 sm:px-3">
            <div
              ref={invitePanelRef}
              role="dialog"
              aria-label="Invite to call"
              className="pointer-events-auto w-full max-h-[75dvh] rounded-t-[28px] border-t border-white/[0.12] bg-[#141822] text-zinc-100 text-left shadow-2xl shadow-black/85 flex flex-col pb-safe animate-rise-in sm:w-72 sm:max-h-[min(65dvh,360px)] sm:rounded-3xl sm:border sm:pb-0 sm:animate-pop-in"
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
                <span className="h-1 w-9 rounded-full bg-white/20" />
              </div>
              <div className="flex items-center justify-between gap-3 px-4 pt-2 pb-3 sm:pt-3 sm:pb-2.5 border-b border-white/[0.08] shrink-0">
                <h3 className="font-display text-sm font-semibold text-white">Invite to call</h3>
                <button
                  type="button"
                  onClick={() => setShowInviteMenu(false)}
                  aria-label="Close invite menu"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={1.85} />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-2.5 sm:p-2 space-y-1">
                {invitablePeers.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2.5 rounded-2xl px-2.5 py-2 hover:bg-white/[0.06]"
                  >
                    <span className="truncate text-sm sm:text-xs font-medium text-zinc-100">
                      {p.name}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onStartCall(p.id, false);
                          setShowInviteMenu(false);
                        }}
                        aria-label={`Audio invite ${p.name}`}
                        title="Audio invite"
                        className="grid h-9 w-9 sm:h-7 sm:w-7 place-items-center rounded-xl bg-white/[0.08] hover:bg-white/[0.16] cursor-pointer"
                      >
                        <Phone className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onStartCall(p.id, true);
                          setShowInviteMenu(false);
                        }}
                        aria-label={`Video invite ${p.name}`}
                        title="Video invite"
                        className="m3-fab grid h-9 w-9 sm:h-7 sm:w-7 place-items-center rounded-xl cursor-pointer"
                      >
                        <Video className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Layout & video quality sheet / popover */}
        {showLayoutMenu && (
          <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[530] flex justify-center sm:absolute sm:bottom-20 sm:z-30 sm:px-3">
            <div
              ref={layoutPanelRef}
              role="dialog"
              aria-label="Call settings"
              className="pointer-events-auto w-full max-h-[80dvh] rounded-t-[28px] border-t border-white/[0.12] bg-[#141822] text-zinc-100 text-left shadow-2xl shadow-black/85 flex flex-col pb-safe animate-rise-in sm:w-80 sm:max-h-[min(72dvh,500px)] sm:rounded-3xl sm:border sm:pb-0 sm:animate-pop-in"
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
                <span className="h-1 w-9 rounded-full bg-white/20" />
              </div>
              <div className="flex items-center justify-between gap-3 px-4 pt-2 pb-3 sm:pt-3.5 sm:pb-2.5 border-b border-white/[0.08] shrink-0">
                <h3 className="font-display text-sm font-semibold text-white">Call settings</h3>
                <button
                  type="button"
                  onClick={() => setShowLayoutMenu(false)}
                  aria-label="Close call settings"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={1.85} />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto thin-scroll p-4 space-y-5 sm:space-y-4">
                <div>
                  <div className="text-xs font-medium text-zinc-400 mb-2 text-left">Stage layout</div>
                  <div className="grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.06] p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPinnedId(null);
                        onUpdateSettings({ spot: false });
                      }}
                      className={`h-10 sm:h-8 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        !useSpotlight ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                      <span>Grid</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateSettings({ spot: true })}
                      className={`h-10 sm:h-8 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        useSpotlight ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      <RectangleHorizontal className="h-3.5 w-3.5 shrink-0" />
                      <span>Spotlight</span>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs mb-2">
                    <span className="font-medium text-zinc-400">Video quality</span>
                    <span className="text-zinc-400 tabular-nums">{RES_MAP[settings.q].detail}</span>
                  </div>
                  <div className="grid grid-cols-2 min-[340px]:grid-cols-4 gap-1 rounded-2xl bg-white/[0.06] p-1">
                    {VIDEO_QUALITIES.map((q) => {
                      const active = settings.q === q;
                      return (
                        <button
                          key={q}
                          type="button"
                          onClick={() => onSetVideoQuality(q)}
                          className={`min-h-[44px] sm:min-h-[40px] px-1.5 py-1 rounded-xl flex flex-col items-center justify-center leading-tight cursor-pointer transition-colors ${
                            active
                              ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold'
                              : 'text-zinc-300 hover:text-white'
                          }`}
                        >
                          <span className="text-xs font-medium tabular-nums">
                            {RES_MAP[q].label}
                          </span>
                          <span
                            className={`mt-0.5 text-[10px] tabular-nums ${
                              active ? 'opacity-80' : 'text-zinc-400'
                            }`}
                          >
                            {RES_MAP[q].bitrateLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-zinc-400 mb-2 text-left">
                    Grid &amp; tile size
                  </div>
                  <div className="grid grid-cols-2 min-[360px]:grid-cols-3 gap-1.5">
                    {PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className={`h-10 sm:h-8 px-2 rounded-xl text-xs sm:text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          activePreset === preset && !useSpotlight
                            ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold'
                            : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                  <label htmlFor="call-fit-video" className="text-sm sm:text-xs text-zinc-200 cursor-pointer">
                    Fit whole video
                  </label>
                  <Switch
                    id="call-fit-video"
                    checked={settings.contain}
                    onChange={(checked) => onUpdateSettings({ contain: checked })}
                    ariaLabel="Fit whole video"
                    forceDark
                  />
                </div>

                {supportsSetSinkId && audioOutputs.length > 0 && (
                  <div className="pt-3 border-t border-white/[0.08] space-y-1.5">
                    <label
                      htmlFor="call-audio-output"
                      className="flex items-center gap-1.5 text-xs font-medium text-zinc-400"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>Audio output</span>
                    </label>
                    <select
                      id="call-audio-output"
                      value={settings.audioSinkId || ''}
                      onChange={(e) => onUpdateSettings({ audioSinkId: e.target.value })}
                      className="h-9 w-full rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 text-xs text-zinc-100 outline-none cursor-pointer"
                    >
                      <option value="" className="bg-[#141822] text-zinc-100">
                        System default
                      </option>
                      {audioOutputs.map((dev, idx) => (
                        <option
                          key={dev.deviceId || `out-${idx}`}
                          value={dev.deviceId}
                          className="bg-[#141822] text-zinc-100"
                        >
                          {dev.label || `Speaker ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {callStats && (
                  <div className="pt-3 border-t border-white/[0.08] space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                      <Activity className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Call quality</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-zinc-300">
                      <div>TX {callStats.txKbps} kbps</div>
                      <div>RX {callStats.rxKbps} kbps</div>
                      <div>RTT {callStats.rttMs !== null ? `${callStats.rttMs} ms` : '—'}</div>
                      <div>Loss {callStats.lossPct !== null ? `${callStats.lossPct.toFixed(1)}%` : '—'}</div>
                      <div>{callStats.resolution || 'Audio / Auto'}</div>
                      <div className="truncate text-zinc-400">{callStats.route || 'Direct'}</div>
                    </dl>
                  </div>
                )}

                {camEnabled && !isScreenSharing && (
                  <button
                    type="button"
                    onClick={() => {
                      onFlipCamera();
                      setShowLayoutMenu(false);
                    }}
                    className="w-full h-11 sm:h-9 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] text-sm sm:text-xs font-medium text-zinc-100 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Switch camera</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Docked companion chat drawer */}
      {chatDrawerOpen && (
        <aside className="fixed inset-x-0 bottom-0 top-[calc(52px+env(safe-area-inset-top))] z-[510] pb-safe lg:static lg:inset-auto lg:z-auto lg:pb-0 lg:w-[350px] shrink-0 flex flex-col border-t lg:border-t-0 lg:border-l border-[var(--m3-outline-variant)] bg-[var(--m3-surface)] text-[var(--m3-on-surface)] min-h-0 animate-fade-in">
          <div className="h-12 px-3.5 border-b border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] flex items-center justify-between gap-2 shrink-0">
            <select
              aria-label="Select chat thread"
              value={activeDrawerThread}
              onChange={(e) => onSetChatDrawerThread(e.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm font-display font-semibold text-[var(--m3-on-surface)] outline-none cursor-pointer truncate"
            >
              <option value="room" className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]">
                Shared Room
              </option>
              {dmIds.map((id) => (
                <option
                  key={id}
                  value={id}
                  className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]"
                >
                  {getPeerName(id)} (DM)
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onSetChatDrawerOpen(false)}
              aria-label="Close side chat"
              className="m3-state grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={1.85} />
            </button>
          </div>
          <ChatView
            threadId={activeDrawerThread}
            threadLabel={drawerLabel}
            isDm={drawerIsDm}
            peerOnline={drawerPeerOnline}
            myId={myId}
            messages={messages[activeDrawerThread] || []}
            typingNames={typingByThread[activeDrawerThread] || []}
            transfers={transfers}
            incomingOffers={incomingOffers}
            clipboardSnippets={clipboardSnippets}
            peerCount={peers.filter((p) => p.connected).length}
            incomingHistoryRequests={incomingHistoryRequests}
            historyRequested={historyRequested}
            historyReceivedFrom={historyReceivedFrom}
            previewVoice={settings.pv}
            previewAttachment={settings.pa}
            chatWallpaper={settings.chatWallpaper || 'none'}
            compact
            onSendText={onSendText}
            onSendTyping={onSendTyping}
            onSendFile={onSendFile}
            onReactMessage={onReactMessage}
            onShareClipboard={onShareClipboard}
            onRequestHistory={onRequestHistory}
            onApproveHistory={onApproveHistory}
            onDismissHistory={onDismissHistory}
            onAcceptFileOffer={onAcceptFileOffer}
            onDeclineFileOffer={onDeclineFileOffer}
            onCancelTransfer={onCancelTransfer}
            onPauseTransfer={onPauseTransfer}
            onResumeTransfer={onResumeTransfer}
            onReselectResumeFile={onReselectResumeFile}
            onReleaseFile={onReleaseFile}
            registerUrl={registerUrl}
            onZoomImage={onZoomImage}
            onNotify={onNotify}
          />
        </aside>
      )}
    </div>
  );
}
