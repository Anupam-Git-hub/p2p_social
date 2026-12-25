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
      <div className="h-14 px-4 flex items-center justify-between gap-2 border-b border-zinc-200/80 dark:border-zinc-800/80 shrink-0">
        <div className="min-w-0 flex-1 flex items-center gap-2.5">
          {isMobile && <BrandMark size={24} />}
          <div className="min-w-0 flex-1">
            <div className="font-display text-sm font-semibold tracking-tight text-zinc-950 dark:text-[#F4F5F7] truncate">
              {isManual
                ? 'Direct Pairing'
                : publicRoomTitle
                  ? publicRoomTitle
                  : customRoom
                    ? customRoom
                    : 'Shared Room'}
            </div>
            {!isManual && roomVisibility !== 'private' && (
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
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
            className="grid h-9 w-9 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 transition-colors cursor-pointer"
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
              className="grid h-9 w-9 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 transition-colors cursor-pointer"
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
              <span className="text-xs font-medium text-amber-700 dark:text-amber-400 inline-flex items-center gap-1.5">
                <UserCheck className="h-3.5 w-3.5" strokeWidth={1.85} />
                <span>Knock Requests</span>
              </span>
              <span className="font-mono text-xs tabular-nums text-amber-700 dark:text-amber-400">
                {incomingKnocks.length}
              </span>
            </div>
            <div className="space-y-1.5">
              {incomingKnocks.map((k) => (
                <div
                  key={k.knockId}
                  className="rounded-xl border border-amber-300/70 bg-amber-50/60 dark:border-amber-500/30 dark:bg-amber-950/20 px-2.5 py-2 space-y-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                      {k.requesterName}
                    </div>
                    <div className="text-[11px] text-zinc-600 dark:text-zinc-400">
                      Knocking to join this room
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onDeclineKnock?.(k.knockId)}
                      className="h-7 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-[#14161B] dark:text-zinc-300 dark:hover:bg-zinc-800 text-[11px] font-medium cursor-pointer transition-colors"
                    >
                      Decline
                    </button>
                    <button
                      type="button"
                      onClick={() => onApproveKnock?.(k.knockId)}
                      className="h-7 rounded-lg bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-[11px] font-medium cursor-pointer transition-colors"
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
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Conversations
            </span>
          </div>
          <nav className="space-y-0.5" aria-label="Conversations">
            <button
              type="button"
              onClick={() => handleNav('room')}
              className={`w-full h-10 px-2.5 rounded-xl flex items-center gap-2.5 text-sm transition-colors cursor-pointer ${
                activeView === 'room'
                  ? 'bg-zinc-100 text-zinc-950 font-medium dark:bg-[#1A1C22] dark:text-[#F4F5F7]'
                  : 'text-zinc-700 hover:bg-zinc-100/70 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-[#16181D] dark:hover:text-zinc-100'
              }`}
            >
              <Hash className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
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
                <span className="shrink-0 text-xs font-semibold tabular-nums text-blue-600 dark:text-blue-400">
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
                  className={`w-full h-10 px-2.5 rounded-xl flex items-center gap-2.5 text-sm transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-zinc-100 text-zinc-950 font-medium dark:bg-[#1A1C22] dark:text-[#F4F5F7]'
                      : 'text-zinc-700 hover:bg-zinc-100/70 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-[#16181D] dark:hover:text-zinc-100'
                  }`}
                >
                  <div className="relative grid h-4 w-4 shrink-0 place-items-center">
                    <Lock className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" strokeWidth={1.75} />
                    {peer?.connected && (
                      <span
                        className="absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#111216]"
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
                    <span className="shrink-0 text-xs font-semibold tabular-nums text-blue-600 dark:text-blue-400">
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
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              People
            </span>
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {peers.length}
            </span>
          </div>

          {peers.length >= 6 && (
            <div className="relative mb-2 px-0.5">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400"
                strokeWidth={1.75}
              />
              <input
                type="text"
                value={peerQuery}
                onChange={(e) => setPeerQuery(e.target.value)}
                placeholder="Filter people…"
                className="h-9 w-full rounded-lg border border-zinc-200 bg-[#F6F7F8] pl-8 pr-3 text-xs text-zinc-950 placeholder:text-zinc-500 outline-none focus:border-zinc-400 dark:border-zinc-800 dark:bg-[#181A20] dark:text-zinc-100 dark:placeholder:text-zinc-400 dark:focus:border-zinc-600"
              />
            </div>
          )}

          {peers.length === 0 ? (
            <div className="px-2.5 py-3">
              <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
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
                className="mt-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-zinc-900 hover:text-zinc-600 dark:text-zinc-200 dark:hover:text-white underline underline-offset-4 decoration-zinc-300 dark:decoration-zinc-700 cursor-pointer transition-colors"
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
            <p className="px-2.5 py-2 text-xs text-zinc-500 dark:text-zinc-400">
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
                    className="group rounded-xl px-2 py-2 hover:bg-zinc-100/75 dark:hover:bg-[#16181D] transition-colors"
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
                          className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#111216] ${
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
                        <div className="truncate text-[13px] font-medium text-zinc-950 dark:text-zinc-100 leading-tight">
                          {peer.name}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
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
                        className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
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
                        className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-950 disabled:opacity-40 disabled:pointer-events-none dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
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
                        className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-zinc-600 hover:bg-zinc-200/80 hover:text-zinc-950 disabled:opacity-40 disabled:pointer-events-none dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                      >
                        <Video className="h-3.5 w-3.5" strokeWidth={1.85} />
                      </button>
                      {hasModerationActions && (
                        <span
                          className="mx-0.5 h-3.5 w-px bg-zinc-200 dark:bg-zinc-800 shrink-0"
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
                              : 'text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100'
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
                          className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-zinc-500 hover:bg-amber-50 hover:text-amber-700 dark:text-zinc-400 dark:hover:bg-amber-950/40 dark:hover:text-amber-400 transition-colors cursor-pointer"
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
                          className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-zinc-500 hover:bg-red-50 hover:text-red-600 dark:text-zinc-400 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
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
                          className="grid h-8 w-8 lg:h-7 lg:w-7 place-items-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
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
        <div className="px-2.5 py-2 border-t border-zinc-200/80 dark:border-zinc-800/80 grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={() => {
              onOpenBrokers();
              onCloseMobile();
            }}
            aria-label={desktopStatusTitle}
            className="h-10 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-[#1A1C22] cursor-pointer tabular-nums"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
            <span>{mobileStatusLabel}</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            className="h-10 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-[#1A1C22] cursor-pointer"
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
            className="h-10 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-[#1A1C22] cursor-pointer"
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Settings</span>
          </button>
        </div>
      )}

      {/* Self footer */}
      <div className="px-3 py-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80 flex items-center gap-2.5 shrink-0">
        <div
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full font-display text-[11px] font-semibold ${getAvatarTone(myId)}`}
        >
          {getInitials(myName)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-zinc-950 dark:text-zinc-100 leading-tight">
            {myName}
          </div>
          <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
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
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-zinc-500 hover:bg-red-50 hover:text-red-600 dark:text-zinc-400 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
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
        className="hidden lg:flex w-16 shrink-0 flex-col items-center justify-between py-3.5 bg-[#F6F7F8] dark:bg-[#090A0C] border-r border-zinc-200 dark:border-zinc-800/90"
      >
        <div className="flex flex-col items-center gap-3">
          <div className="mb-1">
            <BrandMark size={32} />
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
            className={`relative grid h-11 w-11 place-items-center rounded-xl transition-colors cursor-pointer ${
              isChatActive
                ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100'
            }`}
          >
            <MessageSquare className="h-[19px] w-[19px]" strokeWidth={1.8} />
            {(totalUnread > 0 && !isChatActive) ? (
              <span className="absolute -right-0.5 -top-0.5 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-blue-600 text-[10px] font-semibold tabular-nums text-white ring-2 ring-[#F6F7F8] dark:ring-[#090A0C]">
                {totalUnread > 9 ? '9+' : totalUnread}
              </span>
            ) : totalOffers > 0 && !isChatActive ? (
              <span className="absolute -right-0.5 -top-0.5 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-amber-600 text-[10px] font-semibold tabular-nums text-white ring-2 ring-[#F6F7F8] dark:ring-[#090A0C]">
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
            className={`relative grid h-11 w-11 place-items-center rounded-xl transition-colors cursor-pointer ${
              activeView === 'call'
                ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100'
            }`}
          >
            <Video className="h-[19px] w-[19px]" strokeWidth={1.8} />
            {isInCall && (
              <span
                className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-[#F6F7F8] dark:ring-[#090A0C]"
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
            className={`relative grid h-11 w-11 place-items-center rounded-xl transition-colors cursor-pointer ${
              activeView === 'map'
                ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100'
            }`}
          >
            <MapIcon className="h-[19px] w-[19px]" strokeWidth={1.8} />
            {mapActiveCount > 0 && activeView !== 'map' && (
              <span className="absolute -right-0.5 -top-0.5 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-emerald-600 text-[10px] font-semibold tabular-nums text-white ring-2 ring-[#F6F7F8] dark:ring-[#090A0C]">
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
            className={`relative grid h-11 w-11 place-items-center rounded-xl transition-colors cursor-pointer ${
              activeView === 'game'
                ? 'bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                : 'text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100'
            }`}
          >
            <Gamepad2 className="h-[19px] w-[19px]" strokeWidth={1.8} />
            {activeView !== 'game' && (gameAlert || hasActiveGame) && (
              <span
                className={`absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#F6F7F8] dark:ring-[#090A0C] ${
                  gameAlert ? 'bg-blue-600' : 'bg-emerald-500'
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
            className="relative grid h-10 w-10 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <Radio className="h-[18px] w-[18px]" strokeWidth={1.75} />
            <span
              className={`absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-[#F6F7F8] dark:ring-[#090A0C] ${statusDotClass}`}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            title={dark ? 'Light mode' : 'Dark mode'}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="grid h-10 w-10 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          >
            {dark ? <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} /> : <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className="grid h-10 w-10 place-items-center rounded-xl text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <Settings2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
          </button>
        </div>
      </nav>

      {/* Desktop collapsible sidebar */}
      {desktopOpen && (
        <aside className="hidden lg:flex w-[268px] shrink-0 flex-col bg-white dark:bg-[#111216] border-r border-zinc-200 dark:border-zinc-800/90 min-h-0">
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
        className={`lg:hidden fixed inset-y-0 left-0 z-[610] w-[min(86vw,320px)] flex flex-col bg-white dark:bg-[#111216] border-r border-zinc-200 dark:border-zinc-800/90 pt-safe pb-safe transition-transform duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] ${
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
      className="lg:hidden shrink-0 bg-white/95 dark:bg-[#111216]/95 backdrop-blur-md border-t border-zinc-200 dark:border-zinc-800/90 pb-safe"
    >
      <div className="grid grid-cols-5 h-14">
        <button
          type="button"
          onClick={() => onSelectView(lastChat || 'room')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
            isChat ? 'text-zinc-950 dark:text-[#F4F5F7]' : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <span className="relative">
            <MessageSquare className="h-[19px] w-[19px]" strokeWidth={isChat ? 2.1 : 1.75} />
            {totalUnread > 0 && !isChat ? (
              <span className="absolute -right-2 -top-1 min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-blue-600 text-[9px] font-semibold tabular-nums text-white">
                {totalUnread > 9 ? '9+' : totalUnread}
              </span>
            ) : pendingOfferCount > 0 && !isChat ? (
              <span className="absolute -right-2 -top-1 min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-amber-600 text-[9px] font-semibold tabular-nums text-white">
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
            activeView === 'call' ? 'text-zinc-950 dark:text-[#F4F5F7]' : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <span className="relative">
            <Video className="h-[19px] w-[19px]" strokeWidth={activeView === 'call' ? 2.1 : 1.75} />
            {isInCall && (
              <span className="absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#111216]" />
            )}
          </span>
          <span>Call</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView('map')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
            activeView === 'map' ? 'text-zinc-950 dark:text-[#F4F5F7]' : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <span className="relative">
            <MapIcon className="h-[19px] w-[19px]" strokeWidth={activeView === 'map' ? 2.1 : 1.75} />
            {mapActiveCount > 0 && activeView !== 'map' && (
              <span className="absolute -right-2 -top-1 min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-emerald-600 text-[9px] font-semibold tabular-nums text-white">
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
            activeView === 'game' ? 'text-zinc-950 dark:text-[#F4F5F7]' : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          <span className="relative">
            <Gamepad2 className="h-[19px] w-[19px]" strokeWidth={activeView === 'game' ? 2.1 : 1.75} />
            {activeView !== 'game' && (gameAlert || hasActiveGame) && (
              <span
                className={`absolute -right-1.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-white dark:ring-[#111216] ${
                  gameAlert ? 'bg-blue-600' : 'bg-emerald-500'
                }`}
              />
            )}
          </span>
          <span>Game</span>
        </button>

        <button
          type="button"
          onClick={onOpenPeople}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 cursor-pointer transition-colors"
        >
          <span className="relative">
            <Users className="h-[19px] w-[19px]" strokeWidth={1.75} />
            {peerCount > 0 && (
              <span className="absolute -right-2.5 -top-1 font-mono text-[10px] font-semibold tabular-nums text-zinc-700 dark:text-zinc-300">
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
