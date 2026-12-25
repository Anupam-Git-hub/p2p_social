import { useState } from 'react';
import {
  Ban,
  Check,
  Crown,
  Gamepad2,
  Hash,
  Link2,
  Lock,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  Moon,
  Phone,
  QrCode,
  Radio,
  Search,
  Settings2,
  Sun,
  UserCheck,
  UserX,
  Users,
  Video,
  X,
} from 'lucide-react';
import type {
  ActiveView,
  BrokerStatus,
  CfConnectionState,
  IncomingFileOffer,
  KnockIncomingRequest,
  PeerInfo,
  RoomVisibility,
  SignalingMode,
} from '../types';
import { getAvatarTone, getInitials } from '../utils';
import { BrandMark } from './BrandMark';

interface SidebarProps {
  myName: string;
  myId: string;
  customRoom: string | null;
  roomVisibility?: RoomVisibility;
  publicRoomTitle?: string;
  hostId?: string | null;
  isHost?: boolean;
  incomingKnocks?: KnockIncomingRequest[];
  blockedPeerIds?: string[];
  signalingMode: SignalingMode;
  cfState: CfConnectionState;
  activeView: ActiveView;
  lastChat: string;
  peers: PeerInfo[];
  dmIds: string[];
  unread: Record<string, number>;
  incomingOffers?: IncomingFileOffer[];
  brokers: BrokerStatus[];
  isInCall: boolean;
  mapActiveCount: number;
  hasActiveGame: boolean;
  gameAlert: boolean;
  dark: boolean;
  desktopOpen: boolean;
  mobileOpen: boolean;
  copiedInvite: boolean;
  getPeerName: (id: string) => string;
  onSelectView: (view: ActiveView) => void;
  onStartCall: (peerId: string, video: boolean) => void;
  onCopyInvite: () => void;
  onOpenManualPair: () => void;
  onToggleTheme: () => void;
  onOpenBrokers: () => void;
  onOpenSettings: () => void;
  onRequestLeave: () => void;
  onRemovePeer?: (peerId: string) => void;
  onApproveKnock?: (knockId: string) => void;
  onDeclineKnock?: (knockId: string) => void;
  onKickPeer?: (peerId: string) => void;
  onTransferHost?: (peerId: string) => void;
  onToggleBlockPeer?: (peerId: string) => void;
  onCloseMobile: () => void;
}

export function Sidebar({
  myName,
  myId,
  customRoom,
  roomVisibility = 'private',
  publicRoomTitle,
  hostId = null,
  isHost = false,
  incomingKnocks = [],
  blockedPeerIds = [],
  signalingMode,
  cfState,
  activeView,
  lastChat,
  peers,
  dmIds,
  unread,
  incomingOffers = [],
  brokers,
  isInCall,
  mapActiveCount,
  hasActiveGame,
  gameAlert,
  dark,
  desktopOpen,
  mobileOpen,
  copiedInvite,
  getPeerName,
  onSelectView,
  onStartCall,
  onCopyInvite,
  onOpenManualPair,
  onToggleTheme,
  onOpenBrokers,
  onOpenSettings,
  onRequestLeave,
  onRemovePeer,
  onApproveKnock,
  onDeclineKnock,
  onKickPeer,
  onTransferHost,
  onToggleBlockPeer,
  onCloseMobile,
}: SidebarProps) {
  const [peerQuery, setPeerQuery] = useState('');
  const blockedSet = new Set(blockedPeerIds);

  const totalUnread = Object.values(unread).reduce((sum, n) => sum + n, 0);
  const totalOffers = incomingOffers.length;
  const offersByThread = incomingOffers.reduce<Record<string, number>>((acc, o) => {
    acc[o.thread] = (acc[o.thread] || 0) + 1;
    return acc;
  }, {});
  const connectedBrokers = brokers.filter((b) => b.connected).length;
  const isManual = signalingMode === 'manual';
  const hasConnectedPeer = peers.some((p) => p.connected);
  const isChatActive = activeView !== 'call' && activeView !== 'map' && activeView !== 'game';

  const statusDotClass =
    signalingMode === 'cf'
      ? cfState.status === 'connected'
        ? 'bg-emerald-500'
        : cfState.status === 'connecting' || cfState.status === 'reconnecting'
          ? 'bg-amber-500'
          : cfState.status === 'error'
            ? 'bg-red-500'
            : 'bg-zinc-400 dark:bg-zinc-600'
      : signalingMode === 'manual'
        ? hasConnectedPeer
          ? 'bg-emerald-500'
          : 'bg-zinc-400 dark:bg-zinc-600'
        : connectedBrokers > 0
          ? 'bg-emerald-500'
          : 'bg-red-500';

  const mobileStatusLabel =
    signalingMode === 'cf'
      ? 'CF'
      : signalingMode === 'manual'
        ? 'Direct'
        : `${connectedBrokers}/${brokers.length}`;

  const desktopStatusTitle =
    signalingMode === 'cf'
      ? `Encrypted Cloud Signaling Server · ${
          cfState.status === 'connected'
            ? 'connected'
            : cfState.status === 'error'
              ? 'offline'
              : cfState.status === 'reconnecting'
                ? 'reconnecting'
                : 'connecting'
        }`
      : signalingMode === 'manual'
        ? `Manual Copy-Paste / QR · ${hasConnectedPeer ? 'linked' : 'ready'}`
        : signalingMode === 'mqtt-enc'
          ? `Encrypted public brokers · ${connectedBrokers}/${brokers.length}`
          : `Default public brokers · ${connectedBrokers}/${brokers.length}`;

  const filteredPeers = peerQuery.trim()
    ? peers.filter((p) => p.name.toLowerCase().includes(peerQuery.trim().toLowerCase()))
    : peers;

  const peerMap = new Map(peers.map((p) => [p.id, p]));

  const handleNav = (view: ActiveView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const renderPanelContent = (isMobile: boolean) => (
    <>
      {/* Room header */}
      <div className="h-14 px-4 flex items-center justify-between gap-2 border-b border-[var(--m3-outline-variant)] shrink-0">
        <div className="min-w-0 flex-1 flex items-center gap-2.5">
          {isMobile && <BrandMark size={24} />}
          <div className="min-w-0 flex-1">
            <div className="font-display text-sm font-semibold tracking-tight text-[var(--m3-on-surface)] truncate">
              {isManual
                ? 'Direct Pairing'
                : publicRoomTitle
                  ? publicRoomTitle
                  : customRoom
                    ? customRoom
                    : 'Shared Room'}
            </div>
            {!isManual && roomVisibility !== 'private' && (
              <div className="text-[11px] text-[var(--m3-on-surface-variant)] truncate">
                {roomVisibility === 'public-knock' ? 'Public · Knock to join' : 'Public · Open room'}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={
              isManual
                ? () => {
                    onCloseMobile();
                    onOpenManualPair();
                  }
                : onCopyInvite
            }
            title={isManual ? 'Pair peer (QR / code)' : 'Copy invite link'}
            aria-label={isManual ? 'Pair peer (QR / code)' : 'Copy invite link'}
            className="m3-state grid h-9 w-9 place-items-center rounded-xl text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
          >
            {isManual ? (
              <QrCode className="h-4 w-4" strokeWidth={1.75} />
            ) : copiedInvite ? (
              <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
            ) : (
              <Link2 className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
          {isMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="m3-state grid h-9 w-9 place-items-center rounded-xl text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable threads & peers */}
      <div className="flex-1 overflow-y-auto thin-scroll px-2.5 py-3.5 space-y-6">
        {/* Knock approval queue (Host only) */}
        {isHost && incomingKnocks.length > 0 && (
          <div>
            <div className="px-2.5 mb-1.5 flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--m3-primary)] inline-flex items-center gap-1.5">
                <UserCheck className="h-3.5 w-3.5" strokeWidth={1.85} />
                <span>Knock Requests</span>
              </span>
              <span className="font-mono text-xs tabular-nums text-[var(--m3-primary)]">
                {incomingKnocks.length}
              </span>
            </div>
            <div className="space-y-1.5">
              {incomingKnocks.map((k) => (
                <div
                  key={k.knockId}
                  className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-primary-container)]/65 px-2.5 py-2 space-y-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[var(--m3-on-surface)]">
                      {k.requesterName}
                    </div>
                    <div className="text-[11px] text-[var(--m3-on-surface-variant)]">
                      Knocking to join this room
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onDeclineKnock?.(k.knockId)}
                      className="m3-state h-7 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] text-[11px] font-medium cursor-pointer"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => onApproveKnock?.(k.knockId)}
                      className="m3-fab h-7 rounded-xl text-[11px] font-semibold cursor-pointer"
                    >
                      Approve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Conversations */}
        <div>
          <div className="px-2.5 mb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--m3-on-surface-variant)]">
              Conversations
            </span>
          </div>
          <nav className="space-y-0.5" aria-label="Conversations">
            <button
              type="button"
              onClick={() => handleNav('room')}
              className={`m3-state w-full h-10 px-3 rounded-2xl flex items-center gap-2.5 text-sm cursor-pointer ${
                activeView === 'room'
                  ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)] font-semibold'
                  : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
              }`}
            >
              <Hash
                className={`h-4 w-4 shrink-0 ${
                  activeView === 'room'
                    ? 'text-[var(--m3-primary)]'
                    : 'text-[var(--m3-on-surface-variant)]'
                }`}
                strokeWidth={1.85}
              />
              <span className="flex-1 truncate text-left">Shared Room</span>
              {offersByThread.room ? (
                <span
                  title={`${offersByThread.room} incoming file offer(s)`}
                  className="shrink-0 text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-400"
                >
                  {offersByThread.room} file{offersByThread.room > 1 ? 's' : ''}
                </span>
              ) : null}
              {unread.room ? (
                <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--m3-primary)]">
                  {unread.room}
                </span>
              ) : null}
            </button>

            {dmIds.map((id) => {
              const peer = peerMap.get(id);
              const label = peer?.name || getPeerName(id);
              const isSelected = activeView === id;
              const count = unread[id] || 0;
              const offerCount = offersByThread[id] || 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleNav(id)}
                  className={`m3-state w-full h-10 px-3 rounded-2xl flex items-center gap-2.5 text-sm cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)] font-semibold'
                      : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                  }`}
                >
                  <div className="relative grid h-4 w-4 shrink-0 place-items-center">
                    <Lock
                      className={`h-3.5 w-3.5 ${
                        isSelected ? 'text-[var(--m3-primary)]' : 'text-[var(--m3-on-surface-variant)]'
                      }`}
                      strokeWidth={1.8}
                    />
                    {peer?.connected && (
                      <span
                        className="absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full bg-emerald-500 ring-2 ring-[var(--m3-surface-card)]"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <span className="flex-1 truncate text-left">{label}</span>
                  {offerCount > 0 && (
                    <span
                      title={`${offerCount} incoming file offer(s)`}
                      className="shrink-0 text-xs font-semibold tabular-nums text-amber-600 dark:text-amber-400"
                    >
                      {offerCount}F
                    </span>
                  )}
                  {count > 0 && (
                    <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--m3-primary)]">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* People */}
        <div>
          <div className="px-2.5 mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--m3-on-surface-variant)]">
              People
            </span>
            <span className="font-mono text-xs tabular-nums text-[var(--m3-on-surface-variant)]">
              {peers.length}
            </span>
          </div>

          {peers.length >= 6 && (
            <div className="relative mb-2 px-0.5">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--m3-on-surface-variant)]"
                strokeWidth={1.75}
              />
              <input
                type="text"
                value={peerQuery}
                onChange={(e) => setPeerQuery(e.target.value)}
                placeholder="Filter people…"
                className="h-9 w-full rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] pl-8 pr-3 text-xs text-[var(--m3-on-surface)] placeholder:text-[var(--m3-on-surface-variant)]/75 outline-none focus:border-[var(--m3-primary)]"
              />
            </div>
          )}

          {peers.length === 0 ? (
            <div className="px-2.5 py-3">
              <p className="text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
                {isManual
                  ? 'No peers paired yet. Scan or exchange an invite code to connect directly.'
                  : 'Waiting for others in this room. Share the link to connect directly.'}
              </p>
              <button
                type="button"
                onClick={
                  isManual
                    ? () => {
                        onCloseMobile();
                        onOpenManualPair();
                      }
                    : onCopyInvite
                }
                className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--m3-primary)] hover:underline underline-offset-4 cursor-pointer transition-colors"
              >
                {isManual ? (
                  <QrCode className="h-3.5 w-3.5" />
                ) : copiedInvite ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                <span>
                  {isManual
                    ? 'Pair peer (QR / code)'
                    : copiedInvite
                      ? 'Invite link copied'
                      : 'Copy invite link'}
                </span>
              </button>
            </div>
          ) : filteredPeers.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-[var(--m3-on-surface-variant)]">
              No matching peers.
            </p>
          ) : (
            <div className="space-y-0.5">
              {filteredPeers.map((peer) => {
                const peerIsHost = Boolean(hostId && peer.id === hostId);
                const isBlocked = blockedSet.has(peer.id);
                const statusLine = [
                  peerIsHost ? 'Host' : null,
                  isBlocked
                    ? 'Blocked'
                    : peer.connected
                      ? peer.rtt !== null
                        ? `Direct · ${peer.rtt} ms`
                        : 'Direct'
                      : 'Connecting…',
                ]
                  .filter(Boolean)
                  .join(' · ');

                const hasModerationActions = Boolean(
                  onToggleBlockPeer || (isHost && (onTransferHost || onKickPeer)) || (!peer.connected && onRemovePeer),
                );

                return (
                  <div
                    key={peer.id}
                    className="group m3-state rounded-2xl px-2.5 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => handleNav(peer.id)}
                      className="flex w-full min-w-0 items-center gap-2.5 text-left cursor-pointer"
                    >
                      <div
                        className={`relative grid h-8 w-8 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold ${getAvatarTone(peer.id)}`}
                      >
                        {getInitials(peer.name)}
                        <span
                          className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--m3-surface-card)] ${
                            isBlocked
                              ? 'bg-red-500'
                              : peer.connected
                                ? 'bg-emerald-500'
                                : 'bg-zinc-400 dark:bg-zinc-600'
                          }`}
                          title={isBlocked ? 'Blocked' : peer.connected ? 'Connected' : 'Connecting'}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-[var(--m3-on-surface)] leading-tight">
                          {peer.name}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[var(--m3-on-surface-variant)] tabular-nums">
                          {statusLine}
                        </div>
                      </div>
                    </button>

                    <div className="mt-1.5 pl-[42px] flex flex-wrap items-center gap-0.5 opacity-95 lg:opacity-75 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => handleNav(peer.id)}
                        title={`Message ${peer.name}`}
                        aria-label={`Message ${peer.name}`}
                        className="m3-state grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.85} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onStartCall(peer.id, false);
                          onCloseMobile();
                        }}
                        title={`Voice call ${peer.name}`}
                        aria-label={`Voice call ${peer.name}`}
                        disabled={!peer.connected || isBlocked}
                        className="m3-state grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                      >
                        <Phone className="h-3.5 w-3.5" strokeWidth={1.85} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onStartCall(peer.id, true);
                          onCloseMobile();
                        }}
                        title={`Video call ${peer.name}`}
                        aria-label={`Video call ${peer.name}`}
                        disabled={!peer.connected || isBlocked}
                        className="m3-state grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                      >
                        <Video className="h-3.5 w-3.5" strokeWidth={1.85} />
                      </button>
                      {hasModerationActions && (
                        <span
                          className="mx-0.5 h-3.5 w-px bg-[var(--m3-outline-variant)] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      {onToggleBlockPeer && (
                        <button
                          type="button"
                          onClick={() => onToggleBlockPeer(peer.id)}
                          title={isBlocked ? `Unblock ${peer.name}` : `Block ${peer.name}`}
                          aria-label={isBlocked ? `Unblock ${peer.name}` : `Block ${peer.name}`}
                          className={`grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg transition-colors cursor-pointer ${
                            isBlocked
                              ? 'text-red-600 bg-red-50 hover:bg-red-100 dark:text-red-400 dark:bg-red-950/40 dark:hover:bg-red-950/60'
                              : 'text-[var(--m3-on-surface-variant)] hover:bg-[var(--m3-surface-container)] hover:text-[var(--m3-on-surface)]'
                          }`}
                        >
                          <Ban className="h-3.5 w-3.5" strokeWidth={1.85} />
                        </button>
                      )}
                      {isHost && onTransferHost && (
                        <button
                          type="button"
                          onClick={() => onTransferHost(peer.id)}
                          title={`Make ${peer.name} host`}
                          aria-label={`Make ${peer.name} host`}
                          className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:bg-amber-50 hover:text-amber-700 dark:hover:bg-amber-950/40 dark:hover:text-amber-400 transition-colors cursor-pointer"
                        >
                          <Crown className="h-3.5 w-3.5" strokeWidth={1.85} />
                        </button>
                      )}
                      {isHost && onKickPeer && (
                        <button
                          type="button"
                          onClick={() => onKickPeer(peer.id)}
                          title={`Kick ${peer.name}`}
                          aria-label={`Kick ${peer.name}`}
                          className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <UserX className="h-3.5 w-3.5" strokeWidth={1.85} />
                        </button>
                      )}
                      {!peer.connected && onRemovePeer && (
                        <button
                          type="button"
                          onClick={() => onRemovePeer(peer.id)}
                          title={`Dismiss ${peer.name}`}
                          aria-label={`Dismiss ${peer.name}`}
                          className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-[var(--m3-on-surface-variant)] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={1.9} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Mobile utility controls */}
      {isMobile && (
        <div className="px-2.5 py-2 border-t border-[var(--m3-outline-variant)] grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={() => {
              onOpenBrokers();
              onCloseMobile();
            }}
            aria-label={desktopStatusTitle}
            className="m3-state h-10 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--m3-on-surface)] cursor-pointer tabular-nums"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
            <span>{mobileStatusLabel}</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="m3-state h-10 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--m3-on-surface)] cursor-pointer"
          >
            {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{dark ? 'Light' : 'Dark'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              onCloseMobile();
            }}
            className="m3-state h-10 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--m3-on-surface)] cursor-pointer"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Settings</span>
          </button>
        </div>
      )}

      {/* Self footer */}
      <div className="px-3 py-2.5 border-t border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)]/60 flex items-center gap-2.5 shrink-0">
        <div
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold ${getAvatarTone(myId)}`}
        >
          {getInitials(myName)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-[var(--m3-on-surface)] leading-tight">
            {myName}
          </div>
          <div className="text-[11px] text-[var(--m3-on-surface-variant)]">
            {isHost ? 'You · Host' : 'You'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onRequestLeave();
          }}
          title="Leave room"
          aria-label="Leave room"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[var(--m3-on-surface-variant)] hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
        >
          <LogOut className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>
    </>
  );

  return (
    <>
      {/* Desktop slim space rail */}
      <nav
        aria-label="Primary workspaces"
        className="hidden lg:flex w-[72px] shrink-0 flex-col items-center justify-between py-3.5 bg-[var(--m3-surface-low)] border-r border-[var(--m3-outline-variant)]"
      >
        <div className="flex flex-col items-center gap-2.5">
          <div className="mb-1.5">
            <BrandMark size={34} />
          </div>

          <button
            type="button"
            onClick={() => onSelectView(lastChat || 'room')}
            title={
              totalOffers > 0
                ? `Messages (${totalOffers} pending file offer${totalOffers > 1 ? 's' : ''})`
                : 'Messages'
            }
            aria-label="Messages"
            aria-current={isChatActive ? 'page' : undefined}
            className={`m3-state relative grid h-11 w-14 place-items-center rounded-2xl cursor-pointer ${
              isChatActive
                ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]'
                : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
            }`}
          >
            <MessageSquare className="h-[19px] w-[19px]" strokeWidth={isChatActive ? 2.1 : 1.8} />
            {(totalUnread > 0 && !isChatActive) ? (
              <span className="absolute right-1.5 top-1 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-[var(--m3-primary)] text-[10px] font-semibold tabular-nums text-[var(--m3-on-primary)] ring-2 ring-[var(--m3-surface-low)]">
                {totalUnread > 9 ? '9+' : totalUnread}
              </span>
            ) : totalOffers > 0 && !isChatActive ? (
              <span className="absolute right-1.5 top-1 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-amber-600 text-[10px] font-semibold tabular-nums text-white ring-2 ring-[var(--m3-surface-low)]">
                {totalOffers > 9 ? '9+' : totalOffers}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => onSelectView('call')}
            title="Call studio"
            aria-label="Call studio"
            aria-current={activeView === 'call' ? 'page' : undefined}
            className={`m3-state relative grid h-11 w-14 place-items-center rounded-2xl cursor-pointer ${
              activeView === 'call'
                ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]'
                : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
            }`}
          >
            <Video className="h-[19px] w-[19px]" strokeWidth={activeView === 'call' ? 2.1 : 1.8} />
            {isInCall && (
              <span
                className="absolute right-2.5 top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-[var(--m3-surface-low)]"
                aria-label="Call active"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectView('map')}
            title="Live map"
            aria-label="Live map"
            aria-current={activeView === 'map' ? 'page' : undefined}
            className={`m3-state relative grid h-11 w-14 place-items-center rounded-2xl cursor-pointer ${
              activeView === 'map'
                ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]'
                : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
            }`}
          >
            <MapIcon className="h-[19px] w-[19px]" strokeWidth={activeView === 'map' ? 2.1 : 1.8} />
            {mapActiveCount > 0 && activeView !== 'map' && (
              <span className="absolute right-1.5 top-1 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-emerald-600 text-[10px] font-semibold tabular-nums text-white ring-2 ring-[var(--m3-surface-low)]">
                {mapActiveCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectView('game')}
            title="Tic-Tac-Toe"
            aria-label="Tic-Tac-Toe"
            aria-current={activeView === 'game' ? 'page' : undefined}
            className={`m3-state relative grid h-11 w-14 place-items-center rounded-2xl cursor-pointer ${
              activeView === 'game'
                ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]'
                : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
            }`}
          >
            <Gamepad2 className="h-[19px] w-[19px]" strokeWidth={activeView === 'game' ? 2.1 : 1.8} />
            {activeView !== 'game' && (gameAlert || hasActiveGame) && (
              <span
                className={`absolute right-2.5 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-[var(--m3-surface-low)] ${
                  gameAlert ? 'bg-[var(--m3-primary)]' : 'bg-emerald-500'
                }`}
                aria-label={gameAlert ? 'Game turn or invite waiting' : 'Game active'}
              />
            )}
          </button>
        </div>

        <div className="flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenBrokers}
            title={desktopStatusTitle}
            aria-label={desktopStatusTitle}
            className="m3-state relative grid h-10 w-10 place-items-center rounded-2xl text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
          >
            <Radio className="h-[18px] w-[18px]" strokeWidth={1.75} />
            <span
              className={`absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-[var(--m3-surface-low)] ${statusDotClass}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            title={dark ? 'Light mode' : 'Dark mode'}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="m3-state grid h-10 w-10 place-items-center rounded-2xl text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
          >
            {dark ? <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} /> : <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="m3-state grid h-10 w-10 place-items-center rounded-2xl text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] cursor-pointer"
          >
            <Settings2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>
        </div>
      </nav>

      {/* Desktop collapsible sidebar */}
      {desktopOpen && (
        <aside className="hidden lg:flex w-[272px] shrink-0 flex-col bg-[var(--m3-surface-card)] border-r border-[var(--m3-outline-variant)] min-h-0">
          {renderPanelContent(false)}
        </aside>
      )}

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-[600] bg-black/45 backdrop-blur-[2px] animate-fade-in"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        aria-label="Room navigation"
        className={`lg:hidden fixed inset-y-0 left-0 z-[610] w-[min(86vw,320px)] flex flex-col bg-[var(--m3-surface-card)] border-r border-[var(--m3-outline-variant)] pt-safe pb-safe transition-transform duration-250 ease-[cubic-bezier(0.2,0,0,1)] ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full pointer-events-none'
        }`}
      >
        {renderPanelContent(true)}
      </aside>
    </>
  );
}

interface MobileBottomNavProps {
  activeView: ActiveView;
  lastChat: string;
  totalUnread: number;
  pendingOfferCount?: number;
  isInCall: boolean;
  mapActiveCount: number;
  hasActiveGame: boolean;
  gameAlert: boolean;
  peerCount: number;
  onSelectView: (view: ActiveView) => void;
  onOpenPeople: () => void;
}

export function MobileBottomNav({
  activeView,
  lastChat,
  totalUnread,
  pendingOfferCount = 0,
  isInCall,
  mapActiveCount,
  hasActiveGame,
  gameAlert,
  peerCount,
  onSelectView,
  onOpenPeople,
}: MobileBottomNavProps) {
  const isChat = activeView !== 'call' && activeView !== 'map' && activeView !== 'game';

  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden shrink-0 bg-[var(--m3-surface-card)]/95 backdrop-blur-md border-t border-[var(--m3-outline-variant)] pb-safe"
    >
      <div className="grid grid-cols-5 h-16">
        <button
          type="button"
          onClick={() => onSelectView(lastChat || 'room')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
            isChat ? 'text-[var(--m3-on-surface)] font-semibold' : 'text-[var(--m3-on-surface-variant)]'
          }`}
        >
          <span
            className={`relative grid h-8 w-14 place-items-center rounded-full transition-colors ${
              isChat ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]' : ''
            }`}
          >
            <MessageSquare className="h-[18px] w-[18px]" strokeWidth={isChat ? 2.1 : 1.75} />
            {totalUnread > 0 && !isChat ? (
              <span className="absolute right-2 -top-0.5 min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-[var(--m3-primary)] text-[9px] font-semibold tabular-nums text-[var(--m3-on-primary)]">
                {totalUnread > 9 ? '9+' : totalUnread}
              </span>
            ) : pendingOfferCount > 0 && !isChat ? (
              <span className="absolute right-2 -top-0.5 min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-amber-600 text-[9px] font-semibold tabular-nums text-white">
                {pendingOfferCount > 9 ? '9+' : pendingOfferCount}
              </span>
            ) : null}
          </span>
          <span>Chat</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView('call')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
            activeView === 'call' ? 'text-[var(--m3-on-surface)] font-semibold' : 'text-[var(--m3-on-surface-variant)]'
          }`}
        >
          <span
            className={`relative grid h-8 w-14 place-items-center rounded-full transition-colors ${
              activeView === 'call' ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]' : ''
            }`}
          >
            <Video className="h-[18px] w-[18px]" strokeWidth={activeView === 'call' ? 2.1 : 1.75} />
            {isInCall && (
              <span className="absolute right-3 top-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-[var(--m3-surface-card)]" />
            )}
          </span>
          <span>Call</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView('map')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
            activeView === 'map' ? 'text-[var(--m3-on-surface)] font-semibold' : 'text-[var(--m3-on-surface-variant)]'
          }`}
        >
          <span
            className={`relative grid h-8 w-14 place-items-center rounded-full transition-colors ${
              activeView === 'map' ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]' : ''
            }`}
          >
            <MapIcon className="h-[18px] w-[18px]" strokeWidth={activeView === 'map' ? 2.1 : 1.75} />
            {mapActiveCount > 0 && activeView !== 'map' && (
              <span className="absolute right-2 -top-0.5 min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-emerald-600 text-[9px] font-semibold tabular-nums text-white">
                {mapActiveCount}
              </span>
            )}
          </span>
          <span>Map</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView('game')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
            activeView === 'game' ? 'text-[var(--m3-on-surface)] font-semibold' : 'text-[var(--m3-on-surface-variant)]'
          }`}
        >
          <span
            className={`relative grid h-8 w-14 place-items-center rounded-full transition-colors ${
              activeView === 'game' ? 'bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)]' : ''
            }`}
          >
            <Gamepad2 className="h-[18px] w-[18px]" strokeWidth={activeView === 'game' ? 2.1 : 1.75} />
            {activeView !== 'game' && (gameAlert || hasActiveGame) && (
              <span
                className={`absolute right-3 top-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--m3-surface-card)] ${
                  gameAlert ? 'bg-[var(--m3-primary)]' : 'bg-emerald-500'
                }`}
              />
            )}
          </span>
          <span>Game</span>
        </button>

        <button
          type="button"
          onClick={onOpenPeople}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--m3-on-surface-variant)] cursor-pointer transition-colors"
        >
          <span className="relative grid h-8 w-14 place-items-center rounded-full">
            <Users className="h-[18px] w-[18px]" strokeWidth={1.75} />
            {peerCount > 0 && (
              <span className="absolute right-2.5 top-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--m3-primary)]">
                {peerCount}
              </span>
            )}
          </span>
          <span>People</span>
        </button>
      </div>
    </nav>
  );
}
