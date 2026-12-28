import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Check,
  Download,
  Info,
  Link2,
  Loader2,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  CF_LIMITS,
  CF_SIGNAL_HOST,
  CF_TURN_ENABLED,
  CHAT_WALLPAPERS,
  getSignalingOption,
  ICE_CONFIG,
  LOCATION_INTERVALS,
  MATERIAL_PALETTES,
  RES_MAP,
  VIDEO_QUALITIES,
  type AspectRatio,
  type BrokerStatus,
  type CfConnectionState,
  type ChatWallpaper,
  type MaterialPalette,
  type PeerInfo,
  type Settings,
  type SignalingMode,
  type ToastItem,
  type TurnStatus,
} from '../types';
import { computePeerSas, computeRoomSas, type SasFingerprint } from '../crypto';
import { DEFAULT_CUSTOM_COLOR } from '../theme';
import { formatIntervalLabel } from '../utils';
import { CUSTOM_RING_GRADIENT, CustomColorControl } from './CustomColorControl';
import { Switch } from './Switch';

export function ModalShell({
  title,
  subtitle,
  maxWidthClass = 'max-w-[430px]',
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[900] grid place-items-center bg-black/45 backdrop-blur-[3px] p-4 animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidthClass} max-h-[88dvh] overflow-y-auto thin-scroll rounded-[28px] bg-[var(--m3-surface-card)] border border-[var(--m3-outline-variant)] p-6 text-[var(--m3-on-surface)] m3-elevated animate-pop-in`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold tracking-tight text-[var(--m3-on-surface)]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={1.85} />
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}

const ASPECTS: AspectRatio[] = ['16:10', '16:9', '4:3', '1:1'];

export function SettingsModal({
  settings,
  locConsented,
  onUpdate,
  onResetLocConsent,
  onWipeLocalSession,
  onOpenGuide,
  onClose,
}: {
  settings: Settings;
  locConsented: boolean;
  onUpdate: (patch: Partial<Settings>) => void;
  onResetLocConsent: () => void;
  onWipeLocalSession?: () => void;
  onOpenGuide?: () => void;
  onClose: () => void;
}) {
  const [confirmWipe, setConfirmWipe] = useState(false);
  const currentWallpaper: ChatWallpaper = settings.chatWallpaper || 'none';
  const currentPalette: MaterialPalette = settings.palette || 'indigo';
  const currentCustomColor = settings.customColor || DEFAULT_CUSTOM_COLOR;
  return (
    <ModalShell title="Settings" subtitle="Preferences are saved locally in this browser." onClose={onClose}>
      <div className="space-y-6">
        {/* Messaging */}
        <section className="space-y-3.5">
          <h3 className="text-xs font-medium text-[var(--m3-on-surface-variant)]">Messaging</h3>
          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-pv" className="text-sm text-[var(--m3-on-surface)] cursor-pointer">
              Preview voice note before sending
            </label>
            <Switch id="set-pv" checked={settings.pv} onChange={(pv) => onUpdate({ pv })} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-pa" className="text-sm text-[var(--m3-on-surface)] cursor-pointer">
              Preview attachments before sending
            </label>
            <Switch id="set-pa" checked={settings.pa} onChange={(pa) => onUpdate({ pa })} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <label htmlFor="set-history-share" className="min-w-0 text-sm text-[var(--m3-on-surface)]">
              Room history requests
            </label>
            <select
              id="set-history-share"
              value={settings.historyShareMode || 'ask'}
              onChange={(e) =>
                onUpdate({ historyShareMode: e.target.value as 'ask' | 'auto' | 'off' })
              }
              className="h-9 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3 text-xs font-medium text-[var(--m3-on-surface)] outline-none focus:border-[var(--m3-primary)] cursor-pointer"
            >
              <option value="ask" className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]">
                Ask me first
              </option>
              <option value="auto" className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]">
                Auto-share
              </option>
              <option value="off" className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]">
                Never share
              </option>
            </select>
          </div>
        </section>

        {/* Video stage */}
        <section className="space-y-4 pt-5 border-t border-[var(--m3-outline-variant)]/70">
          <h3 className="text-xs font-medium text-[var(--m3-on-surface-variant)]">Video stage</h3>

          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mb-2">
              <span className="text-sm text-[var(--m3-on-surface)]">Default quality</span>
              <span className="text-xs text-[var(--m3-on-surface-variant)] tabular-nums">
                {RES_MAP[settings.q].detail}
              </span>
            </div>
            <div className="grid grid-cols-2 min-[340px]:grid-cols-4 gap-1 rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)]/60 p-1">
              {VIDEO_QUALITIES.map((q) => {
                const active = settings.q === q;
                return (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onUpdate({ q })}
                    className={`min-h-[42px] px-1.5 py-1 rounded-xl flex flex-col items-center justify-center leading-tight cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold shadow-xs'
                        : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state'
                    }`}
                  >
                    <span className="text-xs tabular-nums">{RES_MAP[q].label}</span>
                    <span
                      className={`mt-0.5 text-[10px] tabular-nums ${
                        active ? 'opacity-80' : 'text-[var(--m3-on-surface-variant)]'
                      }`}
                    >
                      {RES_MAP[q].bitrateLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-auto" className="text-sm text-[var(--m3-on-surface)] cursor-pointer">
              Adaptive auto-grid
            </label>
            <Switch
              id="set-auto"
              checked={settings.autoGrid !== false}
              onChange={(autoGrid) => onUpdate({ autoGrid })}
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-sm mb-2">
              <label htmlFor="set-w" className="text-[var(--m3-on-surface)]">
                Custom tile width
              </label>
              <span className="font-mono text-xs tabular-nums text-[var(--m3-on-surface-variant)]">
                {settings.w} px
              </span>
            </div>
            <input
              id="set-w"
              type="range"
              min={140}
              max={440}
              value={settings.w}
              onChange={(e) => onUpdate({ w: Number(e.target.value), autoGrid: false })}
              className="w-full accent-[var(--m3-primary)] cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-ar" className="text-sm text-[var(--m3-on-surface)]">
              Custom aspect ratio
            </label>
            <select
              id="set-ar"
              value={settings.ar}
              onChange={(e) => onUpdate({ ar: e.target.value as AspectRatio, autoGrid: false })}
              className="h-9 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3 text-xs font-medium text-[var(--m3-on-surface)] outline-none focus:border-[var(--m3-primary)] cursor-pointer"
            >
              {ASPECTS.map((ar) => (
                <option key={ar} value={ar} className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]">
                  {ar}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-fit" className="text-sm text-[var(--m3-on-surface)] cursor-pointer">
              Fit whole video (contain)
            </label>
            <Switch
              id="set-fit"
              checked={settings.contain}
              onChange={(contain) => onUpdate({ contain })}
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-pip" className="text-sm text-[var(--m3-on-surface)] cursor-pointer">
              Floating mini video while browsing
            </label>
            <Switch
              id="set-pip"
              checked={settings.pip !== false}
              onChange={(pip) => onUpdate({ pip })}
            />
          </div>
        </section>

        {/* Live location */}
        <section className="space-y-3.5 pt-5 border-t border-[var(--m3-outline-variant)]/70">
          <h3 className="text-xs font-medium text-[var(--m3-on-surface-variant)]">Live location</h3>
          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-loc-int" className="text-sm text-[var(--m3-on-surface)]">
              Update interval
            </label>
            <select
              id="set-loc-int"
              value={settings.locInterval}
              onChange={(e) => onUpdate({ locInterval: Number(e.target.value) })}
              className="h-9 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3 text-xs font-medium tabular-nums text-[var(--m3-on-surface)] outline-none focus:border-[var(--m3-primary)] cursor-pointer"
            >
              {LOCATION_INTERVALS.map((opt) => (
                <option
                  key={opt.seconds}
                  value={opt.seconds}
                  className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]"
                >
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {locConsented && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-sm text-[var(--m3-on-surface)]">Location consent saved</span>
              <button
                type="button"
                onClick={onResetLocConsent}
                className="text-xs font-medium text-[var(--m3-primary)] hover:underline underline-offset-4 cursor-pointer"
              >
                Reset
              </button>
            </div>
          )}
        </section>

        {/* Appearance */}
        <section className="space-y-4 pt-5 border-t border-[var(--m3-outline-variant)]/70">
          <h3 className="text-xs font-medium text-[var(--m3-on-surface-variant)]">Appearance</h3>
          <div className="flex items-center justify-between gap-4">
            <label htmlFor="set-dark" className="text-sm text-[var(--m3-on-surface)] cursor-pointer">
              Dark mode
            </label>
            <Switch id="set-dark" checked={settings.dark} onChange={(dark) => onUpdate({ dark })} />
          </div>

          <div className="space-y-2.5">
            <span className="text-sm text-[var(--m3-on-surface)] block">Color palette</span>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {MATERIAL_PALETTES.map((p) => {
                const active = currentPalette === p.id;
                const shortName = p.label.split(' ').pop() || p.label;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    title={p.label}
                    onClick={() => onUpdate({ palette: p.id })}
                    className={`rounded-2xl border p-2 flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--m3-primary)] bg-[var(--m3-primary-container)]/50 text-[var(--m3-on-primary-container)]'
                        : 'border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: p.swatch }}
                      className={`h-6 w-6 rounded-full grid place-items-center transition-transform ${
                        active
                          ? 'ring-2 ring-[var(--m3-on-surface)] ring-offset-2 ring-offset-[var(--m3-surface-card)] scale-105'
                          : ''
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5 text-white" strokeWidth={2.8} />}
                    </span>
                    <span className="text-[11px] font-medium truncate max-w-full">{shortName}</span>
                  </button>
                );
              })}

              <button
                type="button"
                aria-pressed={currentPalette === 'custom'}
                title="Custom seed color"
                onClick={() => onUpdate({ palette: 'custom', customColor: currentCustomColor })}
                className={`rounded-2xl border p-2 flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                  currentPalette === 'custom'
                    ? 'border-[var(--m3-primary)] bg-[var(--m3-primary-container)]/50 text-[var(--m3-on-primary-container)]'
                    : 'border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state'
                }`}
              >
                <span
                  style={{
                    background:
                      currentPalette === 'custom' ? currentCustomColor : CUSTOM_RING_GRADIENT,
                  }}
                  className={`h-6 w-6 rounded-full grid place-items-center transition-transform ${
                    currentPalette === 'custom'
                      ? 'ring-2 ring-[var(--m3-on-surface)] ring-offset-2 ring-offset-[var(--m3-surface-card)] scale-105'
                      : ''
                  }`}
                >
                  {currentPalette === 'custom' ? (
                    <Check
                      className="h-3.5 w-3.5 text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.5)]"
                      strokeWidth={2.8}
                    />
                  ) : (
                    <span className="h-2.5 w-2.5 rounded-full bg-[var(--m3-surface-low)]" />
                  )}
                </span>
                <span className="text-[11px] font-medium truncate max-w-full">Custom</span>
              </button>
            </div>

            {currentPalette === 'custom' && (
              <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3 animate-fade-in">
                <CustomColorControl
                  value={currentCustomColor}
                  onChange={(hex) => onUpdate({ palette: 'custom', customColor: hex })}
                />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <span className="text-sm text-[var(--m3-on-surface)] block">Chat wallpaper</span>
            <div className="grid grid-cols-3 gap-2">
              {CHAT_WALLPAPERS.map((wp) => {
                const active = currentWallpaper === wp.id;
                const swatchClass = wp.id === 'none' ? '' : `chat-wallpaper-${wp.id}`;
                return (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() => onUpdate({ chatWallpaper: wp.id })}
                    className={`rounded-2xl border p-1.5 text-center transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--m3-primary)] bg-[var(--m3-primary-container)]/40 text-[var(--m3-on-primary-container)]'
                        : 'border-[var(--m3-outline-variant)] hover:border-[var(--m3-outline)] text-[var(--m3-on-surface)] m3-state'
                    }`}
                  >
                    <div
                      className={`h-8 w-full rounded-xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)]/60 ${swatchClass}`}
                      aria-hidden="true"
                    />
                    <span className="mt-1 block text-[11px] font-medium">{wp.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Privacy & local data */}
        {onWipeLocalSession && (
          <section className="space-y-3 pt-5 border-t border-[var(--m3-outline-variant)]/70">
            <h3 className="text-xs font-medium text-[var(--m3-on-surface-variant)]">Privacy &amp; local data</h3>
            <p className="text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
              Chats stay strictly in memory and clear when you leave or close the tab. Wipe local
              session data to also erase your saved name, preferences, location consent, and blocked
              list.
            </p>
            {!confirmWipe ? (
              <button
                type="button"
                onClick={() => setConfirmWipe(true)}
                className="h-9 px-3.5 rounded-xl border border-red-200 bg-red-50/70 text-red-700 hover:bg-red-100/80 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300 dark:hover:bg-red-950/50 text-xs font-medium transition-colors cursor-pointer"
              >
                Wipe local session
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmWipe(false);
                    onClose();
                    onWipeLocalSession();
                  }}
                  className="h-9 px-3.5 rounded-xl bg-red-600 text-white hover:bg-red-700 text-xs font-medium transition-colors cursor-pointer"
                >
                  Confirm wipe &amp; leave
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmWipe(false)}
                  className="h-9 px-3 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </section>
        )}

        <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
          {onOpenGuide ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGuide();
              }}
              className="h-10 px-3.5 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Info className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>Guide &amp; privacy</span>
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-xl m3-fab text-sm font-medium cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

interface IceSelfCheckResult {
  host: number;
  srflx: number;
  relay: number;
  durationMs: number;
  error?: string;
}

export function BrokersModal({
  signalingMode,
  cfState,
  turnStatus = 'idle',
  hasPassphrase,
  passphrase = '',
  myId = '',
  peers = [],
  brokers,
  linkedPeerCount,
  customRoom,
  copiedInvite,
  onCopyInvite,
  onOpenInviteQr,
  onOpenManualPair,
  onOpenGuide,
  onClose,
}: {
  signalingMode: SignalingMode;
  cfState: CfConnectionState;
  turnStatus?: TurnStatus;
  hasPassphrase: boolean;
  passphrase?: string;
  myId?: string;
  peers?: PeerInfo[];
  brokers: BrokerStatus[];
  linkedPeerCount: number;
  customRoom: string | null;
  copiedInvite: boolean;
  onCopyInvite: () => void;
  onOpenInviteQr?: () => void;
  onOpenManualPair?: () => void;
  onOpenGuide?: () => void;
  onClose: () => void;
}) {
  const option = getSignalingOption(signalingMode);
  const isManual = signalingMode === 'manual';
  const isEncrypted = signalingMode === 'cf' || signalingMode === 'mqtt-enc';
  const [roomSas, setRoomSas] = useState<SasFingerprint | null>(null);
  const [peerSasMap, setPeerSasMap] = useState<Record<string, SasFingerprint>>({});
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResult, setDiagResult] = useState<IceSelfCheckResult | null>(null);

  const runIceSelfCheck = useCallback(() => {
    if (diagRunning) return;
    if (typeof RTCPeerConnection === 'undefined') {
      setDiagResult({
        host: 0,
        srflx: 0,
        relay: 0,
        durationMs: 0,
        error: 'WebRTC is unavailable in this browser.',
      });
      return;
    }

    setDiagRunning(true);
    setDiagResult(null);
    const started = performance.now();
    let host = 0;
    let srflx = 0;
    let relay = 0;
    let finished = false;
    let pc: RTCPeerConnection | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finalize = (error?: string) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      try {
        pc?.close();
      } catch {
        // Ignore close errors
      }
      setDiagResult({
        host,
        srflx,
        relay,
        durationMs: Math.round(performance.now() - started),
        error,
      });
      setDiagRunning(false);
    };

    try {
      pc = new RTCPeerConnection({
        iceServers: ICE_CONFIG.iceServers,
        iceCandidatePoolSize: 0,
      });
      pc.createDataChannel('diag');
      pc.onicecandidate = (e) => {
        if (!e.candidate) {
          finalize();
          return;
        }
        const match = /\btyp\s+(host|srflx|relay)\b/i.exec(e.candidate.candidate || '');
        if (!match) return;
        const typ = match[1].toLowerCase();
        if (typ === 'host') host += 1;
        else if (typ === 'srflx') srflx += 1;
        else if (typ === 'relay') relay += 1;
      };
      pc.createOffer()
        .then((offer) => pc?.setLocalDescription(offer))
        .catch(() => finalize('Could not start local ICE gathering.'));
      timer = setTimeout(() => finalize(), 3200);
    } catch {
      finalize('Could not initialize WebRTC diagnostic.');
    }
  }, [diagRunning]);

  const connectedPeerKey = peers
    .filter((p) => p.connected)
    .map((p) => `${p.id}:${p.localFingerprint || ''}:${p.remoteFingerprint || ''}`)
    .sort()
    .join(',');

  useEffect(() => {
    let cancelled = false;
    const roomKey = customRoom || '';
    computeRoomSas(roomKey, passphrase)
      .then((sas) => {
        if (!cancelled) setRoomSas(sas);
      })
      .catch(() => {});

    if (!myId) {
      setPeerSasMap({});
      return () => {
        cancelled = true;
      };
    }

    const connected = peers.filter((p) => p.connected);
    Promise.all(
      connected.map(
        async (p) =>
          [
            p.id,
            await computePeerSas(
              roomKey,
              passphrase,
              myId,
              p.id,
              p.localFingerprint,
              p.remoteFingerprint,
            ),
          ] as const,
      ),
    )
      .then((entries) => {
        if (!cancelled) {
          const valid = entries.filter(
            (entry): entry is readonly [string, SasFingerprint] => entry[1] !== null,
          );
          setPeerSasMap(Object.fromEntries(valid));
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [customRoom, passphrase, myId, connectedPeerKey, peers]);

  const cfDotClass =
    cfState.status === 'connected'
      ? 'bg-emerald-500'
      : cfState.status === 'connecting' || cfState.status === 'reconnecting'
        ? 'bg-amber-500'
        : cfState.status === 'error'
          ? 'bg-red-500'
          : 'bg-zinc-400 dark:bg-zinc-600';

  const cfStatusText =
    cfState.status === 'connected'
      ? 'Connected'
      : cfState.status === 'reconnecting'
        ? 'Reconnecting…'
        : cfState.status === 'connecting'
          ? 'Connecting…'
          : cfState.status === 'error'
            ? 'Blocked or offline'
            : 'Idle';

  return (
    <ModalShell
      title="Connection"
      subtitle={
        CF_TURN_ENABLED && signalingMode === 'cf' && turnStatus === 'active'
          ? 'Signaling and STUN only help devices find each other. Chat, files, calls, and locations go direct P2P (TURN fallback active).'
          : 'Signaling and STUN only help devices find each other. Chat, files, calls, and locations go direct P2P (no TURN server).'
      }
      maxWidthClass="max-w-[460px]"
      onClose={onClose}
    >
      {/* Active method summary */}
      <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3.5 py-3 mb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
          <div className="text-xs font-semibold text-[var(--m3-on-surface)]">
            {option.title}
          </div>
          <span className="text-[11px] font-medium text-[var(--m3-on-surface-variant)] tabular-nums">
            #{option.rank} · {option.ratingLabel}
          </span>
        </div>
        <div className="mt-0.5 text-[11px] text-[var(--m3-on-surface-variant)]">
          {option.subtitle}
          {isEncrypted && (
            <> · {hasPassphrase ? 'Passphrase active' : 'Room-code key'}</>
          )}
        </div>
      </div>

      {/* Active room / manual pair row */}
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-[var(--m3-outline-variant)]/70">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[var(--m3-on-surface-variant)]">
            {isManual ? 'Pairing mode' : 'Active room'}
          </div>
          <div className="font-mono text-sm font-medium truncate text-[var(--m3-on-surface)] mt-0.5">
            {isManual ? 'Manual direct pairing' : customRoom ? customRoom : 'Shared default room'}
          </div>
        </div>
        {isManual ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenManualPair?.();
            }}
            className="h-9 px-3.5 rounded-xl m3-fab text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>Pair peer</span>
          </button>
        ) : (
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenInviteQr && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInviteQr();
                }}
                aria-label="Show invite QR code"
                title="Show QR code"
                className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state cursor-pointer"
              >
                <QrCode className="h-4 w-4" strokeWidth={1.9} />
              </button>
            )}
            <button
              type="button"
              onClick={onCopyInvite}
              className="h-9 px-3 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {copiedInvite ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Link2 className="h-3.5 w-3.5" />}
              <span>{copiedInvite ? 'Copied' : 'Copy link'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Mode-specific details */}
      <div className="divide-y divide-[var(--m3-outline-variant)]/70">
        {signalingMode === 'cf' && (
          <>
            <div className="py-3 flex items-center gap-3">
              <span className={`h-2 w-2 rounded-full shrink-0 ${cfDotClass}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-[var(--m3-on-surface)] truncate">
                  {option.title}
                </div>
                <div className="font-mono text-[11px] text-[var(--m3-on-surface-variant)] truncate">
                  {CF_SIGNAL_HOST}
                </div>
              </div>
              <div className="text-xs text-[var(--m3-on-surface-variant)] whitespace-nowrap">
                {cfStatusText}
              </div>
            </div>

            {CF_TURN_ENABLED && (
              <div className="py-3 flex items-center gap-3">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    turnStatus === 'active'
                      ? 'bg-emerald-500'
                      : turnStatus === 'loading'
                        ? 'bg-amber-500'
                        : 'bg-zinc-400 dark:bg-zinc-600'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-[var(--m3-on-surface)]">
                    TURN relay
                  </div>
                  <div className="text-[11px] text-[var(--m3-on-surface-variant)]">
                    Fallback for strict Wi-Fi &amp; mobile networks
                  </div>
                </div>
                <div className="text-xs text-[var(--m3-on-surface-variant)] whitespace-nowrap">
                  {turnStatus === 'active'
                    ? 'Active'
                    : turnStatus === 'loading'
                      ? 'Checking…'
                      : 'STUN only'}
                </div>
              </div>
            )}

            {cfState.error && (
              <div className="py-3">
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2.5 text-xs leading-relaxed text-amber-950 dark:text-amber-200 break-words">
                  {cfState.error}
                </div>
              </div>
            )}

            <div className="py-3 space-y-2">
              <div className="text-xs font-medium text-[var(--m3-on-surface)]">
                Cloudflare Free Tier limits
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                <div className="flex items-baseline justify-between gap-2 sm:block">
                  <dt className="text-[var(--m3-on-surface-variant)]">Daily requests</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)] tabular-nums">
                    {CF_LIMITS.requestsPerDay}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2 sm:block">
                  <dt className="text-[var(--m3-on-surface-variant)]">Daily compute</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)] tabular-nums">
                    {CF_LIMITS.durationPerDay}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2 sm:block">
                  <dt className="text-[var(--m3-on-surface-variant)]">Room capacity</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)] tabular-nums">
                    Max {CF_LIMITS.maxPeersPerRoom} peers / room
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2 sm:block">
                  <dt className="text-[var(--m3-on-surface-variant)]">Rate limit</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)] tabular-nums">
                    {CF_LIMITS.rateLimit}
                  </dd>
                </div>
              </dl>
              <p className="text-[11px] leading-relaxed text-[var(--m3-on-surface-variant)]">
                {CF_LIMITS.resetTime}. Calls, chat, files, and locations travel direct P2P and do
                not count toward this quota; idle sockets sleep automatically.
              </p>
            </div>
          </>
        )}

        {signalingMode === 'manual' && (
          <div className="py-3 text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
            Zero server contacted and no daily server limits. Once paired, voice, video, and screen
            sharing renegotiate automatically over the open direct channel.
          </div>
        )}

        {(signalingMode === 'mqtt-enc' || signalingMode === 'mqtt') && (
          <>
            {brokers.map((b) => (
              <div key={b.name} className="py-3 flex items-center gap-3">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    b.connected ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-[var(--m3-on-surface)]">{b.name}</div>
                  <div className="font-mono text-[11px] text-[var(--m3-on-surface-variant)] truncate">
                    {b.host}
                  </div>
                </div>
                <div className="text-xs text-[var(--m3-on-surface-variant)] tabular-nums whitespace-nowrap">
                  {b.connected ? 'Connected' : 'Offline'} · {b.peerCount}{' '}
                  {b.peerCount === 1 ? 'peer' : 'peers'}
                </div>
              </div>
            ))}
            <div className="py-2.5 text-[11px] leading-relaxed text-[var(--m3-on-surface-variant)]">
              {signalingMode === 'mqtt-enc'
                ? 'Room topics are hashed and handshakes are encrypted in your browser. No personal daily quota (public test broker fair-use).'
                : 'Legacy unencrypted signaling kept for older file copies. Avoid for private rooms or live location. No personal daily quota.'}
            </div>
          </>
        )}

        <div className="py-3 flex items-center gap-3">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${
              linkedPeerCount > 0 ? 'bg-emerald-500' : 'bg-zinc-400 dark:bg-zinc-600'
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-[var(--m3-on-surface)]">Direct P2P</div>
            <div className="text-[11px] text-[var(--m3-on-surface-variant)]">
              Chat, files, calls, and live map
            </div>
          </div>
          <div className="text-xs text-[var(--m3-on-surface-variant)] tabular-nums whitespace-nowrap">
            {linkedPeerCount} linked
          </div>
        </div>

        {/* Deterministic SAS Verification Fingerprint */}
        {roomSas && (
          <div className="py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--m3-on-surface)]">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
                <span>Safety fingerprint (SAS)</span>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-[var(--m3-on-surface)]">
                {roomSas.code}
              </span>
            </div>
            <div className="rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3 py-2 text-xs font-mono text-[var(--m3-on-surface)] break-words">
              {roomSas.words}
            </div>
            {peers.filter((p) => p.connected && peerSasMap[p.id]).length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] text-[var(--m3-on-surface-variant)]">
                  Pairwise safety number — compare out-of-band to verify no interception:
                </div>
                {peers
                  .filter((p) => p.connected && peerSasMap[p.id])
                  .map((p) => {
                    const sas = peerSasMap[p.id];
                    return (
                      <div
                        key={p.id}
                        className="flex items-start justify-between gap-2.5 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)]/60 px-2.5 py-2 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="font-medium text-[var(--m3-on-surface)] truncate max-w-full">
                              {p.name}
                            </span>
                            <span className="text-[10px] text-emerald-700 dark:text-emerald-400 shrink-0">
                              {sas.dtlsBound ? 'DTLS key verified' : 'Session ID'}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[var(--m3-on-surface-variant)] break-words">
                            {sas.words}
                          </div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-[var(--m3-on-surface)] shrink-0">
                          {sas.code}
                        </span>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}
        {/* ICE / NAT Network Diagnostic */}
        <div className="py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--m3-on-surface)]">
              <Activity className="h-3.5 w-3.5 shrink-0 text-[var(--m3-primary)]" strokeWidth={2} />
              <span>ICE / NAT diagnostic</span>
            </div>
            <button
              type="button"
              disabled={diagRunning}
              onClick={runIceSelfCheck}
              className="h-8 px-3 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state disabled:opacity-55 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {diagRunning && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>{diagRunning ? 'Checking…' : diagResult ? 'Run again' : 'Run network check'}</span>
            </button>
          </div>

          {diagResult && (
            <div className="rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3 py-2.5 space-y-1.5 text-[11px]">
              {diagResult.error ? (
                <p className="text-red-600 dark:text-red-400">{diagResult.error}</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[var(--m3-on-surface)] tabular-nums">
                    <span>
                      Host (LAN): <strong className="font-semibold">{diagResult.host}</strong>
                    </span>
                    <span aria-hidden="true" className="opacity-40">·</span>
                    <span>
                      STUN (srflx): <strong className="font-semibold">{diagResult.srflx}</strong>
                    </span>
                    {diagResult.relay > 0 && (
                      <>
                        <span aria-hidden="true" className="opacity-40">·</span>
                        <span>
                          Relay: <strong className="font-semibold">{diagResult.relay}</strong>
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="opacity-40">·</span>
                    <span className="text-[var(--m3-on-surface-variant)]">
                      {diagResult.durationMs} ms
                    </span>
                  </div>
                  <p className="text-[var(--m3-on-surface-variant)] leading-relaxed">
                    {diagResult.srflx > 0
                      ? 'STUN is reachable. Direct P2P works on most networks; if a peer still fails, one side may be on a strict NAT or VPN.'
                      : diagResult.host > 0
                        ? 'Local LAN candidates only (STUN returned nothing). Same Wi-Fi peers can connect, while remote peers may be blocked by a VPN, firewall, or UDP restriction.'
                        : 'No ICE candidates gathered. Check if a browser privacy flag, extension, or VPN is blocking WebRTC.'}
                  </p>
                </>
              )}
            </div>
          )}

          {peers.length > 0 && (
            <div className="space-y-1.5">
              {peers.map((p) => {
                const d = p.iceDiag;
                const stuck = !p.connected && (p.connectionState === 'failed' || p.connectionState === 'checking' || p.connectionState === 'disconnected');
                return (
                  <div
                    key={p.id}
                    className="rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)]/60 px-2.5 py-2 text-[11px] space-y-0.5"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium text-[var(--m3-on-surface)] truncate max-w-[65%]">
                        {p.name}
                      </span>
                      <span
                        className={`font-mono text-[10px] ${
                          p.connected
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : p.connectionState === 'failed'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-[var(--m3-on-surface-variant)]'
                        }`}
                      >
                        {p.connected ? 'connected' : p.connectionState}
                      </span>
                    </div>
                    {d && (
                      <div className="text-[10px] font-mono tabular-nums text-[var(--m3-on-surface-variant)]">
                        You: {d.localHost} host / {d.localSrflx} srflx
                        {d.localRelay > 0 ? ` / ${d.localRelay} relay` : ''} · Peer: {d.remoteHost}{' '}
                        host / {d.remoteSrflx} srflx
                        {d.remoteRelay > 0 ? ` / ${d.remoteRelay} relay` : ''}
                      </div>
                    )}
                    {stuck && d && (d.localSrflx === 0 || d.remoteSrflx === 0) && (
                      <div className="text-[10px] text-amber-700 dark:text-amber-400">
                        Missing STUN candidate on one side — try turning off a strict VPN/WARP or switching Wi-Fi/mobile data.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        {onOpenGuide ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenGuide();
            }}
            className="h-10 px-3.5 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Info className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>Guide &amp; privacy</span>
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onClose}
          className="h-10 px-5 rounded-xl m3-fab text-sm font-medium cursor-pointer"
        >
          Close
        </button>
      </div>
    </ModalShell>
  );
}

export function LocationConsentModal({
  intervalSec,
  onChangeInterval,
  onCancel,
  onConfirm,
}: {
  intervalSec: number;
  onChangeInterval: (seconds: number) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalShell title="Share live location?" onClose={onCancel}>
      <div className="space-y-3 text-sm leading-relaxed text-[var(--m3-on-surface-variant)]">
        <p>
          Your latitude, longitude, and accuracy will be sent directly over WebRTC peer-to-peer data
          channels to connected peers in this room every{' '}
          <span className="font-medium text-[var(--m3-on-surface)]">
            {formatIntervalLabel(intervalSec, 'long')}
          </span>{' '}
          while active.
        </p>
        <p>
          You only need to confirm this once. You can stop sharing or change the interval at any time;
          your location is never sent to signaling servers, brokers, or stored remotely.
        </p>
      </div>
      <div className="mt-4 pt-4 border-t border-[var(--m3-outline-variant)]/70 flex items-center justify-between gap-4">
        <label htmlFor="consent-loc-int" className="text-sm text-[var(--m3-on-surface)]">
          Update every
        </label>
        <select
          id="consent-loc-int"
          value={intervalSec}
          onChange={(e) => onChangeInterval(Number(e.target.value))}
          className="h-9 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3 text-xs font-medium tabular-nums text-[var(--m3-on-surface)] outline-none focus:border-[var(--m3-primary)] cursor-pointer"
        >
          {LOCATION_INTERVALS.map((opt) => (
            <option
              key={opt.seconds}
              value={opt.seconds}
              className="bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)]"
            >
              {opt.label}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-6 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-10 px-4 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-sm font-medium text-[var(--m3-on-surface)] m3-state cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="h-10 px-4 rounded-xl m3-fab text-sm font-medium cursor-pointer"
        >
          Consent &amp; share
        </button>
      </div>
    </ModalShell>
  );
}

export function LeaveModal({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalShell title="Leave this room?" onClose={onCancel}>
      <p className="text-sm leading-relaxed text-[var(--m3-on-surface-variant)]">
        Any active call, unsent messages, and live location sharing will stop immediately.
      </p>
      <div className="mt-6 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-10 px-4 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-sm font-medium text-[var(--m3-on-surface)] m3-state cursor-pointer"
        >
          Stay
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="h-10 px-4 rounded-xl bg-red-600 text-white hover:bg-red-500 text-sm font-medium transition-colors cursor-pointer"
        >
          Leave room
        </button>
      </div>
    </ModalShell>
  );
}

export function ImageLightbox({
  url,
  name,
  onClose,
}: {
  url: string;
  name: string;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[950] flex flex-col items-center justify-center bg-black/90 backdrop-blur-sm p-4 animate-fade-in cursor-zoom-out"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={name}
    >
      <div
        className="w-full max-w-5xl flex items-center justify-between gap-4 pb-3 text-white cursor-default"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="truncate text-sm font-medium">{name}</span>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href={url}
            download={name}
            className="h-9 px-3.5 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Save</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close image preview"
            className="grid h-9 w-9 place-items-center rounded-xl bg-white/12 hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <img
        src={url}
        alt={name}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82dvh] max-w-[94vw] rounded-2xl object-contain cursor-default shadow-2xl"
      />
    </div>
  );
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed top-[calc(1rem+env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-[1000] flex flex-col items-center gap-2 px-4 w-full max-w-sm"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onDismiss(t.id)}
          className="pointer-events-auto flex items-center gap-2.5 rounded-2xl bg-[var(--m3-on-surface)] text-[var(--m3-surface)] px-4 py-2.5 text-xs font-medium m3-elevated animate-pop-in cursor-pointer"
        >
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${
              t.tone === 'error'
                ? 'bg-red-400 dark:bg-red-600'
                : t.tone === 'success'
                  ? 'bg-emerald-400 dark:bg-emerald-600'
                  : 'bg-[var(--m3-primary)]'
            }`}
          />
          <span className="text-left">{t.message}</span>
        </button>
      ))}
    </div>
  );
}
