import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Globe,
  Info,
  Loader2,
  Lock,
  Moon,
  Palette,
  RefreshCw,
  Search,
  ShieldAlert,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import { isWebCryptoAvailable } from '../crypto';
import { useLobbyDirectory } from '../hooks/useLobbyDirectory';
import {
  getSignalingOption,
  MATERIAL_PALETTES,
  PLACEHOLDER_NAMES,
  RES_MAP,
  ROOM_CATEGORIES,
  SIGNALING_OPTIONS,
  VIDEO_QUALITIES,
  type MaterialPalette,
  type PublicRoomConfig,
  type PublicRoomListing,
  type RoomActivityTag,
  type RoomCategory,
  type RoomVisibility,
  type SignalingMode,
  type SignalingOptionDef,
  type VideoQuality,
} from '../types';
import {
  evaluatePassphraseStrength,
  generatePassphrase,
  generateRoomCode,
  getInitialInviteFromUrl,
  sanitizeDisplayName,
  sanitizeRoomTitle,
} from '../utils';
import { BrandMark } from './BrandMark';
import { CUSTOM_RING_GRADIENT, CustomColorControl } from './CustomColorControl';
import { LobbyGuideModal } from './LobbyGuideModal';
import { PWAInstallButton } from './PWAInstallButton';

interface LobbyProps {
  savedName: string;
  initialQuality: VideoQuality;
  initialMode: SignalingMode;
  dark: boolean;
  palette: MaterialPalette;
  customColor: string;
  onToggleTheme: () => void;
  onChangePalette: (palette: MaterialPalette) => void;
  onChangeCustomColor: (hex: string) => void;
  onJoin: (
    name: string,
    room: string,
    quality: VideoQuality,
    mode: SignalingMode,
    passphrase: string,
    manualInit?: { offer?: string; answer?: string },
    publicConfig?: PublicRoomConfig,
  ) => Promise<boolean> | boolean;
}

function ratingToneClass(tone: SignalingOptionDef['ratingTone']): string {
  switch (tone) {
    case 'best':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'good':
      return 'text-[var(--m3-primary)]';
    case 'fair':
      return 'text-[var(--m3-on-surface-variant)]';
    case 'low':
      return 'text-amber-700 dark:text-amber-400';
  }
}

function categoryLabel(cat: RoomCategory): string {
  return ROOM_CATEGORIES.find((c) => c.id === cat)?.label || 'Chat';
}

function formatActivities(activities: RoomActivityTag[]): string {
  const labels: string[] = [];
  if (activities.includes('call')) labels.push('Video call');
  else if (activities.includes('voice')) labels.push('Voice active');
  if (activities.includes('game')) labels.push('Tic-Tac-Toe');
  if (activities.includes('map')) labels.push('Live map');
  return labels.join(' · ');
}

export function Lobby({
  savedName,
  initialQuality,
  initialMode,
  dark,
  palette,
  customColor,
  onToggleTheme,
  onChangePalette,
  onChangeCustomColor,
  onJoin,
}: LobbyProps) {
  const [invite] = useState(() => getInitialInviteFromUrl());
  const [name, setName] = useState(() => savedName || '');
  const [mode, setMode] = useState<SignalingMode>(() => invite.mode || initialMode || 'cf');
  const [room, setRoom] = useState(() => invite.room);
  const [passphrase, setPassphrase] = useState(() => invite.passphrase);
  const [showPass, setShowPass] = useState(false);
  const [quality, setQuality] = useState<VideoQuality>(initialQuality);
  const [phIndex, setPhIndex] = useState(0);
  const [joining, setJoining] = useState(false);
  const [nameError, setNameError] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [mediaReady, setMediaReady] = useState(true);
  const [cryptoReady, setCryptoReady] = useState(true);

  // Public room creation state (Cloudflare only)
  const [visibility, setVisibility] = useState<RoomVisibility>('private');
  const [roomTitle, setRoomTitle] = useState('');
  const [category, setCategory] = useState<RoomCategory>('chat');
  const [maxPeers, setMaxPeers] = useState<number>(6);

  // Live directory filter state
  const [dirSearch, setDirSearch] = useState('');
  const [dirCategory, setDirCategory] = useState<'all' | RoomCategory>('all');
  const [dirSort, setDirSort] = useState<'active' | 'newest'>('active');

  // Pending IP-privacy confirm dialog when clicking a directory room
  const [pendingJoinRoom, setPendingJoinRoom] = useState<PublicRoomListing | null>(null);
  const [modalName, setModalName] = useState('');
  const [modalNameError, setModalNameError] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [customPopoverOpen, setCustomPopoverOpen] = useState(false);
  const [mobileCustomOpen, setMobileCustomOpen] = useState(false);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const customPopoverRef = useRef<HTMLDivElement | null>(null);
  const modeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const knockMetaRef = useRef<{ room: PublicRoomListing; displayName: string } | null>(null);

  const directory = useLobbyDirectory({
    enabled: true,
    onKnockApproved: async (approved) => {
      const pending = knockMetaRef.current;
      knockMetaRef.current = null;
      const cleanName = sanitizeDisplayName(
        pending?.displayName || name || savedName,
        'Guest',
      );
      setJoining(true);
      try {
        const ok = await onJoin(
          cleanName,
          approved.roomCode,
          quality,
          'cf',
          approved.passphrase,
          undefined,
          pending
            ? {
                visibility: 'public-knock',
                title: pending.room.title,
                category: pending.room.category,
                maxPeers: pending.room.maxPeers,
                lobbyId: pending.room.lobbyId,
              }
            : undefined,
        );
        if (!ok) setJoining(false);
      } catch {
        setJoining(false);
      }
    },
  });

  useEffect(() => {
    const hasMedia = Boolean(
      typeof window !== 'undefined' &&
        window.isSecureContext &&
        navigator.mediaDevices &&
        window.RTCPeerConnection,
    );
    setMediaReady(hasMedia);
    setCryptoReady(isWebCryptoAvailable());
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setPhIndex((prev) => (prev + 1) % PLACEHOLDER_NAMES.length);
    }, 3000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!modeOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setModeOpen(false);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModeOpen(false);
        modeTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [modeOpen]);

  useEffect(() => {
    if (!paletteOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (paletteRef.current && !paletteRef.current.contains(e.target as Node)) {
        setPaletteOpen(false);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setPaletteOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [paletteOpen]);

  useEffect(() => {
    if (!customPopoverOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (customPopoverRef.current && !customPopoverRef.current.contains(e.target as Node)) {
        setCustomPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setCustomPopoverOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [customPopoverOpen]);

  const selectedOption = getSignalingOption(mode);
  const isCf = mode === 'cf';
  const isPublicCreation = isCf && visibility !== 'private';
  const isEncryptedMode = mode === 'cf' || mode === 'mqtt-enc';
  const cryptoBlocked = selectedOption.requiresCrypto && !cryptoReady;
  const isPrefilledInvite = Boolean(
    invite.room &&
      room === invite.room &&
      (!invite.passphrase || passphrase === invite.passphrase),
  );

  const filteredRooms = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    const list = directory.rooms.filter((r) => {
      if (dirCategory !== 'all' && r.category !== dirCategory) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.hostName.toLowerCase().includes(q) ||
        categoryLabel(r.category).toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (dirSort === 'newest') return b.createdAt - a.createdAt;
      return b.memberCount - a.memberCount || b.createdAt - a.createdAt;
    });
  }, [dirCategory, dirSearch, dirSort, directory.rooms]);

  const handleModeKeyDown = (e: KeyboardEvent<HTMLButtonElement | HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (!modeOpen) {
      setModeOpen(true);
      return;
    }
    const idx = SIGNALING_OPTIONS.findIndex((opt) => opt.id === mode);
    const nextIdx =
      e.key === 'ArrowDown'
        ? Math.min(SIGNALING_OPTIONS.length - 1, idx + 1)
        : Math.max(0, idx - 1);
    if (nextIdx !== idx) {
      setMode(SIGNALING_OPTIONS[nextIdx].id);
    }
  };

  const handleSelectMode = (nextMode: SignalingMode) => {
    setMode(nextMode);
    if (nextMode !== 'cf') {
      setVisibility('private');
    }
    setModeOpen(false);
    modeTriggerRef.current?.focus();
  };

  const handleGenerateRoom = () => {
    setRoom(generateRoomCode());
    if (isEncryptedMode && visibility === 'private') {
      setPassphrase(generatePassphrase());
    }
  };

  const handleStartPublicCreate = () => {
    setMode('cf');
    setVisibility('public-open');
    if (!room.trim()) setRoom(generateRoomCode());
    setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
  };

  const handleDirectoryRoomClick = (target: PublicRoomListing) => {
    if (target.memberCount >= target.maxPeers) return;
    setModalName(sanitizeDisplayName(name || savedName, ''));
    setModalNameError(false);
    setPendingJoinRoom(target);
  };

  const handleConfirmDirectoryJoin = async () => {
    if (!pendingJoinRoom) return;
    const cleanName = sanitizeDisplayName(modalName, '');
    if (!cleanName) {
      setModalNameError(true);
      return;
    }
    setName(cleanName);
    const target = pendingJoinRoom;
    setPendingJoinRoom(null);

    if (target.access === 'knock') {
      knockMetaRef.current = { room: target, displayName: cleanName };
      await directory.sendKnock(target, cleanName);
      return;
    }

    if (!target.roomCode) return;
    setJoining(true);
    try {
      const ok = await onJoin(cleanName, target.roomCode, quality, 'cf', '', undefined, {
        visibility: 'public-open',
        title: target.title,
        category: target.category,
        maxPeers: target.maxPeers,
        lobbyId: target.lobbyId,
      });
      if (!ok) setJoining(false);
    } catch {
      setJoining(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (joining || cryptoBlocked) return;
    const cleanName = sanitizeDisplayName(name, '');
    if (!cleanName) {
      setNameError(true);
      nameInputRef.current?.focus();
      return;
    }
    setNameError(false);
    setJoining(true);

    const chosenRoom = isPublicCreation && !room.trim() ? generateRoomCode() : room;
    if (isPublicCreation && !room.trim()) setRoom(chosenRoom);

    const publicConfig: PublicRoomConfig | undefined = isPublicCreation
      ? {
          visibility,
          title: sanitizeRoomTitle(roomTitle, `${cleanName}'s Room`),
          category,
          maxPeers,
        }
      : undefined;

    try {
      const ok = await onJoin(
        cleanName,
        chosenRoom,
        quality,
        mode,
        visibility === 'public-open' ? '' : isEncryptedMode ? passphrase : '',
        mode === 'manual'
          ? {
              offer: invite.manualOffer || undefined,
              answer: invite.manualAnswer || undefined,
            }
          : undefined,
        publicConfig,
      );
      if (!ok) setJoining(false);
    } catch {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--m3-surface)] text-[var(--m3-on-surface)] transition-colors duration-200 pt-safe pb-safe">
      <header className="w-full max-w-6xl mx-auto px-3.5 sm:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
        <div className="flex items-center gap-2 sm:gap-2.5 whitespace-nowrap shrink-0">
          <BrandMark size={30} />
          <span className="font-display text-[15px] font-semibold tracking-tight whitespace-nowrap shrink-0">
            P2P Room
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden sm:block">
            <PWAInstallButton />
          </div>
          <div className="sm:hidden">
            <PWAInstallButton compact />
          </div>

          {/* Desktop / tablet inline palette swatches + custom seed color picker */}
          <div
            ref={customPopoverRef}
            className="relative hidden sm:flex items-center"
          >
            <div
              role="radiogroup"
              aria-label="Color palette"
              className="flex items-center gap-1 rounded-2xl bg-[var(--m3-surface-container)] border border-[var(--m3-outline-variant)] p-1"
            >
              {MATERIAL_PALETTES.map((p) => {
                const active = palette === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={`${p.label} palette`}
                    title={p.label}
                    onClick={() => {
                      onChangePalette(p.id);
                      setCustomPopoverOpen(false);
                    }}
                    className={`grid h-7 w-7 place-items-center rounded-full transition-transform cursor-pointer ${
                      active ? 'scale-105 bg-[var(--m3-surface-card)] shadow-xs' : 'hover:scale-105'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: p.swatch }}
                      className={`h-4.5 w-4.5 rounded-full grid place-items-center transition-all ${
                        active
                          ? 'ring-2 ring-[var(--m3-on-surface)] ring-offset-1 ring-offset-[var(--m3-surface-card)]'
                          : ''
                      }`}
                    >
                      {active && <Check className="h-2.5 w-2.5 text-white" strokeWidth={3} />}
                    </span>
                  </button>
                );
              })}

              <span className="h-4 w-px bg-[var(--m3-outline-variant)] mx-0.5" aria-hidden="true" />

              <button
                type="button"
                role="radio"
                aria-checked={palette === 'custom'}
                aria-expanded={customPopoverOpen}
                aria-haspopup="dialog"
                aria-label="Custom color palette"
                title="Custom color"
                onClick={() => {
                  if (palette !== 'custom') {
                    onChangePalette('custom');
                    setCustomPopoverOpen(true);
                  } else {
                    setCustomPopoverOpen((v) => !v);
                  }
                }}
                className={`grid h-7 w-7 place-items-center rounded-full transition-transform cursor-pointer ${
                  palette === 'custom'
                    ? 'scale-105 bg-[var(--m3-surface-card)] shadow-xs'
                    : 'hover:scale-105'
                }`}
              >
                <span
                  style={{
                    background:
                      palette === 'custom' ? customColor : CUSTOM_RING_GRADIENT,
                  }}
                  className={`h-4.5 w-4.5 rounded-full grid place-items-center transition-all ${
                    palette === 'custom'
                      ? 'ring-2 ring-[var(--m3-on-surface)] ring-offset-1 ring-offset-[var(--m3-surface-card)]'
                      : ''
                  }`}
                >
                  {palette === 'custom' ? (
                    <Check className="h-2.5 w-2.5 text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]" strokeWidth={3} />
                  ) : (
                    <span className="h-2 w-2 rounded-full bg-[var(--m3-surface-container)]" />
                  )}
                </span>
              </button>
            </div>

            {customPopoverOpen && (
              <div
                role="dialog"
                aria-label="Custom seed color"
                className="absolute right-0 top-12 z-40 w-64 rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] p-3.5 m3-elevated animate-pop-in"
              >
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-semibold text-[var(--m3-on-surface)]">
                    Custom theme color
                  </span>
                  <button
                    type="button"
                    onClick={() => setCustomPopoverOpen(false)}
                    aria-label="Close color picker"
                    className="grid h-6 w-6 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                </div>
                <CustomColorControl
                  value={customColor}
                  onChange={onChangeCustomColor}
                />
              </div>
            )}
          </div>

          {/* Mobile compact palette dropdown (>=40px touch target) */}
          <div ref={paletteRef} className="relative sm:hidden">
            <button
              type="button"
              onClick={() => {
                setPaletteOpen((v) => {
                  const next = !v;
                  if (next) setMobileCustomOpen(palette === 'custom');
                  return next;
                });
              }}
              aria-haspopup="menu"
              aria-expanded={paletteOpen}
              aria-label="Choose color palette"
              title="Color palette"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
            >
              <Palette className="h-[18px] w-[18px] text-[var(--m3-primary)]" strokeWidth={1.85} />
            </button>
            {paletteOpen && (
              <div
                role="menu"
                aria-label="Color palette options"
                className="absolute right-0 top-12 z-40 w-60 rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] p-1.5 m3-elevated animate-pop-in"
              >
                {MATERIAL_PALETTES.map((p) => {
                  const active = palette === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => {
                        onChangePalette(p.id);
                        setMobileCustomOpen(false);
                        setPaletteOpen(false);
                      }}
                      className={`w-full h-10 px-3 rounded-xl flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold'
                          : 'text-[var(--m3-on-surface)] m3-state'
                      }`}
                    >
                      <span
                        style={{ backgroundColor: p.swatch }}
                        className="h-4 w-4 rounded-full shrink-0 ring-1 ring-black/10"
                      />
                      <span className="truncate flex-1 text-left">{p.label}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />}
                    </button>
                  );
                })}

                <div className="my-1 border-t border-[var(--m3-outline-variant)]/70" />

                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={palette === 'custom'}
                  onClick={() => {
                    onChangePalette('custom');
                    setMobileCustomOpen((v) => (palette === 'custom' ? !v : true));
                  }}
                  className={`w-full h-10 px-3 rounded-xl flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
                    palette === 'custom'
                      ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold'
                      : 'text-[var(--m3-on-surface)] m3-state'
                  }`}
                >
                  <span
                    style={{
                      background:
                        palette === 'custom' ? customColor : CUSTOM_RING_GRADIENT,
                    }}
                    className="h-4 w-4 rounded-full shrink-0 ring-1 ring-black/10 grid place-items-center"
                  >
                    {palette !== 'custom' && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--m3-surface-card)]" />
                    )}
                  </span>
                  <span className="truncate flex-1 text-left">Custom color</span>
                  {palette === 'custom' && (
                    <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
                  )}
                </button>

                {mobileCustomOpen && (
                  <div className="mt-1.5 px-2 pb-2 pt-1.5 rounded-xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)]/60">
                    <CustomColorControl
                      value={customColor}
                      onChange={onChangeCustomColor}
                      compact
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowGuide(true)}
            aria-label="App guide, how it works, and privacy policy"
            title="Guide & privacy policy"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
          >
            <Info className="h-[18px] w-[18px]" strokeWidth={1.85} />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={dark ? 'Light mode' : 'Dark mode'}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
          >
            {dark ? (
              <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} />
            ) : (
              <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-8 py-4 sm:py-6 lg:py-8 grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-start">
        {/* Left column: Hero + Live Cloudflare Rooms Directory */}
        <section className="lg:col-span-6 flex flex-col space-y-5">
          <div>
            <h1 className="font-display text-[clamp(1.85rem,3.4vw,2.75rem)] leading-[1.08] font-semibold tracking-[-0.035em] text-balance text-[var(--m3-on-surface)]">
              Direct rooms for video, chat, and live maps.
            </h1>
            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-[var(--m3-on-surface-variant)]">
              Join a live public room or start an unlisted private room. Media, messages, and files
              stay peer-to-peer with no central chat storage.
            </p>
          </div>

          {/* Live Rooms Directory */}
          <div className="rounded-3xl bg-[var(--m3-surface-card)] border border-[var(--m3-outline-variant)] m3-elevated p-5 sm:p-6 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold tracking-tight text-[var(--m3-on-surface)]">
                  Live rooms
                </h2>
                <div className="mt-0.5 text-xs text-[var(--m3-on-surface-variant)] tabular-nums">
                  {directory.status === 'live' ? (
                    <>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {directory.totalRooms}
                      </span>{' '}
                      {directory.totalRooms === 1 ? 'room' : 'rooms'}
                      <span aria-hidden="true" className="mx-1.5 opacity-45">
                        ·
                      </span>
                      <span className="font-mono font-semibold text-[var(--m3-on-surface)]">
                        {directory.totalUsers}
                      </span>{' '}
                      {directory.totalUsers === 1 ? 'person online' : 'people online'}
                    </>
                  ) : directory.status === 'connecting' || directory.status === 'reconnecting' ? (
                    'Connecting to Cloudflare lobby…'
                  ) : (
                    'Cloudflare lobby directory offline'
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleStartPublicCreate}
                  className="h-9 px-3.5 rounded-xl bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)] m3-state text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Create public
                </button>
                <button
                  type="button"
                  onClick={() => void directory.refresh()}
                  aria-label="Refresh live rooms"
                  title="Refresh live rooms"
                  className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.9} />
                </button>
              </div>
            </div>

            {/* Search & Sort */}
            <div className="mt-4 flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--m3-on-surface-variant)]"
                  strokeWidth={1.9}
                />
                <input
                  type="text"
                  value={dirSearch}
                  onChange={(e) => setDirSearch(e.target.value)}
                  placeholder="Search rooms or hosts…"
                  aria-label="Search live rooms"
                  className="h-9 w-full rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] pl-8 pr-8 text-xs text-[var(--m3-on-surface)] placeholder:text-[var(--m3-on-surface-variant)]/75 outline-none focus:border-[var(--m3-primary)] focus:bg-[var(--m3-surface-card)] transition-colors"
                />
                {dirSearch && (
                  <button
                    type="button"
                    onClick={() => setDirSearch('')}
                    aria-label="Clear room search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 rounded-xl bg-[var(--m3-surface-container)] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setDirSort('active')}
                  className={`h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    dirSort === 'active'
                      ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] shadow-xs'
                      : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                  }`}
                >
                  Most active
                </button>
                <button
                  type="button"
                  onClick={() => setDirSort('newest')}
                  className={`h-8 px-2.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    dirSort === 'newest'
                      ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] shadow-xs'
                      : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                  }`}
                >
                  Newest
                </button>
              </div>
            </div>

            {/* Category filter tabs */}
            <div className="mt-2.5 flex items-center gap-1 overflow-x-auto pb-1 thin-scroll">
              <button
                type="button"
                onClick={() => setDirCategory('all')}
                className={`h-8 px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer m3-state ${
                  dirCategory === 'all'
                    ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]'
                    : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                }`}
              >
                All
              </button>
              {ROOM_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setDirCategory(c.id)}
                  className={`h-8 px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer m3-state ${
                    dirCategory === c.id
                      ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]'
                      : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {/* Directory list */}
            <div className="mt-3 space-y-2 max-h-[380px] overflow-y-auto thin-scroll pr-0.5">
              {directory.status === 'connecting' && directory.rooms.length === 0 ? (
                <div className="space-y-2" aria-label="Loading live rooms">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="h-[68px] rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] animate-pulse"
                    />
                  ))}
                </div>
              ) : directory.status === 'unavailable' ? (
                <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-4 space-y-2">
                  <div className="text-xs font-semibold text-[var(--m3-on-surface)]">
                    Live directory is waiting on the Cloudflare Worker update
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                    Deploy the updated Worker in <span className="font-mono">worker/</span> using{' '}
                    <span className="font-mono">npx wrangler deploy</span> to enable real-time room
                    discovery. Direct room joins still work immediately on the right.
                  </p>
                  <button
                    type="button"
                    onClick={() => void directory.refresh()}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--m3-primary)] underline underline-offset-4 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Check again</span>
                  </button>
                </div>
              ) : directory.rooms.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)]/60 px-4 py-8 text-center">
                  <div className="font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                    No public rooms live right now
                  </div>
                  <p className="mt-1 text-xs text-[var(--m3-on-surface-variant)]">
                    Start an Open or Knock room on Cloudflare to appear here in real time.
                  </p>
                  <button
                    type="button"
                    onClick={handleStartPublicCreate}
                    className="mt-3.5 h-10 px-4 rounded-2xl m3-tonal-fab text-xs font-medium cursor-pointer"
                  >
                    Create first public room
                  </button>
                </div>
              ) : filteredRooms.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--m3-on-surface-variant)]">
                  No rooms match your filter.
                </div>
              ) : (
                filteredRooms.map((item) => {
                  const isFull = item.memberCount >= item.maxPeers;
                  const actLabel = formatActivities(item.activities);
                  return (
                    <div
                      key={item.lobbyId}
                      className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-4 py-3 flex flex-wrap min-[380px]:flex-nowrap items-center justify-between gap-3 hover:border-[var(--m3-primary)]/45 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-display text-sm font-semibold text-[var(--m3-on-surface)] truncate">
                            {item.title}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--m3-on-surface-variant)] tabular-nums">
                          <span>{categoryLabel(item.category)}</span>
                          <span aria-hidden="true" className="opacity-45">
                            ·
                          </span>
                          <span>
                            <span className="font-mono">
                              {item.memberCount} / {item.maxPeers}
                            </span>{' '}
                            peers
                          </span>
                          <span aria-hidden="true" className="opacity-45">
                            ·
                          </span>
                          <span
                            className={
                              item.access === 'knock'
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-emerald-700 dark:text-emerald-400 font-medium'
                            }
                          >
                            {item.access === 'knock' ? 'Knock' : 'Open'}
                          </span>
                          <span aria-hidden="true" className="opacity-45">
                            ·
                          </span>
                          <span className="truncate max-w-[160px]">Host: {item.hostName}</span>
                          {actLabel && (
                            <>
                              <span aria-hidden="true" className="opacity-45">
                                ·
                              </span>
                              <span>{actLabel}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isFull || joining}
                        onClick={() => handleDirectoryRoomClick(item)}
                        className={`h-9 px-3.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 ml-auto cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-45 disabled:pointer-events-none ${
                          item.access === 'knock'
                            ? 'border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] m3-state'
                            : 'm3-tonal-fab'
                        }`}
                      >
                        {item.access === 'knock' && <Lock className="h-3 w-3" />}
                        <span>
                          {isFull ? 'Full' : item.access === 'knock' ? 'Knock' : 'Join'}
                        </span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 text-xs text-[var(--m3-on-surface-variant)] px-1">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                mediaReady && cryptoReady ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
              aria-hidden="true"
            />
            <span>
              {mediaReady && cryptoReady
                ? 'Camera, mic, encryption, live map, and peer channels are ready.'
                : 'Some features (camera, mic, geolocation, encrypted modes) require HTTPS or localhost.'}
            </span>
          </div>
        </section>

        {/* Right column: Create / Enter room form */}
        <section className="lg:col-span-6 animate-pop-in">
          <div className="rounded-3xl bg-[var(--m3-surface-card)] border border-[var(--m3-outline-variant)] m3-elevated p-5 sm:p-7">
            <h2 className="font-display text-xl font-semibold tracking-tight text-[var(--m3-on-surface)]">
              Create or join a room
            </h2>
            <p className="mt-0.5 text-sm text-[var(--m3-on-surface-variant)]">
              Choose a display name, room privacy, connection method, and video quality.
            </p>

            <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-5 space-y-4">
              {/* Display name */}
              <div>
                <label
                  htmlFor="lobby-name"
                  className="block text-[13px] font-medium text-[var(--m3-on-surface)] mb-1.5"
                >
                  Display name{' '}
                  <span className="text-red-600 dark:text-red-400" aria-hidden="true">
                    *
                  </span>
                </label>
                <div className="relative">
                  <input
                    ref={nameInputRef}
                    id="lobby-name"
                    type="text"
                    required
                    aria-required="true"
                    aria-invalid={nameError}
                    aria-describedby={nameError ? 'lobby-name-error' : undefined}
                    maxLength={30}
                    autoComplete="off"
                    value={name}
                    onChange={(e) => {
                      const next = e.target.value;
                      setName(next);
                      if (nameError && sanitizeDisplayName(next, '')) {
                        setNameError(false);
                      }
                    }}
                    className={`h-11 w-full rounded-xl border bg-[var(--m3-surface-low)] px-3.5 text-sm text-[var(--m3-on-surface)] outline-none transition-colors focus:bg-[var(--m3-surface-card)] ${
                      nameError
                        ? 'border-red-500 focus:border-red-500'
                        : 'border-[var(--m3-outline-variant)] focus:border-[var(--m3-primary)]'
                    }`}
                  />
                  {!name && (
                    <span
                      key={phIndex}
                      className="pointer-events-none absolute inset-y-0 left-3.5 right-3.5 flex items-center truncate text-sm text-[var(--m3-on-surface-variant)]/75 animate-placeholder"
                    >
                      {PLACEHOLDER_NAMES[phIndex]}
                    </span>
                  )}
                </div>
                {nameError && (
                  <p
                    id="lobby-name-error"
                    role="alert"
                    className="mt-1.5 text-xs text-red-600 dark:text-red-400"
                  >
                    Please enter a display name.
                  </p>
                )}
              </div>

              {/* Ranked connection method dropdown */}
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-1.5">
                  <label
                    htmlFor="lobby-mode"
                    className="text-[13px] font-medium text-[var(--m3-on-surface)]"
                  >
                    Connection method
                  </label>
                  <span className="text-[11px] text-[var(--m3-on-surface-variant)]">
                    Ranked best to least preferred
                  </span>
                </div>

                <div ref={dropdownRef} className="relative">
                  <button
                    ref={modeTriggerRef}
                    id="lobby-mode"
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={modeOpen}
                    aria-controls="lobby-mode-listbox"
                    onClick={() => setModeOpen((v) => !v)}
                    onKeyDown={handleModeKeyDown}
                    className={`min-h-[48px] w-full rounded-xl border bg-[var(--m3-surface-low)] px-3.5 py-2 text-left flex items-center justify-between gap-3 outline-none transition-colors cursor-pointer ${
                      modeOpen
                        ? 'border-[var(--m3-primary)] bg-[var(--m3-surface-card)]'
                        : 'border-[var(--m3-outline-variant)] hover:border-[var(--m3-outline)] focus:border-[var(--m3-primary)] focus:bg-[var(--m3-surface-card)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-[13px] font-semibold text-[var(--m3-on-surface)] leading-snug">
                          {selectedOption.title}
                        </span>
                        <span className="text-[11px] font-medium tabular-nums whitespace-nowrap">
                          <span className="font-mono text-[var(--m3-on-surface-variant)]">
                            #{selectedOption.rank}
                          </span>
                          <span className="mx-1 opacity-40" aria-hidden="true">
                            ·
                          </span>
                          <span className={ratingToneClass(selectedOption.ratingTone)}>
                            {selectedOption.ratingLabel}
                          </span>
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--m3-on-surface-variant)] leading-snug">
                        {selectedOption.subtitle}
                        {cryptoBlocked ? ' · Requires HTTPS' : ''}
                      </div>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[var(--m3-on-surface-variant)] transition-transform duration-150 ${
                        modeOpen ? 'rotate-180' : ''
                      }`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  </button>

                  {modeOpen && (
                    <div
                      id="lobby-mode-listbox"
                      role="listbox"
                      aria-label="Connection method"
                      onKeyDown={handleModeKeyDown}
                      className="absolute z-30 left-0 right-0 mt-1.5 rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] p-1.5 space-y-0.5 m3-elevated max-h-72 overflow-y-auto"
                    >
                      {SIGNALING_OPTIONS.map((opt) => {
                        const selected = mode === opt.id;
                        const unavailable = opt.requiresCrypto && !cryptoReady;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => handleSelectMode(opt.id)}
                            className={`w-full text-left rounded-xl px-3 py-2 flex items-start justify-between gap-2.5 m3-state cursor-pointer ${
                              selected
                                ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]'
                                : 'text-[var(--m3-on-surface)]'
                            } ${unavailable ? 'opacity-75' : ''}`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-semibold leading-snug">
                                {opt.title}
                              </div>
                              <div className="text-[11px] text-[var(--m3-on-surface-variant)] leading-snug">
                                {opt.subtitle}
                                {unavailable ? ' · Requires HTTPS' : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                              <span className="text-[11px] font-medium tabular-nums whitespace-nowrap">
                                <span className="font-mono text-[var(--m3-on-surface-variant)]">
                                  #{opt.rank}
                                </span>
                                <span className="mx-1 opacity-40" aria-hidden="true">
                                  ·
                                </span>
                                <span className={ratingToneClass(opt.ratingTone)}>
                                  {opt.ratingLabel}
                                </span>
                              </span>
                              <span className="w-3.5 flex justify-center" aria-hidden="true">
                                {selected && (
                                  <Check
                                    className="h-3.5 w-3.5 text-[var(--m3-primary)]"
                                    strokeWidth={2.25}
                                  />
                                )}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {cryptoBlocked && (
                  <p className="mt-2 rounded-xl border border-amber-300/70 dark:border-amber-800/60 bg-amber-50/80 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
                    Browser encryption requires HTTPS or localhost. Open this page over HTTPS, or
                    select <span className="font-medium">Manual Copy-Paste / QR</span> or{' '}
                    <span className="font-medium">Default Public Brokers</span>.
                  </p>
                )}
              </div>

              {/* Room Visibility (Cloudflare only) */}
              {isCf && !isPrefilledInvite && (
                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-1.5">
                    <span className="text-[13px] font-medium text-[var(--m3-on-surface)]">
                      Room visibility
                    </span>
                    <span className="text-[11px] text-[var(--m3-on-surface-variant)]">
                      {visibility === 'private'
                        ? 'Hidden from live directory'
                        : visibility === 'public-open'
                          ? 'Listed · Instant join'
                          : 'Listed · Host approves entry'}
                    </span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Room visibility"
                    className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-1 rounded-xl bg-[var(--m3-surface-container)] p-1"
                  >
                    {(
                      [
                        { id: 'private', label: 'Private', icon: Lock },
                        { id: 'public-open', label: 'Public · Open', icon: Globe },
                        { id: 'public-knock', label: 'Public · Knock', icon: UserCheck },
                      ] as const
                    ).map((opt) => {
                      const active = visibility === opt.id;
                      const Icon = opt.icon;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setVisibility(opt.id)}
                          className={`min-h-[40px] px-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer m3-state ${
                            active
                              ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] shadow-xs'
                              : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Public room metadata inputs */}
              {isPublicCreation && (
                <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3.5 space-y-3">
                  <div>
                    <label
                      htmlFor="lobby-public-title"
                      className="block text-xs font-medium text-[var(--m3-on-surface)] mb-1"
                    >
                      Public room title
                    </label>
                    <input
                      ref={titleInputRef}
                      id="lobby-public-title"
                      type="text"
                      maxLength={60}
                      value={roomTitle}
                      onChange={(e) => setRoomTitle(e.target.value)}
                      placeholder="e.g. Late Night Study Lounge"
                      className="h-10 w-full rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] px-3 text-sm text-[var(--m3-on-surface)] placeholder:text-[var(--m3-on-surface-variant)]/75 outline-none focus:border-[var(--m3-primary)]"
                    />
                  </div>
                  <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="lobby-public-category"
                        className="block text-xs font-medium text-[var(--m3-on-surface)] mb-1"
                      >
                        Topic
                      </label>
                      <select
                        id="lobby-public-category"
                        value={category}
                        onChange={(e) => setCategory(e.target.value as RoomCategory)}
                        className="h-10 w-full rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] px-2.5 text-xs font-medium text-[var(--m3-on-surface)] outline-none focus:border-[var(--m3-primary)]"
                      >
                        {ROOM_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="lobby-public-cap"
                        className="block text-xs font-medium text-[var(--m3-on-surface)] mb-1"
                      >
                        Max peers (P2P mesh)
                      </label>
                      <select
                        id="lobby-public-cap"
                        value={maxPeers}
                        onChange={(e) => setMaxPeers(Number(e.target.value))}
                        className="h-10 w-full rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] px-2.5 text-xs font-medium text-[var(--m3-on-surface)] outline-none focus:border-[var(--m3-primary)] tabular-nums"
                      >
                        {[2, 4, 6, 8, 12].map((cap) => (
                          <option key={cap} value={cap}>
                            {cap} people
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <p className="text-[11px] leading-snug text-[var(--m3-on-surface-variant)]">
                    {visibility === 'public-knock'
                      ? 'Listed in the live directory. An encrypted room key is generated locally and sent only after you approve someone.'
                      : 'Listed in the live directory. Anyone can enter directly—remember direct P2P exposes IP addresses to room members.'}
                  </p>
                </div>
              )}

              {/* Room code & passphrase (or manual pairing hint) */}
              {selectedOption.usesRoom ? (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1.5">
                    <label
                      htmlFor="lobby-room"
                      className="text-[13px] font-medium text-[var(--m3-on-surface)]"
                    >
                      Room code{' '}
                      <span className="font-normal text-[var(--m3-on-surface-variant)]">(optional)</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleGenerateRoom}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--m3-primary)] hover:underline underline-offset-4 cursor-pointer transition-colors"
                    >
                      <RefreshCw className="h-3 w-3" strokeWidth={2} />
                      <span>
                        {isEncryptedMode && visibility === 'private'
                          ? 'Generate room & key'
                          : 'Generate'}
                      </span>
                    </button>
                  </div>

                  <div
                    className={
                      isEncryptedMode && visibility === 'private'
                        ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'
                        : ''
                    }
                  >
                    <input
                      id="lobby-room"
                      type="text"
                      maxLength={48}
                      autoComplete="off"
                      value={room}
                      onChange={(e) => setRoom(e.target.value)}
                      placeholder={
                        isPublicCreation
                          ? 'Auto-generated if blank'
                          : isEncryptedMode
                            ? 'Leave blank for default'
                            : 'Leave blank for shared room'
                      }
                      className="h-11 w-full rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3.5 text-sm font-mono text-[var(--m3-on-surface)] placeholder:font-sans placeholder:text-[var(--m3-on-surface-variant)]/75 outline-none transition-colors focus:border-[var(--m3-primary)] focus:bg-[var(--m3-surface-card)]"
                    />

                    {isEncryptedMode && visibility === 'private' && (() => {
                      const strength = evaluatePassphraseStrength(passphrase);
                      return (
                        <div className="space-y-1.5">
                          <div className="relative">
                            <input
                              id="lobby-passphrase"
                              type={showPass ? 'text' : 'password'}
                              maxLength={128}
                              autoComplete="off"
                              aria-label="Room passphrase (optional)"
                              value={passphrase}
                              onChange={(e) => setPassphrase(e.target.value)}
                              placeholder="Passphrase (optional)"
                              className="h-11 w-full rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] pl-3.5 pr-10 text-sm font-mono text-[var(--m3-on-surface)] placeholder:font-sans placeholder:text-[var(--m3-on-surface-variant)]/75 outline-none transition-colors focus:border-[var(--m3-primary)] focus:bg-[var(--m3-surface-card)]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPass((v) => !v)}
                              aria-label={showPass ? 'Hide passphrase' : 'Show passphrase'}
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 grid h-8 w-8 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
                            >
                              {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                          {!isPrefilledInvite && (
                            <div className="flex items-start justify-between gap-2 text-[11px] leading-snug">
                              <span
                                className={
                                  strength.level === 'weak'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : strength.level === 'strong'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-[var(--m3-on-surface-variant)]'
                                }
                              >
                                {strength.message}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setPassphrase(generatePassphrase());
                                  setShowPass(true);
                                }}
                                className="shrink-0 font-medium text-[var(--m3-primary)] hover:underline underline-offset-2 cursor-pointer"
                              >
                                Generate
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  <p className="mt-1.5 text-[11px] text-[var(--m3-on-surface-variant)]">
                    {isPrefilledInvite
                      ? 'Prefilled from invite link.'
                      : visibility === 'public-knock'
                        ? 'Your secret room key stays client-side and is encrypted directly for approved knockers.'
                        : visibility === 'public-open'
                          ? 'Open public room — shares room code via the live directory.'
                          : isEncryptedMode
                            ? 'Passphrases stay in your browser and the # part of invite links—never sent to servers.'
                            : 'Leave blank to join the shared default room.'}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3.5 py-2.5 text-xs text-[var(--m3-on-surface-variant)]">
                  {invite.manualOffer
                    ? 'Invite link detected — enter your name and continue to generate your reply.'
                    : invite.manualAnswer
                      ? 'Reply link detected — continue to copy it back into the tab where you created the invite.'
                      : "No room code needed — you'll pair directly by QR code or link next."}
                </div>
              )}

              {/* Video quality & bitrate */}
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-1.5">
                  <span className="text-[13px] font-medium text-[var(--m3-on-surface)]">
                    Video quality &amp; bitrate
                  </span>
                  <span className="text-xs text-[var(--m3-on-surface-variant)] tabular-nums">
                    {RES_MAP[quality].detail}
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Default video quality and bitrate"
                  className="grid grid-cols-2 min-[380px]:grid-cols-4 gap-1 rounded-xl bg-[var(--m3-surface-container)] p-1"
                >
                  {VIDEO_QUALITIES.map((q) => {
                    const active = quality === q;
                    return (
                      <button
                        key={q}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setQuality(q)}
                        className={`min-h-[44px] py-1.5 px-2 rounded-lg flex flex-col items-center justify-center leading-tight m3-state cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] shadow-xs'
                            : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                        }`}
                      >
                        <span className="text-xs font-semibold tabular-nums">
                          {RES_MAP[q].label}
                        </span>
                        <span
                          className={`mt-0.5 text-[10px] tabular-nums ${
                            active ? 'opacity-85' : 'text-[var(--m3-on-surface-variant)]'
                          }`}
                        >
                          {RES_MAP[q].bitrateLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={joining || cryptoBlocked}
                className="mt-1 h-12 w-full rounded-2xl m3-fab disabled:opacity-50 disabled:pointer-events-none text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                {joining ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Connecting…</span>
                  </>
                ) : (
                  <>
                    <span>
                      {mode === 'manual'
                        ? 'Enter & pair peer'
                        : isPublicCreation
                          ? 'Publish & enter room'
                          : 'Enter room'}
                    </span>
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </>
                )}
              </button>
            </form>
          </div>
        </section>
      </main>

      {/* Public Join IP Privacy Notice Modal */}
      {pendingJoinRoom && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md max-h-[88dvh] overflow-y-auto thin-scroll rounded-[28px] border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] p-6 space-y-4 m3-elevated animate-pop-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold">
                  {pendingJoinRoom.access === 'knock' ? 'Knock to join room' : 'Join public room'}
                </h3>
                <p className="mt-0.5 text-xs text-[var(--m3-on-surface-variant)]">
                  {pendingJoinRoom.title} · Host: {pendingJoinRoom.hostName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingJoinRoom(null)}
                aria-label="Close"
                className="grid h-8 w-8 place-items-center rounded-xl text-[var(--m3-on-surface-variant)] m3-state cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-2xl border border-amber-300/70 dark:border-amber-800/60 bg-amber-50/75 dark:bg-amber-950/30 p-3 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p>
                  Because calls and messages go direct peer-to-peer without a media server, joining a
                  public room shares your network IP address with the people inside it.
                </p>
                <p className="text-[11px] opacity-90">
                  Tip: Turn on a VPN or Cloudflare WARP to mask your IP when chatting with strangers.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="modal-join-name"
                className="block text-xs font-medium text-[var(--m3-on-surface)] mb-1"
              >
                Your display name
              </label>
              <input
                id="modal-join-name"
                type="text"
                maxLength={30}
                value={modalName}
                onChange={(e) => {
                  setModalName(e.target.value);
                  if (modalNameError && sanitizeDisplayName(e.target.value, '')) {
                    setModalNameError(false);
                  }
                }}
                placeholder="Enter a nickname for this room"
                className={`h-10 w-full rounded-xl border bg-[var(--m3-surface-low)] px-3 text-sm text-[var(--m3-on-surface)] outline-none ${
                  modalNameError
                    ? 'border-red-500'
                    : 'border-[var(--m3-outline-variant)] focus:border-[var(--m3-primary)]'
                }`}
              />
              {modalNameError && (
                <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                  Please enter a display name.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingJoinRoom(null)}
                className="h-10 px-4 rounded-xl border border-[var(--m3-outline-variant)] text-xs font-medium text-[var(--m3-on-surface-variant)] m3-state cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDirectoryJoin()}
                className="h-10 px-4 rounded-xl m3-fab text-xs font-medium cursor-pointer"
              >
                {pendingJoinRoom.access === 'knock' ? 'Send knock request' : 'Continue to room'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Knock Waiting Modal */}
      {directory.knockWaiting && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm max-h-[88dvh] overflow-y-auto thin-scroll rounded-[28px] border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] p-6 space-y-4 m3-elevated animate-pop-in">
            <div className="flex items-center gap-3">
              {directory.knockWaiting.status === 'waiting' ? (
                <Loader2 className="h-5 w-5 animate-spin text-[var(--m3-primary)] shrink-0" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold truncate">
                  {directory.knockWaiting.roomTitle}
                </h3>
                <p className="text-xs text-[var(--m3-on-surface-variant)]">
                  Host: {directory.knockWaiting.hostName}
                </p>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
              {directory.knockWaiting.status === 'waiting'
                ? 'Waiting for the host to approve your knock. Once approved, your room key is delivered directly and encrypted.'
                : directory.knockWaiting.message}
            </p>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => directory.cancelKnock()}
                className="h-9 px-4 rounded-xl border border-[var(--m3-outline-variant)] text-xs font-medium text-[var(--m3-on-surface)] m3-state cursor-pointer"
              >
                {directory.knockWaiting.status === 'waiting' ? 'Cancel request' : 'Dismiss'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showGuide && <LobbyGuideModal onClose={() => setShowGuide(false)} />}
    </div>
  );
}
