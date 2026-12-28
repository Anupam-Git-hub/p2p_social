import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  FileDown,
  Gamepad2,
  Link2,
  Menu,
  MessageSquare,
  PanelLeft,
  Phone,
  PhoneIncoming,
  PhoneOff,
  PictureInPicture2,
  QrCode,
  UserCheck,
  Video,
  X,
} from 'lucide-react';
import { CallPip } from './components/CallPip';
import { CallView } from './components/CallView';
import { ChatView } from './components/ChatView';
import { InviteQrModal } from './components/InviteQrModal';
import { Lobby } from './components/Lobby';
import { LobbyGuideModal } from './components/LobbyGuideModal';
import { ManualConnectModal } from './components/ManualConnectModal';
import { MapView } from './components/MapView';
import {
  BrokersModal,
  ImageLightbox,
  LeaveModal,
  LocationConsentModal,
  SettingsModal,
  ToastStack,
} from './components/Modals';
import { OfflineIndicator } from './components/PWAInstallButton';
import { MobileBottomNav, Sidebar } from './components/Sidebar';
import { TicTacToeView } from './components/TicTacToeView';
import { useMeshRoom } from './hooks/useMeshRoom';
import { applyPaletteToDocument, DEFAULT_CUSTOM_COLOR } from './theme';
import type { MapLayerKey } from './types';
import { buildInviteUrl, formatBytes, formatDuration, isHttpOrigin } from './utils';

export default function App() {
  const room = useMeshRoom();

  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showBrokers, setShowBrokers] = useState(false);
  const [showLocConsent, setShowLocConsent] = useState(false);
  const [showLeave, setShowLeave] = useState(false);
  const [showManualConnect, setShowManualConnect] = useState(false);
  const [showInviteQr, setShowInviteQr] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [manualInitOffer, setManualInitOffer] = useState('');
  const [manualInitAnswer, setManualInitAnswer] = useState('');
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);
  const [mapLayer, setMapLayer] = useState<MapLayerKey>('sat');
  const [copiedInvite, setCopiedInvite] = useState(false);

  // In-call companion chat drawer
  const [callChatOpen, setCallChatOpen] = useState(false);
  const [callChatThread, setCallChatThread] = useState<string>('room');

  // Call elapsed timer
  const [callElapsed, setCallElapsed] = useState(0);

  // Sync Tailwind v4 `.dark` class, Material palette tokens, and theme-color meta
  useEffect(() => {
    applyPaletteToDocument(
      room.settings.palette || 'indigo',
      room.settings.dark,
      room.settings.customColor || DEFAULT_CUSTOM_COLOR,
    );
  }, [room.settings.dark, room.settings.palette, room.settings.customColor]);

  // Keep call elapsed timer ticking only while a call is active
  useEffect(() => {
    if (!room.callState) {
      setCallElapsed(0);
      setCallChatOpen(false);
      return;
    }
    const startedAt = room.callState.startedAt;
    const tick = () => setCallElapsed(Math.floor((Date.now() - startedAt) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [room.callState]);

  // Keep useMeshRoom informed of visible in-call companion chat thread for unread clearing
  useEffect(() => {
    if (room.activeView === 'call' && callChatOpen) {
      room.setCallDrawerThread(callChatThread);
    } else {
      room.setCallDrawerThread(null);
    }
  }, [room.activeView, callChatOpen, callChatThread, room.setCallDrawerThread]);

  // Keep callChatThread aligned with the last chat when opening a call
  useEffect(() => {
    if (room.lastChat && !callChatOpen) {
      setCallChatThread(room.lastChat);
    }
  }, [room.lastChat, callChatOpen]);

  // Global Escape key handler for overlays
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightbox) setLightbox(null);
      else if (showLeave) setShowLeave(false);
      else if (showGuide) setShowGuide(false);
      else if (showInviteQr) setShowInviteQr(false);
      else if (showManualConnect) setShowManualConnect(false);
      else if (showLocConsent) setShowLocConsent(false);
      else if (showBrokers) setShowBrokers(false);
      else if (showSettings) setShowSettings(false);
      else if (mobileSidebarOpen) setMobileSidebarOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    lightbox,
    showLeave,
    showGuide,
    showInviteQr,
    showManualConnect,
    showLocConsent,
    showBrokers,
    showSettings,
    mobileSidebarOpen,
  ]);

  // Graceful hardware/browser back-button handling while in a room (single history guard)
  const popHandlerRef = useRef<() => void>(() => {});
  popHandlerRef.current = () => {
    if (lightbox) return setLightbox(null);
    if (showLeave) return setShowLeave(false);
    if (showGuide) return setShowGuide(false);
    if (showInviteQr) return setShowInviteQr(false);
    if (showManualConnect) return setShowManualConnect(false);
    if (showLocConsent) return setShowLocConsent(false);
    if (showBrokers) return setShowBrokers(false);
    if (showSettings) return setShowSettings(false);
    if (mobileSidebarOpen) return setMobileSidebarOpen(false);
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (room.activeView !== 'room') {
      room.openView('room');
      return;
    }
    setShowLeave(true);
  };

  useEffect(() => {
    if (!room.joined) return;
    const pushGuard = () => {
      try {
        window.history.pushState({ p2pRoom: true }, '');
      } catch {
        // Ignore SecurityError on opaque or restricted file:// origins
      }
    };
    pushGuard();
    const onPopState = () => {
      pushGuard();
      popHandlerRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [room.joined]);

  const openManualPair = useCallback(() => {
    setManualInitOffer('');
    setManualInitAnswer('');
    setShowManualConnect(true);
  }, []);

  const handleCopyInvite = useCallback(async () => {
    if (room.signalingMode === 'manual') {
      openManualPair();
      return;
    }

    if (!isHttpOrigin()) {
      if (room.customRoom) {
        try {
          await navigator.clipboard.writeText(room.customRoom);
          setCopiedInvite(true);
          room.addToast(
            'Host this HTML file on HTTPS to share clickable links. Room code copied.',
            'info',
          );
          setTimeout(() => setCopiedInvite(false), 2000);
          return;
        } catch {
          // Fall through
        }
      }
      room.addToast('Host this HTML file on HTTPS to share clickable invite links.', 'info');
      return;
    }

    const url = buildInviteUrl(room.customRoom, room.signalingMode, room.roomPassphrase);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      room.addToast(
        room.roomPassphrase
          ? 'Invite link & room key copied'
          : room.customRoom
            ? `Invite link copied for ${room.customRoom}`
            : 'Shared room invite link copied',
        'success',
      );
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      room.addToast(
        room.customRoom ? `Room code: ${room.customRoom}` : 'Could not access clipboard.',
        'info',
      );
    }
  }, [openManualPair, room]);

  const handleRequestLocationShare = useCallback(() => {
    if (!navigator.geolocation) {
      room.addToast('Geolocation is not supported in this browser.', 'error');
      return;
    }
    if (room.locConsented) {
      room.startLocationSharing();
    } else {
      setShowLocConsent(true);
    }
  }, [room]);

  const handleCopyRoomCode = useCallback(async () => {
    if (!room.customRoom) return;
    try {
      await navigator.clipboard.writeText(room.customRoom);
      room.addToast(`Room code copied: ${room.customRoom}`, 'success');
    } catch {
      room.addToast(`Room code: ${room.customRoom}`, 'info');
    }
  }, [room]);

  const handleOpenInvite = useCallback(() => {
    if (room.signalingMode === 'manual') {
      openManualPair();
      return;
    }
    setShowInviteQr(true);
  }, [openManualPair, room.signalingMode]);

  const handleConfirmLeave = useCallback(async () => {
    setShowLeave(false);
    setShowGuide(false);
    setShowInviteQr(false);
    setShowManualConnect(false);
    setManualInitOffer('');
    setManualInitAnswer('');
    setShowSettings(false);
    setShowBrokers(false);
    setShowLocConsent(false);
    setLightbox(null);
    setMobileSidebarOpen(false);
    await room.leaveRoom();
  }, [room]);

  if (!room.joined) {
    return (
      <>
        <Lobby
          savedName={room.settings.name}
          initialQuality={room.settings.q}
          initialMode={room.settings.signalingMode || 'cf'}
          dark={room.settings.dark}
          palette={room.settings.palette || 'indigo'}
          customColor={room.settings.customColor || DEFAULT_CUSTOM_COLOR}
          onToggleTheme={() => room.updateSettings({ dark: !room.settings.dark })}
          onChangePalette={(palette) => room.updateSettings({ palette })}
          onChangeCustomColor={(customColor) => room.updateSettings({ palette: 'custom', customColor })}
          onJoin={async (name, roomCode, quality, mode, passphrase, manualInit, publicConfig) => {
            const ok = await room.joinRoom(
              name,
              roomCode,
              quality,
              mode,
              passphrase,
              manualInit,
              publicConfig,
            );
            if (ok) {
              try {
                if (
                  window.location.hash &&
                  (window.location.protocol === 'https:' || window.location.protocol === 'http:')
                ) {
                  window.history.replaceState(
                    null,
                    '',
                    window.location.pathname + window.location.search,
                  );
                }
              } catch {
                // Ignore history restrictions
              }
              if (mode === 'manual') {
                setManualInitOffer(manualInit?.offer || '');
                setManualInitAnswer(manualInit?.answer || '');
                setShowManualConnect(true);
              }
            }
            return ok;
          }}
        />
        <OfflineIndicator />
        <ToastStack toasts={room.toasts} onDismiss={room.dismissToast} />
      </>
    );
  }

  const isCallView = room.activeView === 'call';
  const isMapView = room.activeView === 'map';
  const isGameView = room.activeView === 'game';
  const isChatView = !isCallView && !isMapView && !isGameView;
  const isDmView = isChatView && room.activeView !== 'room';

  const activeDmPeer = isDmView ? room.peers.find((p) => p.id === room.activeView) : undefined;
  const activeDmName = isDmView ? room.getPeerName(room.activeView) : '';

  const connectedPeers = room.peers.filter((p) => p.connected);
  const totalUnread = Object.values(room.unread).reduce((sum, n) => sum + n, 0);
  const mapActiveCount = room.peerLocs.length + (room.locSharing ? 1 : 0);
  const hasActiveGame = Boolean(room.tttGame || room.tttLiveGames.length > 0);
  const gameAlert = Boolean(
    room.tttIncoming ||
      (room.tttGame && !room.tttGame.winner && room.tttGame.turn === room.tttGame.myMark) ||
      (room.tttGame?.rematchPeer && !room.tttGame.rematchMe),
  );

  const isManualMode = room.signalingMode === 'manual';

  const hiddenFileOffers = room.incomingOffers.filter((offer) => {
    if (isChatView && room.activeView === offer.thread) return false;
    if (isCallView && callChatOpen && callChatThread === offer.thread) return false;
    return true;
  });

  const headerTitle = isCallView
    ? 'Call Studio'
    : isMapView
      ? 'Live Map'
      : isGameView
        ? 'Tic-Tac-Toe'
        : isDmView
          ? activeDmName
          : isManualMode
            ? 'Direct Pairing'
            : room.publicRoomMeta?.title
              ? room.publicRoomMeta.title
              : room.customRoom
                ? room.customRoom
                : 'Shared Room';

  const headerMeta = isCallView
    ? room.callState
      ? `${Object.keys(room.remoteStreams).length + 1} in call · ${formatDuration(callElapsed)}`
      : `${connectedPeers.length} ready`
    : isMapView
      ? mapActiveCount > 0
        ? `${mapActiveCount} sharing`
        : 'Direct P2P'
      : isGameView
        ? room.tttGame
          ? room.tttGame.winner
            ? `vs ${room.tttGame.peerName} · Round ${room.tttGame.round}`
            : room.tttGame.turn === room.tttGame.myMark
              ? `vs ${room.tttGame.peerName} · Your turn`
              : `vs ${room.tttGame.peerName} · Their turn`
          : room.tttIncoming
            ? `Invite from ${room.tttIncoming.peerName}`
            : room.tttOutgoing
              ? `Invited ${room.tttOutgoing.peerName}`
              : room.tttLiveGames.length > 0
                ? `${room.tttLiveGames.length} live in room`
                : `${connectedPeers.length} ${connectedPeers.length === 1 ? 'peer' : 'peers'} ready`
        : isDmView
          ? activeDmPeer?.connected
            ? activeDmPeer.rtt !== null
              ? `Direct · ${activeDmPeer.rtt} ms`
              : 'Direct'
            : 'Offline'
          : room.roomVisibility !== 'private'
            ? `${room.roomVisibility === 'public-knock' ? 'Public · Knock' : 'Public · Open'} · ${connectedPeers.length} connected`
            : `${connectedPeers.length} connected`;

  const callHeaderDark = isCallView;

  return (
    <div className="h-dvh w-full flex flex-col overflow-hidden bg-[var(--m3-surface)] text-[var(--m3-on-surface)] pt-safe">
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Sidebar
          myName={room.myName}
          myId={room.myId}
          customRoom={room.customRoom}
          roomVisibility={room.roomVisibility}
          publicRoomTitle={room.publicRoomMeta?.title}
          hostId={room.hostId}
          isHost={room.isHost}
          incomingKnocks={room.incomingKnocks}
          blockedPeerIds={room.blockedPeerIds}
          signalingMode={room.signalingMode}
          cfState={room.cfState}
          activeView={room.activeView}
          lastChat={room.lastChat}
          peers={room.peers}
          dmIds={room.dmIds}
          unread={room.unread}
          incomingOffers={room.incomingOffers}
          brokers={room.brokers}
          isInCall={Boolean(room.callState)}
          mapActiveCount={mapActiveCount}
          hasActiveGame={hasActiveGame}
          gameAlert={gameAlert}
          dark={room.settings.dark}
          desktopOpen={desktopSidebarOpen && !(isCallView && Boolean(room.callState) && callChatOpen)}
          mobileOpen={mobileSidebarOpen}
          copiedInvite={copiedInvite}
          getPeerName={room.getPeerName}
          onSelectView={room.openView}
          onStartCall={(peerId, video) => void room.startCall(peerId, video)}
          onCopyInvite={() => void handleCopyInvite()}
          onOpenManualPair={openManualPair}
          onToggleTheme={() => room.updateSettings({ dark: !room.settings.dark })}
          onOpenBrokers={() => setShowBrokers(true)}
          onOpenSettings={() => setShowSettings(true)}
          onRequestLeave={() => setShowLeave(true)}
          onRemovePeer={room.removePeer}
          onApproveKnock={room.approveKnock}
          onDeclineKnock={room.declineKnock}
          onKickPeer={room.kickPeer}
          onTransferHost={room.transferHost}
          onToggleBlockPeer={room.toggleBlockPeer}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />

        {/* Main workspace column */}
        <div className="relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          {/* Clean single-row contextual header */}
          <header
            className={`h-[52px] lg:h-14 px-3 sm:px-5 border-b flex items-center justify-between gap-2 sm:gap-4 shrink-0 transition-colors ${
              callHeaderDark
                ? 'bg-[#0B0C0E] border-white/[0.08] text-zinc-100'
                : 'bg-[var(--m3-surface-card)] border-[var(--m3-outline-variant)] text-[var(--m3-on-surface)]'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                aria-label="Open menu"
                className={`lg:hidden grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors cursor-pointer m3-state ${
                  callHeaderDark
                    ? 'text-zinc-300 hover:bg-white/[0.08]'
                    : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                }`}
              >
                <Menu className="h-[19px] w-[19px]" strokeWidth={1.85} />
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isCallView && Boolean(room.callState) && callChatOpen) {
                    setCallChatOpen(false);
                    setDesktopSidebarOpen(true);
                  } else {
                    setDesktopSidebarOpen((v) => !v);
                  }
                }}
                aria-label={desktopSidebarOpen && !(isCallView && Boolean(room.callState) && callChatOpen) ? 'Collapse sidebar' : 'Expand sidebar'}
                title={desktopSidebarOpen && !(isCallView && Boolean(room.callState) && callChatOpen) ? 'Hide sidebar' : 'Show sidebar'}
                className={`hidden lg:grid h-9 w-9 shrink-0 place-items-center rounded-xl transition-colors cursor-pointer m3-state ${
                  callHeaderDark
                    ? 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100'
                    : 'text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)]'
                }`}
              >
                <PanelLeft className="h-[18px] w-[18px]" strokeWidth={1.75} />
              </button>

              <div className="flex items-baseline gap-2 min-w-0">
                <h1 className="font-display text-[15px] font-semibold tracking-tight truncate">
                  {headerTitle}
                </h1>
                <span
                  className={`hidden sm:inline text-xs truncate whitespace-nowrap tabular-nums ${
                    callHeaderDark ? 'text-zinc-400' : 'text-[var(--m3-on-surface-variant)]'
                  }`}
                >
                  <span className="mr-2 opacity-50" aria-hidden="true">·</span>
                  {headerMeta}
                </span>
              </div>
            </div>

            {/* Contextual primary actions (max 2) */}
            <div className="flex items-center gap-1.5 shrink-0">
              {room.callState && !isCallView && (
                <>
                  <button
                    type="button"
                    onClick={() => room.openView('call')}
                    className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-2 tabular-nums shadow-sm transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-white" />
                    <span>Return · {formatDuration(callElapsed)}</span>
                  </button>
                  {room.settings.pip === false && (
                    <button
                      type="button"
                      onClick={() => room.updateSettings({ pip: true })}
                      aria-label="Show floating video"
                      title="Show mini video"
                      className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state cursor-pointer"
                    >
                      <PictureInPicture2 className="h-4 w-4" strokeWidth={1.85} />
                    </button>
                  )}
                </>
              )}

              {isDmView && (
                <>
                  <button
                    type="button"
                    disabled={!activeDmPeer?.connected}
                    onClick={() => void room.startCall(room.activeView, false)}
                    aria-label={`Voice call ${activeDmName}`}
                    title="Voice call"
                    className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] disabled:opacity-40 disabled:pointer-events-none m3-state cursor-pointer"
                  >
                    <Phone className="h-4 w-4" strokeWidth={1.85} />
                  </button>
                  <button
                    type="button"
                    disabled={!activeDmPeer?.connected}
                    onClick={() => void room.startCall(room.activeView, true)}
                    className="h-9 px-3.5 rounded-xl m3-fab disabled:opacity-40 disabled:pointer-events-none text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Video className="h-3.5 w-3.5" strokeWidth={2} />
                    <span className="hidden sm:inline">Video call</span>
                  </button>
                </>
              )}

              {!isDmView && !isCallView && (
                <>
                  <button
                    type="button"
                    onClick={handleOpenInvite}
                    aria-label={isManualMode ? 'Pair peer (QR / code)' : 'Invite via QR code or link'}
                    className="h-9 px-3 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {isManualMode ? (
                      <QrCode className="h-3.5 w-3.5" strokeWidth={1.85} />
                    ) : copiedInvite ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                    )}
                    <span className="hidden sm:inline">
                      {isManualMode ? 'Pair' : copiedInvite ? 'Copied' : 'Invite'}
                    </span>
                  </button>
                  {!room.callState && !isMapView && !isGameView && (
                    <button
                      type="button"
                      onClick={() => room.openView('call')}
                      className="h-9 px-3.5 rounded-xl m3-fab text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Video className="h-3.5 w-3.5" strokeWidth={2} />
                      <span className="hidden sm:inline">Call</span>
                    </button>
                  )}
                </>
              )}

              {isCallView && room.callState && (
                <button
                  type="button"
                  onClick={() => setCallChatOpen((v) => !v)}
                  className={`relative h-9 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    callChatOpen
                      ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)]'
                      : 'border border-white/[0.12] text-zinc-200 hover:bg-white/[0.08]'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.85} />
                  <span className="hidden sm:inline">Chat</span>
                  {totalUnread > 0 && !callChatOpen && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--m3-primary)]" />
                  )}
                </button>
              )}

              {isCallView && !room.callState && (
                <button
                  type="button"
                  onClick={handleOpenInvite}
                  aria-label={isManualMode ? 'Pair peer (QR / code)' : 'Invite via QR code or link'}
                  className="h-9 px-3 rounded-xl border border-white/[0.12] text-zinc-200 hover:bg-white/[0.08] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isManualMode ? (
                    <QrCode className="h-3.5 w-3.5" strokeWidth={1.85} />
                  ) : copiedInvite ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" strokeWidth={2} />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                  )}
                  <span className="hidden sm:inline">
                    {isManualMode ? 'Pair' : copiedInvite ? 'Copied' : 'Invite'}
                  </span>
                </button>
              )}
            </div>
          </header>

          {/* Floating incoming call, knock request, game challenge & file offer banners */}
          {(room.incomingCall ||
            (room.isHost && room.incomingKnocks.length > 0 && !desktopSidebarOpen) ||
            (room.tttIncoming && !isGameView) ||
            hiddenFileOffers.length > 0) && (
            <div className="pointer-events-none absolute top-[calc(62px+env(safe-area-inset-top))] inset-x-0 z-[500] flex flex-col items-center gap-2 px-3">
              {room.isHost &&
                !desktopSidebarOpen &&
                room.incomingKnocks.slice(0, 2).map((k) => (
                  <div
                    key={k.knockId}
                    className="pointer-events-auto w-full max-w-md flex flex-wrap sm:flex-nowrap items-center gap-3 rounded-2xl bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] border border-amber-500/45 px-4 py-3 m3-elevated animate-pop-in"
                  >
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      <UserCheck className="h-5 w-5" strokeWidth={1.85} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-display text-sm font-semibold">
                        {k.requesterName}
                      </div>
                      <div className="text-xs text-[var(--m3-on-surface-variant)]">Knocking to join room</div>
                    </div>
                    <div className="flex items-center gap-1.5 ml-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => room.declineKnock(k.knockId)}
                        className="h-9 px-3 rounded-xl bg-[var(--m3-surface-container)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state text-xs font-medium cursor-pointer"
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        onClick={() => void room.approveKnock(k.knockId)}
                        className="h-9 px-3.5 rounded-xl m3-fab text-xs font-medium cursor-pointer"
                      >
                        Approve
                      </button>
                    </div>
                  </div>
                ))}
              {room.incomingCall && (
                <div className="pointer-events-auto w-full max-w-md flex flex-wrap sm:flex-nowrap items-center gap-3 rounded-2xl bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] border border-emerald-500/45 px-4 py-3 m3-elevated animate-pop-in">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                    <PhoneIncoming className="h-5 w-5" strokeWidth={1.85} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm font-semibold">
                      {room.incomingCall.peerName}
                    </div>
                    <div className="text-xs text-[var(--m3-on-surface-variant)]">
                      Incoming {room.incomingCall.video ? 'video' : 'audio'} call
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 ml-auto shrink-0">
                    <button
                      type="button"
                      onClick={room.declineIncomingCall}
                      aria-label="Decline call"
                      className="grid h-10 w-10 place-items-center rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-600 hover:text-white transition-colors cursor-pointer"
                    >
                      <PhoneOff className="h-4 w-4" strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void room.acceptIncomingCall()}
                      aria-label="Accept call"
                      className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                    >
                      {room.incomingCall.video ? (
                        <Video className="h-4 w-4" strokeWidth={2} />
                      ) : (
                        <Phone className="h-4 w-4" strokeWidth={2} />
                      )}
                      <span>Accept</span>
                    </button>
                  </div>
                </div>
              )}

              {room.tttIncoming && !isGameView && (
                <div className="pointer-events-auto w-full max-w-md flex flex-wrap sm:flex-nowrap items-center gap-3 rounded-2xl bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] border border-[var(--m3-primary)]/40 px-4 py-3 m3-elevated animate-pop-in">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)]">
                    <Gamepad2 className="h-5 w-5" strokeWidth={1.85} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm font-semibold">
                      {room.tttIncoming.peerName}
                    </div>
                    <div className="text-xs text-[var(--m3-on-surface-variant)]">
                      Tic-Tac-Toe invite ·{' '}
                      {room.tttIncoming.variant === 'infinity' ? 'Infinity' : 'Classic'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 ml-auto shrink-0">
                    <button
                      type="button"
                      onClick={room.declineTttInvite}
                      aria-label="Decline game invite"
                      className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--m3-surface-container)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
                    >
                      <X className="h-4 w-4" strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      onClick={room.acceptTttInvite}
                      aria-label="Accept game invite"
                      className="h-10 px-3.5 rounded-xl m3-fab text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Accept</span>
                    </button>
                  </div>
                </div>
              )}

              {hiddenFileOffers.slice(0, 2).map((offer) => (
                <div
                  key={offer.key}
                  className="pointer-events-auto w-full max-w-md flex flex-wrap sm:flex-nowrap items-center gap-3 rounded-2xl bg-[var(--m3-surface-card)] text-[var(--m3-on-surface)] border border-[var(--m3-outline-variant)] px-4 py-3 m3-elevated animate-pop-in"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (isCallView) {
                        setCallChatThread(offer.thread);
                        setCallChatOpen(true);
                        room.markThreadRead(offer.thread);
                      } else {
                        room.openView(offer.thread);
                      }
                    }}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)]">
                      <FileDown className="h-5 w-5" strokeWidth={1.85} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-display text-sm font-semibold">
                        {offer.fileName}
                      </div>
                      <div className="truncate text-xs text-[var(--m3-on-surface-variant)] tabular-nums">
                        {offer.senderName} · {formatBytes(offer.size)}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 ml-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => room.declineFileOffer(offer.key)}
                      aria-label={`Decline ${offer.fileName}`}
                      className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--m3-surface-container)] text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state cursor-pointer"
                    >
                      <X className="h-4 w-4" strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void room.acceptFileOffer(offer.key);
                        if (isCallView) {
                          setCallChatThread(offer.thread);
                          setCallChatOpen(true);
                          room.markThreadRead(offer.thread);
                        } else {
                          room.openView(offer.thread);
                        }
                      }}
                      aria-label={`Accept ${offer.fileName}`}
                      className="h-10 px-3.5 rounded-xl m3-fab text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>Accept</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Active workspace viewport */}
          <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {isChatView && (
              <ChatView
                threadId={room.activeView}
                threadLabel={isDmView ? activeDmName : 'Shared Room'}
                isDm={isDmView}
                peerOnline={!isDmView || Boolean(activeDmPeer?.connected)}
                myId={room.myId}
                messages={room.messages[room.activeView] || []}
                typingNames={room.typingByThread[room.activeView] || []}
                transfers={room.transfers}
                incomingOffers={room.incomingOffers}
                clipboardSnippets={room.clipboardSnippets}
                peerCount={connectedPeers.length}
                incomingHistoryRequests={room.incomingHistoryRequests}
                historyRequested={room.historyRequested}
                historyReceivedFrom={room.historyReceivedFrom}
                previewVoice={room.settings.pv}
                previewAttachment={room.settings.pa}
                chatWallpaper={room.settings.chatWallpaper || 'none'}
                onSendText={room.sendText}
                onSendTyping={room.sendTyping}
                onSendFile={room.sendFile}
                onReactMessage={room.reactToMessage}
                onShareClipboard={room.shareClipboardSnippet}
                onRequestHistory={room.requestRoomHistory}
                onApproveHistory={room.approveHistoryRequest}
                onDismissHistory={room.dismissHistoryRequest}
                onAcceptFileOffer={room.acceptFileOffer}
                onDeclineFileOffer={room.declineFileOffer}
                onCancelTransfer={room.cancelTransfer}
                onPauseTransfer={room.pauseTransfer}
                onResumeTransfer={room.resumeTransfer}
                onReselectResumeFile={(id, file) => void room.reselectResumeFile(id, file)}
                onReleaseFile={room.releaseFileAttachment}
                registerUrl={room.registerUrl}
                onZoomImage={(url, name) => setLightbox({ url, name })}
                onNotify={room.addToast}
              />
            )}

            {isCallView && (
              <CallView
                myId={room.myId}
                myName={room.myName}
                callState={room.callState}
                localStream={room.localStream}
                remoteStreams={room.remoteStreams}
                streamVersion={room.streamVersion}
                previewStream={room.previewStream}
                micEnabled={room.micEnabled}
                camEnabled={room.camEnabled}
                isScreenSharing={room.isScreenSharing}
                facingMode={room.facingMode}
                settings={room.settings}
                peers={room.peers}
                dmIds={room.dmIds}
                messages={room.messages}
                unread={room.unread}
                typingByThread={room.typingByThread}
                transfers={room.transfers}
                incomingOffers={room.incomingOffers}
                clipboardSnippets={room.clipboardSnippets}
                incomingHistoryRequests={room.incomingHistoryRequests}
                historyRequested={room.historyRequested}
                historyReceivedFrom={room.historyReceivedFrom}
                copiedInvite={copiedInvite}
                isManualMode={isManualMode}
                chatDrawerOpen={callChatOpen}
                chatDrawerThread={callChatThread}
                onSetChatDrawerOpen={setCallChatOpen}
                onSetChatDrawerThread={(t) => {
                  setCallChatThread(t);
                  room.markThreadRead(t);
                }}
                getPeerName={room.getPeerName}
                getCallQualityStats={room.getCallQualityStats}
                onStartPreview={() => void room.startPreview()}
                onStopPreview={room.stopPreview}
                onStartCall={(id, video) => void room.startCall(id, video)}
                onEndCall={() => room.endCall(true)}
                onToggleMic={room.toggleMic}
                onToggleCam={() => void room.toggleCam()}
                onFlipCamera={() => void room.flipCamera()}
                onToggleScreenShare={() => void room.toggleScreenShare()}
                onSetVideoQuality={(q) => void room.setVideoQuality(q)}
                onUpdateSettings={room.updateSettings}
                onCopyInvite={() => void handleCopyInvite()}
                onSendText={room.sendText}
                onSendTyping={room.sendTyping}
                onSendFile={room.sendFile}
                onReactMessage={room.reactToMessage}
                onShareClipboard={room.shareClipboardSnippet}
                onRequestHistory={room.requestRoomHistory}
                onApproveHistory={room.approveHistoryRequest}
                onDismissHistory={room.dismissHistoryRequest}
                onAcceptFileOffer={room.acceptFileOffer}
                onDeclineFileOffer={room.declineFileOffer}
                onCancelTransfer={room.cancelTransfer}
                onPauseTransfer={room.pauseTransfer}
                onResumeTransfer={room.resumeTransfer}
                onReselectResumeFile={(id, file) => void room.reselectResumeFile(id, file)}
                onReleaseFile={room.releaseFileAttachment}
                registerUrl={room.registerUrl}
                onZoomImage={(url, name) => setLightbox({ url, name })}
                onNotify={room.addToast}
              />
            )}

            {/* Kept mounted once joined so Leaflet tiles and markers stay cached */}
            <MapView
              visible={isMapView}
              myName={room.myName}
              locSharing={room.locSharing}
              myLoc={room.myLoc}
              peerLocs={room.peerLocs}
              meetupPin={room.meetupPin}
              locError={room.locError}
              intervalSec={room.settings.locInterval}
              layer={mapLayer}
              onChangeInterval={(locInterval) => room.updateSettings({ locInterval })}
              onChangeLayer={setMapLayer}
              onRequestShare={handleRequestLocationShare}
              onStopShare={() => room.stopLocationSharing(true)}
              onSetMeetupPin={room.setSharedMeetupPin}
              onClearMeetupPin={room.clearSharedMeetupPin}
            />

            {/* Kept mounted once joined so solo/local scores stay intact while switching tabs */}
            <TicTacToeView
              visible={isGameView}
              peers={room.peers}
              copiedInvite={copiedInvite}
              isManualMode={isManualMode}
              hasActiveCall={Boolean(room.callState) && room.settings.pip !== false}
              tttGame={room.tttGame}
              tttIncoming={room.tttIncoming}
              tttOutgoing={room.tttOutgoing}
              tttLiveGames={room.tttLiveGames}
              onSendInvite={room.sendTttInvite}
              onAcceptInvite={room.acceptTttInvite}
              onDeclineInvite={room.declineTttInvite}
              onCancelInvite={room.cancelTttInvite}
              onSendMove={room.sendTttMove}
              onRequestRematch={room.requestTttRematch}
              onLeaveGame={() => room.leaveTttGame(true)}
              onCopyInvite={() => void handleCopyInvite()}
            />
          </main>

          {/* Floating PiP call mini-player when viewing Chat, Map, or Game */}
          {room.callState && !isCallView && (
            <CallPip
              visible={room.settings.pip !== false}
              callState={room.callState}
              localStream={room.localStream}
              remoteStreams={room.remoteStreams}
              streamVersion={room.streamVersion}
              micEnabled={room.micEnabled}
              elapsedSeconds={callElapsed}
              audioSinkId={room.settings.audioSinkId}
              getPeerName={room.getPeerName}
              onExpand={() => room.openView('call')}
              onHide={() => {
                room.updateSettings({ pip: false });
                room.addToast('Mini video hidden — call is still active.', 'info');
              }}
              onToggleMic={room.toggleMic}
              onEndCall={() => room.endCall(true)}
            />
          )}
        </div>
      </div>

      {/* Compact mobile bottom tab bar */}
      <MobileBottomNav
        activeView={room.activeView}
        lastChat={room.lastChat}
        totalUnread={totalUnread}
        pendingOfferCount={room.incomingOffers.length}
        isInCall={Boolean(room.callState)}
        mapActiveCount={mapActiveCount}
        hasActiveGame={hasActiveGame}
        gameAlert={gameAlert}
        peerCount={room.peers.length}
        onSelectView={room.openView}
        onOpenPeople={() => setMobileSidebarOpen(true)}
      />

      {/* Modals & overlays */}
      {showSettings && (
        <SettingsModal
          settings={room.settings}
          locConsented={room.locConsented}
          onUpdate={(patch) => {
            if (patch.q && patch.q !== room.settings.q) {
              void room.setVideoQuality(patch.q);
            } else {
              room.updateSettings(patch);
            }
          }}
          onResetLocConsent={room.resetLocationConsent}
          onWipeLocalSession={() => void room.wipeLocalSession()}
          onOpenGuide={() => setShowGuide(true)}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showBrokers && (
        <BrokersModal
          signalingMode={room.signalingMode}
          cfState={room.cfState}
          turnStatus={room.turnStatus}
          hasPassphrase={Boolean(room.roomPassphrase)}
          passphrase={room.roomPassphrase}
          myId={room.myId}
          peers={room.peers}
          brokers={room.brokers}
          linkedPeerCount={connectedPeers.length}
          customRoom={room.customRoom}
          copiedInvite={copiedInvite}
          onCopyInvite={() => void handleCopyInvite()}
          onOpenInviteQr={!isManualMode ? () => setShowInviteQr(true) : undefined}
          onOpenManualPair={openManualPair}
          onOpenGuide={() => setShowGuide(true)}
          onClose={() => setShowBrokers(false)}
        />
      )}

      {showInviteQr && !isManualMode && (
        <InviteQrModal
          roomLabel={
            room.publicRoomMeta?.title
              ? room.publicRoomMeta.title
              : room.customRoom
                ? room.customRoom
                : 'Shared default room'
          }
          roomCode={room.customRoom}
          inviteUrl={
            isHttpOrigin()
              ? buildInviteUrl(room.customRoom, room.signalingMode, room.roomPassphrase)
              : null
          }
          hasPassphrase={Boolean(room.roomPassphrase)}
          onCopyUrl={() => void handleCopyInvite()}
          onCopyCode={() => void handleCopyRoomCode()}
          onClose={() => setShowInviteQr(false)}
        />
      )}

      {showGuide && <LobbyGuideModal onClose={() => setShowGuide(false)} />}

      {showManualConnect && (
        <ManualConnectModal
          peers={room.peers}
          initialOffer={manualInitOffer}
          initialAnswer={manualInitAnswer}
          onCreateOffer={room.createManualOffer}
          onCancelOffer={room.cancelManualOffer}
          onCompleteOffer={room.completeManualOffer}
          onAcceptOffer={room.acceptManualOffer}
          onDiscardJoinPeer={room.removePeer}
          onNotify={room.addToast}
          onClose={() => setShowManualConnect(false)}
        />
      )}

      {showLocConsent && (
        <LocationConsentModal
          intervalSec={room.settings.locInterval}
          onChangeInterval={(locInterval) => room.updateSettings({ locInterval })}
          onCancel={() => setShowLocConsent(false)}
          onConfirm={() => {
            setShowLocConsent(false);
            room.confirmLocationConsent();
          }}
        />
      )}

      {showLeave && (
        <LeaveModal
          onCancel={() => setShowLeave(false)}
          onConfirm={() => void handleConfirmLeave()}
        />
      )}

      {lightbox && (
        <ImageLightbox
          url={lightbox.url}
          name={lightbox.name}
          onClose={() => setLightbox(null)}
        />
      )}

      <OfflineIndicator />
      <ToastStack toasts={room.toasts} onDismiss={room.dismissToast} />
    </div>
  );
}
