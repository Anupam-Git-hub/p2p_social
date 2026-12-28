import { useCallback, useEffect, useRef, useState } from 'react';
import { connect as mqttConnect, type MqttClient } from 'mqtt';
import {
  BROKERS,
  CF_LOBBY_WS_URL,
  CF_SERVER_LABEL,
  CF_SIGNAL_WS_URL,
  CF_TURN_ENABLED,
  CF_TURN_URL,
  CHUNK_SIZE,
  DEFAULT_ROOM,
  getDefaultSettings,
  ICE_CONFIG,
  INLINE_FILE_MAX_BYTES,
  LOC_INTERVAL_MS,
  MAX_FILE_BYTES,
  MAX_HISTORY_SYNC_MESSAGES,
  MAX_TEXT_CHARS,
  RES_MAP,
  type ActiveView,
  type BrokerStatus,
  type CallQualityStats,
  type CallState,
  type CfConnectionState,
  type ChatMessage,
  type ClipboardSnippet,
  type HistoryRequestPending,
  type IncomingCall,
  type IncomingFileOffer,
  type KnockIncomingRequest,
  type MeetupPin,
  type PeerInfo,
  type PeerLocation,
  type PublicRoomConfig,
  type ReceiveStorageMode,
  type ReplyTarget,
  type RoomActivityTag,
  type RoomCategory,
  type RoomVisibility,
  type Settings,
  type SignalingMode,
  type ToastItem,
  type TransferPauseReason,
  type TransferProgress,
  type TurnStatus,
  type TttCell,
  type TttIncomingInvite,
  type TttLiveGame,
  type TttMark,
  type TttOutgoingInvite,
  type TttP2PGame,
  type TttVariant,
  type VideoQuality,
} from '../types';
import {
  decryptSignalPayload,
  deriveRoomCrypto,
  encryptKnockInvite,
  encryptSignalPayload,
  extractDtlsFingerprint,
  isWebCryptoAvailable,
  type RoomCrypto,
} from '../crypto';
import {
  decodeManualPayload,
  encodeManualPayload,
  waitForIceGathering,
  withTimeout,
} from '../manualHandshake';
import { applyTttMove, createEmptyBoard, oppositeMark } from '../game/ticTacToe';
import {
  buildReplyPreview,
  formatBytes,
  generatePassphrase,
  loadLocConsent,
  loadSettings,
  makeId,
  makeUuid,
  playJoinChime,
  randomHex,
  sanitizeDisplayName,
  sanitizeRoom,
  sanitizeRoomTitle,
  saveLocConsent,
  saveSettings,
  wipeLocalSessionData,
} from '../utils';
import {
  DC_HIGH_WATER_BYTES,
  DC_LOW_WATER_BYTES,
  DEFAULT_BIN_PAYLOAD_BYTES,
  LEGACY_BIN_PAYLOAD_BYTES,
  LEGACY_FLOW_WINDOW_BYTES,
  MAX_BIN_PAYLOAD_BYTES,
  MAX_BIN_RECEIVES_PER_PEER,
  MAX_CONCURRENT_BIN_RECEIVES,
  MAX_OFFERS_PER_PEER,
  MAX_PENDING_OFFERS,
  MAX_QUEUED_WRITE_BYTES,
  READ_BLOCK_BYTES,
  canUseGzipStreams,
  canUseOpfs,
  cleanupStaleOpfsTempFiles,
  computeFileHeaderHash,
  computePayloadChunkSize,
  createDirectSink,
  createGzipDecodeSink,
  createMemorySink,
  createOpfsSink,
  decodeBinaryFrame,
  deleteOpfsTempFile,
  encodeBinaryFrame,
  formatEta,
  getAvailableStorageQuota,
  getFlowAckInterval,
  getMaxGzipWireBytes,
  getMemoryFallbackLimit,
  getPreferredFlowWindow,
  isQuotaError,
  loadResumableLedger,
  openDirectFilePicker,
  openOpfsSinkForResume,
  partialCacheKey,
  removeResumableLedgerEntry,
  sanitizeTransferFileName,
  saveResumableLedger,
  triggerBrowserDownload,
  upsertResumableLedgerEntry,
  waitForBufferedAmountLow,
  type ReceiveSink,
} from '../fileTransfer';

const SAFE_INLINE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/webm',
  'audio/wav',
  'audio/aac',
  'audio/flac',
  'video/mp4',
  'video/webm',
  'video/ogg',
  'text/plain',
]);

const MAX_CONCURRENT_TRANSFERS = 8;
const MAX_TRANSFERS_PER_PEER = 4;
const PROGRESS_EMIT_INTERVAL_MS = 350;
const STALE_TRANSFER_MS = 30_000;
const MAX_PENDING_CANDIDATES = 64;
const CALLEE_ATTACH_FALLBACK_MS = 900;
const MAX_NEGOTIATE_RETRIES = 5;
const NEGOTIATE_RETRY_DELAYS_MS = [280, 550, 950, 1600, 2600];
const ICE_URL_RE = /^(stuns?|turns?):/i;

function safeBlobMime(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (!base || !SAFE_INLINE_MIMES.has(base)) return 'application/octet-stream';
  return base;
}

function sanitizeIceServers(raw: unknown): RTCIceServer[] {
  const container =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw) && 'iceServers' in raw
      ? (raw as { iceServers: unknown }).iceServers
      : raw;
  const items = Array.isArray(container)
    ? container
    : typeof container === 'object' && container !== null
      ? [container]
      : [];
  const out: RTCIceServer[] = [];
  for (const item of items) {
    if (out.length >= 8) break;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawUrls = Array.isArray(rec.urls)
      ? rec.urls
      : typeof rec.urls === 'string'
        ? [rec.urls]
        : [];
    const urls = rawUrls
      .filter((u): u is string => typeof u === 'string' && u.length <= 256 && ICE_URL_RE.test(u.trim()))
      .map((u) => u.trim())
      .slice(0, 12);
    if (urls.length === 0) continue;
    const entry: RTCIceServer = { urls };
    if (typeof rec.username === 'string' && rec.username.length <= 512) {
      entry.username = rec.username;
    }
    if (typeof rec.credential === 'string' && rec.credential.length <= 512) {
      entry.credential = rec.credential;
    }
    out.push(entry);
  }
  return out;
}

function hasTurnUrl(servers: RTCIceServer[]): boolean {
  return servers.some((s) => {
    const list = Array.isArray(s.urls) ? s.urls : [s.urls];
    return list.some((u) => /^turns?:/i.test(u));
  });
}

function buildVideoConstraints(
  q: VideoQuality,
  facingMode?: 'user' | 'environment',
): MediaTrackConstraints {
  const cfg = RES_MAP[q];
  return {
    width: { ideal: cfg.width },
    height: { ideal: cfg.height },
    frameRate: { ideal: cfg.maxFramerate },
    ...(facingMode ? { facingMode } : {}),
  };
}

async function getUserMediaWithRetry(
  constraints: MediaStreamConstraints,
  retryDelayMs = 260,
): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    const name =
      err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
    const isTransientBusy =
      name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError';
    if (!isTransientBusy) throw err;
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    return await navigator.mediaDevices.getUserMedia(constraints);
  }
}

function createTttMatch(
  gameId: string,
  peerId: string,
  peerName: string,
  variant: TttVariant,
  myMark: TttMark,
): TttP2PGame {
  return {
    gameId,
    peerId,
    peerName,
    variant,
    round: 1,
    seq: 0,
    myMark,
    board: createEmptyBoard(),
    queues: { X: [], O: [] },
    turn: 'X',
    winner: null,
    winLine: null,
    scores: { me: 0, peer: 0, draws: 0 },
    rematchMe: false,
    rematchPeer: false,
  };
}

function advanceTttRound(game: TttP2PGame): TttP2PGame {
  return {
    ...game,
    round: game.round + 1,
    seq: 0,
    myMark: oppositeMark(game.myMark),
    board: createEmptyBoard(),
    queues: { X: [], O: [] },
    turn: 'X',
    winner: null,
    winLine: null,
    rematchMe: false,
    rematchPeer: false,
  };
}

function isValidTttQueue(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length <= 9 &&
    value.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 8)
  );
}

function parseTttLiveGame(
  data: Record<string, unknown>,
  senderId: string,
  senderName: string,
  resolveName: (id: string) => string,
): TttLiveGame | null {
  const gameId = typeof data.gameId === 'string' ? data.gameId : '';
  const playerXId = typeof data.playerXId === 'string' ? data.playerXId : '';
  const playerOId = typeof data.playerOId === 'string' ? data.playerOId : '';
  if (!gameId || !playerXId || !playerOId || playerXId === playerOId) return null;
  if (playerXId !== senderId && playerOId !== senderId) return null;

  const board = data.board;
  if (
    !Array.isArray(board) ||
    board.length !== 9 ||
    !board.every((c) => c === 'X' || c === 'O' || c === null)
  ) {
    return null;
  }

  const rawQueues =
    typeof data.queues === 'object' && data.queues !== null
      ? (data.queues as Record<string, unknown>)
      : null;
  if (!rawQueues || !isValidTttQueue(rawQueues.X) || !isValidTttQueue(rawQueues.O)) {
    return null;
  }

  const round =
    typeof data.round === 'number' && Number.isInteger(data.round) && data.round >= 1
      ? data.round
      : -1;
  const seq =
    typeof data.seq === 'number' && Number.isInteger(data.seq) && data.seq >= 0 ? data.seq : -1;
  if (round < 1 || seq < 0) return null;

  const turn: TttMark = data.turn === 'O' ? 'O' : 'X';
  const variant: TttVariant = data.variant === 'infinity' ? 'infinity' : 'classic';
  const winner: TttMark | 'draw' | null =
    data.winner === 'X' || data.winner === 'O' || data.winner === 'draw' ? data.winner : null;
  const winLine =
    Array.isArray(data.winLine) &&
    data.winLine.length === 3 &&
    data.winLine.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 8)
      ? (data.winLine as number[])
      : null;

  const rawScores =
    typeof data.scores === 'object' && data.scores !== null
      ? (data.scores as Record<string, unknown>)
      : {};
  const toCount = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

  const cleanName = (raw: unknown, id: string) => {
    if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 60);
    if (id === senderId && senderName) return senderName;
    return resolveName(id);
  };

  return {
    gameId,
    playerXId,
    playerXName: cleanName(data.playerXName, playerXId),
    playerOId,
    playerOName: cleanName(data.playerOName, playerOId),
    variant,
    round,
    seq,
    board: board as TttCell[],
    queues: { X: [...rawQueues.X], O: [...rawQueues.O] },
    turn,
    winner,
    winLine,
    scores: {
      X: toCount(rawScores.X),
      O: toCount(rawScores.O),
      draws: toCount(rawScores.draws),
    },
    updatedAt: Date.now(),
  };
}

interface InternalPeer {
  id: string;
  name: string;
  seen: number;
  polite: boolean;
  making: boolean;
  ignore: boolean;
  settingRemoteAnswer: boolean;
  attaching: boolean;
  needsNegotiation: boolean;
  supportsDcSignal: boolean;
  supportsBinFile: boolean;
  binVersion: number;
  supportsGzip: boolean;
  supportsResume: boolean;
  pendingAttachTimer: ReturnType<typeof setTimeout> | null;
  negotiateRetryTimer: ReturnType<typeof setTimeout> | null;
  negotiateRetries: number;
  rtt: number | null;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  fileDc: RTCDataChannel | null;
  via: Set<string>;
  announced: boolean;
  micMuted: boolean;
  camOff: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  iceDiag: {
    localHost: number;
    localSrflx: number;
    localRelay: number;
    remoteHost: number;
    remoteSrflx: number;
    remoteRelay: number;
  };
}

function createEmptyIceDiag(): InternalPeer['iceDiag'] {
  return {
    localHost: 0,
    localSrflx: 0,
    localRelay: 0,
    remoteHost: 0,
    remoteSrflx: 0,
    remoteRelay: 0,
  };
}

function recordIceCandidateType(
  peer: InternalPeer,
  side: 'local' | 'remote',
  candStr: string | undefined,
): void {
  if (!candStr) return;
  const match = /\btyp\s+(host|srflx|relay)\b/i.exec(candStr);
  if (!match) return;
  const typ = match[1].toLowerCase();
  if (side === 'local') {
    if (typ === 'host') peer.iceDiag.localHost += 1;
    else if (typ === 'srflx') peer.iceDiag.localSrflx += 1;
    else if (typ === 'relay') peer.iceDiag.localRelay += 1;
  } else {
    if (typ === 'host') peer.iceDiag.remoteHost += 1;
    else if (typ === 'srflx') peer.iceDiag.remoteSrflx += 1;
    else if (typ === 'relay') peer.iceDiag.remoteRelay += 1;
  }
}

function clearPendingAttachTimer(peer: InternalPeer): void {
  if (peer.pendingAttachTimer) {
    clearTimeout(peer.pendingAttachTimer);
    peer.pendingAttachTimer = null;
  }
}

function clearNegotiateRetryTimer(peer: InternalPeer): void {
  if (peer.negotiateRetryTimer) {
    clearTimeout(peer.negotiateRetryTimer);
    peer.negotiateRetryTimer = null;
  }
}

function clearPeerTimers(peer: InternalPeer): void {
  clearPendingAttachTimer(peer);
  clearNegotiateRetryTimer(peer);
}

function isTransceiverStopped(t: RTCRtpTransceiver): boolean {
  return (
    t.currentDirection === 'stopped' ||
    (t as RTCRtpTransceiver & { stopped?: boolean }).stopped === true
  );
}

function getSignalingState(pc: RTCPeerConnection): RTCSignalingState {
  return pc.signalingState;
}

function isPcClosed(pc: RTCPeerConnection): boolean {
  return pc.signalingState === 'closed';
}

function hasUnnegotiatedLocalTrack(
  peer: InternalPeer,
  loc: MediaStream | null,
): { missing: boolean; unassociated: boolean } {
  if (!loc || peer.pc.signalingState === 'closed') {
    return { missing: false, unassociated: false };
  }
  const liveLocal = loc.getTracks().filter((t) => t.readyState === 'live');
  if (liveLocal.length === 0) return { missing: false, unassociated: false };
  const transceivers =
    typeof peer.pc.getTransceivers === 'function' ? peer.pc.getTransceivers() : null;
  let missing = false;
  let unassociated = false;
  for (const track of liveLocal) {
    if (transceivers) {
      const tr = transceivers.find((t) => t.sender?.track === track);
      if (!tr) {
        missing = true;
        unassociated = true;
        continue;
      }
      // Do not loop forever if the remote peer explicitly rejected/stopped this m-line
      if (isTransceiverStopped(tr)) {
        continue;
      }
      if (tr.currentDirection !== 'sendrecv' && tr.currentDirection !== 'sendonly') {
        missing = true;
        if (tr.mid === null) unassociated = true;
      }
    } else if (!peer.pc.getSenders().some((s) => s.track === track)) {
      missing = true;
      unassociated = true;
    }
  }
  return { missing, unassociated };
}

interface PendingManualOffer {
  pc: RTCPeerConnection;
  dc: RTCDataChannel;
  code: string;
}

interface InternalCall {
  video: boolean;
  active: Set<string>;
  pending: Set<string>;
  startedAt: number;
  wakeLock: WakeLockSentinel | null;
  ringTimers: Map<string, ReturnType<typeof setTimeout>>;
}

interface IncomingTransfer {
  key: string;
  peerId: string;
  transferId: string;
  scope: 'room' | 'dm';
  senderName: string;
  fileName: string;
  mimeType: string;
  size: number;
  totalChunks: number;
  textPreview: string;
  chunks: Array<string | undefined>;
  got: number;
  receivedChars: number;
  lastEmit: number;
  updatedAt: number;
}

interface BinaryReceive {
  key: string; // `${peerId}:${transferId}`
  streamKey: string; // `${peerId}:${streamId}`
  peerId: string;
  transferId: string;
  streamId: number;
  thread: string;
  senderName: string;
  fileName: string;
  mimeType: string;
  safeMime: string;
  size: number;
  headerHash: string;
  startOffset: number;
  maxWireBytes: number;
  ackInterval: number;
  compressed: boolean;
  inline: boolean;
  textPreview: string;
  sink: ReceiveSink;
  receivedBytes: number; // wire bytes received in this stream
  writtenBytes: number; // total flushed/written bytes from byte 0
  progressBytes: number; // uncompressed bytes from byte 0 for progress bar & speed
  queuedBytes: number; // wire bytes queued in writeChain
  unackedBytes: number; // wire bytes not yet ACKed
  eofSeen: boolean;
  aborted: boolean;
  paused: boolean;
  writeChain: Promise<void>;
  lastEmitAt: number;
  lastEmitBytes: number;
  speedBps: number;
  gen: number;
}

interface OutgoingPeerSend {
  key: string; // `${peerId}:${transferId}`
  rowId: string; // `send:${peerId}:${transferId}`
  peerId: string;
  peerName: string;
  transferId: string;
  streamId: number;
  thread: string;
  fileName: string;
  size: number;
  mimeType: string;
  headerHash: string;
  startOffset: number;
  file: File;
  inline: boolean;
  compressed: boolean;
  flowWindow: number;
  sentBytes: number; // wire bytes sent in this stream
  ackedBytes: number; // wire bytes ACKed in this stream
  aborted: boolean;
  paused: boolean;
  wakeAck: (() => void) | null;
  resolveDone: ((ok: boolean, mode?: ReceiveStorageMode) => void) | null;
  offer: OutgoingFileOffer | null;
}

interface PausedReceiveRecord {
  transferId: string;
  rowId: string;
  roomHash: string;
  peerId: string;
  peerName: string;
  thread: string;
  fileName: string;
  mimeType: string;
  safeMime: string;
  size: number;
  headerHash: string;
  savedBytes: number;
  sink: ReceiveSink | null;
  opfsName?: string;
  storageMode: ReceiveStorageMode;
  reason: TransferPauseReason;
  resuming?: boolean;
  updatedAt: number;
}

interface PausedSendRecord {
  transferId: string;
  rowId: string;
  roomHash: string;
  peerId: string;
  peerName: string;
  thread: string;
  scope: 'room' | 'dm';
  file: File | null;
  fileName: string;
  mimeType: string;
  size: number;
  headerHash: string;
  savedBytes: number;
  reason: TransferPauseReason;
  resuming?: boolean;
  updatedAt: number;
}

interface OutgoingFileOffer {
  transferId: string;
  thread: string;
  scope: 'room' | 'dm';
  file: File;
  fileName: string;
  mimeType: string;
  size: number;
  headerHash: string;
  gzip: boolean;
  pendingPeers: Set<string>;
  activePeers: Set<string>;
  completedNames: string[];
  createdAt: number;
}

interface SentFileArchiveEntry {
  key: string; // `${peerId}:${transferId}`
  transferId: string;
  peerId: string;
  peerName: string;
  thread: string;
  scope: 'room' | 'dm';
  file: File;
  fileName: string;
  mimeType: string;
  size: number;
  headerHash: string;
  createdAt: number;
}

interface TaggedMqttClient {
  name: string;
  host: string;
  client: MqttClient;
}

type TypingEntry = { name: string; timer: ReturnType<typeof setTimeout> };

export function useMeshRoom() {
  const [settings, setSettingsState] = useState<Settings>(() => loadSettings());
  const settingsRef = useRef<Settings>(settings);
  settingsRef.current = settings;

  const [joined, setJoined] = useState(false);
  const [myId, setMyId] = useState(() => `peer_${randomHex(5)}`);
  const myIdRef = useRef(myId);
  myIdRef.current = myId;

  const [myName, setMyName] = useState('');
  const myNameRef = useRef('');
  myNameRef.current = myName;

  const [signalingMode, setSignalingMode] = useState<SignalingMode>(
    () => settings.signalingMode || 'cf',
  );
  const signalingModeRef = useRef<SignalingMode>(signalingMode);
  signalingModeRef.current = signalingMode;

  const [roomPassphrase, setRoomPassphrase] = useState('');
  const roomPassphraseRef = useRef('');
  roomPassphraseRef.current = roomPassphrase;
  const roomCryptoRef = useRef<RoomCrypto | null>(null);
  const encryptedByeRef = useRef<string | null>(null);

  const [cfState, setCfState] = useState<CfConnectionState>({ status: 'idle', error: null });
  const [turnStatus, setTurnStatus] = useState<TurnStatus>('idle');
  const turnStatusRef = useRef<TurnStatus>('idle');
  turnStatusRef.current = turnStatus;
  const activeIceServersRef = useRef<RTCIceServer[]>([...(ICE_CONFIG.iceServers || [])]);
  const turnExpiresAtRef = useRef(0);
  const cfWsRef = useRef<WebSocket | null>(null);
  const cfReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cfPingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cfAttemptsRef = useRef(0);
  const cfEverOpenedRef = useRef(false);
  const cfToastedErrorRef = useRef(false);

  const sessionGenRef = useRef(0);
  const signalChainsRef = useRef<Map<string, Promise<void>>>(new Map());
  const pendingManualOfferRef = useRef<PendingManualOffer | null>(null);
  const manualOfferSeqRef = useRef(0);

  const [customRoom, setCustomRoom] = useState<string | null>(null);
  const [activeRoomCode, setActiveRoomCode] = useState<string>(DEFAULT_ROOM);
  const activeRoomCodeRef = useRef<string>(DEFAULT_ROOM);
  activeRoomCodeRef.current = activeRoomCode;
  const baseTopicRef = useRef('');

  // Public room directory, Host controls, Knock & History sharing state
  const [roomVisibility, setRoomVisibility] = useState<RoomVisibility>('private');
  const roomVisibilityRef = useRef<RoomVisibility>('private');
  roomVisibilityRef.current = roomVisibility;
  const [publicRoomMeta, setPublicRoomMeta] = useState<{
    lobbyId: string;
    title: string;
    category: RoomCategory;
    maxPeers: number;
  } | null>(null);
  const publicRoomMetaRef = useRef<{
    lobbyId: string;
    title: string;
    category: RoomCategory;
    maxPeers: number;
  } | null>(null);
  publicRoomMetaRef.current = publicRoomMeta;
  const hostTokenRef = useRef<string>('');
  const [hostId, setHostId] = useState<string | null>(null);
  const hostIdRef = useRef<string | null>(null);
  hostIdRef.current = hostId;
  const lobbyWsRef = useRef<WebSocket | null>(null);
  const lobbyPingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lobbyReconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [incomingKnocks, setIncomingKnocks] = useState<KnockIncomingRequest[]>([]);
  const [blockedPeerIds, setBlockedPeerIds] = useState<string[]>([]);
  const blockedPeerIdsRef = useRef<Set<string>>(new Set());
  const [incomingHistoryRequests, setIncomingHistoryRequests] = useState<HistoryRequestPending[]>([]);
  const incomingHistoryRequestsRef = useRef<HistoryRequestPending[]>([]);
  incomingHistoryRequestsRef.current = incomingHistoryRequests;
  const [historyRequested, setHistoryRequested] = useState(false);
  const [historyReceivedFrom, setHistoryReceivedFrom] = useState<string | null>(null);
  const activeHistoryRequestIdRef = useRef<string | null>(null);
  const historyRequestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendRoomHistoryToPeerRef = useRef<
    (requestId: string, requesterId: string, requesterName: string, isAuto?: boolean) => void
  >(() => {});
  const leaveRoomRef = useRef<() => Promise<void>>(async () => {});

  const [activeView, setActiveView] = useState<ActiveView>('room');
  const activeViewRef = useRef<ActiveView>('room');
  activeViewRef.current = activeView;

  const [lastChat, setLastChat] = useState<string>('room');
  const lastChatRef = useRef<string>('room');
  lastChatRef.current = lastChat;

  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const peersRef = useRef<Map<string, InternalPeer>>(new Map());
  const peerNamesRef = useRef<Map<string, string>>(new Map());

  const [brokers, setBrokers] = useState<BrokerStatus[]>(() =>
    BROKERS.map((b) => ({ name: b.name, host: b.host, connected: false, peerCount: 0 })),
  );
  const mqttClientsRef = useRef<TaggedMqttClient[]>([]);
  const seenMidsRef = useRef<Set<string>>(new Set());
  const intervalsRef = useRef<Array<ReturnType<typeof setInterval>>>([]);
  const usedUrlsRef = useRef<string[]>([]);

  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({ room: [] });
  const messagesRef = useRef<Record<string, ChatMessage[]>>(messages);
  messagesRef.current = messages;
  const [dmIds, setDmIds] = useState<string[]>([]);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [typingByThread, setTypingByThread] = useState<Record<string, string[]>>({});
  const typingRef = useRef<Record<string, Record<string, TypingEntry>>>({});
  const transfersRef = useRef<Map<string, IncomingTransfer>>(new Map());
  const [transfers, setTransfers] = useState<TransferProgress[]>([]);

  // Binary large-file transfer state & refs
  const incomingOffersRef = useRef<Map<string, IncomingFileOffer>>(new Map());
  const [incomingOffers, setIncomingOffers] = useState<IncomingFileOffer[]>([]);
  const acceptingOffersRef = useRef<Set<string>>(new Set());
  const binReceivesByStreamRef = useRef<Map<string, BinaryReceive>>(new Map());
  const binReceivesByKeyRef = useRef<Map<string, BinaryReceive>>(new Map());
  const outgoingOffersRef = useRef<Map<string, OutgoingFileOffer>>(new Map());
  const activeBinSendsRef = useRef<Map<string, OutgoingPeerSend>>(new Map());
  const pendingReadyWaitersRef = useRef<
    Map<string, { peerId: string; resolve: (ready: { streamId: number; window: number } | null) => void }>
  >(new Map());
  const fileDcWaitersRef = useRef<Map<string, Array<(dc: RTCDataChannel | null) => void>>>(
    new Map(),
  );
  const sessionOpfsFilesRef = useRef<Set<string>>(new Set());
  const pausedReceivesRef = useRef<Map<string, PausedReceiveRecord>>(new Map());
  const pausedSendsRef = useRef<Map<string, PausedSendRecord>>(new Map());
  const sentFilesArchiveRef = useRef<Map<string, SentFileArchiveEntry>>(new Map());
  const nextStreamIdRef = useRef(1);
  const transferWakeLockRef = useRef<WakeLockSentinel | null>(null);
  const wakeLockRequestingRef = useRef(false);
  const handleBinaryFrameRef = useRef<(peer: InternalPeer, buf: ArrayBuffer) => void>(() => {});
  const abortPeerBinaryTransfersRef = useRef<(peerId: string, clearOffers: boolean) => void>(
    () => {},
  );
  const initiateReceiverResumeRef = useRef<
    (rec: PausedReceiveRecord, peer: InternalPeer) => Promise<void>
  >(async () => {});
  const runLargePeerSendRef = useRef<
    (
      offer: OutgoingFileOffer,
      peer: InternalPeer,
      streamId: number,
      rxWindow: number,
      useGzip: boolean,
      startOffset?: number,
    ) => void
  >(() => {});

  // Shared Clipboard & Map Meetup Pin
  const [clipboardSnippets, setClipboardSnippets] = useState<ClipboardSnippet[]>([]);
  const clipboardSnippetsRef = useRef<ClipboardSnippet[]>([]);
  clipboardSnippetsRef.current = clipboardSnippets;

  const [meetupPin, setMeetupPin] = useState<MeetupPin | null>(null);
  const meetupPinRef = useRef<MeetupPin | null>(null);
  meetupPinRef.current = meetupPin;

  // Call Quality stats delta tracker
  const prevCallStatsRef = useRef<{ at: number; bytesSent: number; bytesReceived: number } | null>(null);

  // Location state
  const [locConsented, setLocConsented] = useState<boolean>(() => loadLocConsent());
  const [locSharing, setLocSharing] = useState(false);
  const locSharingRef = useRef(false);
  const [myLoc, setMyLoc] = useState<PeerLocation | null>(null);
  const myLocRef = useRef<PeerLocation | null>(null);
  const [peerLocs, setPeerLocs] = useState<PeerLocation[]>([]);
  const peerLocsRef = useRef<Map<string, PeerLocation>>(new Map());
  const [locError, setLocError] = useState<string | null>(null);
  const locTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Call & Media state
  const [callState, setCallState] = useState<CallState | null>(null);
  const callRef = useRef<InternalCall | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const incomingCallRef = useRef<IncomingCall | null>(null);
  incomingCallRef.current = incomingCall;
  const pendingAcceptPeerRef = useRef<string | null>(null);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const remoteStreamsRef = useRef<Record<string, MediaStream>>({});
  const [streamVersion, setStreamVersion] = useState(0);

  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const facingModeRef = useRef<'user' | 'environment'>('user');
  const shareTrackRef = useRef<MediaStreamTrack | null>(null);
  const hadCamBeforeShareRef = useRef<boolean>(false);

  // Companion chat thread active inside CallView (suppresses unread for that thread)
  const callDrawerThreadRef = useRef<string | null>(null);

  // Tic-Tac-Toe P2P state
  const [tttGame, setTttGame] = useState<TttP2PGame | null>(null);
  const tttGameRef = useRef<TttP2PGame | null>(null);
  tttGameRef.current = tttGame;
  const [tttIncoming, setTttIncoming] = useState<TttIncomingInvite | null>(null);
  const tttIncomingRef = useRef<TttIncomingInvite | null>(null);
  tttIncomingRef.current = tttIncoming;
  const [tttOutgoing, setTttOutgoing] = useState<TttOutgoingInvite | null>(null);
  const tttOutgoingRef = useRef<TttOutgoingInvite | null>(null);
  tttOutgoingRef.current = tttOutgoing;
  const [tttLiveGames, setTttLiveGames] = useState<TttLiveGame[]>([]);
  const tttLiveGamesRef = useRef<Map<string, TttLiveGame>>(new Map());

  const updateTttGame = useCallback((next: TttP2PGame | null) => {
    tttGameRef.current = next;
    setTttGame(next);
  }, []);

  const updateTttIncoming = useCallback((next: TttIncomingInvite | null) => {
    tttIncomingRef.current = next;
    setTttIncoming(next);
  }, []);

  const updateTttOutgoing = useCallback((next: TttOutgoingInvite | null) => {
    tttOutgoingRef.current = next;
    setTttOutgoing(next);
  }, []);

  const syncTttLiveGames = useCallback(() => {
    setTttLiveGames(
      Array.from(tttLiveGamesRef.current.values()).sort((a, b) => b.updatedAt - a.updatedAt),
    );
  }, []);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const addToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = makeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const registerUrl = useCallback((url: string) => {
    usedUrlsRef.current.push(url);
    return url;
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettingsState((prev) => {
      const next = { ...prev, ...patch };
      settingsRef.current = next;
      saveSettings(next);
      return next;
    });
  }, []);

  const syncBrokers = useCallback(() => {
    const peerList = Array.from(peersRef.current.values());
    setBrokers(
      BROKERS.map((b) => {
        const entry = mqttClientsRef.current.find((c) => c.name === b.name);
        const connected = Boolean(entry?.client.connected);
        const peerCount = peerList.filter((p) => p.via.has(b.name)).length;
        return { name: b.name, host: b.host, connected, peerCount };
      }),
    );
  }, []);

  const isDcOpen = (peer: InternalPeer | undefined): boolean =>
    Boolean(peer?.dc && peer.dc.readyState === 'open');

  const sendToPeer = useCallback((peer: InternalPeer | undefined, payload: unknown): boolean => {
    if (!peer?.dc || peer.dc.readyState !== 'open') return false;
    try {
      peer.dc.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  const getLocalMediaFlags = useCallback(() => {
    const loc = localStreamRef.current;
    const mic = Boolean(loc?.getAudioTracks().some((t) => t.readyState === 'live' && t.enabled));
    const cam = Boolean(
      shareTrackRef.current ||
        loc?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled),
    );
    return { mic, cam };
  }, []);

  const broadcastMediaState = useCallback(
    (targetPeer?: InternalPeer) => {
      const payload = { type: 'media-state', ...getLocalMediaFlags() };
      if (targetPeer) {
        sendToPeer(targetPeer, payload);
        return;
      }
      const active = callRef.current?.active;
      if (!active || active.size === 0) return;
      active.forEach((id) => {
        sendToPeer(peersRef.current.get(id), payload);
      });
    },
    [getLocalMediaFlags, sendToPeer],
  );

  const buildTttStatePayload = useCallback((game: TttP2PGame) => {
    const meName = myNameRef.current || 'Player';
    const isX = game.myMark === 'X';
    return {
      type: 'ttt-state',
      senderId: myIdRef.current,
      gameId: game.gameId,
      playerXId: isX ? myIdRef.current : game.peerId,
      playerXName: isX ? meName : game.peerName,
      playerOId: isX ? game.peerId : myIdRef.current,
      playerOName: isX ? game.peerName : meName,
      variant: game.variant,
      round: game.round,
      seq: game.seq,
      board: game.board,
      queues: game.queues,
      turn: game.turn,
      winner: game.winner,
      winLine: game.winLine,
      scores: {
        X: isX ? game.scores.me : game.scores.peer,
        O: isX ? game.scores.peer : game.scores.me,
        draws: game.scores.draws,
      },
    };
  }, []);

  const broadcastTttState = useCallback(
    (game: TttP2PGame) => {
      const payload = buildTttStatePayload(game);
      peersRef.current.forEach((p) => {
        if (p.id !== game.peerId) {
          sendToPeer(p, payload);
        }
      });
    },
    [buildTttStatePayload, sendToPeer],
  );

  const broadcastTttEnd = useCallback(
    (game: TttP2PGame) => {
      const payload = {
        type: 'ttt-state-end',
        gameId: game.gameId,
        senderId: myIdRef.current,
      };
      peersRef.current.forEach((p) => {
        if (p.id !== game.peerId) {
          sendToPeer(p, payload);
        }
      });
    },
    [sendToPeer],
  );

  const syncPeers = useCallback(() => {
    const list: PeerInfo[] = Array.from(peersRef.current.values())
      .map((p) => ({
        id: p.id,
        name: p.name,
        connected: Boolean(p.dc && p.dc.readyState === 'open'),
        rtt: p.rtt,
        via: Array.from(p.via),
        seen: p.seen,
        connectionState: p.pc.iceConnectionState,
        micMuted: p.micMuted,
        camOff: p.camOff,
        localFingerprint: extractDtlsFingerprint(p.pc.localDescription?.sdp),
        remoteFingerprint: extractDtlsFingerprint(p.pc.remoteDescription?.sdp),
        iceDiag: {
          ...p.iceDiag,
          gatheringState: p.pc.iceGatheringState,
        },
      }))
      .sort((a, b) => {
        if (a.connected !== b.connected) return a.connected ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    setPeers(list);
    syncBrokers();
  }, [syncBrokers]);

  const syncCallState = useCallback(() => {
    const c = callRef.current;
    if (!c) {
      setCallState(null);
      return;
    }
    setCallState({
      video: c.video,
      activeIds: Array.from(c.active),
      pendingIds: Array.from(c.pending),
      startedAt: c.startedAt,
    });
  }, []);

  const syncPeerLocs = useCallback(() => {
    setPeerLocs(Array.from(peerLocsRef.current.values()));
  }, []);

  const syncTyping = useCallback((thread: string) => {
    const map = typingRef.current[thread] || {};
    const names = Object.values(map).map((e) => e.name);
    setTypingByThread((prev) => ({ ...prev, [thread]: names }));
  }, []);

  const publishMqttRaw = useCallback((topic: string, raw: string) => {
    if (!topic) return;
    mqttClientsRef.current.forEach(({ client }) => {
      if (client.connected) {
        try {
          client.publish(topic, raw);
        } catch {
          // Ignore transient publish failure
        }
      }
    });
  }, []);

  const publishMqtt = useCallback(
    (topic: string, payload: unknown) => {
      publishMqttRaw(topic, JSON.stringify(payload));
    },
    [publishMqttRaw],
  );

  const enqueueSignal = useCallback((key: string, task: () => Promise<void>): Promise<void> => {
    const prev = signalChainsRef.current.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(task);
    signalChainsRef.current.set(key, next);
    return next;
  }, []);

  const sendCfHello = useCallback(
    (to?: string) => {
      const gen = sessionGenRef.current;
      const key = to ? `cf:${to}` : 'cf:broadcast';
      enqueueSignal(key, async () => {
        if (sessionGenRef.current !== gen) return;
        const ws = cfWsRef.current;
        const cryptoCtx = roomCryptoRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN || !cryptoCtx) return;
        const encrypted = await encryptSignalPayload(cryptoCtx.aesKey, {
          type: 'hello',
          name: myNameRef.current || 'Guest',
        });
        if (sessionGenRef.current !== gen || ws.readyState !== WebSocket.OPEN) return;
        if (to) {
          ws.send(JSON.stringify({ type: 'signal', to, payload: encrypted }));
        } else {
          ws.send(JSON.stringify({ type: 'broadcast', payload: encrypted }));
        }
      });
    },
    [enqueueSignal],
  );

  const sendAlive = useCallback(() => {
    const mode = signalingModeRef.current;
    if (!baseTopicRef.current) return;
    const topic = `${baseTopicRef.current}/presence`;
    if (mode === 'mqtt') {
      publishMqtt(topic, {
        type: 'alive',
        id: myIdRef.current,
        name: myNameRef.current,
      });
      return;
    }
    if (mode === 'mqtt-enc') {
      const gen = sessionGenRef.current;
      const cryptoCtx = roomCryptoRef.current;
      if (!cryptoCtx) return;
      enqueueSignal('mqtt:presence', async () => {
        if (sessionGenRef.current !== gen || !baseTopicRef.current) return;
        const p = await encryptSignalPayload(cryptoCtx.aesKey, {
          type: 'alive',
          id: myIdRef.current,
          name: myNameRef.current,
        });
        if (sessionGenRef.current !== gen) return;
        publishMqtt(topic, { v: 1, p });
      });
    }
  }, [enqueueSignal, publishMqtt]);

  const scheduleNegotiationRef = useRef<(peer: InternalPeer) => void>(() => {});
  const scheduleNegotiationRetryRef = useRef<(peer: InternalPeer) => void>(() => {});

  const sendSignal = useCallback(
    (to: string, payload: Record<string, unknown>): boolean => {
      const mode = signalingModeRef.current;
      const target = peersRef.current.get(to);
      if (mode === 'manual') {
        // Renegotiate media tracks in-band over the open encrypted DataChannel
        return sendToPeer(target, { type: 'rtc-signal', payload });
      }
      // Prefer the already-open direct P2P DataChannel for renegotiation when both peers support it
      // and ICE is healthy (keeps SDP ordered with call-accept and avoids external relay drops/quota).
      const ice = target?.pc.iceConnectionState;
      if (
        target &&
        isDcOpen(target) &&
        target.supportsDcSignal &&
        ice !== 'failed' &&
        ice !== 'disconnected'
      ) {
        if (sendToPeer(target, { type: 'rtc-signal', payload })) {
          return true;
        }
      }
      if (mode === 'cf') {
        const wsNow = cfWsRef.current;
        if (!wsNow || wsNow.readyState !== WebSocket.OPEN || !roomCryptoRef.current) {
          return false;
        }
        const gen = sessionGenRef.current;
        const rollbackUnsentOffer = () => {
          if (payload.type !== 'offer') return;
          void enqueueSignal(`rtc:${to}`, async () => {
            if (sessionGenRef.current !== gen) return;
            const p = peersRef.current.get(to);
            if (!p || p.pc.signalingState !== 'have-local-offer') return;
            try {
              await p.pc.setLocalDescription({ type: 'rollback' });
            } catch {
              // Ignore rollback error
            }
            p.needsNegotiation = true;
            scheduleNegotiationRetryRef.current(p);
          });
        };
        void enqueueSignal(`cf:${to}`, async () => {
          if (sessionGenRef.current !== gen) return;
          const ws = cfWsRef.current;
          const cryptoCtx = roomCryptoRef.current;
          if (!ws || ws.readyState !== WebSocket.OPEN || !cryptoCtx) {
            rollbackUnsentOffer();
            return;
          }
          try {
            const encrypted = await encryptSignalPayload(cryptoCtx.aesKey, payload);
            if (sessionGenRef.current !== gen || ws.readyState !== WebSocket.OPEN) {
              if (sessionGenRef.current === gen) rollbackUnsentOffer();
              return;
            }
            ws.send(JSON.stringify({ type: 'signal', to, payload: encrypted }));
          } catch {
            rollbackUnsentOffer();
          }
        });
        return true;
      }
      if (!baseTopicRef.current) return false;
      const hasBroker = mqttClientsRef.current.some((c) => c.client.connected);
      const topic = `${baseTopicRef.current}/signal/${to}`;
      const envelope = {
        ...payload,
        from: myIdRef.current,
        name: myNameRef.current,
        mid: randomHex(8) + Date.now().toString(36),
      };
      if (mode === 'mqtt-enc') {
        const gen = sessionGenRef.current;
        const cryptoCtx = roomCryptoRef.current;
        if (!cryptoCtx || !hasBroker) return false;
        void enqueueSignal(`mqtt:${to}`, async () => {
          if (sessionGenRef.current !== gen) return;
          const p = await encryptSignalPayload(cryptoCtx.aesKey, envelope);
          if (sessionGenRef.current !== gen) return;
          publishMqtt(topic, { v: 1, p });
        });
        return true;
      }
      if (!hasBroker) return false;
      publishMqtt(topic, envelope);
      return true;
    },
    [enqueueSignal, publishMqtt, sendToPeer],
  );

  const announcePeerJoined = useCallback(
    (name: string) => {
      playJoinChime();
      addToast(`${name} joined the room`, 'info');
      try {
        navigator.vibrate?.(60);
        if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(`${name} joined`);
        }
      } catch {
        // Ignore notification errors
      }
    },
    [addToast],
  );

  const applySenderBitrate = useCallback(
    async (sender: RTCRtpSender, q: VideoQuality, isScreen = false) => {
      if (!sender.track || sender.track.kind !== 'video') return;
      try {
        const params = sender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        const cfg = RES_MAP[q];
        params.encodings = params.encodings.map((enc) => {
          const next = { ...enc };
          if (isScreen) {
            next.maxBitrate = 2_000_000;
            delete next.maxFramerate;
          } else if (cfg.maxBitrate === null) {
            delete next.maxBitrate;
            delete next.maxFramerate;
          } else {
            next.maxBitrate = cfg.maxBitrate;
            next.maxFramerate = cfg.maxFramerate;
          }
          return next;
        });
        await sender.setParameters(params);
      } catch {
        // Ignore if browser rejects setParameters prior to initial negotiation
      }
    },
    [],
  );

  const applyBitrateToPeer = useCallback(
    (peer: InternalPeer, q?: VideoQuality) => {
      const quality = q ?? settingsRef.current.q;
      peer.pc.getSenders().forEach((sender) => {
        if (sender.track && sender.track.kind === 'video') {
          const isScreen = sender.track === shareTrackRef.current;
          void applySenderBitrate(sender, quality, isScreen);
        }
      });
    },
    [applySenderBitrate],
  );

  const stopPreview = useCallback(() => {
    if (previewStreamRef.current) {
      previewStreamRef.current.getTracks().forEach((t) => t.stop());
      previewStreamRef.current = null;
      setPreviewStream(null);
    }
  }, []);

  const startPreview = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      addToast('Camera preview requires HTTPS or localhost.', 'error');
      return;
    }
    if (previewStreamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: buildVideoConstraints(settingsRef.current.q, 'user'),
      });
      previewStreamRef.current = stream;
      setPreviewStream(stream);
    } catch {
      addToast('Camera permission was denied.', 'error');
    }
  }, [addToast]);

  const removeLocalTracksFromPeer = useCallback((p: InternalPeer, tracks: MediaStreamTrack[]) => {
    if (tracks.length === 0 || p.pc.signalingState === 'closed') return;
    const wasAttaching = p.attaching;
    p.attaching = true;
    let removed = false;
    try {
      p.pc.getSenders().forEach((sender) => {
        if (sender.track && tracks.includes(sender.track)) {
          try {
            p.pc.removeTrack(sender);
            removed = true;
          } catch {
            // Ignore closed PC errors
          }
        }
      });
    } finally {
      p.attaching = wasAttaching;
    }
    if (!wasAttaching && removed) {
      p.needsNegotiation = true;
      scheduleNegotiationRef.current(p);
    }
  }, []);

  const endCall = useCallback(
    (notify = true) => {
      pendingAcceptPeerRef.current = null;
      const activeCall = callRef.current;
      if (activeCall) {
        activeCall.ringTimers.forEach((timer) => clearTimeout(timer));
        activeCall.ringTimers.clear();
      }
      if (notify && activeCall) {
        const recipients = new Set([...activeCall.active, ...activeCall.pending]);
        recipients.forEach((id) => {
          sendToPeer(peersRef.current.get(id), { type: 'call-end', senderId: myIdRef.current });
        });
      }
      peersRef.current.forEach((p) => {
        p.micMuted = false;
        p.camOff = false;
        clearPeerTimers(p);
        p.negotiateRetries = 0;
      });

      const loc = localStreamRef.current;
      if (loc) {
        const tracks = loc.getTracks();
        peersRef.current.forEach((p) => removeLocalTracksFromPeer(p, tracks));
        tracks.forEach((t) => t.stop());
      }

      if (shareTrackRef.current) {
        try {
          shareTrackRef.current.stop();
        } catch {
          // Ignore
        }
        shareTrackRef.current = null;
      }

      if (activeCall?.wakeLock) {
        activeCall.wakeLock.release().catch(() => {});
      }

      localStreamRef.current = null;
      setLocalStream(null);
      remoteStreamsRef.current = {};
      setRemoteStreams({});
      callRef.current = null;
      setCallState(null);
      setIsScreenSharing(false);
      setMicEnabled(true);
      setCamEnabled(true);
      hadCamBeforeShareRef.current = false;
      setStreamVersion((v) => v + 1);

      if (activeViewRef.current === 'call') {
        setActiveView(lastChatRef.current || 'room');
      }
      syncPeers();
    },
    [removeLocalTracksFromPeer, sendToPeer, syncPeers],
  );

  const updateRemoteStreamTracks = useCallback((id: string, nextTracks: MediaStreamTrack[]) => {
    const live = nextTracks.filter((t) => t.readyState === 'live');
    const prev = remoteStreamsRef.current[id];
    const bump = () => setStreamVersion((v) => v + 1);
    if (live.length === 0) {
      if (prev) {
        const copy = { ...remoteStreamsRef.current };
        delete copy[id];
        remoteStreamsRef.current = copy;
        setRemoteStreams(copy);
        bump();
      }
      return;
    }
    const prevIds = prev
      ? prev
          .getTracks()
          .map((t) => t.id)
          .sort()
          .join(',')
      : '';
    const nextIds = live
      .map((t) => t.id)
      .sort()
      .join(',');
    live.forEach((t) => {
      t.onmute = bump;
      t.onunmute = bump;
      t.onended = () => {
        const cur = remoteStreamsRef.current[id];
        if (!cur) return;
        const remaining = cur.getTracks().filter((tr) => tr.id !== t.id && tr.readyState === 'live');
        if (remaining.length === cur.getTracks().length) return;
        const copy = { ...remoteStreamsRef.current };
        if (remaining.length === 0) {
          delete copy[id];
        } else {
          copy[id] = new MediaStream(remaining);
        }
        remoteStreamsRef.current = copy;
        setRemoteStreams(copy);
        bump();
      };
    });
    if (prev && prevIds === nextIds) {
      bump();
      return;
    }
    // Always create a new MediaStream reference when the track set changes so <video> rebinds
    // reliably (prevents Safari/iOS and Android from staying audio-only when video arrives later).
    const stream = new MediaStream(live);
    remoteStreamsRef.current = { ...remoteStreamsRef.current, [id]: stream };
    setRemoteStreams({ ...remoteStreamsRef.current });
    bump();
  }, []);

  const mergeRemoteTrack = useCallback(
    (id: string, track: MediaStreamTrack) => {
      if (track.readyState === 'ended') return;
      const prev = remoteStreamsRef.current[id];
      const kept = prev
        ? prev
            .getTracks()
            .filter((t) => t.readyState === 'live' && t.id !== track.id && t.kind !== track.kind)
        : [];
      updateRemoteStreamTracks(id, [...kept, track]);
    },
    [updateRemoteStreamTracks],
  );

  const syncRemoteStreamFromPeer = useCallback(
    (peer: InternalPeer) => {
      const inCall = Boolean(
        callRef.current &&
          (callRef.current.active.has(peer.id) || callRef.current.pending.has(peer.id)),
      );
      if (!inCall || peer.pc.signalingState === 'closed') return;
      if (typeof peer.pc.getTransceivers !== 'function') return;
      const transceivers = peer.pc.getTransceivers();
      const byKind = new Map<string, MediaStreamTrack>();
      for (const t of transceivers) {
        const dir = t.currentDirection;
        if (dir !== 'recvonly' && dir !== 'sendrecv') continue;
        const tr = t.receiver?.track;
        if (tr && tr.readyState === 'live') {
          byKind.set(tr.kind, tr);
        }
      }
      if (
        byKind.size > 0 ||
        (peer.pc.signalingState === 'stable' &&
          transceivers.length > 0 &&
          Boolean(remoteStreamsRef.current[peer.id]))
      ) {
        updateRemoteStreamTracks(peer.id, Array.from(byKind.values()));
      }
    },
    [updateRemoteStreamTracks],
  );

  const attachLocalTracks = useCallback(
    async (peer: InternalPeer, opts?: { forAnswer?: boolean }) => {
      const run = async (forAnswer: boolean) => {
        const loc = localStreamRef.current;
        if (
          !loc ||
          peer.pc.signalingState === 'closed' ||
          !callRef.current?.active.has(peer.id)
        ) {
          return;
        }
        const wasAttaching = peer.attaching;
        peer.attaching = true;
        peer.negotiateRetries = 0;
        let changed = false;
        const usedTransceivers = new Set<RTCRtpTransceiver>();
        try {
          const tracks = loc.getTracks().filter((t) => t.readyState === 'live');
          for (const track of tracks) {
            if (
              isPcClosed(peer.pc) ||
              !callRef.current?.active.has(peer.id)
            ) {
              return;
            }
            const transceivers =
              typeof peer.pc.getTransceivers === 'function' ? peer.pc.getTransceivers() : null;
            const existingSender = peer.pc.getSenders().find((s) => s.track === track);
            if (existingSender) {
              if (transceivers) {
                const existingTr = transceivers.find((t) => t.sender === existingSender);
                if (existingTr) {
                  usedTransceivers.add(existingTr);
                  if (
                    !isTransceiverStopped(existingTr) &&
                    (existingTr.direction === 'recvonly' || existingTr.direction === 'inactive')
                  ) {
                    existingTr.direction = 'sendrecv';
                    changed = true;
                  }
                }
              }
              if (track.kind === 'video') {
                void applySenderBitrate(
                  existingSender,
                  settingsRef.current.q,
                  track === shareTrackRef.current,
                );
              }
              continue;
            }

            // Reuse an existing non-stopped transceiver of the same kind (e.g. inbound offer
            // m-line when answering, or an inactive slot left over from a previous call).
            let attached = false;
            if (transceivers) {
              const reusable =
                transceivers.find(
                  (t) =>
                    !usedTransceivers.has(t) &&
                    !isTransceiverStopped(t) &&
                    !t.sender.track &&
                    t.mid !== null &&
                    t.receiver.track?.kind === track.kind,
                ) ||
                transceivers.find(
                  (t) =>
                    !usedTransceivers.has(t) &&
                    !isTransceiverStopped(t) &&
                    !t.sender.track &&
                    t.receiver.track?.kind === track.kind,
                );
              if (reusable) {
                try {
                  await reusable.sender.replaceTrack(track);
                  if (
                    isPcClosed(peer.pc) ||
                    !callRef.current?.active.has(peer.id)
                  ) {
                    return;
                  }
                  if (typeof reusable.sender.setStreams === 'function') {
                    try {
                      reusable.sender.setStreams(loc);
                    } catch {
                      // Ignore setStreams unsupported errors
                    }
                  }
                  if (
                    !isTransceiverStopped(reusable) &&
                    (reusable.direction === 'recvonly' || reusable.direction === 'inactive')
                  ) {
                    reusable.direction = 'sendrecv';
                  }
                  usedTransceivers.add(reusable);
                  changed = true;
                  attached = true;
                  if (track.kind === 'video') {
                    void applySenderBitrate(
                      reusable.sender,
                      settingsRef.current.q,
                      track === shareTrackRef.current,
                    );
                  }
                } catch {
                  // Fall back to addTrack below
                }
              }
            }

            if (!attached) {
              try {
                const sender = peer.pc.addTrack(track, loc);
                changed = true;
                if (transceivers) {
                  const addedTr = peer.pc.getTransceivers().find((t) => t.sender === sender);
                  if (addedTr) usedTransceivers.add(addedTr);
                }
                if (track.kind === 'video') {
                  void applySenderBitrate(
                    sender,
                    settingsRef.current.q,
                    track === shareTrackRef.current,
                  );
                }
              } catch {
                // Ignore duplicate addTrack errors
              }
            }
          }
        } finally {
          peer.attaching = wasAttaching;
        }

        if (
          !wasAttaching &&
          !forAnswer &&
          !isPcClosed(peer.pc) &&
          callRef.current?.active.has(peer.id)
        ) {
          const { missing } = hasUnnegotiatedLocalTrack(peer, localStreamRef.current);
          if (changed || missing || peer.needsNegotiation) {
            peer.needsNegotiation = true;
            scheduleNegotiationRef.current(peer);
          }
        }
      };

      // When called from handleSignal (forAnswer), we are already inside the per-peer rtc queue.
      if (opts?.forAnswer) {
        return run(true);
      }
      const gen = sessionGenRef.current;
      return enqueueSignal(`rtc:${peer.id}`, async () => {
        if (sessionGenRef.current !== gen) return;
        const current = peersRef.current.get(peer.id);
        if (!current || current !== peer) return;
        await run(false);
      });
    },
    [applySenderBitrate, enqueueSignal],
  );

  const armPendingAttachFallback = useCallback(
    (peer: InternalPeer) => {
      clearPendingAttachTimer(peer);
      const gen = sessionGenRef.current;
      peer.pendingAttachTimer = setTimeout(() => {
        peer.pendingAttachTimer = null;
        if (sessionGenRef.current !== gen) return;
        const current = peersRef.current.get(peer.id);
        if (!current || current !== peer || peer.pc.signalingState === 'closed') return;
        if (!callRef.current?.active.has(peer.id) || !localStreamRef.current) return;
        const { missing } = hasUnnegotiatedLocalTrack(peer, localStreamRef.current);
        if (missing) {
          void attachLocalTracks(peer);
        }
      }, CALLEE_ATTACH_FALLBACK_MS);
    },
    [attachLocalTracks],
  );

  const ensureLocalMedia = useCallback(
    async (video: boolean): Promise<MediaStream> => {
      const hadPreview = Boolean(previewStreamRef.current);
      const retryDelayMs = hadPreview ? 320 : 220;
      stopPreview();
      if (localStreamRef.current) {
        const hasLiveVideo = localStreamRef.current
          .getVideoTracks()
          .some((t) => t.readyState === 'live');
        if (video && !hasLiveVideo) {
          try {
            const vs = await getUserMediaWithRetry(
              { video: buildVideoConstraints(settingsRef.current.q, facingModeRef.current) },
              retryDelayMs,
            );
            const vt = vs.getVideoTracks()[0];
            if (!localStreamRef.current) {
              vs.getTracks().forEach((t) => t.stop());
              throw new Error('Call ended');
            }
            if (vt) {
              localStreamRef.current
                .getVideoTracks()
                .filter((t) => t.readyState !== 'live')
                .forEach((dead) => localStreamRef.current?.removeTrack(dead));
              localStreamRef.current.addTrack(vt);
              peersRef.current.forEach((p) => {
                if (callRef.current?.active.has(p.id)) {
                  void attachLocalTracks(p);
                }
              });
              setCamEnabled(true);
              setStreamVersion((v) => v + 1);
              broadcastMediaState();
            }
          } catch (upgradeErr) {
            if (!localStreamRef.current) throw upgradeErr;
            addToast('Could not enable camera; continuing with audio.', 'error');
          }
        }
        return localStreamRef.current;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        addToast('Camera and microphone require HTTPS or localhost.', 'error');
        throw new Error('MediaDevices unavailable');
      }

      try {
        const stream = await getUserMediaWithRetry(
          {
            audio: true,
            video: video ? buildVideoConstraints(settingsRef.current.q, facingModeRef.current) : false,
          },
          retryDelayMs,
        );
        localStreamRef.current = stream;
        setLocalStream(stream);
        setMicEnabled(stream.getAudioTracks().some((t) => t.enabled));
        setCamEnabled(video && stream.getVideoTracks().some((t) => t.enabled));
        setStreamVersion((v) => v + 1);
        return stream;
      } catch (err) {
        if (video) {
          try {
            const audioOnly = await getUserMediaWithRetry({ audio: true, video: false }, 220);
            localStreamRef.current = audioOnly;
            setLocalStream(audioOnly);
            setMicEnabled(audioOnly.getAudioTracks().some((t) => t.enabled));
            setCamEnabled(false);
            setStreamVersion((v) => v + 1);
            addToast('Camera unavailable; joined with audio only.', 'info');
            return audioOnly;
          } catch {
            // Fall through to permission error
          }
        }
        addToast('Camera or microphone permission denied.', 'error');
        throw err;
      }
    },
    [addToast, attachLocalTracks, broadcastMediaState, stopPreview],
  );

  const openCallStage = useCallback(() => {
    const c = callRef.current;
    if (c && !c.wakeLock && 'wakeLock' in navigator) {
      navigator.wakeLock
        .request('screen')
        .then((wl) => {
          if (callRef.current === c) {
            c.wakeLock = wl;
            wl.addEventListener('release', () => {
              if (callRef.current === c) c.wakeLock = null;
            });
          } else {
            wl.release().catch(() => {});
          }
        })
        .catch(() => {});
    }
    setActiveView('call');
    syncCallState();
  }, [syncCallState]);

  const appendMessage = useCallback((thread: string, msg: ChatMessage) => {
    setMessages((prev) => {
      const existing = prev[thread] || [];
      if (msg.id && existing.some((m) => m.id === msg.id)) {
        return prev;
      }
      return {
        ...prev,
        [thread]: [...existing, msg],
      };
    });
    if (thread !== 'room') {
      setDmIds((prev) => (prev.includes(thread) ? prev : [...prev, thread]));
    }
    const isVisibleInMain = activeViewRef.current === thread;
    const isVisibleInCallDrawer =
      activeViewRef.current === 'call' && callDrawerThreadRef.current === thread;

    if (msg.from !== myIdRef.current && !isVisibleInMain && !isVisibleInCallDrawer) {
      setUnread((prev) => ({ ...prev, [thread]: (prev[thread] || 0) + 1 }));
    }
  }, []);

  const upsertTransfer = useCallback((item: TransferProgress | null, removeId?: string) => {
    setTransfers((prev) => {
      if (removeId) return prev.filter((t) => t.id !== removeId);
      if (!item) return prev;
      const idx = prev.findIndex((t) => t.id === item.id);
      if (idx === -1) return [...prev, item];
      const next = [...prev];
      next[idx] = item;
      return next;
    });
  }, []);

  const syncIncomingOffers = useCallback(() => {
    setIncomingOffers(
      Array.from(incomingOffersRef.current.values()).sort((a, b) => a.ts - b.ts),
    );
  }, []);

  const syncTransferWakeLock = useCallback(() => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    const hasActive =
      activeBinSendsRef.current.size > 0 || binReceivesByKeyRef.current.size > 0;
    if (!hasActive) {
      const wl = transferWakeLockRef.current;
      transferWakeLockRef.current = null;
      if (wl) {
        wl.release().catch(() => {});
      }
      return;
    }
    if (
      typeof document !== 'undefined' &&
      document.visibilityState !== 'visible'
    ) {
      return;
    }
    if (transferWakeLockRef.current || wakeLockRequestingRef.current) return;
    wakeLockRequestingRef.current = true;
    const gen = sessionGenRef.current;
    navigator.wakeLock
      .request('screen')
      .then((wl) => {
        wakeLockRequestingRef.current = false;
        const stillActive =
          sessionGenRef.current === gen &&
          (activeBinSendsRef.current.size > 0 || binReceivesByKeyRef.current.size > 0);
        if (!stillActive) {
          wl.release().catch(() => {});
          return;
        }
        transferWakeLockRef.current = wl;
        wl.addEventListener('release', () => {
          if (transferWakeLockRef.current === wl) {
            transferWakeLockRef.current = null;
          }
        });
      })
      .catch(() => {
        wakeLockRequestingRef.current = false;
      });
  }, []);

  const allocateStreamId = useCallback((peerId: string): number => {
    for (let i = 0; i < 64; i++) {
      const id = nextStreamIdRef.current;
      nextStreamIdRef.current = id >= 0xfffffffe ? 1 : id + 1;
      if (!binReceivesByStreamRef.current.has(`${peerId}:${id}`)) {
        return id;
      }
    }
    const fallback = nextStreamIdRef.current;
    nextStreamIdRef.current = fallback >= 0xfffffffe ? 1 : fallback + 1;
    return fallback;
  }, []);

  const refreshOutgoingOfferRow = useCallback(
    (offer: OutgoingFileOffer) => {
      const rowId = `offer:${offer.transferId}`;
      if (offer.pendingPeers.size > 0) {
        let peerName: string | undefined;
        if (offer.pendingPeers.size === 1) {
          const onlyId = Array.from(offer.pendingPeers)[0];
          peerName = peersRef.current.get(onlyId)?.name || peerNamesRef.current.get(onlyId);
        }
        upsertTransfer({
          id: rowId,
          thread: offer.thread,
          fileName: offer.fileName,
          direction: 'sending',
          status: 'offer-out',
          progress: 0,
          size: offer.size,
          waitingCount: offer.pendingPeers.size,
          peerName,
          cancellable: true,
        });
      } else {
        upsertTransfer(null, rowId);
      }
      if (offer.pendingPeers.size === 0 && offer.activePeers.size === 0) {
        outgoingOffersRef.current.delete(offer.transferId);
      }
    },
    [upsertTransfer],
  );

  const resolveFileDcWaiters = useCallback((peerId: string, dc: RTCDataChannel | null) => {
    const waiters = fileDcWaitersRef.current.get(peerId);
    if (!waiters || waiters.length === 0) return;
    fileDcWaitersRef.current.delete(peerId);
    waiters.forEach((fn) => fn(dc));
  }, []);

  const getActiveRoomHash = useCallback(
    () => roomCryptoRef.current?.roomHash || baseTopicRef.current || signalingModeRef.current,
    [],
  );

  const pauseBinaryReceive = useCallback(
    async (
      recv: BinaryReceive,
      reason: TransferPauseReason,
      notifyPeer: boolean,
      toastMsg?: string,
    ) => {
      if (recv.aborted || recv.paused) return;
      recv.paused = true;
      binReceivesByStreamRef.current.delete(recv.streamKey);
      binReceivesByKeyRef.current.delete(recv.key);
      syncTransferWakeLock();

      if (notifyPeer) {
        sendToPeer(peersRef.current.get(recv.peerId), {
          type: 'file-pause',
          transferId: recv.transferId,
          role: 'receiver',
          reason,
        });
      }

      try {
        await recv.writeChain;
        await recv.sink.flush();
      } catch {
        // Any flush error will be handled below via savedBytes / release
      }
      recv.aborted = true;

      const savedBytes = Math.min(recv.size, recv.writtenBytes);
      const storageMode = recv.sink.mode;
      const opfsName = recv.sink.opfsName;
      let keptSink: ReceiveSink | null = recv.sink;

      if (storageMode === 'opfs' && opfsName) {
        if (recv.sink.release) {
          await recv.sink.release().catch(() => {});
        }
        keptSink = null;
        upsertResumableLedgerEntry({
          id: `recv:${recv.transferId}`,
          role: 'recv',
          transferId: recv.transferId,
          roomHash: getActiveRoomHash(),
          peerId: recv.peerId,
          peerName: recv.senderName,
          thread: recv.thread,
          fileName: recv.fileName,
          mimeType: recv.mimeType,
          size: recv.size,
          headerHash: recv.headerHash,
          opfsName,
          savedBytes,
          updatedAt: Date.now(),
        });
      }

      pausedReceivesRef.current.set(recv.transferId, {
        transferId: recv.transferId,
        rowId: recv.key,
        roomHash: getActiveRoomHash(),
        peerId: recv.peerId,
        peerName: recv.senderName,
        thread: recv.thread,
        fileName: recv.fileName,
        mimeType: recv.mimeType,
        safeMime: recv.safeMime,
        size: recv.size,
        headerHash: recv.headerHash,
        savedBytes,
        sink: keptSink,
        opfsName,
        storageMode,
        reason,
        updatedAt: Date.now(),
      });

      const pct = recv.size > 0 ? Math.min(99, Math.round((savedBytes / recv.size) * 100)) : 0;
      upsertTransfer({
        id: recv.key,
        thread: recv.thread,
        fileName: recv.fileName,
        direction: 'receiving',
        status: 'paused',
        progress: pct,
        senderName: recv.senderName,
        size: recv.size,
        transferredBytes: savedBytes,
        storageMode,
        resumable: true,
        pauseReason: reason,
        cancellable: true,
      });

      if (toastMsg) {
        addToast(toastMsg, 'info');
      }
    },
    [addToast, getActiveRoomHash, sendToPeer, syncTransferWakeLock, upsertTransfer],
  );

  const pauseOutgoingPeerSend = useCallback(
    (
      sendRec: OutgoingPeerSend,
      reason: TransferPauseReason,
      notifyPeer: boolean,
      toastMsg?: string,
    ) => {
      if (sendRec.aborted) return;
      sendRec.aborted = true;
      sendRec.paused = true;
      activeBinSendsRef.current.delete(sendRec.key);
      if (sendRec.offer) {
        sendRec.offer.activePeers.delete(sendRec.peerId);
        refreshOutgoingOfferRow(sendRec.offer);
      }
      const wake = sendRec.wakeAck;
      sendRec.wakeAck = null;
      wake?.();
      const done = sendRec.resolveDone;
      sendRec.resolveDone = null;
      done?.(false);
      syncTransferWakeLock();

      const savedBytes = Math.min(sendRec.size, sendRec.ackedBytes);
      if (notifyPeer) {
        sendToPeer(peersRef.current.get(sendRec.peerId), {
          type: 'file-pause',
          transferId: sendRec.transferId,
          role: 'sender',
          reason,
        });
      }

      const scope = sendRec.thread === 'room' ? 'room' : 'dm';
      const roomHash = getActiveRoomHash();
      pausedSendsRef.current.set(sendRec.transferId, {
        transferId: sendRec.transferId,
        rowId: sendRec.rowId,
        roomHash,
        peerId: sendRec.peerId,
        peerName: sendRec.peerName,
        thread: sendRec.thread,
        scope,
        file: sendRec.file,
        fileName: sendRec.fileName,
        mimeType: sendRec.mimeType,
        size: sendRec.size,
        headerHash: sendRec.headerHash,
        savedBytes,
        reason,
        updatedAt: Date.now(),
      });

      if (sendRec.headerHash && sendRec.size > INLINE_FILE_MAX_BYTES) {
        upsertResumableLedgerEntry({
          id: `send:${sendRec.transferId}`,
          role: 'send',
          transferId: sendRec.transferId,
          roomHash,
          peerId: sendRec.peerId,
          peerName: sendRec.peerName,
          thread: sendRec.thread,
          fileName: sendRec.fileName,
          mimeType: sendRec.mimeType,
          size: sendRec.size,
          headerHash: sendRec.headerHash,
          savedBytes,
          updatedAt: Date.now(),
        });
      }

      const pct = sendRec.size > 0 ? Math.min(99, Math.round((savedBytes / sendRec.size) * 100)) : 0;
      upsertTransfer({
        id: sendRec.rowId,
        thread: sendRec.thread,
        fileName: sendRec.fileName,
        direction: 'sending',
        status: 'paused',
        progress: pct,
        peerName: sendRec.peerName,
        size: sendRec.size,
        transferredBytes: savedBytes,
        resumable: true,
        pauseReason: reason,
        cancellable: true,
      });

      if (toastMsg) {
        addToast(toastMsg, 'info');
      }
    },
    [addToast, getActiveRoomHash, refreshOutgoingOfferRow, sendToPeer, syncTransferWakeLock, upsertTransfer],
  );

  const abortBinaryReceive = useCallback(
    (
      recv: BinaryReceive,
      notifyPeer: boolean,
      reason?: string,
      toastMsg?: string,
      toastTone: ToastItem['tone'] = 'info',
    ) => {
      if (recv.aborted) return;
      recv.aborted = true;
      binReceivesByStreamRef.current.delete(recv.streamKey);
      binReceivesByKeyRef.current.delete(recv.key);
      pausedReceivesRef.current.delete(recv.transferId);
      removeResumableLedgerEntry('recv', recv.transferId);
      upsertTransfer(null, recv.key);
      void recv.sink.abort();
      syncTransferWakeLock();
      if (notifyPeer) {
        sendToPeer(peersRef.current.get(recv.peerId), {
          type: 'file-cancel',
          transferId: recv.transferId,
          role: 'receiver',
          reason: reason || 'cancelled',
        });
      }
      if (toastMsg) {
        addToast(toastMsg, toastTone);
      }
    },
    [addToast, sendToPeer, syncTransferWakeLock, upsertTransfer],
  );

  const abortOutgoingPeerSend = useCallback(
    (
      sendRec: OutgoingPeerSend,
      notifyPeer: boolean,
      reason?: string,
      toastMsg?: string,
      toastTone: ToastItem['tone'] = 'info',
    ) => {
      if (sendRec.aborted) return;
      sendRec.aborted = true;
      activeBinSendsRef.current.delete(sendRec.key);
      pausedSendsRef.current.delete(sendRec.transferId);
      removeResumableLedgerEntry('send', sendRec.transferId);
      upsertTransfer(null, sendRec.rowId);
      if (sendRec.offer) {
        sendRec.offer.activePeers.delete(sendRec.peerId);
        refreshOutgoingOfferRow(sendRec.offer);
      }
      const wake = sendRec.wakeAck;
      sendRec.wakeAck = null;
      wake?.();
      const done = sendRec.resolveDone;
      sendRec.resolveDone = null;
      done?.(false);
      syncTransferWakeLock();
      if (notifyPeer) {
        sendToPeer(peersRef.current.get(sendRec.peerId), {
          type: 'file-cancel',
          transferId: sendRec.transferId,
          role: 'sender',
          reason: reason || 'cancelled',
        });
      }
      if (toastMsg) {
        addToast(toastMsg, toastTone);
      }
    },
    [addToast, refreshOutgoingOfferRow, sendToPeer, syncTransferWakeLock, upsertTransfer],
  );

  const abortPeerBinaryTransfers = useCallback(
    (peerId: string, clearOffers: boolean) => {
      const peer = peersRef.current.get(peerId);
      const canResumePeer = Boolean(peer?.supportsResume);

      const receivesToHandle: BinaryReceive[] = [];
      binReceivesByKeyRef.current.forEach((recv) => {
        if (recv.peerId === peerId) receivesToHandle.push(recv);
      });
      receivesToHandle.forEach((recv) => {
        const resumable =
          !recv.inline && !recv.compressed && recv.size > INLINE_FILE_MAX_BYTES && (canResumePeer || recv.sink.mode === 'opfs');
        if (resumable) {
          void pauseBinaryReceive(
            recv,
            'disconnected',
            false,
            `${recv.fileName} paused after connection drop — will auto-resume when ${recv.senderName} reconnects.`,
          );
        } else {
          abortBinaryReceive(
            recv,
            false,
            'disconnected',
            recv.inline ? undefined : `Transfer interrupted: ${recv.fileName}.`,
            'error',
          );
        }
      });

      const sendsToHandle: OutgoingPeerSend[] = [];
      activeBinSendsRef.current.forEach((sendRec) => {
        if (sendRec.peerId === peerId) sendsToHandle.push(sendRec);
      });
      sendsToHandle.forEach((sendRec) => {
        const resumable =
          !sendRec.inline &&
          !sendRec.compressed &&
          sendRec.size > INLINE_FILE_MAX_BYTES &&
          (canResumePeer || Boolean(sendRec.headerHash));
        if (resumable) {
          pauseOutgoingPeerSend(
            sendRec,
            'disconnected',
            false,
            `Sending ${sendRec.fileName} paused — will auto-resume when ${sendRec.peerName} reconnects.`,
          );
        } else {
          abortOutgoingPeerSend(
            sendRec,
            false,
            'disconnected',
            sendRec.inline ? undefined : `Sending interrupted: ${sendRec.fileName}.`,
            'error',
          );
        }
      });

      const readyKeys: string[] = [];
      pendingReadyWaitersRef.current.forEach((entry, k) => {
        if (entry.peerId === peerId) readyKeys.push(k);
      });
      readyKeys.forEach((k) => {
        const entry = pendingReadyWaitersRef.current.get(k);
        pendingReadyWaitersRef.current.delete(k);
        entry?.resolve(null);
      });

      if (clearOffers) {
        resolveFileDcWaiters(peerId, null);
        let removedOffer = false;
        incomingOffersRef.current.forEach((offer, k) => {
          if (offer.peerId === peerId) {
            incomingOffersRef.current.delete(k);
            removedOffer = true;
          }
        });
        if (removedOffer) syncIncomingOffers();

        const affectedOffers: OutgoingFileOffer[] = [];
        outgoingOffersRef.current.forEach((offer) => {
          if (offer.pendingPeers.has(peerId) || offer.activePeers.has(peerId)) {
            affectedOffers.push(offer);
          }
        });
        affectedOffers.forEach((offer) => {
          offer.pendingPeers.delete(peerId);
          offer.activePeers.delete(peerId);
          refreshOutgoingOfferRow(offer);
        });
      }
    },
    [
      abortBinaryReceive,
      abortOutgoingPeerSend,
      pauseBinaryReceive,
      pauseOutgoingPeerSend,
      refreshOutgoingOfferRow,
      resolveFileDcWaiters,
      syncIncomingOffers,
    ],
  );
  abortPeerBinaryTransfersRef.current = abortPeerBinaryTransfers;

  const abortAllBinaryTransfers = useCallback(
    (notifyPeers: boolean, preserveResumable = true) => {
      if (notifyPeers) {
        outgoingOffersRef.current.forEach((offer) => {
          offer.pendingPeers.forEach((pid) => {
            sendToPeer(peersRef.current.get(pid), {
              type: 'file-offer-cancel',
              transferId: offer.transferId,
            });
          });
        });
      }
      Array.from(binReceivesByKeyRef.current.values()).forEach((recv) => {
        if (preserveResumable && !recv.inline && !recv.compressed && recv.sink.mode === 'opfs') {
          void pauseBinaryReceive(recv, 'disconnected', notifyPeers);
        } else {
          abortBinaryReceive(recv, notifyPeers, 'left');
        }
      });
      Array.from(activeBinSendsRef.current.values()).forEach((sendRec) => {
        if (preserveResumable && !sendRec.inline && !sendRec.compressed && sendRec.headerHash) {
          pauseOutgoingPeerSend(sendRec, 'disconnected', notifyPeers);
        } else {
          abortOutgoingPeerSend(sendRec, notifyPeers, 'left');
        }
      });
      if (!preserveResumable) {
        Array.from(pausedReceivesRef.current.values()).forEach((p) => {
          if (p.sink) void p.sink.abort();
          if (p.opfsName) void deleteOpfsTempFile(p.opfsName);
          removeResumableLedgerEntry('recv', p.transferId);
          upsertTransfer(null, p.rowId);
        });
        pausedReceivesRef.current.clear();
        Array.from(pausedSendsRef.current.values()).forEach((p) => {
          removeResumableLedgerEntry('send', p.transferId);
          upsertTransfer(null, p.rowId);
        });
        pausedSendsRef.current.clear();
      } else {
        Array.from(pausedReceivesRef.current.values()).forEach((p) => {
          if (p.sink) {
            if (p.sink.mode === 'opfs' && p.sink.release) {
              void p.sink.release();
              p.sink = null;
            } else {
              void p.sink.abort();
              p.sink = null;
              pausedReceivesRef.current.delete(p.transferId);
              upsertTransfer(null, p.rowId);
            }
          }
        });
      }

      outgoingOffersRef.current.forEach((offer) => {
        upsertTransfer(null, `offer:${offer.transferId}`);
      });
      outgoingOffersRef.current.clear();

      if (incomingOffersRef.current.size > 0) {
        incomingOffersRef.current.clear();
        setIncomingOffers([]);
      }
      pendingReadyWaitersRef.current.forEach((entry) => entry.resolve(null));
      pendingReadyWaitersRef.current.clear();
      fileDcWaitersRef.current.forEach((waiters) => waiters.forEach((fn) => fn(null)));
      fileDcWaitersRef.current.clear();

      const wl = transferWakeLockRef.current;
      transferWakeLockRef.current = null;
      if (wl) wl.release().catch(() => {});

      if (sessionOpfsFilesRef.current.size > 0) {
        const names = Array.from(sessionOpfsFilesRef.current);
        sessionOpfsFilesRef.current.clear();
        names.forEach((name) => {
          void deleteOpfsTempFile(name);
        });
      }
    },
    [
      abortBinaryReceive,
      abortOutgoingPeerSend,
      pauseBinaryReceive,
      pauseOutgoingPeerSend,
      sendToPeer,
      upsertTransfer,
    ],
  );

  const setupFileChannel = useCallback(
    (peer: InternalPeer, ch: RTCDataChannel) => {
      const prev = peer.fileDc;
      if (prev && prev !== ch) {
        prev.onopen = null;
        prev.onclose = null;
        prev.onerror = null;
        prev.onmessage = null;
      }
      peer.fileDc = ch;
      peer.supportsBinFile = true;
      ch.binaryType = 'arraybuffer';
      try {
        ch.bufferedAmountLowThreshold = DC_LOW_WATER_BYTES;
      } catch {
        // Some older engines ignore threshold assignment before open
      }

      let pendingBlobs = 0;
      const qKey = `bin-in:${peer.id}`;

      ch.onopen = () => {
        if (peer.fileDc !== ch) return;
        try {
          ch.bufferedAmountLowThreshold = DC_LOW_WATER_BYTES;
        } catch {
          // Ignore
        }
        resolveFileDcWaiters(peer.id, ch);
      };

      const onDown = () => {
        if (peer.fileDc !== ch) return;
        peer.fileDc = null;
        resolveFileDcWaiters(peer.id, null);
        // Keep pending Accept/Decline offers on the chat channel alive
        abortPeerBinaryTransfersRef.current(peer.id, false);
      };

      ch.onclose = onDown;
      ch.onerror = onDown;

      ch.onmessage = (event) => {
        if (peer.fileDc !== ch) return;
        const raw = event.data;
        if (raw instanceof ArrayBuffer) {
          if (pendingBlobs === 0) {
            handleBinaryFrameRef.current(peer, raw);
          } else {
            void enqueueSignal(qKey, async () => {
              handleBinaryFrameRef.current(peer, raw);
            });
          }
        } else if (typeof Blob !== 'undefined' && raw instanceof Blob) {
          pendingBlobs += 1;
          void enqueueSignal(qKey, async () => {
            try {
              const buf = await raw.arrayBuffer();
              handleBinaryFrameRef.current(peer, buf);
            } finally {
              pendingBlobs = Math.max(0, pendingBlobs - 1);
            }
          });
        }
      };

      if (ch.readyState === 'open') {
        resolveFileDcWaiters(peer.id, ch);
      }
    },
    [enqueueSignal, resolveFileDcWaiters],
  );

  const ensureFileChannel = useCallback(
    (peer: InternalPeer, timeoutMs = 5000): Promise<RTCDataChannel | null> => {
      if (!peer.supportsBinFile || peer.pc.signalingState === 'closed' || !isDcOpen(peer)) {
        return Promise.resolve(null);
      }
      if (peer.fileDc && peer.fileDc.readyState === 'open') {
        return Promise.resolve(peer.fileDc);
      }
      if (
        !peer.fileDc ||
        peer.fileDc.readyState === 'closing' ||
        peer.fileDc.readyState === 'closed'
      ) {
        if (!peer.polite) {
          try {
            const ch = peer.pc.createDataChannel('file', { ordered: true });
            setupFileChannel(peer, ch);
            if (ch.readyState === 'open') return Promise.resolve(ch);
          } catch {
            return Promise.resolve(null);
          }
        } else {
          sendToPeer(peer, { type: 'file-ch-req' });
        }
      }
      return new Promise<RTCDataChannel | null>((resolve) => {
        let settled = false;
        const finish = (dc: RTCDataChannel | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const list = fileDcWaitersRef.current.get(peer.id);
          if (list) {
            const idx = list.indexOf(finish);
            if (idx !== -1) list.splice(idx, 1);
            if (list.length === 0) fileDcWaitersRef.current.delete(peer.id);
          }
          resolve(dc && dc.readyState === 'open' ? dc : null);
        };
        const timer = setTimeout(() => finish(peer.fileDc), timeoutMs);
        const list = fileDcWaitersRef.current.get(peer.id) || [];
        list.push(finish);
        fileDcWaitersRef.current.set(peer.id, list);
      });
    },
    [sendToPeer, setupFileChannel],
  );

  const removePeer = useCallback(
    (id: string) => {
      const peer = peersRef.current.get(id);
      if (!peer) return;
      if (pendingAcceptPeerRef.current === id) {
        pendingAcceptPeerRef.current = null;
      }
      clearPeerTimers(peer);
      if (peer.fileDc) {
        peer.fileDc.onopen = null;
        peer.fileDc.onclose = null;
        peer.fileDc.onerror = null;
        peer.fileDc.onmessage = null;
        peer.fileDc = null;
      }
      try {
        peer.pc.close();
      } catch {
        // Ignore
      }
      peersRef.current.delete(id);
      signalChainsRef.current.delete(`cf:${id}`);
      signalChainsRef.current.delete(`cf-in:${id}`);
      signalChainsRef.current.delete(`mqtt:${id}`);
      signalChainsRef.current.delete(`rtc:${id}`);
      signalChainsRef.current.delete(`bin-in:${id}`);
      abortPeerBinaryTransfers(id, true);

      // Clear any in-flight file transfers from the disconnected peer
      const staleTransferKeys: string[] = [];
      transfersRef.current.forEach((xfer, key) => {
        if (xfer.peerId === id) {
          staleTransferKeys.push(key);
        }
      });
      if (staleTransferKeys.length > 0) {
        staleTransferKeys.forEach((key) => transfersRef.current.delete(key));
        setTransfers((prev) => prev.filter((t) => !staleTransferKeys.includes(t.id)));
      }

      if (remoteStreamsRef.current[id]) {
        const copy = { ...remoteStreamsRef.current };
        delete copy[id];
        remoteStreamsRef.current = copy;
        setRemoteStreams(copy);
        setStreamVersion((v) => v + 1);
      }

      if (peerLocsRef.current.delete(id)) {
        syncPeerLocs();
      }

      if (incomingCallRef.current?.peerId === id) {
        setIncomingCall(null);
      }

      if (tttIncomingRef.current?.peerId === id) {
        updateTttIncoming(null);
      }
      if (tttOutgoingRef.current?.peerId === id) {
        updateTttOutgoing(null);
        addToast(`${peer.name} disconnected before accepting.`, 'info');
      }
      if (tttGameRef.current?.peerId === id) {
        const ended = tttGameRef.current;
        updateTttGame(null);
        broadcastTttEnd(ended);
        addToast(`${peer.name} left the room. Match ended.`, 'info');
      }

      let removedLive = false;
      tttLiveGamesRef.current.forEach((live, gid) => {
        if (live.playerXId === id || live.playerOId === id) {
          tttLiveGamesRef.current.delete(gid);
          removedLive = true;
        }
      });
      if (removedLive) {
        syncTttLiveGames();
      }

      if (callRef.current) {
        const ringTimer = callRef.current.ringTimers.get(id);
        if (ringTimer) {
          clearTimeout(ringTimer);
          callRef.current.ringTimers.delete(id);
        }
        callRef.current.active.delete(id);
        callRef.current.pending.delete(id);
        if (callRef.current.active.size === 0 && callRef.current.pending.size === 0) {
          endCall(false);
        } else {
          syncCallState();
        }
      }

      syncPeers();
    },
    [
      abortPeerBinaryTransfers,
      addToast,
      broadcastTttEnd,
      endCall,
      syncCallState,
      syncPeerLocs,
      syncPeers,
      syncTttLiveGames,
      updateTttGame,
      updateTttIncoming,
      updateTttOutgoing,
    ],
  );

  const handleDataMessage = useCallback(
    (peer: InternalPeer, data: Record<string, unknown>) => {
      const type = data.type;
      if (
        blockedPeerIdsRef.current.has(peer.id) &&
        type !== 'ping' &&
        type !== 'pong' &&
        type !== 'peer-bye' &&
        type !== 'dc-caps' &&
        type !== 'room-meta' &&
        type !== 'host-transfer'
      ) {
        return;
      }
      switch (type) {
        case 'ping':
          sendToPeer(peer, { type: 'pong', t: data.t });
          break;
        case 'pong':
          if (typeof data.t === 'number') {
            peer.rtt = Math.max(0, Date.now() - data.t);
            syncPeers();
          }
          break;
        case 'peer-bye':
          if (signalingModeRef.current === 'manual') {
            removePeer(peer.id);
          }
          break;
        case 'dc-caps': {
          if (data.rtcSignal === true) {
            peer.supportsDcSignal = true;
          }
          peer.supportsResume = data.resume === true;
          if (data.binFile === true) {
            const wasSupported = peer.supportsBinFile;
            peer.supportsBinFile = true;
            const ver =
              typeof data.binV === 'number' && Number.isInteger(data.binV) && data.binV >= 1
                ? data.binV
                : 1;
            if (ver > peer.binVersion) peer.binVersion = ver;
            if (data.gzip === true) peer.supportsGzip = true;
            if (!wasSupported && !peer.polite && !peer.fileDc && peer.pc.signalingState !== 'closed') {
              try {
                setupFileChannel(peer, peer.pc.createDataChannel('file', { ordered: true }));
              } catch {
                // Will be created on demand via ensureFileChannel
              }
            }
          }
          if (peer.supportsBinFile && peer.supportsResume) {
            const isPeerMatch = (recPeerId: string, recPeerName: string) => {
              if (recPeerId === peer.id) return true;
              if (!recPeerName || recPeerName === 'Peer' || recPeerName === 'Connecting…' || recPeerName === 'Guest') {
                return false;
              }
              if (recPeerName !== peer.name) return false;
              let matches = 0;
              peersRef.current.forEach((p) => {
                if (p.name === recPeerName) matches += 1;
              });
              return matches === 1;
            };

            pausedReceivesRef.current.forEach((rec) => {
              if (
                !rec.resuming &&
                rec.reason === 'disconnected' &&
                isPeerMatch(rec.peerId, rec.peerName)
              ) {
                void initiateReceiverResumeRef.current(rec, peer);
              }
            });

            pausedSendsRef.current.forEach((rec) => {
              if (
                !rec.resuming &&
                rec.reason === 'disconnected' &&
                rec.file &&
                isPeerMatch(rec.peerId, rec.peerName)
              ) {
                if (rec.peerId !== peer.id) {
                  const prevRowId = rec.rowId;
                  rec.peerId = peer.id;
                  rec.peerName = peer.name;
                  if (rec.scope === 'dm') rec.thread = peer.id;
                  rec.rowId = `send:${peer.id}:${rec.transferId}`;
                  if (prevRowId !== rec.rowId) {
                    upsertTransfer(null, prevRowId);
                  }
                  const pct = rec.size > 0 ? Math.min(99, Math.round((rec.savedBytes / rec.size) * 100)) : 0;
                  upsertTransfer({
                    id: rec.rowId,
                    thread: rec.thread,
                    fileName: rec.fileName,
                    direction: 'sending',
                    status: 'paused',
                    progress: pct,
                    peerName: rec.peerName,
                    size: rec.size,
                    transferredBytes: rec.savedBytes,
                    resumable: true,
                    pauseReason: rec.reason,
                    cancellable: true,
                  });
                }
                sendToPeer(peer, {
                  type: 'file-resume-ask',
                  transferId: rec.transferId,
                  fileName: rec.fileName,
                  size: rec.size,
                  headerHash: rec.headerHash,
                  savedBytes: rec.savedBytes,
                });
              }
            });
          }
          break;
        }
        case 'file-ch-req': {
          peer.supportsBinFile = true;
          if (
            !peer.polite &&
            peer.pc.signalingState !== 'closed' &&
            (!peer.fileDc ||
              peer.fileDc.readyState === 'closing' ||
              peer.fileDc.readyState === 'closed')
          ) {
            try {
              setupFileChannel(peer, peer.pc.createDataChannel('file', { ordered: true }));
            } catch {
              // Ignore
            }
          }
          break;
        }
        case 'rtc-signal': {
          if (
            typeof data.payload === 'object' &&
            data.payload !== null &&
            !Array.isArray(data.payload)
          ) {
            peer.supportsDcSignal = true;
            void handleSignalRef.current(
              { ...(data.payload as Record<string, unknown>), from: peer.id, name: peer.name },
              signalingModeRef.current === 'manual' ? 'Direct (QR/Code)' : 'Direct P2P',
            );
          }
          break;
        }
        case 'msg': {
          const scope = data.scope === 'dm' ? 'dm' : 'room';
          const thread = scope === 'dm' ? peer.id : 'room';
          if (typeof data.text === 'string' && data.text.length > 0) {
            const msgId =
              typeof data.id === 'string' && data.id.trim()
                ? data.id.trim().slice(0, 96)
                : makeId('msg');
            const ts =
              typeof data.ts === 'number' && Number.isFinite(data.ts) ? data.ts : Date.now();
            const replyToId =
              typeof data.replyToId === 'string' && data.replyToId.trim()
                ? data.replyToId.trim().slice(0, 96)
                : undefined;
            const replyToSender =
              typeof data.replyToSender === 'string' && data.replyToSender.trim()
                ? data.replyToSender.trim().slice(0, 60)
                : undefined;
            const replyToPreview =
              typeof data.replyToPreview === 'string' && data.replyToPreview.trim()
                ? buildReplyPreview(data.replyToPreview)
                : undefined;
            appendMessage(thread, {
              id: msgId,
              from: peer.id,
              name: peer.name,
              text: data.text.slice(0, MAX_TEXT_CHARS),
              ts,
              ...(replyToId ? { replyToId, replyToSender, replyToPreview } : {}),
            });
          }
          break;
        }
        case 'msg-react': {
          const msgId = typeof data.msgId === 'string' ? data.msgId.trim().slice(0, 96) : '';
          const emoji = typeof data.emoji === 'string' ? data.emoji.trim().slice(0, 16) : '';
          const op = data.op === 'remove' ? 'remove' : data.op === 'add' ? 'add' : null;
          if (!msgId || !emoji || !op) break;
          const scope = data.scope === 'dm' ? 'dm' : 'room';
          const thread = scope === 'dm' ? peer.id : 'room';
          const reactorId = peer.id;
          setMessages((prev) => {
            const list = prev[thread];
            if (!list) return prev;
            let changed = false;
            const nextList = list.map((m) => {
              if (m.id !== msgId) return m;
              const cur = { ...(m.reactions || {}) };
              const set = new Set<string>(cur[emoji] || []);
              if (op === 'add') {
                if (set.has(reactorId)) return m;
                set.add(reactorId);
                cur[emoji] = Array.from(set);
              } else {
                if (!set.has(reactorId)) return m;
                set.delete(reactorId);
                if (set.size === 0) {
                  delete cur[emoji];
                } else {
                  cur[emoji] = Array.from(set);
                }
              }
              changed = true;
              return { ...m, reactions: cur };
            });
            return changed ? { ...prev, [thread]: nextList } : prev;
          });
          break;
        }
        case 'clipboard-sync': {
          const id =
            typeof data.id === 'string' && data.id.trim() ? data.id.trim().slice(0, 96) : '';
          const rawText = typeof data.text === 'string' ? data.text.trim() : '';
          if (!id || !rawText) break;
          const text = rawText.slice(0, MAX_TEXT_CHARS);
          const senderName =
            typeof data.senderName === 'string' && data.senderName.trim()
              ? data.senderName.trim().slice(0, 60)
              : peer.name;
          const ts =
            typeof data.ts === 'number' && Number.isFinite(data.ts) ? data.ts : Date.now();
          setClipboardSnippets((prev) => {
            if (prev.some((s) => s.id === id)) return prev;
            return [{ id, text, senderId: peer.id, senderName, ts }, ...prev].slice(0, 15);
          });
          break;
        }
        case 'meetup-pin': {
          const lat = data.lat;
          const lng = data.lng;
          if (
            typeof lat === 'number' &&
            typeof lng === 'number' &&
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) <= 90 &&
            Math.abs(lng) <= 180
          ) {
            const label =
              typeof data.label === 'string' && data.label.trim()
                ? data.label.trim().slice(0, 64)
                : 'Meet here';
            const senderName =
              typeof data.senderName === 'string' && data.senderName.trim()
                ? data.senderName.trim().slice(0, 60)
                : peer.name;
            const ts =
              typeof data.ts === 'number' && Number.isFinite(data.ts) ? data.ts : Date.now();
            setMeetupPin({ lat, lng, label, senderName, ts });
          }
          break;
        }
        case 'meetup-pin-clear': {
          setMeetupPin(null);
          break;
        }
        case 'typing': {
          const thread = data.scope === 'dm' ? peer.id : 'room';
          if (!typingRef.current[thread]) typingRef.current[thread] = {};
          const existing = typingRef.current[thread][peer.id];
          if (existing) clearTimeout(existing.timer);
          if (data.isTyping) {
            typingRef.current[thread][peer.id] = {
              name: peer.name,
              timer: setTimeout(() => {
                if (typingRef.current[thread]) {
                  delete typingRef.current[thread][peer.id];
                  syncTyping(thread);
                }
              }, 4000),
            };
          } else {
            delete typingRef.current[thread][peer.id];
          }
          syncTyping(thread);
          break;
        }
        case 'location': {
          const lat = data.lat;
          const lng = data.lng;
          if (
            typeof lat === 'number' &&
            typeof lng === 'number' &&
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) <= 90 &&
            Math.abs(lng) <= 180
          ) {
            peerLocsRef.current.set(peer.id, {
              id: peer.id,
              name: peer.name,
              lat,
              lng,
              acc: typeof data.acc === 'number' && Number.isFinite(data.acc) ? data.acc : null,
              ts: typeof data.ts === 'number' && Number.isFinite(data.ts) ? data.ts : Date.now(),
            });
            syncPeerLocs();
          }
          break;
        }
        case 'location-stop': {
          if (peerLocsRef.current.delete(peer.id)) {
            syncPeerLocs();
          }
          break;
        }
        case 'file-start': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const totalChunks = typeof data.totalChunks === 'number' ? data.totalChunks : 0;
          const size = typeof data.size === 'number' ? data.size : 0;
          if (
            !transferId ||
            !Number.isInteger(totalChunks) ||
            totalChunks <= 0 ||
            totalChunks > 2000 ||
            size < 0 ||
            size > MAX_FILE_BYTES
          ) {
            break;
          }
          const now = Date.now();
          transfersRef.current.forEach((entry, entryKey) => {
            if (now - entry.updatedAt > STALE_TRANSFER_MS) {
              transfersRef.current.delete(entryKey);
              upsertTransfer(null, entryKey);
            }
          });
          const key = `${peer.id}:${transferId}`;
          if (!transfersRef.current.has(key)) {
            let fromPeer = 0;
            transfersRef.current.forEach((entry) => {
              if (entry.peerId === peer.id) fromPeer += 1;
            });
            if (
              transfersRef.current.size >= MAX_CONCURRENT_TRANSFERS ||
              fromPeer >= MAX_TRANSFERS_PER_PEER
            ) {
              break;
            }
          }
          const scope = data.scope === 'dm' ? 'dm' : 'room';
          const senderName = peer.name;
          const fileName =
            typeof data.fileName === 'string' && data.fileName.trim()
              ? data.fileName.replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 180)
              : 'file';
          transfersRef.current.set(key, {
            key,
            peerId: peer.id,
            transferId,
            scope,
            senderName,
            fileName,
            mimeType:
              typeof data.mimeType === 'string' && data.mimeType.length <= 120
                ? data.mimeType
                : 'application/octet-stream',
            size,
            totalChunks,
            textPreview: typeof data.textPreview === 'string' ? data.textPreview.slice(0, 1000) : '',
            chunks: new Array(totalChunks),
            got: 0,
            receivedChars: 0,
            lastEmit: 0,
            updatedAt: now,
          });
          if (totalChunks > 2) {
            upsertTransfer({
              id: key,
              thread: scope === 'dm' ? peer.id : 'room',
              fileName,
              direction: 'receiving',
              progress: 0,
              senderName,
            });
          }
          break;
        }
        case 'file-chunk': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const index = typeof data.index === 'number' ? data.index : -1;
          const chunkData = typeof data.data === 'string' ? data.data : '';
          const key = `${peer.id}:${transferId}`;
          const xfer = transfersRef.current.get(key);
          if (
            !xfer ||
            !Number.isInteger(index) ||
            index < 0 ||
            index >= xfer.totalChunks ||
            chunkData.length > CHUNK_SIZE + 128
          ) {
            break;
          }
          if (xfer.chunks[index] === undefined) {
            const maxBase64Chars = Math.ceil((MAX_FILE_BYTES * 4) / 3) + 64;
            if (xfer.receivedChars + chunkData.length > maxBase64Chars) {
              transfersRef.current.delete(key);
              upsertTransfer(null, key);
              break;
            }
            xfer.chunks[index] = chunkData;
            xfer.receivedChars += chunkData.length;
            xfer.got += 1;
          }
          const now = Date.now();
          xfer.updatedAt = now;
          if (xfer.totalChunks > 2 && xfer.got < xfer.totalChunks && now - xfer.lastEmit > 120) {
            xfer.lastEmit = now;
            upsertTransfer({
              id: key,
              thread: xfer.scope === 'dm' ? peer.id : 'room',
              fileName: xfer.fileName,
              direction: 'receiving',
              progress: Math.round((xfer.got / xfer.totalChunks) * 100),
              senderName: xfer.senderName,
            });
          }
          if (xfer.got === xfer.totalChunks) {
            transfersRef.current.delete(key);
            upsertTransfer(null, key);
            try {
              const bin = atob(xfer.chunks.join(''));
              if (bin.length > MAX_FILE_BYTES) {
                addToast(`File from ${xfer.senderName} exceeded the 16 MB limit.`, 'error');
                break;
              }
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              const blobType = safeBlobMime(xfer.mimeType);
              const blob = new Blob([bytes], { type: blobType });
              const url = registerUrl(URL.createObjectURL(blob));
              appendMessage(xfer.scope === 'dm' ? peer.id : 'room', {
                id: makeId('msg'),
                from: peer.id,
                name: xfer.senderName,
                file: {
                  name: xfer.fileName,
                  mime: blobType,
                  size: bytes.byteLength,
                  url,
                  text: xfer.textPreview || undefined,
                },
                ts: Date.now(),
              });
            } catch {
              addToast(`Failed to decode file from ${xfer.senderName}.`, 'error');
            }
          }
          break;
        }
        case 'file-offer': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const size = typeof data.size === 'number' ? data.size : -1;
          if (
            !transferId ||
            !Number.isFinite(size) ||
            !Number.isInteger(size) ||
            size < 0 ||
            size > Number.MAX_SAFE_INTEGER
          ) {
            break;
          }
          peer.supportsBinFile = true;
          if (data.resumable === true && peer.binVersion < 2) {
            peer.binVersion = 2;
          }
          const key = `${peer.id}:${transferId}`;
          if (incomingOffersRef.current.has(key) || binReceivesByKeyRef.current.has(key)) {
            break;
          }
          let fromPeer = 0;
          incomingOffersRef.current.forEach((o) => {
            if (o.peerId === peer.id) fromPeer += 1;
          });
          if (
            incomingOffersRef.current.size >= MAX_PENDING_OFFERS ||
            fromPeer >= MAX_OFFERS_PER_PEER
          ) {
            sendToPeer(peer, { type: 'file-decline', transferId, reason: 'busy' });
            break;
          }
          const scope = data.scope === 'dm' ? 'dm' : 'room';
          const thread = scope === 'dm' ? peer.id : 'room';
          const fileName = sanitizeTransferFileName(data.fileName);
          const mimeType =
            typeof data.mimeType === 'string' && data.mimeType.length <= 120
              ? data.mimeType
              : 'application/octet-stream';
          const headerHash =
            typeof data.headerHash === 'string' && data.headerHash.length <= 64
              ? data.headerHash
              : undefined;
          incomingOffersRef.current.set(key, {
            key,
            transferId,
            peerId: peer.id,
            senderName: peer.name,
            thread,
            fileName,
            mimeType,
            size,
            gzip: data.gzip === true,
            resumable: data.resumable === true,
            headerHash,
            ts: Date.now(),
          });
          syncIncomingOffers();
          if (thread !== 'room') {
            setDmIds((prev) => (prev.includes(thread) ? prev : [...prev, thread]));
          }
          playJoinChime();
          break;
        }
        case 'file-offer-cancel': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          if (!transferId) break;
          const key = `${peer.id}:${transferId}`;
          if (incomingOffersRef.current.delete(key)) {
            syncIncomingOffers();
          }
          break;
        }
        case 'file-accept': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const streamId = typeof data.streamId === 'number' ? data.streamId : 0;
          if (!transferId || !Number.isInteger(streamId) || streamId <= 0 || streamId > 0xffffffff) {
            break;
          }
          let offer = outgoingOffersRef.current.get(transferId);
          let acceptedArchive = false;
          if (!offer) {
            const archived = sentFilesArchiveRef.current.get(`${peer.id}:${transferId}`);
            if (archived) {
              acceptedArchive = true;
              offer = {
                transferId: archived.transferId,
                thread: archived.thread,
                scope: archived.scope,
                file: archived.file,
                fileName: archived.fileName,
                mimeType: archived.mimeType,
                size: archived.size,
                headerHash: archived.headerHash,
                gzip: false,
                pendingPeers: new Set(),
                activePeers: new Set([peer.id]),
                completedNames: [],
                createdAt: archived.createdAt,
              };
            }
          }
          if (!offer || (!acceptedArchive && !offer.pendingPeers.has(peer.id))) {
            sendToPeer(peer, {
              type: 'file-cancel',
              transferId,
              role: 'sender',
              reason: 'expired',
            });
            break;
          }
          const rawWin = typeof data.window === 'number' ? data.window : 0;
          const rxWindow =
            Number.isFinite(rawWin) && rawWin >= 1024 * 1024
              ? Math.min(MAX_QUEUED_WRITE_BYTES, Math.floor(rawWin))
              : LEGACY_FLOW_WINDOW_BYTES;
          const rawOffset =
            typeof data.offset === 'number' && Number.isFinite(data.offset)
              ? Math.floor(data.offset)
              : 0;
          const safeStart = Math.max(0, Math.min(rawOffset, offer.size));
          const useGzip = Boolean(
            safeStart === 0 &&
              data.gzip === true &&
              offer.gzip &&
              offer.size > 0 &&
              canUseGzipStreams(),
          );
          if (!acceptedArchive) {
            offer.pendingPeers.delete(peer.id);
            offer.activePeers.add(peer.id);
            refreshOutgoingOfferRow(offer);
          }
          runLargePeerSendRef.current(offer, peer, streamId, rxWindow, useGzip, safeStart);
          break;
        }
        case 'file-decline': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          if (!transferId) break;
          const offer = outgoingOffersRef.current.get(transferId);
          if (offer && offer.pendingPeers.delete(peer.id)) {
            const nothingLeft =
              offer.pendingPeers.size === 0 &&
              offer.activePeers.size === 0 &&
              offer.completedNames.length === 0;
            refreshOutgoingOfferRow(offer);
            if (nothingLeft) {
              addToast(`${peer.name} declined ${offer.fileName}.`, 'info');
            }
          }
          break;
        }
        case 'file-bin-start': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const size = typeof data.size === 'number' ? data.size : -1;
          if (
            !transferId ||
            !Number.isFinite(size) ||
            !Number.isInteger(size) ||
            size < 0 ||
            size > INLINE_FILE_MAX_BYTES
          ) {
            break;
          }
          peer.supportsBinFile = true;
          const key = `${peer.id}:${transferId}`;
          const existing = binReceivesByKeyRef.current.get(key);
          if (existing) {
            sendToPeer(peer, { type: 'file-bin-ready', transferId, streamId: existing.streamId });
            break;
          }
          let fromPeer = 0;
          binReceivesByKeyRef.current.forEach((r) => {
            if (r.peerId === peer.id) fromPeer += 1;
          });
          if (
            binReceivesByKeyRef.current.size >= MAX_CONCURRENT_BIN_RECEIVES ||
            fromPeer >= MAX_BIN_RECEIVES_PER_PEER
          ) {
            sendToPeer(peer, { type: 'file-bin-ready', transferId, streamId: 0 });
            break;
          }
          const scope = data.scope === 'dm' ? 'dm' : 'room';
          const thread = scope === 'dm' ? peer.id : 'room';
          const fileName = sanitizeTransferFileName(data.fileName);
          const mimeType =
            typeof data.mimeType === 'string' && data.mimeType.length <= 120
              ? data.mimeType
              : 'application/octet-stream';
          const safeMime = safeBlobMime(mimeType);
          const textPreview =
            typeof data.textPreview === 'string' ? data.textPreview.slice(0, 1000) : '';
          const rxWindow = getPreferredFlowWindow();
          const ackInterval = getFlowAckInterval(rxWindow);
          const streamId = allocateStreamId(peer.id);
          const streamKey = `${peer.id}:${streamId}`;
          const now = Date.now();
          const recv: BinaryReceive = {
            key,
            streamKey,
            peerId: peer.id,
            transferId,
            streamId,
            thread,
            senderName: peer.name,
            fileName,
            mimeType,
            safeMime,
            size,
            headerHash: '',
            startOffset: 0,
            maxWireBytes: size,
            ackInterval,
            compressed: false,
            inline: true,
            textPreview,
            sink: createMemorySink(safeMime, INLINE_FILE_MAX_BYTES),
            receivedBytes: 0,
            writtenBytes: 0,
            progressBytes: 0,
            queuedBytes: 0,
            unackedBytes: 0,
            eofSeen: false,
            aborted: false,
            paused: false,
            writeChain: Promise.resolve(),
            lastEmitAt: now,
            lastEmitBytes: 0,
            speedBps: 0,
            gen: sessionGenRef.current,
          };
          binReceivesByStreamRef.current.set(streamKey, recv);
          binReceivesByKeyRef.current.set(key, recv);
          syncTransferWakeLock();
          if (size > 256 * 1024) {
            upsertTransfer({
              id: key,
              thread,
              fileName,
              direction: 'receiving',
              status: 'receiving',
              progress: 0,
              senderName: peer.name,
              size,
              transferredBytes: 0,
              storageMode: 'memory',
              cancellable: true,
            });
          }
          sendToPeer(peer, { type: 'file-bin-ready', transferId, streamId, window: rxWindow });
          break;
        }
        case 'file-bin-ready': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const streamId = typeof data.streamId === 'number' ? data.streamId : 0;
          if (!transferId) break;
          const key = `${peer.id}:${transferId}`;
          const waiter = pendingReadyWaitersRef.current.get(key);
          if (waiter) {
            pendingReadyWaitersRef.current.delete(key);
            if (Number.isInteger(streamId) && streamId > 0 && streamId <= 0xffffffff) {
              const rawWin = typeof data.window === 'number' ? data.window : 0;
              const rxWindow =
                Number.isFinite(rawWin) && rawWin >= 1024 * 1024
                  ? Math.min(MAX_QUEUED_WRITE_BYTES, Math.floor(rawWin))
                  : LEGACY_FLOW_WINDOW_BYTES;
              waiter.resolve({ streamId, window: rxWindow });
            } else {
              waiter.resolve(null);
            }
          }
          break;
        }
        case 'file-ack': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const bytes = typeof data.bytes === 'number' ? data.bytes : 0;
          if (!transferId || !Number.isFinite(bytes) || bytes <= 0) break;
          const sendRec = activeBinSendsRef.current.get(`${peer.id}:${transferId}`);
          if (sendRec && !sendRec.aborted) {
            sendRec.ackedBytes = Math.min(sendRec.sentBytes, sendRec.ackedBytes + bytes);
            sendRec.wakeAck?.();
          }
          break;
        }
        case 'file-done': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          if (!transferId) break;
          const sendRec = activeBinSendsRef.current.get(`${peer.id}:${transferId}`);
          if (sendRec && !sendRec.aborted) {
            const mode: ReceiveStorageMode | undefined =
              data.mode === 'direct' || data.mode === 'opfs' || data.mode === 'memory'
                ? data.mode
                : undefined;
            const done = sendRec.resolveDone;
            sendRec.resolveDone = null;
            done?.(true, mode);
          }
          break;
        }
        case 'file-pause': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          if (!transferId) break;
          const role = data.role === 'sender' || data.role === 'receiver' ? data.role : null;
          const rawReason = typeof data.reason === 'string' ? data.reason : 'peer';
          const localReason: TransferPauseReason =
            rawReason === 'disconnected' || rawReason === 'reload' ? 'disconnected' : 'peer';
          const key = `${peer.id}:${transferId}`;
          if (role !== 'receiver') {
            const recv = binReceivesByKeyRef.current.get(key);
            if (recv) {
              if (!recv.inline && !recv.compressed && recv.size > INLINE_FILE_MAX_BYTES) {
                void pauseBinaryReceive(
                  recv,
                  localReason,
                  false,
                  localReason === 'peer'
                    ? `${peer.name} paused ${recv.fileName}.`
                    : `${recv.fileName} paused after ${peer.name} disconnected.`,
                );
              } else {
                abortBinaryReceive(recv, false, 'paused');
              }
            }
          }
          if (role !== 'sender') {
            const sendRec = activeBinSendsRef.current.get(key);
            if (sendRec) {
              if (!sendRec.inline && !sendRec.compressed && sendRec.size > INLINE_FILE_MAX_BYTES) {
                pauseOutgoingPeerSend(
                  sendRec,
                  localReason,
                  false,
                  localReason === 'peer'
                    ? `${peer.name} paused ${sendRec.fileName}.`
                    : `Sending ${sendRec.fileName} paused after ${peer.name} disconnected.`,
                );
              } else {
                abortOutgoingPeerSend(sendRec, false, 'paused');
              }
            }
          }
          break;
        }
        case 'file-resume-ask': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          if (!transferId) break;
          const rec = pausedReceivesRef.current.get(transferId);
          if (rec && !rec.resuming) {
            if (rec.reason === 'user') {
              addToast(`${peer.name} is ready to resume ${rec.fileName}. Tap Resume when ready.`, 'info');
            } else {
              void initiateReceiverResumeRef.current(rec, peer);
            }
          }
          break;
        }
        case 'file-resume-request':
        case 'file-resume-req': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          const streamId = typeof data.streamId === 'number' ? data.streamId : 0;
          const rawOffset = typeof data.offset === 'number' ? data.offset : -1;
          const reqFileName =
            typeof data.fileName === 'string' && data.fileName.trim()
              ? sanitizeTransferFileName(data.fileName)
              : '';
          const reqTotalBytes =
            typeof data.totalBytes === 'number' && Number.isFinite(data.totalBytes)
              ? Math.floor(data.totalBytes)
              : typeof data.size === 'number' && Number.isFinite(data.size)
                ? Math.floor(data.size)
                : -1;
          if (
            !transferId ||
            !Number.isInteger(streamId) ||
            streamId <= 0 ||
            streamId > 0xffffffff ||
            !Number.isFinite(rawOffset) ||
            rawOffset < 0
          ) {
            break;
          }

          let rec = pausedSendsRef.current.get(transferId);
          if (rec) {
            const isGenericName =
              !rec.peerName || rec.peerName === 'Peer' || rec.peerName === 'Connecting…' || rec.peerName === 'Guest';
            let nameMatchesUnique = false;
            if (!isGenericName && rec.peerName === peer.name) {
              let count = 0;
              peersRef.current.forEach((p) => {
                if (p.name === rec!.peerName) count += 1;
              });
              nameMatchesUnique = count === 1;
            }
            if (rec.peerId !== peer.id && !nameMatchesUnique) {
              rec = undefined;
            }
          }
          if (!rec && reqFileName && reqTotalBytes >= 0) {
            pausedSendsRef.current.forEach((p) => {
              if (!rec && p.peerId === peer.id && p.fileName === reqFileName && p.size === reqTotalBytes) {
                rec = p;
              }
            });
          }
          if (!rec) {
            let activeMatch: OutgoingPeerSend | undefined;
            activeBinSendsRef.current.forEach((s) => {
              if (
                !s.aborted &&
                ((s.transferId === transferId && s.peerId === peer.id) ||
                  (reqFileName && reqTotalBytes >= 0 && s.peerId === peer.id && s.fileName === reqFileName && s.size === reqTotalBytes))
              ) {
                activeMatch = s;
              }
            });
            if (
              activeMatch &&
              !activeMatch.inline &&
              !activeMatch.compressed &&
              activeMatch.size > INLINE_FILE_MAX_BYTES
            ) {
              pauseOutgoingPeerSend(activeMatch, 'disconnected', false);
              rec = pausedSendsRef.current.get(activeMatch.transferId);
            }
          }

          let fallbackArchive: SentFileArchiveEntry | undefined;
          if (!rec) {
            const directOffer = outgoingOffersRef.current.get(transferId);
            if (
              directOffer &&
              (directOffer.pendingPeers.has(peer.id) || directOffer.activePeers.has(peer.id))
            ) {
              fallbackArchive = {
                key: `${peer.id}:${directOffer.transferId}`,
                transferId: directOffer.transferId,
                peerId: peer.id,
                peerName: peer.name,
                thread: directOffer.thread,
                scope: directOffer.scope,
                file: directOffer.file,
                fileName: directOffer.fileName,
                mimeType: directOffer.mimeType,
                size: directOffer.size,
                headerHash: directOffer.headerHash,
                createdAt: directOffer.createdAt,
              };
            }
          }
          if (!rec && !fallbackArchive) {
            fallbackArchive = sentFilesArchiveRef.current.get(`${peer.id}:${transferId}`);
            if (!fallbackArchive && reqFileName && reqTotalBytes >= 0) {
              sentFilesArchiveRef.current.forEach((entry) => {
                if (
                  !fallbackArchive &&
                  entry.peerId === peer.id &&
                  entry.fileName === reqFileName &&
                  entry.size === reqTotalBytes
                ) {
                  fallbackArchive = entry;
                }
              });
            }
          }

          if (!rec && !fallbackArchive) {
            sendToPeer(peer, {
              type: 'file-cancel',
              transferId,
              role: 'sender',
              reason: 'expired',
            });
            break;
          }

          const sourceFile = rec?.file || fallbackArchive?.file || null;
          const sourceName = rec?.fileName || fallbackArchive!.fileName;
          const sourceMime = rec?.mimeType || fallbackArchive!.mimeType;
          const sourceSize = sourceFile ? sourceFile.size : rec ? rec.size : fallbackArchive!.size;
          const sourceHash = rec?.headerHash || fallbackArchive?.headerHash || '';
          const sourceThread = rec?.thread || fallbackArchive!.thread;
          const sourceScope = rec?.scope || fallbackArchive!.scope;
          const sourceTransferId = rec?.transferId || fallbackArchive!.transferId;

          if (rec && !sourceFile) {
            // Sender reloaded and needs user to re-select original file before resuming
            if (rec.peerId !== peer.id) {
              const oldRow = rec.rowId;
              rec.peerId = peer.id;
              rec.peerName = peer.name;
              if (rec.scope === 'dm') rec.thread = peer.id;
              rec.rowId = `send:${peer.id}:${rec.transferId}`;
              if (oldRow !== rec.rowId) upsertTransfer(null, oldRow);
              const pct = rec.size > 0 ? Math.min(99, Math.round((rec.savedBytes / rec.size) * 100)) : 0;
              upsertTransfer({
                id: rec.rowId,
                thread: rec.thread,
                fileName: rec.fileName,
                direction: 'sending',
                status: 'paused',
                progress: pct,
                peerName: rec.peerName,
                size: rec.size,
                transferredBytes: rec.savedBytes,
                resumable: true,
                pauseReason: 'reload',
                needsFilePick: true,
                cancellable: true,
              });
            }
            sendToPeer(peer, {
              type: 'file-pause',
              transferId: sourceTransferId,
              role: 'sender',
              reason: 'reload',
            });
            break;
          }

          if (!sourceFile) break;

          const remoteHash = typeof data.headerHash === 'string' ? data.headerHash : '';
          if (sourceHash && remoteHash && sourceHash !== remoteHash) {
            if (rec) {
              pausedSendsRef.current.delete(rec.transferId);
              removeResumableLedgerEntry('send', rec.transferId);
              upsertTransfer(null, rec.rowId);
            }
            sendToPeer(peer, {
              type: 'file-cancel',
              transferId: sourceTransferId,
              role: 'sender',
              reason: 'mismatch',
            });
            addToast(`Resume fingerprint mismatch for ${sourceName}.`, 'error');
            break;
          }

          const safeStart = Math.max(0, Math.min(Math.floor(rawOffset), sourceSize));
          const rawWin = typeof data.window === 'number' ? data.window : 0;
          const rxWindow =
            Number.isFinite(rawWin) && rawWin >= 1024 * 1024
              ? Math.min(MAX_QUEUED_WRITE_BYTES, Math.floor(rawWin))
              : LEGACY_FLOW_WINDOW_BYTES;

          if (rec) {
            const prevRowId = rec.rowId;
            rec.peerId = peer.id;
            rec.peerName = peer.name;
            if (rec.scope === 'dm') rec.thread = peer.id;
            pausedSendsRef.current.delete(rec.transferId);
            upsertTransfer(null, prevRowId);
          }

          const syntheticOffer: OutgoingFileOffer = {
            transferId: sourceTransferId,
            thread: sourceScope === 'dm' ? peer.id : sourceThread,
            scope: sourceScope,
            file: sourceFile,
            fileName: sourceName,
            mimeType: sourceMime,
            size: sourceSize,
            headerHash: sourceHash,
            gzip: false,
            pendingPeers: new Set(),
            activePeers: new Set([peer.id]),
            completedNames: [],
            createdAt: Date.now(),
          };
          runLargePeerSendRef.current(syntheticOffer, peer, streamId, rxWindow, false, safeStart);
          break;
        }
        case 'file-cancel': {
          const transferId = typeof data.transferId === 'string' ? data.transferId.slice(0, 80) : '';
          if (!transferId) break;
          const role = data.role === 'sender' || data.role === 'receiver' ? data.role : null;
          const reason = typeof data.reason === 'string' ? data.reason : 'cancelled';
          const key = `${peer.id}:${transferId}`;
          if (role !== 'receiver') {
            const recv = binReceivesByKeyRef.current.get(key);
            if (recv) {
              abortBinaryReceive(
                recv,
                false,
                reason,
                recv.inline ? undefined : `${peer.name} cancelled ${recv.fileName}.`,
              );
            } else {
              const pausedRecv = pausedReceivesRef.current.get(transferId);
              const isSafeNameMatch = (() => {
                if (!pausedRecv) return false;
                if (pausedRecv.peerId === peer.id) return true;
                if (
                  !pausedRecv.peerName ||
                  pausedRecv.peerName === 'Peer' ||
                  pausedRecv.peerName === 'Connecting…' ||
                  pausedRecv.peerName === 'Guest'
                ) {
                  return false;
                }
                if (pausedRecv.peerName !== peer.name) return false;
                let count = 0;
                peersRef.current.forEach((p) => {
                  if (p.name === pausedRecv.peerName) count += 1;
                });
                return count === 1;
              })();
              if (pausedRecv && isSafeNameMatch) {
                pausedReceivesRef.current.delete(transferId);
                removeResumableLedgerEntry('recv', transferId);
                if (pausedRecv.sink) void pausedRecv.sink.abort();
                if (pausedRecv.opfsName) void deleteOpfsTempFile(pausedRecv.opfsName);
                upsertTransfer(null, pausedRecv.rowId);
                addToast(`${peer.name} cancelled ${pausedRecv.fileName}.`, 'info');
              }
            }
          }
          if (role !== 'sender') {
            const sendRec = activeBinSendsRef.current.get(key);
            if (sendRec) {
              const label =
                reason === 'quota'
                  ? `${peer.name} ran out of storage for ${sendRec.fileName}.`
                  : `${peer.name} cancelled ${sendRec.fileName}.`;
              abortOutgoingPeerSend(
                sendRec,
                false,
                reason,
                sendRec.inline ? undefined : label,
                reason === 'quota' ? 'error' : 'info',
              );
            } else {
              const pausedSend = pausedSendsRef.current.get(transferId);
              if (pausedSend && (pausedSend.peerId === peer.id || pausedSend.peerName === peer.name)) {
                pausedSendsRef.current.delete(transferId);
                removeResumableLedgerEntry('send', transferId);
                upsertTransfer(null, pausedSend.rowId);
                addToast(`${peer.name} cancelled ${pausedSend.fileName}.`, 'info');
              } else {
                const offer = outgoingOffersRef.current.get(transferId);
                if (offer && offer.pendingPeers.delete(peer.id)) {
                  refreshOutgoingOfferRow(offer);
                }
              }
            }
          }
          break;
        }
        case 'call-invite': {
          const video = data.video !== false;
          if (data.dcSig === true) peer.supportsDcSignal = true;
          if (callRef.current && callRef.current.active.has(peer.id)) {
            callRef.current.pending.delete(peer.id);
            void attachLocalTracks(peer);
            broadcastMediaState(peer);
            openCallStage();
          } else if (callRef.current && callRef.current.pending.has(peer.id)) {
            // Both peers called each other simultaneously: connect cleanly without extra ring
            // or simultaneous offers (impolite side initiates; polite side answers in one round trip).
            const ringTimer = callRef.current.ringTimers.get(peer.id);
            if (ringTimer) {
              clearTimeout(ringTimer);
              callRef.current.ringTimers.delete(peer.id);
            }
            callRef.current.pending.delete(peer.id);
            callRef.current.active.add(peer.id);
            sendToPeer(peer, {
              type: 'call-accept',
              senderId: myIdRef.current,
              dcSig: true,
              ...getLocalMediaFlags(),
            });
            if (!peer.polite) {
              void attachLocalTracks(peer);
            } else {
              armPendingAttachFallback(peer);
            }
            openCallStage();
          } else if (incomingCallRef.current && incomingCallRef.current.peerId !== peer.id) {
            sendToPeer(peer, { type: 'call-end', senderId: myIdRef.current });
            addToast(`Missed call from ${peer.name} (another call is ringing).`, 'info');
          } else {
            setIncomingCall({
              peerId: peer.id,
              peerName: peer.name,
              video,
            });
            playJoinChime();
            try {
              navigator.vibrate?.([180, 90, 180]);
            } catch {
              // Ignore
            }
          }
          break;
        }
        case 'call-accept': {
          if (data.dcSig === true) peer.supportsDcSignal = true;
          const c = callRef.current;
          if (c && (c.pending.has(peer.id) || c.active.has(peer.id))) {
            const ringTimer = c.ringTimers.get(peer.id);
            if (ringTimer) {
              clearTimeout(ringTimer);
              c.ringTimers.delete(peer.id);
            }
            const wasPending = c.pending.delete(peer.id);
            c.active.add(peer.id);
            if (typeof data.mic === 'boolean') peer.micMuted = !data.mic;
            if (typeof data.cam === 'boolean') peer.camOff = !data.cam;
            if (wasPending) {
              clearPendingAttachTimer(peer);
              void attachLocalTracks(peer);
            } else if (
              !peer.pendingAttachTimer &&
              hasUnnegotiatedLocalTrack(peer, localStreamRef.current).missing
            ) {
              void attachLocalTracks(peer);
            }
            broadcastMediaState(peer);
            syncCallState();
            syncPeers();
          }
          break;
        }
        case 'media-state': {
          peer.micMuted = data.mic === false;
          peer.camOff = data.cam === false;
          syncPeers();
          break;
        }
        case 'call-end': {
          if (incomingCallRef.current?.peerId === peer.id) {
            setIncomingCall(null);
          }
          if (pendingAcceptPeerRef.current === peer.id) {
            pendingAcceptPeerRef.current = null;
          }
          peer.micMuted = false;
          peer.camOff = false;
          clearPendingAttachTimer(peer);
          if (callRef.current) {
            const ringTimer = callRef.current.ringTimers.get(peer.id);
            if (ringTimer) {
              clearTimeout(ringTimer);
              callRef.current.ringTimers.delete(peer.id);
            }
            callRef.current.active.delete(peer.id);
            callRef.current.pending.delete(peer.id);
            if (remoteStreamsRef.current[peer.id]) {
              const copy = { ...remoteStreamsRef.current };
              delete copy[peer.id];
              remoteStreamsRef.current = copy;
              setRemoteStreams(copy);
              setStreamVersion((v) => v + 1);
            }
            if (callRef.current.active.size === 0 && callRef.current.pending.size === 0) {
              endCall(false);
              addToast('Call ended.', 'info');
            } else {
              if (localStreamRef.current) {
                removeLocalTracksFromPeer(peer, localStreamRef.current.getTracks());
              }
              syncCallState();
              syncPeers();
            }
          } else {
            syncPeers();
          }
          break;
        }
        case 'ttt-invite': {
          const gameId = typeof data.gameId === 'string' ? data.gameId : '';
          if (!gameId) break;
          const variant: TttVariant = data.variant === 'infinity' ? 'infinity' : 'classic';
          const senderName = peer.name;
          if (tttGameRef.current?.gameId === gameId) break;

          // Deterministic tie-break when both peers challenge each other simultaneously
          if (tttOutgoingRef.current?.peerId === peer.id) {
            if (myIdRef.current > peer.id) {
              updateTttOutgoing(null);
              updateTttIncoming(null);
              sendToPeer(peer, { type: 'ttt-accept', gameId, senderId: myIdRef.current });
              const started = createTttMatch(gameId, peer.id, senderName, variant, 'O');
              updateTttGame(started);
              broadcastTttState(started);
              addToast(`Match started vs ${senderName}.`, 'success');
            }
            break;
          }

          if (tttIncomingRef.current && tttIncomingRef.current.peerId !== peer.id) {
            const prev = tttIncomingRef.current;
            sendToPeer(peersRef.current.get(prev.peerId), {
              type: 'ttt-decline',
              gameId: prev.gameId,
              senderId: myIdRef.current,
            });
          }

          updateTttIncoming({ gameId, peerId: peer.id, peerName: senderName, variant });
          playJoinChime();
          break;
        }
        case 'ttt-accept': {
          const gameId = typeof data.gameId === 'string' ? data.gameId : '';
          const out = tttOutgoingRef.current;
          if (!gameId || !out || out.peerId !== peer.id || out.gameId !== gameId) break;
          if (tttGameRef.current && tttGameRef.current.peerId !== peer.id) {
            const prev = tttGameRef.current;
            sendToPeer(peersRef.current.get(prev.peerId), {
              type: 'ttt-leave',
              gameId: prev.gameId,
              senderId: myIdRef.current,
            });
            broadcastTttEnd(prev);
          }
          updateTttOutgoing(null);
          updateTttIncoming(null);
          const started = createTttMatch(out.gameId, peer.id, peer.name, out.variant, 'X');
          updateTttGame(started);
          broadcastTttState(started);
          addToast(`${peer.name} accepted your Tic-Tac-Toe invite.`, 'success');
          break;
        }
        case 'ttt-decline': {
          const gameId = typeof data.gameId === 'string' ? data.gameId : '';
          const out = tttOutgoingRef.current;
          if (!gameId || !out || out.peerId !== peer.id || out.gameId !== gameId) break;
          updateTttOutgoing(null);
          addToast(`${peer.name} declined your game invite.`, 'info');
          break;
        }
        case 'ttt-move': {
          const gameId = typeof data.gameId === 'string' ? data.gameId : '';
          const round = typeof data.round === 'number' ? data.round : -1;
          const seq = typeof data.seq === 'number' ? data.seq : -1;
          const cell = typeof data.cell === 'number' ? data.cell : -1;
          const mark = data.mark === 'X' || data.mark === 'O' ? data.mark : null;
          const g = tttGameRef.current;
          if (!g || !mark || g.peerId !== peer.id || g.gameId !== gameId) break;
          if (g.round !== round || g.seq !== seq) break;
          if (g.winner !== null || g.turn !== mark || mark === g.myMark) break;
          if (!Number.isInteger(cell) || cell < 0 || cell > 8) break;
          const res = applyTttMove(g.board, g.queues, cell, mark, g.variant);
          if (!res) break;
          const scores = { ...g.scores };
          if (res.winner === 'draw') scores.draws += 1;
          else if (res.winner === g.myMark) scores.me += 1;
          else if (res.winner !== null) scores.peer += 1;
          const nextGame: TttP2PGame = {
            ...g,
            seq: g.seq + 1,
            board: res.board,
            queues: res.queues,
            turn: res.nextTurn,
            winner: res.winner,
            winLine: res.winLine,
            scores,
          };
          updateTttGame(nextGame);
          broadcastTttState(nextGame);
          break;
        }
        case 'ttt-rematch': {
          const gameId = typeof data.gameId === 'string' ? data.gameId : '';
          const round = typeof data.round === 'number' ? data.round : -1;
          const g = tttGameRef.current;
          if (!g || g.peerId !== peer.id || g.gameId !== gameId || g.round !== round) break;
          if (g.winner === null) break;
          if (g.rematchMe) {
            const nextRound = advanceTttRound(g);
            updateTttGame(nextRound);
            broadcastTttState(nextRound);
          } else if (!g.rematchPeer) {
            updateTttGame({ ...g, rematchPeer: true });
            addToast(`${peer.name} wants a rematch.`, 'info');
          }
          break;
        }
        case 'ttt-leave': {
          const gameId = typeof data.gameId === 'string' ? data.gameId : '';
          if (
            tttIncomingRef.current &&
            tttIncomingRef.current.peerId === peer.id &&
            (!gameId || tttIncomingRef.current.gameId === gameId)
          ) {
            updateTttIncoming(null);
          }
          if (
            tttOutgoingRef.current &&
            tttOutgoingRef.current.peerId === peer.id &&
            (!gameId || tttOutgoingRef.current.gameId === gameId)
          ) {
            updateTttOutgoing(null);
            addToast(`${peer.name} declined your game invite.`, 'info');
          }
          if (
            tttGameRef.current &&
            tttGameRef.current.peerId === peer.id &&
            (!gameId || tttGameRef.current.gameId === gameId)
          ) {
            const ended = tttGameRef.current;
            updateTttGame(null);
            broadcastTttEnd(ended);
            addToast(`${peer.name} left the Tic-Tac-Toe match.`, 'info');
          }
          break;
        }
        case 'ttt-state': {
          const parsed = parseTttLiveGame(
            data,
            peer.id,
            peer.name,
            (id) => peersRef.current.get(id)?.name || peerNamesRef.current.get(id) || id,
          );
          if (!parsed) break;
          if (parsed.playerXId === myIdRef.current || parsed.playerOId === myIdRef.current) break;
          const existing = tttLiveGamesRef.current.get(parsed.gameId);
          if (existing) {
            if (existing.playerXId !== peer.id && existing.playerOId !== peer.id) break;
            if (
              existing.round > parsed.round ||
              (existing.round === parsed.round && existing.seq >= parsed.seq)
            ) {
              break;
            }
          } else {
            // Clear any older game entry involving either player
            tttLiveGamesRef.current.forEach((other, otherId) => {
              if (
                other.playerXId === parsed.playerXId ||
                other.playerOId === parsed.playerXId ||
                other.playerXId === parsed.playerOId ||
                other.playerOId === parsed.playerOId
              ) {
                tttLiveGamesRef.current.delete(otherId);
              }
            });
          }
          tttLiveGamesRef.current.set(parsed.gameId, parsed);
          syncTttLiveGames();
          break;
        }
        case 'ttt-state-end': {
          const gameId = typeof data.gameId === 'string' ? data.gameId : '';
          if (!gameId) break;
          const existing = tttLiveGamesRef.current.get(gameId);
          if (existing && (existing.playerXId === peer.id || existing.playerOId === peer.id)) {
            tttLiveGamesRef.current.delete(gameId);
            syncTttLiveGames();
          }
          break;
        }
        case 'room-meta': {
          if (signalingModeRef.current !== 'cf') break;
          const lobbyId = typeof data.lobbyId === 'string' ? data.lobbyId.trim().slice(0, 48) : '';
          const hostToken =
            typeof data.hostToken === 'string' ? data.hostToken.trim().slice(0, 96) : '';
          const vis =
            data.visibility === 'public-knock'
              ? 'public-knock'
              : data.visibility === 'public-open'
                ? 'public-open'
                : null;
          const title = sanitizeRoomTitle(data.title, '');
          const cat: RoomCategory =
            data.category === 'study' ||
            data.category === 'music' ||
            data.category === 'gaming' ||
            data.category === 'coding'
              ? data.category
              : 'chat';
          const maxPeers =
            typeof data.maxPeers === 'number' && Number.isFinite(data.maxPeers)
              ? Math.max(2, Math.min(16, Math.round(data.maxPeers)))
              : 6;
          if (lobbyId && vis && title) {
            if (hostToken && !hostTokenRef.current) {
              hostTokenRef.current = hostToken;
            }
            const nextMeta = { lobbyId, title, category: cat, maxPeers };
            publicRoomMetaRef.current = nextMeta;
            roomVisibilityRef.current = vis;
            setPublicRoomMeta(nextMeta);
            setRoomVisibility(vis);
          }
          break;
        }
        case 'host-transfer': {
          const newHostId =
            typeof data.newHostId === 'string' ? data.newHostId.trim().slice(0, 64) : '';
          if (!newHostId) break;
          if (typeof data.hostToken === 'string' && data.hostToken.trim()) {
            hostTokenRef.current = data.hostToken.trim().slice(0, 96);
          }
          hostIdRef.current = newHostId;
          setHostId(newHostId);
          if (newHostId === myIdRef.current) {
            addToast('You are now the room host.', 'info');
          } else {
            addToast(`${peerNamesRef.current.get(newHostId) || peer.name} is now the room host.`, 'info');
          }
          break;
        }
        case 'history-request': {
          const shareMode = settingsRef.current.historyShareMode || 'ask';
          if (shareMode === 'off') break;
          const requestId =
            typeof data.requestId === 'string' ? data.requestId.trim().slice(0, 96) : '';
          if (!requestId) break;
          const roomMsgs = messagesRef.current['room'] || [];
          if (roomMsgs.length === 0 && clipboardSnippetsRef.current.length === 0) break;
          const requesterName =
            typeof data.requesterName === 'string' && data.requesterName.trim()
              ? sanitizeDisplayName(data.requesterName, peer.name)
              : peer.name;
          if (shareMode === 'auto') {
            sendRoomHistoryToPeerRef.current(requestId, peer.id, requesterName, true);
            break;
          }
          const alreadyQueued = incomingHistoryRequestsRef.current.some(
            (r) => r.requestId === requestId || r.requesterId === peer.id,
          );
          if (!alreadyQueued) {
            setIncomingHistoryRequests((prev) => {
              if (prev.some((r) => r.requestId === requestId || r.requesterId === peer.id)) {
                return prev;
              }
              return [
                ...prev.slice(-9),
                { requestId, requesterId: peer.id, requesterName, ts: Date.now() },
              ];
            });
            addToast(`${requesterName} requested recent room chat.`, 'info');
          }
          break;
        }
        case 'history-grant': {
          const requestId =
            typeof data.requestId === 'string' ? data.requestId.trim().slice(0, 96) : '';
          if (!requestId) break;
          setIncomingHistoryRequests((prev) => prev.filter((r) => r.requestId !== requestId));
          break;
        }
        case 'history-sync': {
          const requestId =
            typeof data.requestId === 'string' ? data.requestId.trim().slice(0, 96) : '';
          if (!requestId || requestId !== activeHistoryRequestIdRef.current) break;
          const senderName =
            typeof data.senderName === 'string' && data.senderName.trim()
              ? sanitizeDisplayName(data.senderName, peer.name)
              : peer.name;
          const rawItems = Array.isArray(data.items) ? data.items : [];
          const chunkIndex =
            typeof data.chunkIndex === 'number' && Number.isInteger(data.chunkIndex)
              ? data.chunkIndex
              : 0;
          const totalChunks =
            typeof data.totalChunks === 'number' && Number.isInteger(data.totalChunks)
              ? data.totalChunks
              : 1;

          const sanitizedItems: ChatMessage[] = [];
          for (const rawItem of rawItems.slice(0, 50)) {
            if (typeof rawItem !== 'object' || rawItem === null || Array.isArray(rawItem)) continue;
            const item = rawItem as Record<string, unknown>;
            const id = typeof item.id === 'string' ? item.id.trim().slice(0, 96) : '';
            const from = typeof item.from === 'string' ? item.from.trim().slice(0, 64) : '';
            const name = sanitizeDisplayName(item.name, 'Guest');
            const text = typeof item.text === 'string' ? item.text.slice(0, MAX_TEXT_CHARS) : '';
            const ts =
              typeof item.ts === 'number' && Number.isFinite(item.ts) ? item.ts : Date.now();
            if (!id || !from || !text) continue;
            const replyToId =
              typeof item.replyToId === 'string' && item.replyToId.trim()
                ? item.replyToId.trim().slice(0, 96)
                : undefined;
            const replyToSender =
              typeof item.replyToSender === 'string' && item.replyToSender.trim()
                ? item.replyToSender.trim().slice(0, 60)
                : undefined;
            const replyToPreview =
              typeof item.replyToPreview === 'string' && item.replyToPreview.trim()
                ? buildReplyPreview(item.replyToPreview)
                : undefined;
            let reactions: Record<string, string[]> | undefined;
            if (typeof item.reactions === 'object' && item.reactions !== null && !Array.isArray(item.reactions)) {
              const rx: Record<string, string[]> = {};
              for (const [emoji, list] of Object.entries(item.reactions as Record<string, unknown>)) {
                if (emoji && Array.isArray(list) && list.length > 0) {
                  rx[emoji.slice(0, 16)] = list
                    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
                    .slice(0, 32);
                }
              }
              if (Object.keys(rx).length > 0) reactions = rx;
            }
            sanitizedItems.push({
              id,
              from,
              name,
              text,
              ts,
              historySharedBy: senderName,
              ...(replyToId ? { replyToId, replyToSender, replyToPreview } : {}),
              ...(reactions ? { reactions } : {}),
            });
          }

          if (sanitizedItems.length > 0) {
            setMessages((prev) => {
              const existing = prev.room || [];
              const seen = new Set(existing.map((m) => m.id));
              const added = sanitizedItems.filter((m) => !seen.has(m.id));
              if (added.length === 0) return prev;
              const merged = [...added, ...existing]
                .sort((a, b) => a.ts - b.ts)
                .slice(-MAX_HISTORY_SYNC_MESSAGES);
              return { ...prev, room: merged };
            });
          }

          if (Array.isArray(data.clipboardSnippets)) {
            const incomingClips: ClipboardSnippet[] = [];
            for (const rawClip of data.clipboardSnippets.slice(0, 15)) {
              if (typeof rawClip !== 'object' || rawClip === null || Array.isArray(rawClip)) continue;
              const c = rawClip as Record<string, unknown>;
              const id = typeof c.id === 'string' ? c.id.trim().slice(0, 96) : '';
              const text = typeof c.text === 'string' ? c.text.trim().slice(0, MAX_TEXT_CHARS) : '';
              const clipSenderId =
                typeof c.senderId === 'string' ? c.senderId.trim().slice(0, 64) : peer.id;
              const clipSenderName = sanitizeDisplayName(c.senderName, senderName);
              const ts = typeof c.ts === 'number' && Number.isFinite(c.ts) ? c.ts : Date.now();
              if (id && text) {
                incomingClips.push({ id, text, senderId: clipSenderId, senderName: clipSenderName, ts });
              }
            }
            if (incomingClips.length > 0) {
              setClipboardSnippets((prev) => {
                const seen = new Set(prev.map((s) => s.id));
                const next = [...prev];
                incomingClips.forEach((c) => {
                  if (!seen.has(c.id)) {
                    seen.add(c.id);
                    next.push(c);
                  }
                });
                return next.sort((a, b) => b.ts - a.ts).slice(0, 15);
              });
            }
          }

          setHistoryReceivedFrom(senderName);
          if (chunkIndex >= totalChunks - 1) {
            activeHistoryRequestIdRef.current = null;
            setHistoryRequested(false);
            if (historyRequestTimerRef.current) {
              clearTimeout(historyRequestTimerRef.current);
              historyRequestTimerRef.current = null;
            }
            addToast(`Loaded room history shared by ${senderName}.`, 'success');
          }
          break;
        }
      }
    },
    [
      abortBinaryReceive,
      abortOutgoingPeerSend,
      addToast,
      allocateStreamId,
      appendMessage,
      armPendingAttachFallback,
      attachLocalTracks,
      broadcastTttEnd,
      broadcastTttState,
      broadcastMediaState,
      endCall,
      getLocalMediaFlags,
      openCallStage,
      refreshOutgoingOfferRow,
      registerUrl,
      removeLocalTracksFromPeer,
      removePeer,
      sendToPeer,
      setupFileChannel,
      syncCallState,
      syncIncomingOffers,
      syncPeerLocs,
      syncPeers,
      syncTransferWakeLock,
      syncTttLiveGames,
      syncTyping,
      updateTttGame,
      updateTttIncoming,
      updateTttOutgoing,
      upsertTransfer,
    ],
  );

  const setupDataChannel = useCallback(
    (peer: InternalPeer, dc: RTCDataChannel) => {
      peer.dc = dc;
      dc.onopen = () => {
        sendToPeer(peer, {
          type: 'dc-caps',
          rtcSignal: true,
          binFile: true,
          binV: 2,
          gzip: canUseGzipStreams(),
          resume: true,
        });
        if (signalingModeRef.current === 'manual' && !peer.announced) {
          peer.announced = true;
          announcePeerJoined(peer.name);
        }
        syncPeers();
        if (
          !peer.pendingAttachTimer &&
          callRef.current?.active.has(peer.id) &&
          hasUnnegotiatedLocalTrack(peer, localStreamRef.current).missing
        ) {
          peer.negotiateRetries = 0;
          void attachLocalTracks(peer);
        } else if (peer.needsNegotiation) {
          peer.negotiateRetries = 0;
          scheduleNegotiationRef.current(peer);
        }
        if (locSharingRef.current && myLocRef.current) {
          sendToPeer(peer, {
            type: 'location',
            senderId: myIdRef.current,
            senderName: myNameRef.current,
            lat: myLocRef.current.lat,
            lng: myLocRef.current.lng,
            acc: myLocRef.current.acc,
            ts: myLocRef.current.ts,
          });
        }
        if (meetupPinRef.current) {
          sendToPeer(peer, {
            type: 'meetup-pin',
            lat: meetupPinRef.current.lat,
            lng: meetupPinRef.current.lng,
            label: meetupPinRef.current.label,
            senderName: meetupPinRef.current.senderName,
            ts: meetupPinRef.current.ts,
          });
        }
        if (clipboardSnippetsRef.current.length > 0) {
          // Send oldest-first so receiver ends up with newest at the top after prepend/dedupe
          const existingSnippets = clipboardSnippetsRef.current.slice(0, 15).reverse();
          existingSnippets.forEach((snippet) => {
            sendToPeer(peer, {
              type: 'clipboard-sync',
              ...snippet,
            });
          });
        }
        if (tttGameRef.current && peer.id !== tttGameRef.current.peerId) {
          sendToPeer(peer, buildTttStatePayload(tttGameRef.current));
        }
        if (
          signalingModeRef.current === 'cf' &&
          roomVisibilityRef.current !== 'private' &&
          publicRoomMetaRef.current &&
          (hostIdRef.current === myIdRef.current || hostTokenRef.current)
        ) {
          sendToPeer(peer, {
            type: 'room-meta',
            lobbyId: publicRoomMetaRef.current.lobbyId,
            ...(hostIdRef.current === myIdRef.current && hostTokenRef.current
              ? { hostToken: hostTokenRef.current }
              : {}),
            visibility: roomVisibilityRef.current,
            title: publicRoomMetaRef.current.title,
            category: publicRoomMetaRef.current.category,
            maxPeers: publicRoomMetaRef.current.maxPeers,
          });
        }
      };
      dc.onclose = () => {
        if (peer.dc === dc) {
          peer.rtt = null;
          abortPeerBinaryTransfersRef.current(peer.id, true);
        }
        syncPeers();
      };
      dc.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data));
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            handleDataMessage(peer, parsed as Record<string, unknown>);
          }
        } catch {
          // Ignore malformed JSON
        }
      };
    },
    [announcePeerJoined, attachLocalTracks, buildTttStatePayload, handleDataMessage, sendToPeer, syncPeers],
  );

  const scheduleNegotiationRetry = useCallback((peer: InternalPeer) => {
    if (peer.pc.signalingState === 'closed') return;
    if (peer.negotiateRetryTimer) return;
    if (peer.negotiateRetries >= MAX_NEGOTIATE_RETRIES) return;
    const delay =
      NEGOTIATE_RETRY_DELAYS_MS[
        Math.min(peer.negotiateRetries, NEGOTIATE_RETRY_DELAYS_MS.length - 1)
      ];
    peer.negotiateRetries += 1;
    const gen = sessionGenRef.current;
    peer.negotiateRetryTimer = setTimeout(() => {
      peer.negotiateRetryTimer = null;
      if (sessionGenRef.current !== gen) return;
      const current = peersRef.current.get(peer.id);
      if (!current || current !== peer || peer.pc.signalingState === 'closed') return;
      if (peer.needsNegotiation) {
        scheduleNegotiationRef.current(peer);
      }
    }, delay);
  }, []);

  const scheduleNegotiation = useCallback(
    (peer: InternalPeer) => {
      const gen = sessionGenRef.current;
      const id = peer.id;
      void enqueueSignal(`rtc:${id}`, async () => {
        if (sessionGenRef.current !== gen) return;
        const current = peersRef.current.get(id);
        if (!current || current !== peer) return;
        const pc = peer.pc;
        if (pc.signalingState === 'closed' || !peer.needsNegotiation) return;
        if (signalingModeRef.current === 'manual' && !isDcOpen(peer)) {
          return;
        }
        if (peer.attaching || peer.making || peer.settingRemoteAnswer || pc.signalingState !== 'stable') {
          return;
        }
        clearNegotiateRetryTimer(peer);
        peer.needsNegotiation = false;
        peer.making = true;
        try {
          const offer = await pc.createOffer();
          if (sessionGenRef.current !== gen || getSignalingState(pc) !== 'stable') {
            if (sessionGenRef.current === gen) peer.needsNegotiation = true;
            return;
          }
          await pc.setLocalDescription(offer);
          const sdp = pc.localDescription?.sdp || offer.sdp;
          const sent = sdp ? sendSignal(id, { type: 'offer', sdp }) : false;
          if (!sent) {
            peer.needsNegotiation = true;
            try {
              if (getSignalingState(pc) === 'have-local-offer') {
                await pc.setLocalDescription({ type: 'rollback' });
              }
            } catch {
              // Ignore rollback error
            }
            scheduleNegotiationRetryRef.current(peer);
          }
        } catch {
          peer.needsNegotiation = true;
          scheduleNegotiationRetryRef.current(peer);
        } finally {
          peer.making = false;
        }
      });
    },
    [enqueueSignal, sendSignal],
  );

  scheduleNegotiationRef.current = scheduleNegotiation;
  scheduleNegotiationRetryRef.current = scheduleNegotiationRetry;

  const attachPeerHandlers = useCallback(
    (peer: InternalPeer) => {
      const { id, pc } = peer;

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          recordIceCandidateType(peer, 'local', e.candidate.candidate);
        }
        if (e.candidate && signalingModeRef.current !== 'manual') {
          sendSignal(id, { type: 'candidate', candidate: e.candidate });
        } else if (e.candidate && signalingModeRef.current === 'manual' && isDcOpen(peer)) {
          sendSignal(id, { type: 'candidate', candidate: e.candidate });
        }
        if (!e.candidate) {
          syncPeers();
        }
      };

      pc.onicegatheringstatechange = () => {
        syncPeers();
      };

      pc.onnegotiationneeded = () => {
        if (peer.attaching || peer.making || getSignalingState(pc) !== 'stable') {
          return;
        }
        peer.needsNegotiation = true;
        if (signalingModeRef.current === 'manual' && !isDcOpen(peer)) {
          return;
        }
        scheduleNegotiationRef.current(peer);
      };

      pc.onsignalingstatechange = () => {
        if (
          pc.signalingState === 'stable' &&
          peer.needsNegotiation &&
          !peer.attaching &&
          !peer.making &&
          !peer.settingRemoteAnswer
        ) {
          scheduleNegotiationRef.current(peer);
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          applyBitrateToPeer(peer);
          if (
            !peer.pendingAttachTimer &&
            callRef.current?.active.has(id) &&
            hasUnnegotiatedLocalTrack(peer, localStreamRef.current).missing
          ) {
            void attachLocalTracks(peer);
          }
        } else if (pc.iceConnectionState === 'failed' && signalingModeRef.current !== 'manual') {
          try {
            pc.restartIce();
            peer.needsNegotiation = true;
            scheduleNegotiationRef.current(peer);
          } catch {
            // Ignore
          }
        }
        syncPeers();
      };

      pc.ondatachannel = (e) => {
        if (e.channel.label === 'file') {
          setupFileChannel(peer, e.channel);
        } else {
          setupDataChannel(peer, e.channel);
        }
      };

      pc.ontrack = (e) => {
        if (e.track.readyState === 'ended') return;
        const c = callRef.current;
        if (!c || (!c.active.has(id) && !c.pending.has(id))) {
          return;
        }
        mergeRemoteTrack(id, e.track);
        const wasPending = c.pending.delete(id);
        const ringTimer = c.ringTimers.get(id);
        if (ringTimer) {
          clearTimeout(ringTimer);
          c.ringTimers.delete(id);
        }
        c.active.add(id);
        if (wasPending) {
          // Backwards compatibility with peers that attach media directly without sending call-accept
          clearPendingAttachTimer(peer);
          if (pc.signalingState !== 'have-remote-offer') {
            void attachLocalTracks(peer);
          }
          broadcastMediaState(peer);
        }
        syncCallState();
      };
    },
    [
      applyBitrateToPeer,
      attachLocalTracks,
      broadcastMediaState,
      mergeRemoteTrack,
      sendSignal,
      setupDataChannel,
      setupFileChannel,
      syncCallState,
      syncPeers,
    ],
  );

  const getOrCreatePeer = useCallback(
    (id: string, name?: string, fallbackLabel?: string): InternalPeer => {
      const existing = peersRef.current.get(id);
      if (existing) {
        if (name && name !== existing.name) {
          existing.name = name;
          peerNamesRef.current.set(id, name);
          syncPeers();
        }
        return existing;
      }

      const displayName = name || peerNamesRef.current.get(id) || fallbackLabel || 'Peer';
      if (name) {
        peerNamesRef.current.set(id, displayName);
      }
      const pc = new RTCPeerConnection({
        ...ICE_CONFIG,
        iceServers: activeIceServersRef.current,
      });
      const peer: InternalPeer = {
        id,
        name: displayName,
        seen: Date.now(),
        polite: myIdRef.current < id,
        making: false,
        ignore: false,
        settingRemoteAnswer: false,
        attaching: false,
        needsNegotiation: false,
        supportsDcSignal: false,
        supportsBinFile: false,
        binVersion: 0,
        supportsGzip: false,
        supportsResume: false,
        pendingAttachTimer: null,
        negotiateRetryTimer: null,
        negotiateRetries: 0,
        rtt: null,
        pc,
        dc: null,
        fileDc: null,
        via: new Set(),
        announced: false,
        micMuted: false,
        camOff: false,
        pendingCandidates: [],
        iceDiag: createEmptyIceDiag(),
      };
      peersRef.current.set(id, peer);
      attachPeerHandlers(peer);

      if (!peer.polite) {
        setupDataChannel(peer, pc.createDataChannel('chat'));
      }

      if (localStreamRef.current && callRef.current?.active.has(id)) {
        void attachLocalTracks(peer);
      }

      syncPeers();
      return peer;
    },
    [attachLocalTracks, attachPeerHandlers, setupDataChannel, syncPeers],
  );

  const handlePresence = useCallback(
    (payload: Record<string, unknown>, brokerName: string) => {
      const id = typeof payload.id === 'string' ? payload.id.slice(0, 64) : '';
      if (!id || id === myIdRef.current) return;
      if (payload.type === 'leave') {
        if (payload.bye) {
          removePeer(id);
        } else {
          const p = peersRef.current.get(id);
          if (p) p.seen = Date.now() - 9000;
        }
        return;
      }
      if (payload.type === 'alive') {
        const isNew = !peersRef.current.has(id);
        const name =
          typeof payload.name === 'string' ? sanitizeDisplayName(payload.name, 'Peer') : undefined;
        const peer = getOrCreatePeer(id, name);
        peer.seen = Date.now();
        const hadVia = peer.via.has(brokerName);
        peer.via.add(brokerName);
        if (!hadVia) syncPeers();
        if (isNew && !peer.announced) {
          peer.announced = true;
          announcePeerJoined(peer.name);
        }
      }
    },
    [announcePeerJoined, getOrCreatePeer, removePeer, syncPeers],
  );

  const handleSignal = useCallback(
    (msg: Record<string, unknown>, sourceLabel: string): Promise<void> => {
      const from = typeof msg.from === 'string' ? msg.from.slice(0, 64) : '';
      if (!from || from === myIdRef.current) return Promise.resolve();
      const gen = sessionGenRef.current;
      return enqueueSignal(`rtc:${from}`, async () => {
        if (sessionGenRef.current !== gen) return;
        const name =
          typeof msg.name === 'string' ? sanitizeDisplayName(msg.name, '') || undefined : undefined;
        const peer =
          signalingModeRef.current === 'manual'
            ? peersRef.current.get(from)
            : getOrCreatePeer(from, name);
        if (!peer || peer.pc.signalingState === 'closed') return;
        peer.seen = Date.now();
        peer.via.add(sourceLabel);
        const pc = peer.pc;

        try {
          if (msg.type === 'candidate') {
            const candidate = msg.candidate as RTCIceCandidateInit | null | undefined;
            if (!candidate || typeof candidate !== 'object') return;
            if (peer.ignore) return;
            recordIceCandidateType(peer, 'remote', candidate.candidate);
            if (!pc.remoteDescription?.type) {
              if (peer.pendingCandidates.length < MAX_PENDING_CANDIDATES) {
                peer.pendingCandidates.push(candidate);
              }
              return;
            }
            try {
              await pc.addIceCandidate(candidate);
            } catch (err) {
              if (!peer.ignore) throw err;
            }
            return;
          }
          if (msg.type === 'offer' || msg.type === 'answer') {
            const desc: RTCSessionDescriptionInit = {
              type: msg.type,
              sdp: typeof msg.sdp === 'string' ? msg.sdp : undefined,
            };
            const readyForOffer =
              !peer.making && (pc.signalingState === 'stable' || peer.settingRemoteAnswer);
            const offerCollision = desc.type === 'offer' && !readyForOffer;
            peer.ignore = !peer.polite && offerCollision;
            if (peer.ignore) return;

            if (desc.type === 'answer' && pc.signalingState !== 'have-local-offer') {
              // Ignore stale or duplicate answer (e.g. from redundant MQTT brokers)
              return;
            }

            peer.settingRemoteAnswer = desc.type === 'answer';
            try {
              if (offerCollision && pc.signalingState === 'have-local-offer') {
                // Explicit rollback avoids Safari/WebKit quirks with implicit rollback
                try {
                  await pc.setLocalDescription({ type: 'rollback' });
                } catch {
                  // Fall through to implicit rollback in setRemoteDescription
                }
              }
              await pc.setRemoteDescription(desc);
            } finally {
              peer.settingRemoteAnswer = false;
            }

            if (sessionGenRef.current !== gen || pc.signalingState === 'closed') return;

            if (peer.pendingCandidates.length > 0) {
              const queued = peer.pendingCandidates.splice(0, peer.pendingCandidates.length);
              for (const cand of queued) {
                try {
                  await pc.addIceCandidate(cand);
                } catch {
                  // Ignore stale queued candidates after renegotiation
                }
              }
            }

            if (desc.type === 'offer') {
              // Bind our local tracks into the incoming transceivers before creating the answer
              // so both sides negotiate audio + video in one collision-free round trip.
              if (callRef.current?.active.has(peer.id) && localStreamRef.current) {
                clearPendingAttachTimer(peer);
                await attachLocalTracks(peer, { forAnswer: true });
                if (sessionGenRef.current !== gen || isPcClosed(pc)) return;
              }
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              const sdp = pc.localDescription?.sdp || answer.sdp;
              if (sdp) {
                sendSignal(from, { type: 'answer', sdp });
              }
            }

            applyBitrateToPeer(peer);
            syncRemoteStreamFromPeer(peer);

            if (pc.signalingState === 'stable') {
              const trackState = callRef.current?.active.has(peer.id)
                ? hasUnnegotiatedLocalTrack(peer, localStreamRef.current)
                : { missing: false, unassociated: false };
              if (!trackState.missing) {
                peer.negotiateRetries = 0;
              }
              if (peer.needsNegotiation || (trackState.unassociated && peer.negotiateRetries === 0)) {
                if (trackState.unassociated) peer.negotiateRetries += 1;
                peer.needsNegotiation = true;
                scheduleNegotiationRef.current(peer);
              } else if (trackState.missing) {
                peer.needsNegotiation = true;
                scheduleNegotiationRetryRef.current(peer);
              }
            }
          }
        } catch {
          // Recover cleanly if a local media track still needs negotiation after a race
          if (
            pc.signalingState === 'stable' &&
            callRef.current?.active.has(peer.id) &&
            hasUnnegotiatedLocalTrack(peer, localStreamRef.current).missing
          ) {
            peer.needsNegotiation = true;
            scheduleNegotiationRetryRef.current(peer);
          }
        }
      });
    },
    [
      applyBitrateToPeer,
      attachLocalTracks,
      enqueueSignal,
      getOrCreatePeer,
      sendSignal,
      syncRemoteStreamFromPeer,
    ],
  );

  const handleSignalRef = useRef(handleSignal);
  handleSignalRef.current = handleSignal;

  const cancelManualOffer = useCallback(() => {
    manualOfferSeqRef.current += 1;
    const pending = pendingManualOfferRef.current;
    pendingManualOfferRef.current = null;
    if (pending) {
      try {
        pending.dc.close();
      } catch {
        // Ignore
      }
      try {
        pending.pc.close();
      } catch {
        // Ignore
      }
    }
  }, []);

  const createManualOffer = useCallback(async (): Promise<{ code: string }> => {
    cancelManualOffer();
    const seq = manualOfferSeqRef.current;
    if (typeof RTCPeerConnection === 'undefined') {
      throw new Error('This browser does not support direct peer connections.');
    }
    const pc = new RTCPeerConnection({
      iceServers: (ICE_CONFIG.iceServers || []).slice(0, 2),
      iceCandidatePoolSize: 0,
    });
    const dc = pc.createDataChannel('chat');
    try {
      const offer = await withTimeout(
        pc.createOffer(),
        5000,
        'Timed out creating invite. Try again or refresh the page.',
      );
      await withTimeout(
        pc.setLocalDescription(offer),
        5000,
        'Timed out preparing connection. Try again.',
      );
      await waitForIceGathering(pc, 2800);
      const sdp = pc.localDescription?.sdp || offer.sdp;
      if (!sdp) throw new Error('Could not create invite offer.');
      const code = await encodeManualPayload({
        t: 'o',
        i: myIdRef.current,
        n: myNameRef.current || 'Guest',
        s: sdp,
      });
      if (seq !== manualOfferSeqRef.current) {
        try {
          dc.close();
        } catch {
          // Ignore
        }
        try {
          pc.close();
        } catch {
          // Ignore
        }
        return { code };
      }
      pendingManualOfferRef.current = { pc, dc, code };
      return { code };
    } catch (err) {
      try {
        dc.close();
      } catch {
        // Ignore
      }
      try {
        pc.close();
      } catch {
        // Ignore
      }
      throw err;
    }
  }, [cancelManualOffer]);

  const completeManualOffer = useCallback(
    async (answerRaw: string): Promise<{ peerId: string; peerName: string }> => {
      const pending = pendingManualOfferRef.current;
      if (!pending) {
        throw new Error('Generate an invite first before pasting a reply.');
      }
      const parsed = await decodeManualPayload(answerRaw);
      if (!parsed || parsed.t !== 'a') {
        throw new Error('Invalid reply code or link. Make sure your peer sent their reply.');
      }
      const peerId =
        parsed.i === myIdRef.current || peersRef.current.has(parsed.i)
          ? `manual_${randomHex(6)}`
          : parsed.i;
      const peerName = sanitizeDisplayName(parsed.n, 'Guest');
      peerNamesRef.current.set(peerId, peerName);

      const peer: InternalPeer = {
        id: peerId,
        name: peerName,
        seen: Date.now(),
        polite: false,
        making: false,
        ignore: false,
        settingRemoteAnswer: false,
        attaching: false,
        needsNegotiation: false,
        supportsDcSignal: true,
        supportsBinFile: false,
        binVersion: 0,
        supportsGzip: false,
        supportsResume: false,
        pendingAttachTimer: null,
        negotiateRetryTimer: null,
        negotiateRetries: 0,
        rtt: null,
        pc: pending.pc,
        dc: pending.dc,
        fileDc: null,
        via: new Set(['Direct (QR/Code)']),
        announced: false,
        micMuted: false,
        camOff: false,
        pendingCandidates: [],
        iceDiag: createEmptyIceDiag(),
      };
      peersRef.current.set(peerId, peer);
      pendingManualOfferRef.current = null;
      attachPeerHandlers(peer);
      setupDataChannel(peer, pending.dc);

      try {
        await withTimeout(
          pending.pc.setRemoteDescription({ type: 'answer', sdp: parsed.s }),
          5000,
          'Timed out applying reply. Try generating a fresh invite.',
        );
      } catch (err) {
        peersRef.current.delete(peerId);
        try {
          pending.pc.close();
        } catch {
          // Ignore
        }
        throw err instanceof Error && err.message.startsWith('Timed out')
          ? err
          : new Error('Could not apply that reply. Try generating a fresh invite.');
      }
      syncPeers();
      return { peerId, peerName };
    },
    [attachPeerHandlers, setupDataChannel, syncPeers],
  );

  const acceptManualOffer = useCallback(
    async (offerRaw: string): Promise<{ code: string; peerId: string; peerName: string }> => {
      const parsed = await decodeManualPayload(offerRaw);
      if (!parsed || parsed.t !== 'o') {
        throw new Error('Invalid invite code or link. Paste or scan an invite first.');
      }
      if (typeof RTCPeerConnection === 'undefined') {
        throw new Error('This browser does not support direct peer connections.');
      }
      const peerId =
        parsed.i === myIdRef.current || peersRef.current.has(parsed.i)
          ? `manual_${randomHex(6)}`
          : parsed.i;
      const peerName = sanitizeDisplayName(parsed.n, 'Guest');
      peerNamesRef.current.set(peerId, peerName);

      const pc = new RTCPeerConnection({
        iceServers: (ICE_CONFIG.iceServers || []).slice(0, 2),
        iceCandidatePoolSize: 0,
      });
      const peer: InternalPeer = {
        id: peerId,
        name: peerName,
        seen: Date.now(),
        polite: true,
        making: false,
        ignore: false,
        settingRemoteAnswer: false,
        attaching: false,
        needsNegotiation: false,
        supportsDcSignal: true,
        supportsBinFile: false,
        binVersion: 0,
        supportsGzip: false,
        supportsResume: false,
        pendingAttachTimer: null,
        negotiateRetryTimer: null,
        negotiateRetries: 0,
        rtt: null,
        pc,
        dc: null,
        fileDc: null,
        via: new Set(['Direct (QR/Code)']),
        announced: false,
        micMuted: false,
        camOff: false,
        pendingCandidates: [],
        iceDiag: createEmptyIceDiag(),
      };
      peersRef.current.set(peerId, peer);
      attachPeerHandlers(peer);

      try {
        await withTimeout(
          pc.setRemoteDescription({ type: 'offer', sdp: parsed.s }),
          5000,
          'Timed out reading invite. Try again.',
        );
        const answer = await withTimeout(
          pc.createAnswer(),
          5000,
          'Timed out creating reply. Try again.',
        );
        await withTimeout(
          pc.setLocalDescription(answer),
          5000,
          'Timed out preparing reply. Try again.',
        );
        await waitForIceGathering(pc, 2800);
        const sdp = pc.localDescription?.sdp || answer.sdp;
        if (!sdp) throw new Error('Could not create reply.');
        const code = await encodeManualPayload({
          t: 'a',
          i: myIdRef.current,
          n: myNameRef.current || 'Guest',
          s: sdp,
        });
        syncPeers();
        return { code, peerId, peerName };
      } catch (err) {
        peersRef.current.delete(peerId);
        try {
          pc.close();
        } catch {
          // Ignore
        }
        throw err instanceof Error ? err : new Error('Could not accept invite.');
      }
    },
    [attachPeerHandlers, syncPeers],
  );

  const cleanupTimersAndConnections = useCallback(() => {
    intervalsRef.current.forEach((id) => clearInterval(id));
    intervalsRef.current = [];

    if (locTimerRef.current) {
      clearInterval(locTimerRef.current);
      locTimerRef.current = null;
    }

    if (lobbyReconnectRef.current) {
      clearTimeout(lobbyReconnectRef.current);
      lobbyReconnectRef.current = null;
    }
    if (lobbyPingRef.current) {
      clearInterval(lobbyPingRef.current);
      lobbyPingRef.current = null;
    }
    if (lobbyWsRef.current) {
      const lws = lobbyWsRef.current;
      lobbyWsRef.current = null;
      lws.onopen = null;
      lws.onmessage = null;
      lws.onerror = null;
      lws.onclose = null;
      try {
        lws.close(1000, 'Left room');
      } catch {
        // Ignore
      }
    }
    setIncomingKnocks([]);
    setIncomingHistoryRequests([]);
    setHistoryRequested(false);
    setHistoryReceivedFrom(null);
    activeHistoryRequestIdRef.current = null;
    if (historyRequestTimerRef.current) {
      clearTimeout(historyRequestTimerRef.current);
      historyRequestTimerRef.current = null;
    }

    if (cfReconnectTimerRef.current) {
      clearTimeout(cfReconnectTimerRef.current);
      cfReconnectTimerRef.current = null;
    }
    if (cfPingTimerRef.current) {
      clearInterval(cfPingTimerRef.current);
      cfPingTimerRef.current = null;
    }
    if (cfWsRef.current) {
      const ws = cfWsRef.current;
      cfWsRef.current = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000, 'Left room');
      } catch {
        // Ignore
      }
    }
    setCfState({ status: 'idle', error: null });

    cancelManualOffer();
    signalChainsRef.current.clear();
    roomCryptoRef.current = null;
    encryptedByeRef.current = null;

    Object.values(typingRef.current).forEach((group) => {
      Object.values(group).forEach((entry) => clearTimeout(entry.timer));
    });
    typingRef.current = {};

    abortAllBinaryTransfers(false, true);
    pausedReceivesRef.current.clear();
    pausedSendsRef.current.clear();

    peersRef.current.forEach((p) => {
      clearPeerTimers(p);
      if (p.fileDc) {
        p.fileDc.onopen = null;
        p.fileDc.onclose = null;
        p.fileDc.onerror = null;
        p.fileDc.onmessage = null;
        p.fileDc = null;
      }
      try {
        p.pc.close();
      } catch {
        // Ignore
      }
    });
    peersRef.current.clear();

    mqttClientsRef.current.forEach(({ client }) => {
      try {
        client.end(true);
      } catch {
        // Ignore
      }
    });
    mqttClientsRef.current = [];

    usedUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    });
    usedUrlsRef.current = [];
    activeIceServersRef.current = [...(ICE_CONFIG.iceServers || [])];
    turnExpiresAtRef.current = 0;
    setTurnStatus('idle');
  }, [abortAllBinaryTransfers, cancelManualOffer]);

  const fetchTurnCredentials = useCallback(async (gen: number) => {
    if (!CF_TURN_ENABLED || sessionGenRef.current !== gen) return;
    if (turnStatusRef.current === 'active' && Date.now() < turnExpiresAtRef.current - 300_000) {
      return;
    }
    setTurnStatus('loading');
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), 2000);
    try {
      const res = await fetch(CF_TURN_URL, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        signal: controller?.signal,
      });
      if (!res.ok) {
        if (sessionGenRef.current === gen) {
          activeIceServersRef.current = [...(ICE_CONFIG.iceServers || [])];
          setTurnStatus('unavailable');
        }
        return;
      }
      const data: unknown = await res.json();
      if (sessionGenRef.current !== gen) return;
      const servers = sanitizeIceServers(data);
      if (servers.length > 0 && hasTurnUrl(servers)) {
        const ttlRaw =
          typeof data === 'object' && data !== null && 'ttl' in data
            ? (data as { ttl: unknown }).ttl
            : undefined;
        const ttlSec =
          typeof ttlRaw === 'number' && Number.isFinite(ttlRaw) && ttlRaw > 0
            ? Math.max(60, Math.min(86_400, ttlRaw))
            : 3600;
        activeIceServersRef.current = [...servers, ...(ICE_CONFIG.iceServers || []).slice(0, 1)];
        turnExpiresAtRef.current = Date.now() + ttlSec * 1000;
        setTurnStatus('active');
      } else {
        activeIceServersRef.current = [...(ICE_CONFIG.iceServers || [])];
        setTurnStatus('unavailable');
      }
    } catch {
      if (sessionGenRef.current === gen) {
        activeIceServersRef.current = [...(ICE_CONFIG.iceServers || [])];
        setTurnStatus('unavailable');
      }
    } finally {
      clearTimeout(timer);
    }
  }, []);

  const connectCloudflareWs = useCallback(
    (gen: number, cryptoCtx: RoomCrypto) => {
      if (sessionGenRef.current !== gen) return;
      if (cfReconnectTimerRef.current) {
        clearTimeout(cfReconnectTimerRef.current);
        cfReconnectTimerRef.current = null;
      }

      const isRetry = cfAttemptsRef.current > 0;
      setCfState((prev) => ({
        status: isRetry ? 'reconnecting' : 'connecting',
        error: prev.error,
      }));

      let ws: WebSocket;
      try {
        ws = new WebSocket(`${CF_SIGNAL_WS_URL}/ws/${cryptoCtx.roomHash}`);
      } catch {
        setCfState({
          status: 'error',
          error: 'Could not open a secure WebSocket connection to the Cloudflare server.',
        });
        return;
      }
      cfWsRef.current = ws;

      ws.onopen = () => {
        if (sessionGenRef.current !== gen || cfWsRef.current !== ws) {
          try {
            ws.close(1000);
          } catch {
            // Ignore
          }
          return;
        }
        const wasReconnect = cfEverOpenedRef.current;
        cfEverOpenedRef.current = true;
        cfAttemptsRef.current = 0;
        cfToastedErrorRef.current = false;
        setCfState({ status: 'connected', error: null });
        if (wasReconnect) {
          addToast(`Reconnected to ${CF_SERVER_LABEL}.`, 'success');
          if (
            CF_TURN_ENABLED &&
            turnStatusRef.current === 'active' &&
            Date.now() >= turnExpiresAtRef.current - 300_000
          ) {
            void fetchTurnCredentials(gen);
          }
          peersRef.current.forEach((p) => {
            if (p.needsNegotiation) {
              p.negotiateRetries = 0;
              scheduleNegotiationRef.current(p);
            }
          });
        }
        if (cfPingTimerRef.current) clearInterval(cfPingTimerRef.current);
        // Plain "ping" triggers Cloudflare's edge auto-response without waking the room
        cfPingTimerRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send('ping');
            } catch {
              // Ignore
            }
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (sessionGenRef.current !== gen || typeof event.data !== 'string') return;
        if (event.data === 'pong') return;
        let msg: Record<string, unknown>;
        try {
          const parsed = JSON.parse(event.data);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
          msg = parsed as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'welcome' && typeof msg.id === 'string' && Array.isArray(msg.peers)) {
          const assignedId = msg.id.slice(0, 64);
          const serverHostId =
            typeof msg.hostId === 'string' && msg.hostId.trim()
              ? msg.hostId.trim().slice(0, 64)
              : msg.peers.length === 0
                ? assignedId
                : null;
          const prevId = myIdRef.current;
          if (peersRef.current.size > 0 && prevId !== assignedId) {
            Array.from(peersRef.current.keys()).forEach((oldId) => removePeer(oldId));
          }
          myIdRef.current = assignedId;
          setMyId(assignedId);
          hostIdRef.current = serverHostId;
          setHostId(serverHostId);
          if (prevId !== assignedId) {
            setMessages((prev) => {
              let changed = false;
              const next: Record<string, ChatMessage[]> = {};
              for (const [thread, list] of Object.entries(prev)) {
                const threadHasPrev = list.some(
                  (m) =>
                    m.from === prevId ||
                    Boolean(m.reactions && Object.values(m.reactions).some((ids) => ids.includes(prevId))),
                );
                if (threadHasPrev) {
                  changed = true;
                  next[thread] = list.map((m) => {
                    const updatedFrom = m.from === prevId ? assignedId : m.from;
                    let updatedReactions = m.reactions;
                    if (m.reactions) {
                      let rxChanged = false;
                      const rxCopy: Record<string, string[]> = {};
                      for (const [emoji, ids] of Object.entries(m.reactions)) {
                        if (ids.includes(prevId)) {
                          rxChanged = true;
                          rxCopy[emoji] = Array.from(new Set(ids.map((id) => (id === prevId ? assignedId : id))));
                        } else {
                          rxCopy[emoji] = ids;
                        }
                      }
                      if (rxChanged) updatedReactions = rxCopy;
                    }
                    return updatedFrom !== m.from || updatedReactions !== m.reactions
                      ? { ...m, from: updatedFrom, ...(updatedReactions ? { reactions: updatedReactions } : {}) }
                      : m;
                  });
                } else {
                  next[thread] = list;
                }
              }
              return changed ? next : prev;
            });
            setClipboardSnippets((prev) => {
              if (!prev.some((s) => s.senderId === prevId)) return prev;
              return prev.map((s) => (s.senderId === prevId ? { ...s, senderId: assignedId } : s));
            });
          }
          sendCfHello();
          msg.peers.forEach((rawPeerId) => {
            if (typeof rawPeerId === 'string' && rawPeerId && rawPeerId !== assignedId) {
              const peer = getOrCreatePeer(rawPeerId.slice(0, 64), undefined, 'Connecting…');
              peer.via.add(CF_SERVER_LABEL);
            }
          });
          syncPeers();
          return;
        }

        if (msg.type === 'peer-joined' && typeof msg.id === 'string') {
          const peerId = msg.id.slice(0, 64);
          if (!peerId || peerId === myIdRef.current) return;
          if (typeof msg.hostId === 'string' && msg.hostId.trim()) {
            hostIdRef.current = msg.hostId.trim().slice(0, 64);
            setHostId(hostIdRef.current);
          }
          const peer = getOrCreatePeer(peerId, undefined, 'Connecting…');
          peer.via.add(CF_SERVER_LABEL);
          syncPeers();
          sendCfHello(peerId);
          return;
        }

        if (msg.type === 'peer-left' && typeof msg.id === 'string') {
          removePeer(msg.id.slice(0, 64));
          if (typeof msg.hostId === 'string' && msg.hostId.trim()) {
            const nextHost = msg.hostId.trim().slice(0, 64);
            if (nextHost !== hostIdRef.current) {
              hostIdRef.current = nextHost;
              setHostId(nextHost);
              if (nextHost === myIdRef.current) {
                addToast('Previous host left — you are now the room host.', 'info');
              }
            }
          }
          return;
        }

        if (msg.type === 'host-changed' && typeof msg.hostId === 'string') {
          const nextHost = msg.hostId.trim().slice(0, 64);
          if (nextHost && nextHost !== hostIdRef.current) {
            hostIdRef.current = nextHost;
            setHostId(nextHost);
            if (nextHost === myIdRef.current) {
              addToast('You are now the room host.', 'info');
            } else {
              addToast(
                `${peerNamesRef.current.get(nextHost) || 'Another member'} is now the room host.`,
                'info',
              );
            }
          }
          return;
        }

        if (msg.type === 'kicked') {
          addToast('You were removed by the room host.', 'error');
          void leaveRoomRef.current();
          return;
        }

        if (
          (msg.type === 'signal' || msg.type === 'broadcast') &&
          typeof msg.from === 'string' &&
          typeof msg.payload === 'string'
        ) {
          const from = msg.from.slice(0, 64);
          if (!from || from === myIdRef.current) return;
          const envelopeType = msg.type;
          const rawPayload = msg.payload;
          enqueueSignal(`cf-in:${from}`, async () => {
            if (sessionGenRef.current !== gen) return;
            const decrypted = await decryptSignalPayload(cryptoCtx.aesKey, rawPayload);
            if (sessionGenRef.current !== gen || !decrypted) return;
            if (decrypted.type === 'hello') {
              const name = sanitizeDisplayName(decrypted.name, 'Guest');
              const peer = getOrCreatePeer(from, name);
              peer.seen = Date.now();
              peer.via.add(CF_SERVER_LABEL);
              if (!peer.announced) {
                peer.announced = true;
                announcePeerJoined(peer.name);
              }
              syncPeers();
              return;
            }
            if (envelopeType === 'signal') {
              await handleSignalRef.current({ ...decrypted, from }, CF_SERVER_LABEL);
            }
          });
        }
      };

      const scheduleReconnect = () => {
        if (cfPingTimerRef.current) {
          clearInterval(cfPingTimerRef.current);
          cfPingTimerRef.current = null;
        }
        if (sessionGenRef.current !== gen || cfWsRef.current !== ws) return;
        cfWsRef.current = null;
        cfAttemptsRef.current += 1;
        const attempt = cfAttemptsRef.current;

        if (!cfEverOpenedRef.current && attempt >= 2) {
          const origin =
            typeof window !== 'undefined' && window.location.origin !== 'null'
              ? window.location.origin
              : 'this page';
          const errMsg = `Could not connect to ${CF_SERVER_LABEL}. This can happen if you're offline, ${origin} isn't listed in ALLOWED_ORIGINS, the room is full (16 peers), or the daily free quota was reached. You can retry or leave and pick another connection method.`;
          setCfState({ status: 'error', error: errMsg });
          if (!cfToastedErrorRef.current) {
            cfToastedErrorRef.current = true;
            addToast(
              `Cannot reach ${CF_SERVER_LABEL}. Check Connection details or switch method.`,
              'error',
            );
          }
        } else {
          setCfState({ status: 'reconnecting', error: null });
        }

        const delay = Math.min(10_000, Math.round(1500 * Math.pow(1.6, attempt - 1)));
        cfReconnectTimerRef.current = setTimeout(() => {
          connectCloudflareWs(gen, cryptoCtx);
        }, delay);
      };

      ws.onclose = scheduleReconnect;
      ws.onerror = () => {
        // onclose always follows onerror and handles state/retry
      };
    },
    [
      addToast,
      announcePeerJoined,
      enqueueSignal,
      fetchTurnCredentials,
      getOrCreatePeer,
      removePeer,
      sendCfHello,
      syncPeers,
    ],
  );

  const joinRoom = useCallback(
    async (
      displayNameInput: string,
      roomInput: string,
      quality: VideoQuality,
      mode: SignalingMode = 'cf',
      passphraseInput = '',
      _manualInit?: { offer?: string; answer?: string },
      publicConfig?: PublicRoomConfig,
    ): Promise<boolean> => {
      const cleanName = sanitizeDisplayName(displayNameInput, '');
      if (!cleanName) {
        addToast('Please enter a display name.', 'error');
        return false;
      }

      if ((mode === 'cf' || mode === 'mqtt-enc') && !isWebCryptoAvailable()) {
        addToast(
          'Encrypted signaling requires HTTPS or localhost. Choose Manual or Default Public Brokers instead.',
          'error',
        );
        return false;
      }

      const gen = ++sessionGenRef.current;
      cleanupTimersAndConnections();
      stopPreview();

      const freshId = `peer_${randomHex(6)}`;
      const visibility: RoomVisibility =
        mode === 'cf' && publicConfig ? publicConfig.visibility : 'private';
      let cleanPass = passphraseInput.trim().slice(0, 128);
      if (visibility === 'public-open') {
        cleanPass = '';
      } else if (visibility === 'public-knock' && !cleanPass && !publicConfig?.lobbyId) {
        cleanPass = generatePassphrase();
      }
      const sanitized = mode === 'manual' ? '' : sanitizeRoom(roomInput);
      const room = mode === 'manual' ? 'manual-direct' : sanitized || DEFAULT_ROOM;

      let cryptoCtx: RoomCrypto | null = null;
      let preEncryptedWill: string | null = null;
      let preEncryptedBye: string | null = null;

      if (mode === 'cf' || mode === 'mqtt-enc') {
        try {
          cryptoCtx = await deriveRoomCrypto(room, cleanPass);
          if (mode === 'mqtt-enc') {
            preEncryptedWill = JSON.stringify({
              v: 1,
              p: await encryptSignalPayload(cryptoCtx.aesKey, { type: 'leave', id: freshId }),
            });
            preEncryptedBye = JSON.stringify({
              v: 1,
              p: await encryptSignalPayload(cryptoCtx.aesKey, {
                type: 'leave',
                id: freshId,
                bye: true,
              }),
            });
          }
        } catch {
          addToast('Could not initialize room encryption in this browser.', 'error');
          return false;
        }
        if (sessionGenRef.current !== gen) return false;
      }

      myIdRef.current = freshId;
      setMyId(freshId);
      myNameRef.current = cleanName;
      setMyName(cleanName);

      signalingModeRef.current = mode;
      setSignalingMode(mode);
      roomPassphraseRef.current = mode === 'cf' || mode === 'mqtt-enc' ? cleanPass : '';
      setRoomPassphrase(mode === 'cf' || mode === 'mqtt-enc' ? cleanPass : '');
      roomCryptoRef.current = cryptoCtx;
      encryptedByeRef.current = preEncryptedBye;

      // Setup Public Directory & Host state
      if (mode === 'cf' && visibility !== 'private' && publicConfig) {
        const lobbyId = publicConfig.lobbyId || makeId('room');
        const nextMeta = {
          lobbyId,
          title: sanitizeRoomTitle(publicConfig.title, room),
          category: publicConfig.category,
          maxPeers: Math.max(2, Math.min(12, publicConfig.maxPeers || 6)),
        };
        const isCreating = !publicConfig.lobbyId;
        hostTokenRef.current = isCreating ? `${makeId('ht')}${randomHex(10)}` : '';
        roomVisibilityRef.current = visibility;
        publicRoomMetaRef.current = nextMeta;
        setRoomVisibility(visibility);
        setPublicRoomMeta(nextMeta);
        hostIdRef.current = isCreating ? freshId : null;
        setHostId(isCreating ? freshId : null);
      } else {
        hostTokenRef.current = '';
        roomVisibilityRef.current = 'private';
        publicRoomMetaRef.current = null;
        setRoomVisibility('private');
        setPublicRoomMeta(null);
        hostIdRef.current = null;
        setHostId(null);
      }
      blockedPeerIdsRef.current.clear();
      setBlockedPeerIds([]);

      cfAttemptsRef.current = 0;
      cfEverOpenedRef.current = false;
      cfToastedErrorRef.current = false;
      setCfState({ status: mode === 'cf' ? 'connecting' : 'idle', error: null });

      updateSettings({
        name: cleanName,
        q: quality,
        signalingMode: mode,
      });

      setCustomRoom(mode === 'manual' ? null : sanitized || null);
      setActiveRoomCode(room);
      activeRoomCodeRef.current = room;
      const topicBase =
        mode === 'mqtt-enc' && cryptoCtx
          ? `webrtc-mesh-e1/${cryptoCtx.roomHash}`
          : mode === 'mqtt'
            ? `webrtc-mesh/${room}`
            : '';
      baseTopicRef.current = topicBase;

      seenMidsRef.current.clear();
      setMessages({ room: [] });
      setClipboardSnippets([]);
      setMeetupPin(null);
      sentFilesArchiveRef.current.clear();
      setDmIds([]);
      setUnread({});
      setTypingByThread({});
      setTransfers([]);
      transfersRef.current.clear();
      const targetRoomHash = cryptoCtx?.roomHash || topicBase || mode;
      const savedEntries = loadResumableLedger().filter((e) => e.roomHash === targetRoomHash);
      if (savedEntries.length > 0) {
        savedEntries.forEach((entry) => {
          if (entry.role === 'send') {
            const rowId = `send:${entry.peerId}:${entry.transferId}`;
            const scope = entry.thread === 'room' ? 'room' : 'dm';
            pausedSendsRef.current.set(entry.transferId, {
              transferId: entry.transferId,
              rowId,
              roomHash: entry.roomHash,
              peerId: entry.peerId,
              peerName: entry.peerName,
              thread: entry.thread,
              scope,
              file: null,
              fileName: entry.fileName,
              mimeType: entry.mimeType,
              size: entry.size,
              headerHash: entry.headerHash,
              savedBytes: entry.savedBytes,
              reason: 'reload',
              updatedAt: entry.updatedAt,
            });
            const pct =
              entry.size > 0 ? Math.min(99, Math.round((entry.savedBytes / entry.size) * 100)) : 0;
            upsertTransfer({
              id: rowId,
              thread: entry.thread,
              fileName: entry.fileName,
              direction: 'sending',
              status: 'paused',
              progress: pct,
              peerName: entry.peerName,
              size: entry.size,
              transferredBytes: entry.savedBytes,
              resumable: true,
              pauseReason: 'reload',
              needsFilePick: true,
              cancellable: true,
            });
          } else if (entry.role === 'recv' && entry.opfsName && canUseOpfs()) {
            const opfsName = entry.opfsName;
            void (async () => {
              let actualSaved = entry.savedBytes;
              let exists = false;
              try {
                const root = await navigator.storage.getDirectory();
                const dir = await root.getDirectoryHandle('p2p-room-tmp', { create: false });
                const fh = await dir.getFileHandle(opfsName, { create: false });
                const f = await fh.getFile();
                actualSaved = Math.min(entry.size, Math.max(0, Math.min(entry.savedBytes, f.size)));
                exists = true;
              } catch {
                exists = false;
              }
              if (sessionGenRef.current !== gen) return;
              if (!exists) {
                removeResumableLedgerEntry('recv', entry.transferId);
                return;
              }
              const rowId = `${entry.peerId}:${entry.transferId}`;
              const safeMime = safeBlobMime(entry.mimeType);
              pausedReceivesRef.current.set(entry.transferId, {
                transferId: entry.transferId,
                rowId,
                roomHash: entry.roomHash,
                peerId: entry.peerId,
                peerName: entry.peerName,
                thread: entry.thread,
                fileName: entry.fileName,
                mimeType: entry.mimeType,
                safeMime,
                size: entry.size,
                headerHash: entry.headerHash,
                savedBytes: actualSaved,
                sink: null,
                opfsName,
                storageMode: 'opfs',
                reason: 'disconnected',
                updatedAt: entry.updatedAt,
              });
              const pct =
                entry.size > 0 ? Math.min(99, Math.round((actualSaved / entry.size) * 100)) : 0;
              upsertTransfer({
                id: rowId,
                thread: entry.thread,
                fileName: entry.fileName,
                direction: 'receiving',
                status: 'paused',
                progress: pct,
                senderName: entry.peerName,
                size: entry.size,
                transferredBytes: actualSaved,
                storageMode: 'opfs',
                resumable: true,
                pauseReason: 'disconnected',
                cancellable: true,
              });
              // If peer already opened before async OPFS check resolved, auto-resume immediately
              peersRef.current.forEach((p) => {
                if (!p.supportsBinFile || !p.supportsResume || !isDcOpen(p)) return;
                const exact = p.id === entry.peerId;
                const isGenericName =
                  !entry.peerName ||
                  entry.peerName === 'Peer' ||
                  entry.peerName === 'Connecting…' ||
                  entry.peerName === 'Guest';
                let uniqueNameMatch = false;
                if (!exact && !isGenericName && entry.peerName === p.name) {
                  let count = 0;
                  peersRef.current.forEach((other) => {
                    if (other.name === entry.peerName) count += 1;
                  });
                  uniqueNameMatch = count === 1;
                }
                if (exact || uniqueNameMatch) {
                  const rec = pausedReceivesRef.current.get(entry.transferId);
                  if (rec && !rec.resuming) {
                    void initiateReceiverResumeRef.current(rec, p);
                  }
                }
              });
            })();
          }
        });
      }
      peerLocsRef.current.clear();
      setPeerLocs([]);
      setMyLoc(null);
      myLocRef.current = null;
      setLocSharing(false);
      locSharingRef.current = false;
      setLocError(null);
      setIncomingCall(null);
      updateTttGame(null);
      updateTttIncoming(null);
      updateTttOutgoing(null);
      tttLiveGamesRef.current.clear();
      setTttLiveGames([]);
      setActiveView('room');
      setLastChat('room');
      setJoined(true);

      if (!window.isSecureContext || !navigator.mediaDevices) {
        addToast('Chat & map ready. Camera, mic & location need HTTPS or localhost.', 'info');
      }

      try {
        if ('Notification' in window && Notification.permission === 'default') {
          Notification.requestPermission().catch(() => {});
        }
      } catch {
        // Ignore
      }

      const pingTimer = setInterval(() => {
        const now = Date.now();
        Array.from(peersRef.current.values()).forEach((p) => {
          const isDcOpen = Boolean(p.dc && p.dc.readyState === 'open');
          const isIceLive =
            p.pc.iceConnectionState === 'connected' ||
            p.pc.iceConnectionState === 'completed' ||
            p.pc.iceConnectionState === 'checking' ||
            p.pc.connectionState === 'connecting';
          if (
            !p.announced &&
            p.name === 'Connecting…' &&
            !isDcOpen &&
            !isIceLive &&
            now - p.seen > 25_000
          ) {
            removePeer(p.id);
            return;
          }
          sendToPeer(p, { type: 'ping', t: now });
        });
        transfersRef.current.forEach((entry, entryKey) => {
          if (now - entry.updatedAt > STALE_TRANSFER_MS) {
            transfersRef.current.delete(entryKey);
            upsertTransfer(null, entryKey);
          }
        });
      }, 3000);

      if (mode === 'cf' && cryptoCtx) {
        intervalsRef.current = [pingTimer];
        if (CF_TURN_ENABLED) {
          await fetchTurnCredentials(gen);
          if (sessionGenRef.current !== gen) return false;
        }
        connectCloudflareWs(gen, cryptoCtx);
        syncPeers();
        return true;
      }

      if (mode === 'manual') {
        intervalsRef.current = [pingTimer];
        syncPeers();
        return true;
      }

      // MQTT modes (encrypted #3 or legacy unencrypted #4)
      BROKERS.forEach((broker) => {
        const client = mqttConnect(broker.url, {
          clientId: `${freshId}_${randomHex(2)}`,
          reconnectPeriod: 2500,
          connectTimeout: 8000,
          will: {
            topic: `${topicBase}/presence`,
            payload:
              mode === 'mqtt-enc' && preEncryptedWill
                ? preEncryptedWill
                : JSON.stringify({ type: 'leave', id: freshId }),
            qos: 0,
            retain: false,
          },
        });

        mqttClientsRef.current.push({ name: broker.name, host: broker.host, client });

        client.on('connect', () => {
          if (sessionGenRef.current !== gen) return;
          syncBrokers();
          client.subscribe([`${topicBase}/presence`, `${topicBase}/signal/${freshId}`]);
          sendAlive();
          // Only restart ICE on peers whose connection is actually degraded
          peersRef.current.forEach((p) => {
            if (
              p.pc.iceConnectionState === 'disconnected' ||
              p.pc.iceConnectionState === 'failed'
            ) {
              try {
                p.pc.restartIce();
              } catch {
                // Ignore
              }
            }
          });
        });

        client.on('close', syncBrokers);
        client.on('offline', syncBrokers);
        client.on('error', () => {
          // Broker errors are handled silently via multi-broker redundancy
        });

        client.on('message', (topic, message) => {
          if (sessionGenRef.current !== gen) return;
          let rawObj: Record<string, unknown>;
          try {
            const parsed = JSON.parse(message.toString());
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
            rawObj = parsed as Record<string, unknown>;
          } catch {
            return;
          }

          const dispatch = (decoded: Record<string, unknown>) => {
            if (sessionGenRef.current !== gen) return;
            if (topic.endsWith('/presence')) {
              handlePresence(decoded, broker.name);
              return;
            }
            const mid = typeof decoded.mid === 'string' ? decoded.mid : '';
            if (mid) {
              if (seenMidsRef.current.has(mid)) return;
              seenMidsRef.current.add(mid);
              if (seenMidsRef.current.size > 4000) {
                const first = seenMidsRef.current.values().next().value;
                if (first) seenMidsRef.current.delete(first);
              }
            }
            void handleSignalRef.current(decoded, broker.name);
          };

          if (mode === 'mqtt-enc' && cryptoCtx) {
            if (rawObj.v !== 1 || typeof rawObj.p !== 'string') return;
            const rawCipher = rawObj.p;
            const chainKey = `mqtt-in:${broker.name}:${topic.endsWith('/presence') ? 'p' : 's'}`;
            enqueueSignal(chainKey, async () => {
              if (sessionGenRef.current !== gen) return;
              const decoded = await decryptSignalPayload(cryptoCtx.aesKey, rawCipher);
              if (decoded) dispatch(decoded);
            });
          } else {
            dispatch(rawObj);
          }
        });
      });

      const aliveTimer = setInterval(sendAlive, 5000);
      const cleanupTimer = setInterval(() => {
        const now = Date.now();
        Array.from(peersRef.current.entries()).forEach(([id, peer]) => {
          if (now - peer.seen > 15000) removePeer(id);
        });
      }, 4000);

      intervalsRef.current = [aliveTimer, cleanupTimer, pingTimer];
      syncPeers();
      return true;
    },
    [
      addToast,
      cleanupTimersAndConnections,
      connectCloudflareWs,
      enqueueSignal,
      fetchTurnCredentials,
      handlePresence,
      removePeer,
      sendAlive,
      sendToPeer,
      stopPreview,
      syncBrokers,
      syncPeers,
      updateSettings,
      updateTttGame,
      updateTttIncoming,
      updateTttOutgoing,
      upsertTransfer,
    ],
  );

  const stopLocationSharing = useCallback(
    (notify = true) => {
      const wasSharing = locSharingRef.current;
      locSharingRef.current = false;
      setLocSharing(false);
      if (locTimerRef.current) {
        clearInterval(locTimerRef.current);
        locTimerRef.current = null;
      }
      myLocRef.current = null;
      setMyLoc(null);
      setLocError(null);
      if (notify && wasSharing) {
        peersRef.current.forEach((p) => {
          sendToPeer(p, { type: 'location-stop', senderId: myIdRef.current });
        });
      }
    },
    [sendToPeer],
  );

  const broadcastLocationOnce = useCallback(async () => {
    if (!locSharingRef.current || !navigator.geolocation) return;
    try {
      const sec = settingsRef.current.locInterval;
      const intervalMs = typeof sec === 'number' && sec > 0 ? sec * 1000 : LOC_INTERVAL_MS;
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: Math.min(12000, Math.max(2000, Math.floor(intervalMs * 0.8))),
        });
      });
      if (!locSharingRef.current) return;
      const loc: PeerLocation = {
        id: 'me',
        name: myNameRef.current || 'You',
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        acc: pos.coords.accuracy,
        ts: Date.now(),
      };
      myLocRef.current = loc;
      setMyLoc(loc);
      setLocError(null);
      const payload = {
        type: 'location',
        senderId: myIdRef.current,
        senderName: myNameRef.current,
        lat: loc.lat,
        lng: loc.lng,
        acc: loc.acc,
        ts: loc.ts,
      };
      peersRef.current.forEach((p) => sendToPeer(p, payload));
    } catch (err) {
      if (!locSharingRef.current) return;
      const msg = err instanceof GeolocationPositionError ? err.message : 'Permission denied';
      setLocError(msg || 'Permission denied');
    }
  }, [sendToPeer]);

  const startLocationSharing = useCallback(() => {
    if (!navigator.geolocation) {
      addToast('Geolocation is not supported in this browser.', 'error');
      return;
    }
    if (locSharingRef.current) return;
    locSharingRef.current = true;
    setLocSharing(true);
    setLocError(null);
    void broadcastLocationOnce();
    const sec = settingsRef.current.locInterval;
    const intervalMs = typeof sec === 'number' && sec > 0 ? sec * 1000 : LOC_INTERVAL_MS;
    if (locTimerRef.current) clearInterval(locTimerRef.current);
    locTimerRef.current = setInterval(() => {
      void broadcastLocationOnce();
    }, intervalMs);
  }, [addToast, broadcastLocationOnce]);

  // Apply updated location polling interval immediately while sharing
  useEffect(() => {
    if (!locSharingRef.current) return;
    if (locTimerRef.current) clearInterval(locTimerRef.current);
    const intervalMs =
      typeof settings.locInterval === 'number' && settings.locInterval > 0
        ? settings.locInterval * 1000
        : LOC_INTERVAL_MS;
    locTimerRef.current = setInterval(() => {
      void broadcastLocationOnce();
    }, intervalMs);
  }, [settings.locInterval, broadcastLocationOnce]);

  const confirmLocationConsent = useCallback(() => {
    setLocConsented(true);
    saveLocConsent(true);
    startLocationSharing();
  }, [startLocationSharing]);

  const resetLocationConsent = useCallback(() => {
    setLocConsented(false);
    saveLocConsent(false);
    addToast('Location consent reset.', 'info');
  }, [addToast]);

  const sendLeaveNotice = useCallback(() => {
    const mode = signalingModeRef.current;
    if (mode === 'manual') {
      peersRef.current.forEach((p) => sendToPeer(p, { type: 'peer-bye' }));
      return;
    }
    if (mode === 'mqtt' && baseTopicRef.current) {
      publishMqtt(`${baseTopicRef.current}/presence`, {
        type: 'leave',
        id: myIdRef.current,
        bye: true,
      });
      return;
    }
    if (mode === 'mqtt-enc' && baseTopicRef.current && encryptedByeRef.current) {
      publishMqttRaw(`${baseTopicRef.current}/presence`, encryptedByeRef.current);
    }
  }, [publishMqtt, publishMqttRaw, sendToPeer]);

  const leaveRoom = useCallback(async () => {
    if (
      peersRef.current.size === 0 &&
      publicRoomMetaRef.current &&
      hostTokenRef.current &&
      lobbyWsRef.current?.readyState === WebSocket.OPEN
    ) {
      try {
        lobbyWsRef.current.send(
          JSON.stringify({
            type: 'unpublish-room',
            lobbyId: publicRoomMetaRef.current.lobbyId,
            hostToken: hostTokenRef.current,
          }),
        );
      } catch {
        // Ignore
      }
    }
    sessionGenRef.current += 1;
    stopLocationSharing(true);
    abortAllBinaryTransfers(true, false);
    sendLeaveNotice();
    endCall(true);
    if (tttGameRef.current) {
      sendToPeer(peersRef.current.get(tttGameRef.current.peerId), {
        type: 'ttt-leave',
        gameId: tttGameRef.current.gameId,
        senderId: myIdRef.current,
      });
      broadcastTttEnd(tttGameRef.current);
    }
    if (tttOutgoingRef.current) {
      sendToPeer(peersRef.current.get(tttOutgoingRef.current.peerId), {
        type: 'ttt-leave',
        gameId: tttOutgoingRef.current.gameId,
        senderId: myIdRef.current,
      });
    }
    if (tttIncomingRef.current) {
      sendToPeer(peersRef.current.get(tttIncomingRef.current.peerId), {
        type: 'ttt-decline',
        gameId: tttIncomingRef.current.gameId,
        senderId: myIdRef.current,
      });
    }
    stopPreview();
    await new Promise((r) => setTimeout(r, 180));
    cleanupTimersAndConnections();
    hostTokenRef.current = '';
    roomVisibilityRef.current = 'private';
    publicRoomMetaRef.current = null;
    setRoomVisibility('private');
    setPublicRoomMeta(null);
    hostIdRef.current = null;
    setHostId(null);
    blockedPeerIdsRef.current.clear();
    setBlockedPeerIds([]);
    baseTopicRef.current = '';
    setRoomPassphrase('');
    roomPassphraseRef.current = '';
    setPeers([]);
    setBrokers(BROKERS.map((b) => ({ name: b.name, host: b.host, connected: false, peerCount: 0 })));
    setMessages({ room: [] });
    setClipboardSnippets([]);
    setMeetupPin(null);
    sentFilesArchiveRef.current.clear();
    setDmIds([]);
    setUnread({});
    setTypingByThread({});
    setTransfers([]);
    transfersRef.current.clear();
    setIncomingCall(null);
    updateTttGame(null);
    updateTttIncoming(null);
    updateTttOutgoing(null);
    tttLiveGamesRef.current.clear();
    setTttLiveGames([]);
    setJoined(false);
    setActiveView('room');
    setLastChat('room');
  }, [
    abortAllBinaryTransfers,
    broadcastTttEnd,
    cleanupTimersAndConnections,
    endCall,
    sendLeaveNotice,
    sendToPeer,
    stopLocationSharing,
    stopPreview,
    updateTttGame,
    updateTttIncoming,
    updateTttOutgoing,
  ]);
  leaveRoomRef.current = leaveRoom;

  // Global online & beforeunload cleanup
  useEffect(() => {
    const onOnline = () => {
      if (signalingModeRef.current === 'manual') return;
      peersRef.current.forEach((p) => {
        if (
          p.pc.iceConnectionState === 'disconnected' ||
          p.pc.iceConnectionState === 'failed'
        ) {
          try {
            p.pc.restartIce();
          } catch {
            // Ignore
          }
        }
      });
    };
    const onBeforeUnload = () => {
      try {
        if (tttGameRef.current) {
          sendToPeer(peersRef.current.get(tttGameRef.current.peerId), {
            type: 'ttt-leave',
            gameId: tttGameRef.current.gameId,
            senderId: myIdRef.current,
          });
          broadcastTttEnd(tttGameRef.current);
        }
        if (tttOutgoingRef.current) {
          sendToPeer(peersRef.current.get(tttOutgoingRef.current.peerId), {
            type: 'ttt-leave',
            gameId: tttOutgoingRef.current.gameId,
            senderId: myIdRef.current,
          });
        }
        if (locSharingRef.current) {
          peersRef.current.forEach((p) =>
            sendToPeer(p, { type: 'location-stop', senderId: myIdRef.current }),
          );
        }
        outgoingOffersRef.current.forEach((offer) => {
          offer.pendingPeers.forEach((pid) => {
            sendToPeer(peersRef.current.get(pid), {
              type: 'file-offer-cancel',
              transferId: offer.transferId,
            });
          });
        });
        const roomHashNow = getActiveRoomHash();
        activeBinSendsRef.current.forEach((sendRec) => {
          if (
            !sendRec.inline &&
            !sendRec.compressed &&
            sendRec.headerHash &&
            sendRec.size > INLINE_FILE_MAX_BYTES
          ) {
            upsertResumableLedgerEntry({
              id: `send:${sendRec.transferId}`,
              role: 'send',
              transferId: sendRec.transferId,
              roomHash: roomHashNow,
              peerId: sendRec.peerId,
              peerName: sendRec.peerName,
              thread: sendRec.thread,
              fileName: sendRec.fileName,
              mimeType: sendRec.mimeType,
              size: sendRec.size,
              headerHash: sendRec.headerHash,
              savedBytes: Math.min(sendRec.size, sendRec.ackedBytes),
              updatedAt: Date.now(),
            });
            sendToPeer(peersRef.current.get(sendRec.peerId), {
              type: 'file-pause',
              transferId: sendRec.transferId,
              role: 'sender',
              reason: 'reload',
            });
          } else {
            sendToPeer(peersRef.current.get(sendRec.peerId), {
              type: 'file-cancel',
              transferId: sendRec.transferId,
              role: 'sender',
              reason: 'left',
            });
          }
        });
        binReceivesByKeyRef.current.forEach((recv) => {
          if (
            !recv.inline &&
            !recv.compressed &&
            recv.sink.mode === 'opfs' &&
            recv.sink.opfsName
          ) {
            upsertResumableLedgerEntry({
              id: `recv:${recv.transferId}`,
              role: 'recv',
              transferId: recv.transferId,
              roomHash: roomHashNow,
              peerId: recv.peerId,
              peerName: recv.senderName,
              thread: recv.thread,
              fileName: recv.fileName,
              mimeType: recv.mimeType,
              size: recv.size,
              headerHash: recv.headerHash,
              opfsName: recv.sink.opfsName,
              savedBytes: Math.min(recv.size, recv.writtenBytes),
              updatedAt: Date.now(),
            });
            if (recv.sink.release) void recv.sink.release();
            sendToPeer(peersRef.current.get(recv.peerId), {
              type: 'file-pause',
              transferId: recv.transferId,
              role: 'receiver',
              reason: 'reload',
            });
          } else {
            sendToPeer(peersRef.current.get(recv.peerId), {
              type: 'file-cancel',
              transferId: recv.transferId,
              role: 'receiver',
              reason: 'left',
            });
          }
        });
        sendLeaveNotice();
      } catch {
        // Ignore
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      syncTransferWakeLock();
      const c = callRef.current;
      if (c && !c.wakeLock && 'wakeLock' in navigator) {
        navigator.wakeLock
          .request('screen')
          .then((wl) => {
            if (callRef.current === c) {
              c.wakeLock = wl;
              wl.addEventListener('release', () => {
                if (callRef.current === c) c.wakeLock = null;
              });
            } else {
              wl.release().catch(() => {});
            }
          })
          .catch(() => {});
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [broadcastTttEnd, sendLeaveNotice, sendToPeer, syncTransferWakeLock]);

  // Remove orphaned OPFS temp files from earlier crashed sessions (protects resumable entries up to 24h)
  useEffect(() => {
    const protectedNames = new Set(
      loadResumableLedger()
        .map((e) => e.opfsName)
        .filter((n): n is string => Boolean(n)),
    );
    void cleanupStaleOpfsTempFiles(2 * 60 * 60 * 1000, protectedNames);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopPreview();
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (shareTrackRef.current) shareTrackRef.current.stop();
      callRef.current?.wakeLock?.release().catch(() => {});
      cleanupTimersAndConnections();
    };
  }, [cleanupTimersAndConnections, stopPreview]);

  // View navigation helpers
  const markThreadRead = useCallback((thread: string) => {
    setUnread((prev) => {
      if (!prev[thread]) return prev;
      const next = { ...prev };
      delete next[thread];
      return next;
    });
  }, []);

  const openView = useCallback(
    (view: ActiveView) => {
      setActiveView(view);
      if (view !== 'map' && view !== 'call' && view !== 'game') {
        setLastChat(view);
        if (view !== 'room') {
          setDmIds((prev) => (prev.includes(view) ? prev : [...prev, view]));
        }
        markThreadRead(view);
      }
    },
    [markThreadRead],
  );

  const setCallDrawerThread = useCallback(
    (thread: string | null) => {
      callDrawerThreadRef.current = thread;
      if (thread) markThreadRead(thread);
    },
    [markThreadRead],
  );

  // Messaging helpers (scoped by explicit thread)
  const getThreadTargets = useCallback((thread: string): InternalPeer[] => {
    if (thread === 'room') return Array.from(peersRef.current.values());
    const p = peersRef.current.get(thread);
    return p ? [p] : [];
  }, []);

  const sendText = useCallback(
    (thread: string, text: string, replyTo?: ReplyTarget | null) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (trimmed.length > MAX_TEXT_CHARS) {
        addToast(`Messages are limited to ${MAX_TEXT_CHARS.toLocaleString()} characters.`, 'error');
        return;
      }
      const msgId = makeUuid();
      const ts = Date.now();
      const scopeObj = thread === 'room' ? { scope: 'room', targetId: null } : { scope: 'dm', targetId: thread };
      const replyFields = replyTo
        ? {
            replyToId: replyTo.id,
            replyToSender: replyTo.sender,
            replyToPreview: buildReplyPreview(replyTo.preview),
          }
        : {};
      const payload = {
        type: 'msg',
        id: msgId,
        ...scopeObj,
        senderId: myIdRef.current,
        senderName: myNameRef.current,
        text: trimmed,
        ts,
        ...replyFields,
      };
      getThreadTargets(thread).forEach((p) => sendToPeer(p, payload));
      appendMessage(thread, {
        id: msgId,
        from: myIdRef.current,
        name: myNameRef.current,
        text: trimmed,
        ts,
        ...replyFields,
      });
    },
    [addToast, appendMessage, getThreadTargets, sendToPeer],
  );

  const reactToMessage = useCallback(
    (thread: string, msgId: string, emoji: string) => {
      const cleanEmoji = emoji.trim().slice(0, 16);
      if (!msgId || !cleanEmoji) return;
      const myPeerId = myIdRef.current;
      const list = messagesRef.current[thread] || [];
      const target = list.find((m) => m.id === msgId);
      if (!target) return;
      const existingSet = new Set<string>(target.reactions?.[cleanEmoji] || []);
      const op: 'add' | 'remove' = existingSet.has(myPeerId) ? 'remove' : 'add';

      setMessages((prev) => {
        const curList = prev[thread];
        if (!curList) return prev;
        return {
          ...prev,
          [thread]: curList.map((m) => {
            if (m.id !== msgId) return m;
            const cur = { ...(m.reactions || {}) };
            const set = new Set<string>(cur[cleanEmoji] || []);
            if (op === 'add') {
              set.add(myPeerId);
              cur[cleanEmoji] = Array.from(set);
            } else {
              set.delete(myPeerId);
              if (set.size === 0) delete cur[cleanEmoji];
              else cur[cleanEmoji] = Array.from(set);
            }
            return { ...m, reactions: cur };
          }),
        };
      });

      const scope = thread === 'room' ? 'room' : 'dm';
      const payload = {
        type: 'msg-react',
        msgId,
        emoji: cleanEmoji,
        op,
        scope,
        senderId: myPeerId,
      };
      getThreadTargets(thread).forEach((p) => sendToPeer(p, payload));
    },
    [getThreadTargets, sendToPeer],
  );

  const shareClipboardSnippet = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const snippet: ClipboardSnippet = {
        id: makeUuid(),
        text: trimmed.slice(0, MAX_TEXT_CHARS),
        senderId: myIdRef.current,
        senderName: myNameRef.current || 'You',
        ts: Date.now(),
      };
      setClipboardSnippets((prev) => [snippet, ...prev.filter((s) => s.id !== snippet.id)].slice(0, 15));
      const payload = {
        type: 'clipboard-sync',
        ...snippet,
      };
      peersRef.current.forEach((p) => sendToPeer(p, payload));
    },
    [sendToPeer],
  );

  const setSharedMeetupPin = useCallback(
    (lat: number, lng: number, label = 'Meet here') => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const pin: MeetupPin = {
        lat,
        lng,
        label: label.trim().slice(0, 64) || 'Meet here',
        senderName: myNameRef.current || 'You',
        ts: Date.now(),
      };
      setMeetupPin(pin);
      const payload = {
        type: 'meetup-pin',
        ...pin,
      };
      peersRef.current.forEach((p) => sendToPeer(p, payload));
    },
    [sendToPeer],
  );

  const clearSharedMeetupPin = useCallback(() => {
    setMeetupPin(null);
    peersRef.current.forEach((p) => sendToPeer(p, { type: 'meetup-pin-clear' }));
  }, [sendToPeer]);

  const sendTyping = useCallback(
    (thread: string, isTyping: boolean) => {
      const scopeObj = thread === 'room' ? { scope: 'room', targetId: null } : { scope: 'dm', targetId: thread };
      const payload = {
        type: 'typing',
        ...scopeObj,
        senderId: myIdRef.current,
        senderName: myNameRef.current,
        isTyping,
      };
      getThreadTargets(thread).forEach((p) => sendToPeer(p, payload));
    },
    [getThreadTargets, sendToPeer],
  );

  const initiateReceiverResume = useCallback(
    async (rec: PausedReceiveRecord, peer: InternalPeer) => {
      if (rec.resuming || !isDcOpen(peer) || !peer.supportsBinFile || !peer.supportsResume) {
        return;
      }
      const gen = sessionGenRef.current;
      rec.resuming = true;
      try {
        let sink: ReceiveSink | null = rec.sink;
        let resumedBytes = rec.savedBytes;

        if (sink) {
          rec.sink = null;
        } else if (rec.storageMode === 'opfs' && rec.opfsName && canUseOpfs()) {
          try {
            const opened = await openOpfsSinkForResume(rec.opfsName, rec.safeMime, rec.savedBytes);
            sink = opened.sink;
            resumedBytes = opened.resumedBytes;
          } catch {
            // Partial file unavailable — start fresh from byte 0
            try {
              sink = await createOpfsSink(rec.safeMime);
              resumedBytes = 0;
              rec.opfsName = sink.opfsName;
            } catch (err) {
              if (isQuotaError(err)) {
                addToast(`Not enough storage to resume ${rec.fileName}.`, 'error');
              } else {
                addToast(`Could not reopen storage for ${rec.fileName}.`, 'error');
              }
              return;
            }
          }
        } else {
          return;
        }

        if (
          sessionGenRef.current !== gen ||
          peersRef.current.get(peer.id) !== peer ||
          !isDcOpen(peer)
        ) {
          if (sink.mode === 'opfs' && sink.release) {
            await sink.release().catch(() => {});
          } else {
            rec.sink = sink;
          }
          return;
        }

        if (rec.peerId !== peer.id) {
          upsertTransfer(null, rec.rowId);
          rec.peerId = peer.id;
          rec.peerName = peer.name;
          if (rec.thread !== 'room') rec.thread = peer.id;
          rec.rowId = `${peer.id}:${rec.transferId}`;
        }

        const key = `${peer.id}:${rec.transferId}`;
        if (binReceivesByKeyRef.current.has(key)) {
          if (sink.mode === 'opfs' && sink.release) {
            await sink.release().catch(() => {});
          }
          return;
        }

        const rxWindow = getPreferredFlowWindow();
        const ackInterval = getFlowAckInterval(rxWindow);
        const streamId = allocateStreamId(peer.id);
        const streamKey = `${peer.id}:${streamId}`;
        const now = Date.now();
        const recv: BinaryReceive = {
          key,
          streamKey,
          peerId: peer.id,
          transferId: rec.transferId,
          streamId,
          thread: rec.thread,
          senderName: peer.name,
          fileName: rec.fileName,
          mimeType: rec.mimeType,
          safeMime: rec.safeMime,
          size: rec.size,
          headerHash: rec.headerHash,
          startOffset: resumedBytes,
          maxWireBytes: rec.size,
          ackInterval,
          compressed: false,
          inline: false,
          textPreview: '',
          sink,
          receivedBytes: 0,
          writtenBytes: resumedBytes,
          progressBytes: resumedBytes,
          queuedBytes: 0,
          unackedBytes: 0,
          eofSeen: false,
          aborted: false,
          paused: false,
          writeChain: Promise.resolve(),
          lastEmitAt: now,
          lastEmitBytes: resumedBytes,
          speedBps: 0,
          gen,
        };

        pausedReceivesRef.current.delete(rec.transferId);
        binReceivesByStreamRef.current.set(streamKey, recv);
        binReceivesByKeyRef.current.set(key, recv);
        syncTransferWakeLock();

        const pct = rec.size > 0 ? Math.min(99, Math.round((resumedBytes / rec.size) * 100)) : 0;
        upsertTransfer({
          id: key,
          thread: rec.thread,
          fileName: rec.fileName,
          direction: 'receiving',
          status: 'receiving',
          progress: pct,
          senderName: peer.name,
          size: rec.size,
          transferredBytes: resumedBytes,
          storageMode: sink.mode,
          resumable: true,
          cancellable: true,
        });

        const sent = sendToPeer(peer, {
          type: 'file-resume-request',
          transferId: rec.transferId,
          fileName: rec.fileName,
          totalBytes: rec.size,
          streamId,
          offset: resumedBytes,
          headerHash: rec.headerHash,
          window: rxWindow,
        });
        if (!sent) {
          void pauseBinaryReceive(recv, 'disconnected', false);
        }
      } finally {
        rec.resuming = false;
      }
    },
    [addToast, allocateStreamId, pauseBinaryReceive, sendToPeer, syncTransferWakeLock, upsertTransfer],
  );
  initiateReceiverResumeRef.current = initiateReceiverResume;

  const handleBinaryFrame = useCallback(
    (peer: InternalPeer, buf: ArrayBuffer) => {
      const decoded = decodeBinaryFrame(buf, peer.binVersion === 1 ? 1 : 2);
      if (!decoded) return;
      const recv = binReceivesByStreamRef.current.get(`${peer.id}:${decoded.streamId}`);
      if (!recv || recv.aborted || recv.paused || recv.eofSeen) return;
      const { payload, isEof } = decoded;
      const isResumable = !recv.inline && !recv.compressed && recv.size > INLINE_FILE_MAX_BYTES;

      // EOF marker (flags=0x01 or empty payload) ordered strictly after data chunks
      if (isEof || payload.byteLength === 0) {
        recv.eofSeen = true;
        if (!recv.compressed && recv.startOffset + recv.receivedBytes !== recv.size) {
          abortBinaryReceive(
            recv,
            true,
            'truncated',
            `Incomplete file received: ${recv.fileName}.`,
            'error',
          );
          return;
        }
        if (!recv.inline || recv.size > 256 * 1024) {
          upsertTransfer({
            id: recv.key,
            thread: recv.thread,
            fileName: recv.fileName,
            direction: 'receiving',
            status: 'finishing',
            progress: 99,
            senderName: recv.senderName,
            size: recv.size,
            transferredBytes: recv.size,
            storageMode: recv.sink.mode,
            compressed: recv.compressed || undefined,
            resumable: isResumable || undefined,
            cancellable: true,
          });
        }
        recv.writeChain = recv.writeChain.then(async () => {
          if (recv.aborted || recv.paused || sessionGenRef.current !== recv.gen) return;
          try {
            const result = await recv.sink.close();
            if (recv.aborted || sessionGenRef.current !== recv.gen) {
              if (result.opfsName) void deleteOpfsTempFile(result.opfsName);
              return;
            }
            binReceivesByStreamRef.current.delete(recv.streamKey);
            binReceivesByKeyRef.current.delete(recv.key);
            pausedReceivesRef.current.delete(recv.transferId);
            removeResumableLedgerEntry('recv', recv.transferId);
            upsertTransfer(null, recv.key);
            syncTransferWakeLock();

            sendToPeer(peersRef.current.get(recv.peerId), {
              type: 'file-done',
              transferId: recv.transferId,
              mode: recv.sink.mode,
            });

            if (recv.sink.mode === 'direct') {
              appendMessage(recv.thread, {
                id: makeId('msg'),
                from: recv.peerId,
                name: recv.senderName,
                file: {
                  name: recv.fileName,
                  mime: recv.safeMime,
                  size: recv.size,
                  url: '',
                  inline: false,
                  storageMode: 'direct',
                  savedDirect: true,
                },
                ts: Date.now(),
              });
              addToast(`Saved ${recv.fileName} to device.`, 'success');
            } else {
              const blob = result.blob || new Blob([], { type: recv.safeMime });
              const url = registerUrl(URL.createObjectURL(blob));
              const opfsName = result.opfsName;
              if (opfsName) {
                sessionOpfsFilesRef.current.add(opfsName);
              }
              if (!recv.inline) {
                triggerBrowserDownload(url, recv.fileName);
              }
              appendMessage(recv.thread, {
                id: makeId('msg'),
                from: recv.peerId,
                name: recv.senderName,
                file: {
                  name: recv.fileName,
                  mime: recv.safeMime,
                  size: recv.size,
                  url,
                  text: recv.inline && recv.textPreview ? recv.textPreview : undefined,
                  inline: recv.inline,
                  storageMode: recv.sink.mode,
                  opfsName,
                },
                ts: Date.now(),
              });
              if (!recv.inline) {
                addToast(`Received ${recv.fileName}. Tap Save if download did not start.`, 'success');
              }
            }
          } catch (err) {
            const quota = isQuotaError(err);
            abortBinaryReceive(
              recv,
              true,
              quota ? 'quota' : 'write-error',
              quota
                ? `Not enough storage while saving ${recv.fileName}.`
                : `Failed to finish saving ${recv.fileName}.`,
              'error',
            );
          }
        });
        return;
      }

      const chunkLen = payload.byteLength;
      if (recv.startOffset + recv.receivedBytes + chunkLen > recv.maxWireBytes) {
        abortBinaryReceive(
          recv,
          true,
          'overflow',
          `File ${recv.fileName} exceeded its declared size.`,
          'error',
        );
        return;
      }
      if (recv.queuedBytes + chunkLen > MAX_QUEUED_WRITE_BYTES) {
        abortBinaryReceive(
          recv,
          true,
          'backpressure',
          `Transfer stopped (device write buffer full): ${recv.fileName}.`,
          'error',
        );
        return;
      }
      recv.receivedBytes += chunkLen;
      recv.queuedBytes += chunkLen;

      recv.writeChain = recv.writeChain.then(async () => {
        if (recv.aborted || recv.paused || sessionGenRef.current !== recv.gen) return;
        try {
          await recv.sink.write(payload);
        } catch (err) {
          const quota = isQuotaError(err);
          abortBinaryReceive(
            recv,
            true,
            quota ? 'quota' : 'write-error',
            quota
              ? `Not enough storage while receiving ${recv.fileName}.`
              : `Storage write error while receiving ${recv.fileName}.`,
            'error',
          );
          return;
        }
        if (recv.aborted || sessionGenRef.current !== recv.gen) return;
        recv.writtenBytes += chunkLen;
        if (!recv.compressed) {
          recv.progressBytes += chunkLen;
        }
        recv.queuedBytes = Math.max(0, recv.queuedBytes - chunkLen);
        recv.unackedBytes += chunkLen;
        if (recv.unackedBytes >= recv.ackInterval) {
          const ackBytes = recv.unackedBytes;
          recv.unackedBytes = 0;
          sendToPeer(peersRef.current.get(recv.peerId), {
            type: 'file-ack',
            transferId: recv.transferId,
            bytes: ackBytes,
          });
        }
        const now = Date.now();
        if (
          (!recv.inline || recv.size > 256 * 1024) &&
          now - recv.lastEmitAt >= PROGRESS_EMIT_INTERVAL_MS
        ) {
          const dtSec = Math.max(0.05, (now - recv.lastEmitAt) / 1000);
          const doneBytes = Math.min(recv.size, recv.progressBytes);
          const instBps = (doneBytes - recv.lastEmitBytes) / dtSec;
          recv.speedBps = recv.speedBps > 0 ? recv.speedBps * 0.7 + instBps * 0.3 : instBps;
          recv.lastEmitAt = now;
          recv.lastEmitBytes = doneBytes;
          const pct =
            recv.size > 0
              ? Math.min(99, Math.round((doneBytes / recv.size) * 100))
              : 99;
          upsertTransfer({
            id: recv.key,
            thread: recv.thread,
            fileName: recv.fileName,
            direction: 'receiving',
            status: 'receiving',
            progress: pct,
            senderName: recv.senderName,
            size: recv.size,
            transferredBytes: doneBytes,
            speedBps: recv.speedBps,
            etaLabel: formatEta(recv.size - doneBytes, recv.speedBps),
            storageMode: recv.sink.mode,
            compressed: recv.compressed || undefined,
            resumable: isResumable || undefined,
            cancellable: true,
          });
        }
      });
    },
    [
      abortBinaryReceive,
      addToast,
      appendMessage,
      registerUrl,
      sendToPeer,
      syncTransferWakeLock,
      upsertTransfer,
    ],
  );
  handleBinaryFrameRef.current = handleBinaryFrame;

  const streamBinaryToPeer = useCallback(
    async (opts: {
      peer: InternalPeer;
      fileDc: RTCDataChannel;
      transferId: string;
      streamId: number;
      thread: string;
      file: File;
      fileName: string;
      headerHash?: string;
      startOffset?: number;
      inline: boolean;
      showProgress: boolean;
      offer: OutgoingFileOffer | null;
      flowWindow: number;
      useGzip: boolean;
      gen: number;
    }): Promise<boolean> => {
      const {
        peer,
        fileDc,
        transferId,
        streamId,
        thread,
        file,
        fileName,
        headerHash = '',
        startOffset = 0,
        inline,
        showProgress,
        offer,
        flowWindow,
        useGzip,
        gen,
      } = opts;
      const offset = useGzip ? 0 : Math.max(0, Math.min(file.size, startOffset));
      const isResumable = !inline && !useGzip && file.size > INLINE_FILE_MAX_BYTES;
      const key = `${peer.id}:${transferId}`;
      const rowId = `send:${key}`;
      const sendRec: OutgoingPeerSend = {
        key,
        rowId,
        peerId: peer.id,
        peerName: peer.name,
        transferId,
        streamId,
        thread,
        fileName,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        headerHash,
        startOffset: offset,
        file,
        inline,
        compressed: useGzip,
        flowWindow,
        sentBytes: offset,
        ackedBytes: offset,
        aborted: false,
        paused: false,
        wakeAck: null,
        resolveDone: null,
        offer,
      };
      activeBinSendsRef.current.set(key, sendRec);
      syncTransferWakeLock();

      const waitForAckWindow = () =>
        new Promise<boolean>((resolve) => {
          if (
            sendRec.aborted ||
            sessionGenRef.current !== gen ||
            fileDc.readyState !== 'open' ||
            !isDcOpen(peer)
          ) {
            resolve(false);
            return;
          }
          if (sendRec.sentBytes - sendRec.ackedBytes < sendRec.flowWindow) {
            resolve(true);
            return;
          }
          let settled = false;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (sendRec.wakeAck === check) sendRec.wakeAck = null;
            resolve(ok);
          };
          const check = () => {
            if (
              sendRec.aborted ||
              sessionGenRef.current !== gen ||
              fileDc.readyState !== 'open' ||
              !isDcOpen(peer)
            ) {
              finish(false);
            } else if (sendRec.sentBytes - sendRec.ackedBytes < sendRec.flowWindow) {
              finish(true);
            }
          };
          // Generous stall ceiling for slow mobile storage
          const timer = setTimeout(() => finish(false), 120_000);
          sendRec.wakeAck = check;
        });

      const donePromise = new Promise<boolean>((resolve) => {
        sendRec.resolveDone = (ok) => resolve(ok);
      });

      const maxCap = peer.binVersion >= 2 ? MAX_BIN_PAYLOAD_BYTES : LEGACY_BIN_PAYLOAD_BYTES;
      let chunkSize = computePayloadChunkSize(peer.pc.sctp?.maxMessageSize, maxCap);
      const isStopped = () =>
        sendRec.aborted || sessionGenRef.current !== gen || fileDc.readyState !== 'open';
      let lastEmitAt = Date.now();
      let lastEmitBytes = offset;
      let speedBps = 0;
      let progressBytes = offset;

      const emitProgress = () => {
        if (!showProgress) return;
        const now = Date.now();
        if (now - lastEmitAt < PROGRESS_EMIT_INTERVAL_MS) return;
        const dtSec = Math.max(0.05, (now - lastEmitAt) / 1000);
        const doneBytes = Math.min(file.size, progressBytes);
        const instBps = (doneBytes - lastEmitBytes) / dtSec;
        speedBps = speedBps > 0 ? speedBps * 0.7 + instBps * 0.3 : instBps;
        lastEmitAt = now;
        lastEmitBytes = doneBytes;
        const pct = file.size > 0 ? Math.min(99, Math.round((doneBytes / file.size) * 100)) : 99;
        upsertTransfer({
          id: rowId,
          thread,
          fileName,
          direction: 'sending',
          status: 'sending',
          progress: pct,
          peerName: peer.name,
          size: file.size,
          transferredBytes: doneBytes,
          speedBps,
          etaLabel: formatEta(file.size - doneBytes, speedBps),
          compressed: useGzip || undefined,
          resumable: isResumable || undefined,
          cancellable: true,
        });
      };

      const sendSlice = async (view: Uint8Array): Promise<boolean> => {
        let pos = 0;
        while (pos < view.byteLength) {
          if (isStopped()) {
            if (!sendRec.paused) abortOutgoingPeerSend(sendRec, false, 'stopped');
            return false;
          }
          if (sendRec.sentBytes - sendRec.ackedBytes >= sendRec.flowWindow) {
            const ok = await waitForAckWindow();
            if (!ok) {
              if (!sendRec.paused) {
                abortOutgoingPeerSend(
                  sendRec,
                  true,
                  'timeout',
                  inline ? undefined : `Sending ${fileName} to ${peer.name} timed out.`,
                  'error',
                );
              }
              return false;
            }
          }
          if (fileDc.bufferedAmount > DC_HIGH_WATER_BYTES) {
            const ok = await waitForBufferedAmountLow(fileDc, isStopped, DC_HIGH_WATER_BYTES);
            if (!ok) {
              if (!sendRec.paused) {
                abortOutgoingPeerSend(
                  sendRec,
                  true,
                  'channel-closed',
                  inline ? undefined : `Sending ${fileName} to ${peer.name} was interrupted.`,
                  'error',
                );
              }
              return false;
            }
          }
          if (isStopped()) {
            if (!sendRec.paused) abortOutgoingPeerSend(sendRec, false, 'stopped');
            return false;
          }
          const take = Math.min(chunkSize, view.byteLength - pos);
          const wireBinV = peer.binVersion === 1 ? 1 : 2;
          const frame = encodeBinaryFrame(streamId, view.subarray(pos, pos + take), false, wireBinV);
          try {
            fileDc.send(frame.buffer);
          } catch (err) {
            // Automatically step down if a browser enforces a smaller SCTP max message size
            if (
              (err instanceof TypeError || err instanceof RangeError) &&
              fileDc.readyState === 'open' &&
              chunkSize > DEFAULT_BIN_PAYLOAD_BYTES
            ) {
              chunkSize =
                chunkSize > LEGACY_BIN_PAYLOAD_BYTES
                  ? LEGACY_BIN_PAYLOAD_BYTES
                  : DEFAULT_BIN_PAYLOAD_BYTES;
              continue;
            }
            if (!sendRec.paused) {
              abortOutgoingPeerSend(
                sendRec,
                true,
                'send-error',
                inline ? undefined : `Failed to send ${fileName} to ${peer.name}.`,
                'error',
              );
            }
            return false;
          }
          pos += take;
          sendRec.sentBytes += take;
          if (!useGzip) progressBytes = Math.min(file.size, sendRec.sentBytes);
          emitProgress();
        }
        return true;
      };

      const startReadBlock = (
        start: number,
      ): { promise: Promise<ArrayBuffer>; expected: number } | null => {
        if (start >= file.size) return null;
        const end = Math.min(file.size, start + READ_BLOCK_BYTES);
        const promise = file.slice(start, end).arrayBuffer();
        promise.catch(() => {}); // Prevent unhandled rejection if transfer aborts mid-read
        return { promise, expected: end - start };
      };

      if (showProgress) {
        const initPct = file.size > 0 ? Math.min(99, Math.round((offset / file.size) * 100)) : 0;
        upsertTransfer({
          id: rowId,
          thread,
          fileName,
          direction: 'sending',
          status: 'sending',
          progress: initPct,
          peerName: peer.name,
          size: file.size,
          transferredBytes: offset,
          compressed: useGzip || undefined,
          resumable: isResumable || undefined,
          cancellable: true,
        });
      }

      try {
        if (useGzip) {
          const cs = new CompressionStream('gzip');
          const writer = cs.writable.getWriter();
          const reader = cs.readable.getReader();
          let pumpReadErr = false;
          let streamDone = false;

          const pump = (async () => {
            try {
              let readOffset = 0;
              let nextBlock = startReadBlock(0);
              while (nextBlock) {
                if (isStopped()) {
                  await writer.abort().catch(() => {});
                  return;
                }
                const blockBuf = await nextBlock.promise;
                if (isStopped()) {
                  await writer.abort().catch(() => {});
                  return;
                }
                if (blockBuf.byteLength !== nextBlock.expected) {
                  throw new Error('File changed during transfer');
                }
                readOffset += blockBuf.byteLength;
                nextBlock = startReadBlock(readOffset);
                await writer.write(new Uint8Array(blockBuf));
                progressBytes = Math.min(file.size, readOffset);
                emitProgress();
              }
              await writer.close();
            } catch (err) {
              if (!isStopped()) {
                pumpReadErr = true;
              }
              await writer.abort(err).catch(() => {});
            }
          })();

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                const ok = await sendSlice(value);
                if (!ok) return false;
              }
            }
            await pump;
            if (isStopped()) {
              if (!sendRec.paused) abortOutgoingPeerSend(sendRec, false, 'stopped');
              return false;
            }
            if (pumpReadErr) {
              abortOutgoingPeerSend(
                sendRec,
                true,
                'read-error',
                `Could not read ${fileName} (file may have moved or changed).`,
                'error',
              );
              return false;
            }
            streamDone = true;
          } catch {
            if (isStopped() && !pumpReadErr) {
              if (!sendRec.paused) {
                const dropped = !sendRec.aborted && fileDc.readyState !== 'open';
                abortOutgoingPeerSend(
                  sendRec,
                  false,
                  dropped ? 'channel-closed' : 'stopped',
                  dropped && !inline
                    ? `Sending ${fileName} to ${peer.name} was interrupted.`
                    : undefined,
                  'error',
                );
              }
              return false;
            }
            abortOutgoingPeerSend(
              sendRec,
              true,
              pumpReadErr ? 'read-error' : 'send-error',
              pumpReadErr
                ? `Could not read ${fileName} (file may have moved or changed).`
                : inline
                  ? undefined
                  : `Failed to compress or send ${fileName}.`,
              'error',
            );
            return false;
          } finally {
            if (!streamDone) {
              writer.abort().catch(() => {});
              reader.cancel().catch(() => {});
              pump.catch(() => {});
            }
          }
        } else {
          // Double-buffered 2 MB read-ahead overlaps disk reads with network streaming
          let readOffset = offset;
          let nextBlock = startReadBlock(offset);
          while (nextBlock) {
            if (isStopped()) {
              if (!sendRec.paused) abortOutgoingPeerSend(sendRec, false, 'stopped');
              return false;
            }
            let blockBuf: ArrayBuffer;
            try {
              blockBuf = await nextBlock.promise;
            } catch {
              if (!sendRec.paused) {
                abortOutgoingPeerSend(
                  sendRec,
                  true,
                  'read-error',
                  `Could not read ${fileName} (file may have moved or been removed).`,
                  'error',
                );
              }
              return false;
            }
            if (blockBuf.byteLength !== nextBlock.expected) {
              if (!sendRec.paused) {
                abortOutgoingPeerSend(
                  sendRec,
                  true,
                  'read-error',
                  `Could not read ${fileName} (file changed during transfer).`,
                  'error',
                );
              }
              return false;
            }
            readOffset += blockBuf.byteLength;
            nextBlock = startReadBlock(readOffset);
            const ok = await sendSlice(new Uint8Array(blockBuf));
            if (!ok) return false;
          }
        }

        // Wait for send buffer headroom before appending 4-byte EOF marker
        if (fileDc.bufferedAmount > DC_HIGH_WATER_BYTES) {
          const ok = await waitForBufferedAmountLow(fileDc, isStopped, DC_HIGH_WATER_BYTES);
          if (!ok) {
            if (!sendRec.paused) abortOutgoingPeerSend(sendRec, true, 'channel-closed');
            return false;
          }
        }
        if (isStopped()) {
          if (!sendRec.paused) abortOutgoingPeerSend(sendRec, false, 'stopped');
          return false;
        }
        try {
          const wireBinV = peer.binVersion === 1 ? 1 : 2;
          fileDc.send(encodeBinaryFrame(streamId, undefined, true, wireBinV).buffer);
        } catch {
          if (!sendRec.paused) abortOutgoingPeerSend(sendRec, true, 'send-error');
          return false;
        }

        if (showProgress) {
          upsertTransfer({
            id: rowId,
            thread,
            fileName,
            direction: 'sending',
            status: 'finishing',
            progress: 99,
            peerName: peer.name,
            size: file.size,
            transferredBytes: file.size,
            compressed: useGzip || undefined,
            resumable: isResumable || undefined,
            cancellable: true,
          });
        }

        // Wait for receiver to confirm disk flush via file-done
        let doneTimer: ReturnType<typeof setTimeout> | null = null;
        const confirmed = await Promise.race<boolean>([
          donePromise,
          new Promise<boolean>((resolve) => {
            doneTimer = setTimeout(() => resolve(false), 90_000);
          }),
        ]);
        if (doneTimer) clearTimeout(doneTimer);

        if (sendRec.aborted) return false;
        sendRec.aborted = true;
        sendRec.resolveDone = null;
        activeBinSendsRef.current.delete(key);
        upsertTransfer(null, rowId);
        if (offer) {
          offer.activePeers.delete(peer.id);
          refreshOutgoingOfferRow(offer);
        }
        syncTransferWakeLock();

        if (!confirmed) {
          sendToPeer(peersRef.current.get(peer.id), {
            type: 'file-cancel',
            transferId,
            role: 'sender',
            reason: 'timeout',
          });
          if (!inline) {
            addToast(`${peer.name} did not confirm saving ${fileName}.`, 'error');
          }
          return false;
        }
        pausedSendsRef.current.delete(transferId);
        removeResumableLedgerEntry('send', transferId);
        return true;
      } catch {
        if (!sendRec.paused) abortOutgoingPeerSend(sendRec, true, 'send-error');
        return false;
      }
    },
    [
      abortOutgoingPeerSend,
      addToast,
      refreshOutgoingOfferRow,
      sendToPeer,
      syncTransferWakeLock,
      upsertTransfer,
    ],
  );

  const runLargePeerSend = useCallback(
    (
      offer: OutgoingFileOffer,
      peer: InternalPeer,
      streamId: number,
      rxWindow: number,
      useGzip: boolean,
      startOffset = 0,
    ) => {
      const gen = sessionGenRef.current;
      void (async () => {
        const fileDc = await ensureFileChannel(peer, 6000);
        if (sessionGenRef.current !== gen) return;
        if (!fileDc) {
          offer.activePeers.delete(peer.id);
          refreshOutgoingOfferRow(offer);
          sendToPeer(peer, {
            type: 'file-cancel',
            transferId: offer.transferId,
            role: 'sender',
            reason: 'channel',
          });
          addToast(`Could not open direct file channel to ${peer.name}.`, 'error');
          return;
        }
        const ok = await streamBinaryToPeer({
          peer,
          fileDc,
          transferId: offer.transferId,
          streamId,
          thread: offer.thread,
          file: offer.file,
          fileName: offer.fileName,
          headerHash: offer.headerHash,
          startOffset,
          inline: false,
          showProgress: true,
          offer,
          flowWindow: rxWindow,
          useGzip,
          gen,
        });
        if (ok && sessionGenRef.current === gen) {
          offer.completedNames.push(peer.name);
          appendMessage(offer.thread, {
            id: makeId('msg'),
            from: myIdRef.current,
            name: myNameRef.current,
            file: {
              name: offer.fileName,
              mime: offer.mimeType,
              size: offer.size,
              url: '',
              inline: false,
              note: `Sent to ${peer.name}`,
            },
            ts: Date.now(),
          });
          addToast(`Sent ${offer.fileName} to ${peer.name}.`, 'success');
        }
      })();
    },
    [
      addToast,
      appendMessage,
      ensureFileChannel,
      refreshOutgoingOfferRow,
      sendToPeer,
      streamBinaryToPeer,
    ],
  );
  runLargePeerSendRef.current = runLargePeerSend;

  const sendLegacyBase64File = useCallback(
    async (
      thread: string,
      file: File,
      fileName: string,
      mime: string,
      textPreview: string,
      initialTargets: InternalPeer[],
      gen: number,
    ): Promise<void> => {
      if (initialTargets.length === 0 || file.size > MAX_FILE_BYTES) return;
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          resolve(result.split(',')[1] || '');
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      if (sessionGenRef.current !== gen) return;

      const chunks: string[] = [];
      for (let i = 0; i < base64.length; i += CHUNK_SIZE) {
        chunks.push(base64.slice(i, i + CHUNK_SIZE));
      }
      if (chunks.length === 0) chunks.push('');

      const transferId = `tx_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const scopeObj =
        thread === 'room' ? { scope: 'room', targetId: null } : { scope: 'dm', targetId: thread };
      let targets = initialTargets.filter(isDcOpen);
      if (targets.length === 0) return;

      targets.forEach((p) =>
        sendToPeer(p, {
          type: 'file-start',
          transferId,
          ...scopeObj,
          senderId: myIdRef.current,
          senderName: myNameRef.current,
          fileName,
          mimeType: mime,
          size: file.size,
          totalChunks: chunks.length,
          textPreview,
        }),
      );

      let lastEmit = 0;
      const showProgress = chunks.length > 3;
      for (let i = 0; i < chunks.length; i++) {
        if (sessionGenRef.current !== gen) {
          if (showProgress) upsertTransfer(null, transferId);
          return;
        }
        targets = targets.filter(isDcOpen);
        if (targets.length === 0) break;
        targets.forEach((p) =>
          sendToPeer(p, {
            type: 'file-chunk',
            transferId,
            ...scopeObj,
            senderId: myIdRef.current,
            index: i,
            data: chunks[i],
          }),
        );
        if (showProgress && Date.now() - lastEmit > 120) {
          lastEmit = Date.now();
          upsertTransfer({
            id: transferId,
            thread,
            fileName,
            direction: 'sending',
            status: 'sending',
            progress: Math.round(((i + 1) / chunks.length) * 100),
            size: file.size,
          });
        }
        while (
          sessionGenRef.current === gen &&
          targets.some((p) => isDcOpen(p) && p.dc!.bufferedAmount > 1_000_000)
        ) {
          await new Promise((r) => setTimeout(r, 30));
        }
      }
      if (showProgress) upsertTransfer(null, transferId);
    },
    [sendToPeer, upsertTransfer],
  );

  const sendFile = useCallback(
    async (thread: string, file: File, overrideName?: string) => {
      const gen = sessionGenRef.current;
      const fileName = sanitizeTransferFileName(overrideName || file.name);
      const mime = file.type || 'application/octet-stream';
      const scope = thread === 'room' ? 'room' : 'dm';
      const scopeObj = scope === 'room' ? { scope: 'room', targetId: null } : { scope: 'dm', targetId: thread };
      const openTargets = getThreadTargets(thread).filter(isDcOpen);
      const binTargets = openTargets.filter((p) => p.supportsBinFile);
      const legacyTargets = openTargets.filter((p) => !p.supportsBinFile);

      // Large files (> 10 MB): send Accept/Decline offer first; zero bytes read until accepted
      if (file.size > INLINE_FILE_MAX_BYTES) {
        if (openTargets.length === 0) {
          addToast(
            thread === 'room'
              ? 'No connected peers to send this file to.'
              : 'Peer is not connected yet.',
            'error',
          );
          return;
        }
        if (legacyTargets.length > 0) {
          if (file.size <= MAX_FILE_BYTES) {
            const legacyNames = legacyTargets.map((p) => p.name).join(', ');
            const legacyTask = sendLegacyBase64File(
              thread,
              file,
              fileName,
              mime,
              '',
              legacyTargets,
              gen,
            );
            if (binTargets.length === 0) {
              try {
                await legacyTask;
                if (sessionGenRef.current === gen) {
                  appendMessage(thread, {
                    id: makeId('msg'),
                    from: myIdRef.current,
                    name: myNameRef.current,
                    file: {
                      name: fileName,
                      mime,
                      size: file.size,
                      url: '',
                      inline: false,
                      note: `Sent to ${legacyNames}`,
                    },
                    ts: Date.now(),
                  });
                }
              } catch {
                addToast(`Failed to send ${fileName}.`, 'error');
              }
              return;
            }
            void legacyTask.catch(() => {});
          } else {
            const names = legacyTargets.map((p) => p.name).join(', ');
            addToast(
              `${names} ${legacyTargets.length === 1 ? 'needs' : 'need'} to refresh to receive files over 16 MB.`,
              'info',
            );
            if (binTargets.length === 0) return;
          }
        }

        const headerHash = await computeFileHeaderHash(file);
        if (sessionGenRef.current !== gen) return;
        const liveBinTargets = binTargets.filter(isDcOpen);
        if (liveBinTargets.length === 0) return;
        const transferId = `tx_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        // Keep > 10 MB files uncompressed so byte-offset Pause/Resume can seek directly into the file
        const offerGzip = false;
        const offer: OutgoingFileOffer = {
          transferId,
          thread,
          scope,
          file,
          fileName,
          mimeType: mime,
          size: file.size,
          headerHash,
          gzip: offerGzip,
          pendingPeers: new Set(liveBinTargets.map((p) => p.id)),
          activePeers: new Set(),
          completedNames: [],
          createdAt: Date.now(),
        };
        outgoingOffersRef.current.set(transferId, offer);
        refreshOutgoingOfferRow(offer);
        liveBinTargets.forEach((p) => {
          sentFilesArchiveRef.current.set(`${p.id}:${transferId}`, {
            key: `${p.id}:${transferId}`,
            transferId,
            peerId: p.id,
            peerName: p.name,
            thread,
            scope,
            file,
            fileName,
            mimeType: mime,
            size: file.size,
            headerHash,
            createdAt: Date.now(),
          });
          if (sentFilesArchiveRef.current.size > 48) {
            const firstKey = sentFilesArchiveRef.current.keys().next().value;
            if (firstKey) sentFilesArchiveRef.current.delete(firstKey);
          }
          // Bound total in-memory zip archive blobs so bundled folders don't stay pinned in RAM
          const MAX_ZIP_ARCHIVE_BYTES = 64 * 1024 * 1024;
          let zipArchiveBytes = 0;
          sentFilesArchiveRef.current.forEach((entry) => {
            if (entry.mimeType === 'application/zip') zipArchiveBytes += entry.size;
          });
          if (zipArchiveBytes > MAX_ZIP_ARCHIVE_BYTES) {
            for (const [k, entry] of sentFilesArchiveRef.current.entries()) {
              if (zipArchiveBytes <= MAX_ZIP_ARCHIVE_BYTES) break;
              if (entry.mimeType === 'application/zip') {
                zipArchiveBytes -= entry.size;
                sentFilesArchiveRef.current.delete(k);
              }
            }
          }
          const sent = sendToPeer(p, {
            type: 'file-offer',
            transferId,
            ...scopeObj,
            senderId: myIdRef.current,
            senderName: myNameRef.current,
            fileName,
            mimeType: mime,
            size: file.size,
            gzip: offerGzip && p.supportsGzip,
            resumable: true,
            headerHash,
          });
          if (!sent) {
            offer.pendingPeers.delete(p.id);
          }
        });
        refreshOutgoingOfferRow(offer);
        return;
      }

      // Small files & voice notes (<= 10 MB): send immediately & display inline
      let textPreview = '';
      if (mime.startsWith('text/')) {
        try {
          textPreview = await file.slice(0, 400).text();
        } catch {
          textPreview = '';
        }
      }
      if (sessionGenRef.current !== gen) return;

      const fallbackTargets: InternalPeer[] = [...legacyTargets];

      if (binTargets.length > 0) {
        await Promise.all(
          binTargets.map(async (peer) => {
            const transferId = `tx_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
            const readyKey = `${peer.id}:${transferId}`;
            const ready = await new Promise<{ streamId: number; window: number } | null>((resolve) => {
              let settled = false;
              const finish = (res: { streamId: number; window: number } | null) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                pendingReadyWaitersRef.current.delete(readyKey);
                resolve(res);
              };
              const timer = setTimeout(() => finish(null), 3500);
              pendingReadyWaitersRef.current.set(readyKey, { peerId: peer.id, resolve: finish });
              const sent = sendToPeer(peer, {
                type: 'file-bin-start',
                transferId,
                ...scopeObj,
                senderId: myIdRef.current,
                senderName: myNameRef.current,
                fileName,
                mimeType: mime,
                size: file.size,
                textPreview,
              });
              if (!sent) finish(null);
            });
            if (sessionGenRef.current !== gen) return;
            if (!ready) {
              if (isDcOpen(peer)) fallbackTargets.push(peer);
              return;
            }
            const fileDc = await ensureFileChannel(peer, 4000);
            if (sessionGenRef.current !== gen) return;
            if (!fileDc) {
              sendToPeer(peer, {
                type: 'file-cancel',
                transferId,
                role: 'sender',
                reason: 'channel',
              });
              if (isDcOpen(peer)) fallbackTargets.push(peer);
              return;
            }
            await streamBinaryToPeer({
              peer,
              fileDc,
              transferId,
              streamId: ready.streamId,
              thread,
              file,
              fileName,
              inline: true,
              showProgress: file.size > 256 * 1024,
              offer: null,
              flowWindow: ready.window,
              useGzip: false,
              gen,
            });
          }),
        );
      }

      if (sessionGenRef.current !== gen) return;
      if (fallbackTargets.length > 0) {
        try {
          await sendLegacyBase64File(
            thread,
            file,
            fileName,
            mime,
            textPreview,
            fallbackTargets,
            gen,
          );
        } catch {
          addToast(`Failed to send ${fileName}.`, 'error');
          return;
        }
      }
      if (sessionGenRef.current !== gen) return;

      const url = registerUrl(URL.createObjectURL(file));
      appendMessage(thread, {
        id: makeId('msg'),
        from: myIdRef.current,
        name: myNameRef.current,
        file: {
          name: fileName,
          mime: safeBlobMime(mime),
          size: file.size,
          url,
          text: textPreview || undefined,
          inline: true,
        },
        ts: Date.now(),
      });
    },
    [
      addToast,
      appendMessage,
      ensureFileChannel,
      getThreadTargets,
      refreshOutgoingOfferRow,
      registerUrl,
      sendLegacyBase64File,
      sendToPeer,
      streamBinaryToPeer,
    ],
  );

  const acceptFileOffer = useCallback(
    async (key: string) => {
      if (acceptingOffersRef.current.has(key)) return;
      const offer = incomingOffersRef.current.get(key);
      if (!offer) return;
      const peer = peersRef.current.get(offer.peerId);
      if (!peer || !isDcOpen(peer)) {
        incomingOffersRef.current.delete(key);
        syncIncomingOffers();
        addToast(`${offer.senderName} is no longer connected.`, 'error');
        return;
      }
      if (binReceivesByKeyRef.current.has(key)) {
        incomingOffersRef.current.delete(key);
        syncIncomingOffers();
        return;
      }
      let fromPeer = 0;
      binReceivesByKeyRef.current.forEach((r) => {
        if (r.peerId === peer.id) fromPeer += 1;
      });
      if (
        binReceivesByKeyRef.current.size >= MAX_CONCURRENT_BIN_RECEIVES ||
        fromPeer >= MAX_BIN_RECEIVES_PER_PEER
      ) {
        addToast('Too many active downloads. Wait for one to finish first.', 'error');
        return;
      }

      acceptingOffersRef.current.add(key);
      const gen = sessionGenRef.current;

      try {
        // Must be the VERY FIRST await inside the click gesture for showSaveFilePicker activation
        const picked = await openDirectFilePicker(offer.fileName);

        const stillValid = () =>
          sessionGenRef.current === gen &&
          incomingOffersRef.current.get(key) === offer &&
          peersRef.current.get(offer.peerId) === peer &&
          isDcOpen(peer);

        if (!stillValid()) {
          if (picked.status === 'picked' && sessionGenRef.current === gen) {
            addToast('This file offer is no longer available.', 'info');
          }
          return;
        }
        if (picked.status === 'cancelled') return;

        const safeMime = safeBlobMime(offer.mimeType);
        const useGzip = Boolean(offer.gzip && offer.size > 0 && canUseGzipStreams());
        let sink: ReceiveSink | null = null;
        let startOffset = 0;

        if (picked.status === 'picked') {
          try {
            sink = await createDirectSink(picked.handle);
          } catch (err) {
            if (isQuotaError(err)) {
              addToast(`Not enough disk space for ${offer.fileName}.`, 'error');
              return;
            }
            sink = null;
          }
        }

        if (!stillValid()) {
          if (sink) await sink.abort();
          return;
        }

        if (!sink && !useGzip && (peer.supportsResume || offer.resumable) && canUseOpfs() && offer.size > 0) {
          const cacheTargetKey = partialCacheKey(peer.id, offer.fileName, offer.size);
          let matchPaused: PausedReceiveRecord | undefined;
          pausedReceivesRef.current.forEach((p) => {
            if (
              !matchPaused &&
              p.opfsName &&
              p.savedBytes > 0 &&
              p.savedBytes < offer.size &&
              partialCacheKey(p.peerId, p.fileName, p.size) === cacheTargetKey &&
              (!offer.headerHash || !p.headerHash || offer.headerHash === p.headerHash)
            ) {
              matchPaused = p;
            }
          });
          const ledgerMatch =
            !matchPaused
              ? loadResumableLedger().find(
                  (e) =>
                    e.role === 'recv' &&
                    Boolean(e.opfsName) &&
                    e.savedBytes > 0 &&
                    e.savedBytes < offer.size &&
                    partialCacheKey(e.peerId, e.fileName, e.size) === cacheTargetKey &&
                    (!offer.headerHash || !e.headerHash || offer.headerHash === e.headerHash),
                )
              : undefined;
          const opfsCandidate = matchPaused?.opfsName || ledgerMatch?.opfsName;
          const expectedSaved = matchPaused?.savedBytes ?? ledgerMatch?.savedBytes ?? 0;
          if (opfsCandidate && expectedSaved > 0 && expectedSaved < offer.size) {
            try {
              const opened = await openOpfsSinkForResume(opfsCandidate, safeMime, expectedSaved);
              if (opened.resumedBytes > 0 && opened.resumedBytes < offer.size) {
                sink = opened.sink;
                startOffset = opened.resumedBytes;
                if (matchPaused) {
                  pausedReceivesRef.current.delete(matchPaused.transferId);
                  upsertTransfer(null, matchPaused.rowId);
                }
                if (ledgerMatch) {
                  removeResumableLedgerEntry('recv', ledgerMatch.transferId);
                }
              } else {
                await opened.sink.abort().catch(() => {});
              }
            } catch {
              sink = null;
              startOffset = 0;
            }
          }
        }

        if (!stillValid()) {
          if (sink) {
            if (sink.mode === 'opfs' && sink.release) await sink.release().catch(() => {});
            else await sink.abort().catch(() => {});
          }
          return;
        }

        if (!sink && canUseOpfs()) {
          const avail = await getAvailableStorageQuota();
          if (!stillValid()) return;
          if (avail !== null && offer.size > 0 && offer.size > avail * 0.92) {
            addToast(
              `Not enough browser storage for ${offer.fileName} (${formatBytes(offer.size)} needed, ~${formatBytes(avail)} free).`,
              'error',
            );
            return;
          }
          try {
            sink = await createOpfsSink(safeMime);
          } catch (err) {
            if (isQuotaError(err)) {
              addToast(`Not enough browser storage for ${offer.fileName}.`, 'error');
              return;
            }
            sink = null;
          }
        }

        if (!stillValid()) {
          if (sink) await sink.abort();
          return;
        }

        if (!sink) {
          const memLimit = getMemoryFallbackLimit();
          if (offer.size > memLimit) {
            addToast(
              `This private or restricted browser can only receive up to ${formatBytes(memLimit)} without disk storage. Try a normal window or Chrome/Edge.`,
              'error',
            );
            return;
          }
          sink = createMemorySink(safeMime, memLimit);
        }

        const rxWindow = getPreferredFlowWindow();
        const ackInterval = getFlowAckInterval(rxWindow);
        const streamId = allocateStreamId(peer.id);
        const streamKey = `${peer.id}:${streamId}`;
        const now = Date.now();
        const recv: BinaryReceive = {
          key,
          streamKey,
          peerId: peer.id,
          transferId: offer.transferId,
          streamId,
          thread: offer.thread,
          senderName: peer.name,
          fileName: offer.fileName,
          mimeType: offer.mimeType,
          safeMime,
          size: offer.size,
          headerHash: offer.headerHash || '',
          startOffset,
          maxWireBytes: useGzip ? getMaxGzipWireBytes(offer.size) : offer.size,
          ackInterval,
          compressed: useGzip,
          inline: false,
          textPreview: '',
          sink,
          receivedBytes: 0,
          writtenBytes: startOffset,
          progressBytes: startOffset,
          queuedBytes: 0,
          unackedBytes: 0,
          eofSeen: false,
          aborted: false,
          paused: false,
          writeChain: Promise.resolve(),
          lastEmitAt: now,
          lastEmitBytes: startOffset,
          speedBps: 0,
          gen,
        };
        if (useGzip) {
          recv.sink = createGzipDecodeSink(sink, offer.size, (delta) => {
            recv.progressBytes += delta;
          });
        }
        binReceivesByStreamRef.current.set(streamKey, recv);
        binReceivesByKeyRef.current.set(key, recv);
        incomingOffersRef.current.delete(key);
        syncIncomingOffers();
        syncTransferWakeLock();

        const initPct = offer.size > 0 && startOffset > 0 ? Math.min(99, Math.round((startOffset / offer.size) * 100)) : 0;
        upsertTransfer({
          id: key,
          thread: offer.thread,
          fileName: offer.fileName,
          direction: 'receiving',
          status: 'receiving',
          progress: initPct,
          senderName: peer.name,
          size: offer.size,
          transferredBytes: startOffset,
          storageMode: sink.mode,
          compressed: useGzip || undefined,
          resumable: !useGzip,
          cancellable: true,
        });

        const sent = sendToPeer(peer, {
          type: 'file-accept',
          transferId: offer.transferId,
          streamId,
          window: rxWindow,
          gzip: useGzip,
          ...(startOffset > 0 && startOffset < offer.size ? { offset: startOffset } : {}),
        });
        if (!sent) {
          abortBinaryReceive(recv, false, 'offline', `${peer.name} disconnected.`, 'error');
        }
      } finally {
        acceptingOffersRef.current.delete(key);
      }
    },
    [
      abortBinaryReceive,
      addToast,
      allocateStreamId,
      sendToPeer,
      syncIncomingOffers,
      syncTransferWakeLock,
      upsertTransfer,
    ],
  );

  const declineFileOffer = useCallback(
    (key: string) => {
      const offer = incomingOffersRef.current.get(key);
      if (!offer) return;
      incomingOffersRef.current.delete(key);
      syncIncomingOffers();
      // Delete any leftover partial cache for this declined offer
      const cacheKey = partialCacheKey(offer.peerId, offer.fileName, offer.size);
      pausedReceivesRef.current.forEach((p, tid) => {
        if (partialCacheKey(p.peerId, p.fileName, p.size) === cacheKey || p.transferId === offer.transferId) {
          pausedReceivesRef.current.delete(tid);
          removeResumableLedgerEntry('recv', tid);
          if (p.sink) void p.sink.abort();
          if (p.opfsName) void deleteOpfsTempFile(p.opfsName);
          upsertTransfer(null, p.rowId);
        }
      });
      loadResumableLedger().forEach((e) => {
        if (e.role === 'recv' && (e.transferId === offer.transferId || partialCacheKey(e.peerId, e.fileName, e.size) === cacheKey)) {
          if (e.opfsName) void deleteOpfsTempFile(e.opfsName);
          removeResumableLedgerEntry('recv', e.transferId);
        }
      });
      sendToPeer(peersRef.current.get(offer.peerId), {
        type: 'file-decline',
        transferId: offer.transferId,
      });
    },
    [sendToPeer, syncIncomingOffers, upsertTransfer],
  );

  const cancelTransfer = useCallback(
    (id: string) => {
      if (id.startsWith('offer:')) {
        const transferId = id.slice(6);
        const offer = outgoingOffersRef.current.get(transferId);
        if (!offer) {
          upsertTransfer(null, id);
          return;
        }
        offer.pendingPeers.forEach((pid) => {
          sendToPeer(peersRef.current.get(pid), {
            type: 'file-offer-cancel',
            transferId,
          });
        });
        offer.pendingPeers.clear();
        refreshOutgoingOfferRow(offer);
        return;
      }
      if (id.startsWith('send:')) {
        const key = id.slice(5);
        const sendRec = activeBinSendsRef.current.get(key);
        if (sendRec) {
          abortOutgoingPeerSend(sendRec, true, 'cancelled', `Cancelled ${sendRec.fileName}.`);
          return;
        }
        let pausedSend: PausedSendRecord | undefined;
        pausedSendsRef.current.forEach((p) => {
          if (p.rowId === id) pausedSend = p;
        });
        if (pausedSend) {
          pausedSendsRef.current.delete(pausedSend.transferId);
          removeResumableLedgerEntry('send', pausedSend.transferId);
          sendToPeer(peersRef.current.get(pausedSend.peerId), {
            type: 'file-cancel',
            transferId: pausedSend.transferId,
            role: 'sender',
            reason: 'cancelled',
          });
          upsertTransfer(null, id);
          addToast(`Discarded ${pausedSend.fileName}.`, 'info');
        } else {
          upsertTransfer(null, id);
        }
        return;
      }
      const recv = binReceivesByKeyRef.current.get(id);
      if (recv) {
        abortBinaryReceive(recv, true, 'cancelled', `Cancelled ${recv.fileName}.`);
        return;
      }
      let pausedRecv: PausedReceiveRecord | undefined;
      pausedReceivesRef.current.forEach((p) => {
        if (p.rowId === id) pausedRecv = p;
      });
      if (pausedRecv) {
        pausedReceivesRef.current.delete(pausedRecv.transferId);
        removeResumableLedgerEntry('recv', pausedRecv.transferId);
        if (pausedRecv.sink) void pausedRecv.sink.abort();
        if (pausedRecv.opfsName) void deleteOpfsTempFile(pausedRecv.opfsName);
        sendToPeer(peersRef.current.get(pausedRecv.peerId), {
          type: 'file-cancel',
          transferId: pausedRecv.transferId,
          role: 'receiver',
          reason: 'cancelled',
        });
        upsertTransfer(null, id);
        addToast(`Discarded partial file ${pausedRecv.fileName}.`, 'info');
      } else {
        upsertTransfer(null, id);
      }
    },
    [
      abortBinaryReceive,
      abortOutgoingPeerSend,
      addToast,
      refreshOutgoingOfferRow,
      sendToPeer,
      upsertTransfer,
    ],
  );

  const pauseTransfer = useCallback(
    (id: string) => {
      if (id.startsWith('send:')) {
        const key = id.slice(5);
        const sendRec = activeBinSendsRef.current.get(key);
        if (
          sendRec &&
          !sendRec.inline &&
          !sendRec.compressed &&
          sendRec.size > INLINE_FILE_MAX_BYTES
        ) {
          pauseOutgoingPeerSend(sendRec, 'user', true);
        }
        return;
      }
      const recv = binReceivesByKeyRef.current.get(id);
      if (recv && !recv.inline && !recv.compressed && recv.size > INLINE_FILE_MAX_BYTES) {
        void pauseBinaryReceive(recv, 'user', true);
      }
    },
    [pauseBinaryReceive, pauseOutgoingPeerSend],
  );

  const resolvePeerForPaused = useCallback((peerId: string, peerName: string): InternalPeer | null => {
    const direct = peersRef.current.get(peerId);
    if (direct && isDcOpen(direct)) return direct;
    if (peerName && peerName !== 'Peer' && peerName !== 'Connecting…' && peerName !== 'Guest') {
      const matches: InternalPeer[] = [];
      peersRef.current.forEach((p) => {
        if (p.name === peerName && isDcOpen(p)) matches.push(p);
      });
      if (matches.length === 1) return matches[0];
    }
    return null;
  }, []);

  const resumeTransfer = useCallback(
    (id: string) => {
      if (id.startsWith('send:')) {
        let pausedSend: PausedSendRecord | undefined;
        pausedSendsRef.current.forEach((p) => {
          if (p.rowId === id) pausedSend = p;
        });
        if (!pausedSend) return;
        if (!pausedSend.file) {
          addToast(`Select ${pausedSend.fileName} to resume sending.`, 'info');
          return;
        }
        const peer = resolvePeerForPaused(pausedSend.peerId, pausedSend.peerName);
        if (!peer) {
          pausedSend.reason = 'disconnected';
          addToast(`Waiting for ${pausedSend.peerName} to reconnect…`, 'info');
          return;
        }
        if (!peer.supportsBinFile || !peer.supportsResume) {
          addToast(`${peer.name} needs to refresh to support resuming transfers.`, 'info');
          return;
        }
        pausedSend.reason = 'disconnected';
        sendToPeer(peer, {
          type: 'file-resume-ask',
          transferId: pausedSend.transferId,
          fileName: pausedSend.fileName,
          size: pausedSend.size,
          headerHash: pausedSend.headerHash,
          savedBytes: pausedSend.savedBytes,
        });
        return;
      }

      let pausedRecv: PausedReceiveRecord | undefined;
      pausedReceivesRef.current.forEach((p) => {
        if (p.rowId === id) pausedRecv = p;
      });
      if (!pausedRecv) return;
      const peer = resolvePeerForPaused(pausedRecv.peerId, pausedRecv.peerName);
      if (!peer) {
        pausedRecv.reason = 'disconnected';
        const pct =
          pausedRecv.size > 0
            ? Math.min(99, Math.round((pausedRecv.savedBytes / pausedRecv.size) * 100))
            : 0;
        upsertTransfer({
          id: pausedRecv.rowId,
          thread: pausedRecv.thread,
          fileName: pausedRecv.fileName,
          direction: 'receiving',
          status: 'paused',
          progress: pct,
          senderName: pausedRecv.peerName,
          size: pausedRecv.size,
          transferredBytes: pausedRecv.savedBytes,
          storageMode: pausedRecv.storageMode,
          resumable: true,
          pauseReason: 'disconnected',
          cancellable: true,
        });
        addToast(`Waiting for ${pausedRecv.peerName} to reconnect…`, 'info');
        return;
      }
      if (!peer.supportsBinFile || !peer.supportsResume) {
        addToast(`${peer.name} needs to refresh to support resuming transfers.`, 'info');
        return;
      }
      void initiateReceiverResumeRef.current(pausedRecv, peer);
    },
    [addToast, resolvePeerForPaused, sendToPeer, upsertTransfer],
  );

  const reselectResumeFile = useCallback(
    async (id: string, file: File) => {
      let pausedSend: PausedSendRecord | undefined;
      pausedSendsRef.current.forEach((p) => {
        if (p.rowId === id) pausedSend = p;
      });
      if (!pausedSend) return;
      if (file.size !== pausedSend.size) {
        addToast(
          `File size mismatch (${formatBytes(file.size)} vs ${formatBytes(pausedSend.size)}). Pick the original ${pausedSend.fileName}.`,
          'error',
        );
        return;
      }
      const hash = await computeFileHeaderHash(file);
      if (pausedSend.headerHash && hash !== pausedSend.headerHash) {
        addToast(`Selected file does not match the original ${pausedSend.fileName}.`, 'error');
        return;
      }
      pausedSend.file = file;
      pausedSend.reason = 'disconnected';
      pausedSend.updatedAt = Date.now();
      const pct =
        pausedSend.size > 0
          ? Math.min(99, Math.round((pausedSend.savedBytes / pausedSend.size) * 100))
          : 0;
      const peer = resolvePeerForPaused(pausedSend.peerId, pausedSend.peerName);
      upsertTransfer({
        id: pausedSend.rowId,
        thread: pausedSend.thread,
        fileName: pausedSend.fileName,
        direction: 'sending',
        status: 'paused',
        progress: pct,
        peerName: pausedSend.peerName,
        size: pausedSend.size,
        transferredBytes: pausedSend.savedBytes,
        resumable: true,
        pauseReason: 'disconnected',
        needsFilePick: false,
        cancellable: true,
      });
      if (peer && peer.supportsBinFile && peer.supportsResume) {
        sendToPeer(peer, {
          type: 'file-resume-ask',
          transferId: pausedSend.transferId,
          fileName: pausedSend.fileName,
          size: pausedSend.size,
          headerHash: pausedSend.headerHash,
          savedBytes: pausedSend.savedBytes,
        });
      } else {
        addToast(
          `Verified ${pausedSend.fileName}. Will resume when ${pausedSend.peerName} reconnects.`,
          'success',
        );
      }
    },
    [addToast, resolvePeerForPaused, sendToPeer, upsertTransfer],
  );

  const releaseFileAttachment = useCallback((thread: string, messageId: string) => {
    const list = messagesRef.current[thread];
    const target = list?.find((m) => m.id === messageId);
    const file = target?.file;
    if (!file) return;
    if (file.url) {
      try {
        URL.revokeObjectURL(file.url);
      } catch {
        // Ignore
      }
      usedUrlsRef.current = usedUrlsRef.current.filter((u) => u !== file.url);
    }
    if (file.opfsName) {
      sessionOpfsFilesRef.current.delete(file.opfsName);
      void deleteOpfsTempFile(file.opfsName);
    }
    setMessages((prev) => {
      const current = prev[thread];
      if (!current) return prev;
      return {
        ...prev,
        [thread]: current.map((m) =>
          m.id === messageId && m.file
            ? {
                ...m,
                file: {
                  ...m.file,
                  url: '',
                  opfsName: undefined,
                  cleared: true,
                },
              }
            : m,
        ),
      };
    });
  }, []);

  // Call actions
  const startCall = useCallback(
    async (peerId: string, video: boolean) => {
      const peer = peersRef.current.get(peerId);
      if (!peer || !isDcOpen(peer)) {
        addToast('Peer is not connected yet.', 'error');
        return;
      }
      const gen = sessionGenRef.current;
      const hadLocalStream = Boolean(localStreamRef.current);
      let stream: MediaStream;
      try {
        stream = await ensureLocalMedia(video);
      } catch {
        return;
      }
      if (sessionGenRef.current !== gen) {
        if (!hadLocalStream) {
          stream.getTracks().forEach((t) => t.stop());
          if (localStreamRef.current === stream) {
            localStreamRef.current = null;
            setLocalStream(null);
          }
        }
        return;
      }
      const livePeer = peersRef.current.get(peerId);
      if (!livePeer || !isDcOpen(livePeer)) {
        if (!hadLocalStream) {
          stream.getTracks().forEach((t) => t.stop());
          if (localStreamRef.current === stream) {
            localStreamRef.current = null;
            setLocalStream(null);
          }
        }
        addToast('Peer disconnected before the call started.', 'error');
        return;
      }
      if (!callRef.current) {
        callRef.current = {
          video,
          active: new Set(),
          pending: new Set(),
          startedAt: Date.now(),
          wakeLock: null,
          ringTimers: new Map(),
        };
      } else if (video) {
        callRef.current.video = true;
      }
      const alreadyActive = callRef.current.active.has(peerId);
      if (!alreadyActive) {
        callRef.current.pending.add(peerId);
      } else {
        void attachLocalTracks(livePeer);
        broadcastMediaState(livePeer);
      }
      // Wait for call-accept before attaching media tracks to ringing peers
      sendToPeer(livePeer, {
        type: 'call-invite',
        senderId: myIdRef.current,
        senderName: myNameRef.current,
        video,
        dcSig: true,
      });
      openCallStage();

      if (!alreadyActive) {
        const currentCall = callRef.current;
        const prevTimer = currentCall.ringTimers.get(peerId);
        if (prevTimer) clearTimeout(prevTimer);
        const timer = setTimeout(() => {
          const c = callRef.current;
          if (c !== currentCall || !c.pending.has(peerId)) return;
          c.ringTimers.delete(peerId);
          c.pending.delete(peerId);
          sendToPeer(peersRef.current.get(peerId), {
            type: 'call-end',
            senderId: myIdRef.current,
          });
          if (c.active.size === 0 && c.pending.size === 0) {
            endCall(false);
            addToast(`${livePeer.name} did not answer.`, 'info');
          } else {
            syncCallState();
          }
        }, 45000);
        currentCall.ringTimers.set(peerId, timer);
      }
    },
    [
      addToast,
      attachLocalTracks,
      broadcastMediaState,
      endCall,
      ensureLocalMedia,
      openCallStage,
      sendToPeer,
      syncCallState,
    ],
  );

  const acceptIncomingCall = useCallback(async () => {
    const inc = incomingCallRef.current;
    if (!inc) return;
    setIncomingCall(null);
    const peer = peersRef.current.get(inc.peerId);
    if (!peer) return;
    const gen = sessionGenRef.current;
    const hadLocalStream = Boolean(localStreamRef.current);
    pendingAcceptPeerRef.current = inc.peerId;
    let stream: MediaStream;
    try {
      stream = await ensureLocalMedia(inc.video);
    } catch {
      if (pendingAcceptPeerRef.current === inc.peerId) {
        pendingAcceptPeerRef.current = null;
      }
      sendToPeer(peersRef.current.get(inc.peerId), { type: 'call-end', senderId: myIdRef.current });
      return;
    }
    const stillPendingAccept = pendingAcceptPeerRef.current === inc.peerId;
    if (stillPendingAccept) pendingAcceptPeerRef.current = null;
    const livePeer = peersRef.current.get(inc.peerId);
    if (
      sessionGenRef.current !== gen ||
      !stillPendingAccept ||
      !livePeer ||
      livePeer.pc.signalingState === 'closed'
    ) {
      if (!hadLocalStream) {
        stream.getTracks().forEach((t) => t.stop());
        if (localStreamRef.current === stream) {
          localStreamRef.current = null;
          setLocalStream(null);
        }
      }
      if (sessionGenRef.current === gen && !stillPendingAccept) {
        addToast('Call ended.', 'info');
      }
      return;
    }
    if (!callRef.current) {
      callRef.current = {
        video: inc.video,
        active: new Set(),
        pending: new Set(),
        startedAt: Date.now(),
        wakeLock: null,
        ringTimers: new Map(),
      };
    } else if (inc.video) {
      callRef.current.video = true;
    }
    callRef.current.active.add(livePeer.id);
    callRef.current.pending.delete(livePeer.id);
    sendToPeer(livePeer, {
      type: 'call-accept',
      senderId: myIdRef.current,
      dcSig: true,
      ...getLocalMediaFlags(),
    });
    // Pick up any media tracks already sent before acceptance (e.g. older copies of this file)
    syncRemoteStreamFromPeer(livePeer);
    const alreadyReceiving =
      livePeer.pc.signalingState === 'stable' &&
      typeof livePeer.pc.getTransceivers === 'function' &&
      livePeer.pc.getTransceivers().some((t) => t.currentDirection === 'recvonly');
    if (alreadyReceiving) {
      void attachLocalTracks(livePeer);
    } else {
      // Let the caller send the single initial media offer so our tracks attach right into
      // the answer with zero glare; fallback timer covers older clients or slow networks.
      armPendingAttachFallback(livePeer);
    }
    openCallStage();
  }, [
    addToast,
    armPendingAttachFallback,
    attachLocalTracks,
    ensureLocalMedia,
    getLocalMediaFlags,
    openCallStage,
    sendToPeer,
    syncRemoteStreamFromPeer,
  ]);

  const declineIncomingCall = useCallback(() => {
    const inc = incomingCallRef.current;
    if (!inc) return;
    const peer = peersRef.current.get(inc.peerId);
    if (peer) sendToPeer(peer, { type: 'call-end', senderId: myIdRef.current });
    setIncomingCall(null);
  }, [sendToPeer]);

  // Tic-Tac-Toe P2P actions
  const leaveTttGame = useCallback(
    (notify = true) => {
      const g = tttGameRef.current;
      if (notify && g) {
        sendToPeer(peersRef.current.get(g.peerId), {
          type: 'ttt-leave',
          gameId: g.gameId,
          senderId: myIdRef.current,
        });
        broadcastTttEnd(g);
      }
      updateTttGame(null);
    },
    [broadcastTttEnd, sendToPeer, updateTttGame],
  );

  const cancelTttInvite = useCallback(() => {
    const out = tttOutgoingRef.current;
    if (out) {
      sendToPeer(peersRef.current.get(out.peerId), {
        type: 'ttt-leave',
        gameId: out.gameId,
        senderId: myIdRef.current,
      });
    }
    updateTttOutgoing(null);
  }, [sendToPeer, updateTttOutgoing]);

  const sendTttInvite = useCallback(
    (peerId: string, variant: TttVariant) => {
      const peer = peersRef.current.get(peerId);
      if (!peer || !isDcOpen(peer)) {
        addToast('Peer is not connected directly yet.', 'error');
        return;
      }
      const prevOut = tttOutgoingRef.current;
      if (prevOut) {
        if (prevOut.peerId === peerId && prevOut.variant === variant) return;
        sendToPeer(peersRef.current.get(prevOut.peerId), {
          type: 'ttt-leave',
          gameId: prevOut.gameId,
          senderId: myIdRef.current,
        });
        updateTttOutgoing(null);
      }
      if (tttGameRef.current) {
        const prevGame = tttGameRef.current;
        sendToPeer(peersRef.current.get(prevGame.peerId), {
          type: 'ttt-leave',
          gameId: prevGame.gameId,
          senderId: myIdRef.current,
        });
        broadcastTttEnd(prevGame);
        updateTttGame(null);
      }
      if (tttIncomingRef.current) {
        const inc = tttIncomingRef.current;
        if (inc.peerId === peerId && inc.variant === variant) {
          sendToPeer(peer, { type: 'ttt-accept', gameId: inc.gameId, senderId: myIdRef.current });
          updateTttIncoming(null);
          const started = createTttMatch(inc.gameId, peer.id, peer.name, inc.variant, 'O');
          updateTttGame(started);
          broadcastTttState(started);
          openView('game');
          return;
        }
        sendToPeer(peersRef.current.get(inc.peerId), {
          type: 'ttt-decline',
          gameId: inc.gameId,
          senderId: myIdRef.current,
        });
        updateTttIncoming(null);
      }
      const gameId = makeId('ttt');
      const ok = sendToPeer(peer, {
        type: 'ttt-invite',
        gameId,
        variant,
        senderId: myIdRef.current,
        senderName: myNameRef.current,
      });
      if (!ok) {
        addToast('Could not send game invite.', 'error');
        return;
      }
      updateTttOutgoing({ gameId, peerId: peer.id, peerName: peer.name, variant });
      addToast(`Invite sent to ${peer.name}.`, 'info');
    },
    [
      addToast,
      broadcastTttEnd,
      broadcastTttState,
      openView,
      sendToPeer,
      updateTttGame,
      updateTttIncoming,
      updateTttOutgoing,
    ],
  );

  const acceptTttInvite = useCallback(() => {
    const inc = tttIncomingRef.current;
    if (!inc) return;
    const peer = peersRef.current.get(inc.peerId);
    if (!peer || !isDcOpen(peer)) {
      updateTttIncoming(null);
      addToast(`${inc.peerName} is no longer connected.`, 'error');
      return;
    }
    if (tttOutgoingRef.current) {
      if (tttOutgoingRef.current.peerId !== inc.peerId) {
        sendToPeer(peersRef.current.get(tttOutgoingRef.current.peerId), {
          type: 'ttt-leave',
          gameId: tttOutgoingRef.current.gameId,
          senderId: myIdRef.current,
        });
      }
      updateTttOutgoing(null);
    }
    if (tttGameRef.current) {
      const prevGame = tttGameRef.current;
      sendToPeer(peersRef.current.get(prevGame.peerId), {
        type: 'ttt-leave',
        gameId: prevGame.gameId,
        senderId: myIdRef.current,
      });
      broadcastTttEnd(prevGame);
    }
    sendToPeer(peer, { type: 'ttt-accept', gameId: inc.gameId, senderId: myIdRef.current });
    updateTttIncoming(null);
    const started = createTttMatch(inc.gameId, peer.id, peer.name, inc.variant, 'O');
    updateTttGame(started);
    broadcastTttState(started);
    openView('game');
  }, [
    addToast,
    broadcastTttEnd,
    broadcastTttState,
    openView,
    sendToPeer,
    updateTttGame,
    updateTttIncoming,
    updateTttOutgoing,
  ]);

  const declineTttInvite = useCallback(() => {
    const inc = tttIncomingRef.current;
    if (!inc) return;
    sendToPeer(peersRef.current.get(inc.peerId), {
      type: 'ttt-decline',
      gameId: inc.gameId,
      senderId: myIdRef.current,
    });
    updateTttIncoming(null);
  }, [sendToPeer, updateTttIncoming]);

  const sendTttMove = useCallback(
    (cell: number): boolean => {
      const g = tttGameRef.current;
      if (!g || g.winner !== null || g.turn !== g.myMark) return false;
      const peer = peersRef.current.get(g.peerId);
      if (!peer || !isDcOpen(peer)) {
        addToast(`${g.peerName} is currently disconnected.`, 'error');
        return false;
      }
      const res = applyTttMove(g.board, g.queues, cell, g.myMark, g.variant);
      if (!res) return false;
      const ok = sendToPeer(peer, {
        type: 'ttt-move',
        gameId: g.gameId,
        round: g.round,
        seq: g.seq,
        cell,
        mark: g.myMark,
        senderId: myIdRef.current,
      });
      if (!ok) {
        addToast('Could not deliver move.', 'error');
        return false;
      }
      const scores = { ...g.scores };
      if (res.winner === 'draw') scores.draws += 1;
      else if (res.winner === g.myMark) scores.me += 1;
      else if (res.winner !== null) scores.peer += 1;
      const nextGame: TttP2PGame = {
        ...g,
        seq: g.seq + 1,
        board: res.board,
        queues: res.queues,
        turn: res.nextTurn,
        winner: res.winner,
        winLine: res.winLine,
        scores,
      };
      updateTttGame(nextGame);
      broadcastTttState(nextGame);
      return true;
    },
    [addToast, broadcastTttState, sendToPeer, updateTttGame],
  );

  const requestTttRematch = useCallback(() => {
    const g = tttGameRef.current;
    if (!g || g.winner === null || g.rematchMe) return;
    const peer = peersRef.current.get(g.peerId);
    if (!peer || !isDcOpen(peer)) {
      addToast(`${g.peerName} is currently disconnected.`, 'error');
      return;
    }
    const ok = sendToPeer(peer, {
      type: 'ttt-rematch',
      gameId: g.gameId,
      round: g.round,
      senderId: myIdRef.current,
    });
    if (!ok) return;
    if (g.rematchPeer) {
      const nextRound = advanceTttRound(g);
      updateTttGame(nextRound);
      broadcastTttState(nextRound);
    } else {
      updateTttGame({ ...g, rematchMe: true });
    }
  }, [addToast, broadcastTttState, sendToPeer, updateTttGame]);

  const swapVideoTrack = useCallback(
    async (newTrack: MediaStreamTrack | null) => {
      const loc = localStreamRef.current;
      if (!loc) return;

      const isScreen = Boolean(newTrack && newTrack === shareTrackRef.current);
      const oldTracks = loc.getVideoTracks();
      for (const peer of peersRef.current.values()) {
        if (peer.pc.signalingState === 'closed') continue;
        const isActive = Boolean(callRef.current?.active.has(peer.id));
        if (newTrack && !isActive) continue;
        const transceivers =
          typeof peer.pc.getTransceivers === 'function' ? peer.pc.getTransceivers() : null;
        const transceiver = transceivers
          ? transceivers.find(
              (t) =>
                !isTransceiverStopped(t) &&
                (t.sender.track?.kind === 'video' || t.receiver.track?.kind === 'video'),
            )
          : undefined;
        const sender =
          transceiver?.sender ||
          peer.pc.getSenders().find((s) => s.track && s.track.kind === 'video');

        if (sender) {
          if (newTrack) {
            const wasSending = Boolean(
              transceiver &&
                (transceiver.currentDirection === 'sendrecv' ||
                  transceiver.currentDirection === 'sendonly'),
            );
            await sender.replaceTrack(newTrack).catch(() => {});
            if (isPcClosed(peer.pc) || localStreamRef.current !== loc || !callRef.current?.active.has(peer.id)) continue;
            if (typeof sender.setStreams === 'function') {
              try {
                sender.setStreams(loc);
              } catch {
                // Ignore
              }
            }
            if (transceiver && !isTransceiverStopped(transceiver) && !wasSending) {
              transceiver.direction = 'sendrecv';
              peer.negotiateRetries = 0;
              peer.needsNegotiation = true;
              scheduleNegotiationRef.current(peer);
            }
            await applySenderBitrate(sender, settingsRef.current.q, isScreen);
          } else if (sender.track) {
            try {
              peer.pc.removeTrack(sender);
              peer.needsNegotiation = true;
              scheduleNegotiationRef.current(peer);
            } catch {
              // Ignore
            }
          }
        } else if (newTrack) {
          try {
            const added = peer.pc.addTrack(newTrack, loc);
            peer.negotiateRetries = 0;
            peer.needsNegotiation = true;
            scheduleNegotiationRef.current(peer);
            void applySenderBitrate(added, settingsRef.current.q, isScreen);
          } catch {
            // Ignore
          }
        }
      }

      oldTracks.forEach((old) => {
        if (old !== newTrack) {
          loc.removeTrack(old);
          if (old !== shareTrackRef.current) old.stop();
        }
      });

      if (newTrack && !loc.getVideoTracks().includes(newTrack)) {
        loc.addTrack(newTrack);
      }
      setLocalStream(loc);
      setStreamVersion((v) => v + 1);
    },
    [applySenderBitrate],
  );

  const toggleMic = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMicEnabled(track.enabled);
    setStreamVersion((v) => v + 1);
    broadcastMediaState();
  }, [broadcastMediaState]);

  const stopScreenShare = useCallback(async () => {
    const st = shareTrackRef.current;
    shareTrackRef.current = null;
    if (st) {
      st.onended = null;
      st.stop();
    }
    setIsScreenSharing(false);
    if (!localStreamRef.current) return;
    if (hadCamBeforeShareRef.current) {
      try {
        const s = await getUserMediaWithRetry({
          video: buildVideoConstraints(settingsRef.current.q, facingModeRef.current),
        });
        const vt = s.getVideoTracks()[0] || null;
        if (!localStreamRef.current) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        await swapVideoTrack(vt);
        setCamEnabled(Boolean(vt));
      } catch {
        await swapVideoTrack(null);
        setCamEnabled(false);
      }
    } else {
      await swapVideoTrack(null);
      setCamEnabled(false);
    }
    broadcastMediaState();
  }, [broadcastMediaState, swapVideoTrack]);

  const toggleCam = useCallback(async () => {
    if (!localStreamRef.current) return;
    if (shareTrackRef.current) {
      hadCamBeforeShareRef.current = true;
      await stopScreenShare();
      return;
    }
    const existing = localStreamRef.current.getVideoTracks()[0];
    if (existing && existing.readyState === 'live') {
      existing.enabled = !existing.enabled;
      setCamEnabled(existing.enabled);
      setStreamVersion((v) => v + 1);
      broadcastMediaState();
      return;
    }
    try {
      const s = await getUserMediaWithRetry({
        video: buildVideoConstraints(settingsRef.current.q, facingModeRef.current),
      });
      const vt = s.getVideoTracks()[0];
      if (!localStreamRef.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      if (vt) {
        await swapVideoTrack(vt);
        setCamEnabled(true);
        broadcastMediaState();
      }
    } catch {
      addToast('Cannot access camera.', 'error');
    }
  }, [addToast, broadcastMediaState, stopScreenShare, swapVideoTrack]);

  const flipCamera = useCallback(async () => {
    if (!localStreamRef.current || shareTrackRef.current) return;
    const prev = facingModeRef.current;
    const next: 'user' | 'environment' = prev === 'user' ? 'environment' : 'user';
    facingModeRef.current = next;
    try {
      const old = localStreamRef.current.getVideoTracks()[0];
      if (old) old.stop();
      const s = await getUserMediaWithRetry(
        { video: buildVideoConstraints(settingsRef.current.q, next) },
        280,
      );
      const vt = s.getVideoTracks()[0];
      if (!localStreamRef.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      if (vt) {
        await swapVideoTrack(vt);
        setFacingMode(next);
        setCamEnabled(true);
        broadcastMediaState();
      }
    } catch {
      facingModeRef.current = prev;
      if (!localStreamRef.current) return;
      addToast('Could not switch camera on this device.', 'error');
      // Try restoring previous camera
      try {
        const s = await getUserMediaWithRetry(
          { video: buildVideoConstraints(settingsRef.current.q, prev) },
          280,
        );
        const vt = s.getVideoTracks()[0];
        if (!localStreamRef.current) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        if (vt) {
          await swapVideoTrack(vt);
          setCamEnabled(true);
          broadcastMediaState();
        }
      } catch {
        setCamEnabled(false);
        broadcastMediaState();
      }
    }
  }, [addToast, broadcastMediaState, swapVideoTrack]);

  const toggleScreenShare = useCallback(async () => {
    if (!localStreamRef.current) return;
    if (shareTrackRef.current) {
      await stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      addToast('Screen sharing is not supported here.', 'error');
      return;
    }
    try {
      const curVideo = localStreamRef.current.getVideoTracks()[0];
      hadCamBeforeShareRef.current = Boolean(curVideo && curVideo.enabled);
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = display.getVideoTracks()[0];
      if (!track) return;
      if (!localStreamRef.current) {
        display.getTracks().forEach((t) => t.stop());
        return;
      }
      shareTrackRef.current = track;
      setIsScreenSharing(true);
      setCamEnabled(false);
      track.onended = () => {
        if (shareTrackRef.current === track) {
          void stopScreenShare();
        }
      };
      await swapVideoTrack(track);
      broadcastMediaState();
    } catch {
      // User cancelled picker
    }
  }, [addToast, broadcastMediaState, stopScreenShare, swapVideoTrack]);

  const setVideoQuality = useCallback(
    async (q: VideoQuality) => {
      updateSettings({ q });
      const constraints = buildVideoConstraints(q);

      const previewTrack = previewStreamRef.current?.getVideoTracks()[0];
      if (previewTrack) {
        try {
          await previewTrack.applyConstraints(constraints);
        } catch {
          // Ignore unsupported mid-stream preview constraints
        }
      }

      const track = localStreamRef.current?.getVideoTracks()[0];
      if (track && track !== shareTrackRef.current) {
        try {
          await track.applyConstraints(constraints);
        } catch {
          // Some cameras ignore mid-stream constraints
        }
      }

      peersRef.current.forEach((peer) => {
        applyBitrateToPeer(peer, q);
      });
    },
    [applyBitrateToPeer, updateSettings],
  );

  const getCallQualityStats = useCallback(async (): Promise<CallQualityStats | null> => {
    const activeIds = callRef.current ? Array.from(callRef.current.active) : [];
    const targetPeers =
      activeIds.length > 0
        ? activeIds.map((id) => peersRef.current.get(id)).filter((p): p is InternalPeer => Boolean(p && p.pc && p.pc.signalingState !== 'closed'))
        : Array.from(peersRef.current.values()).filter((p) => p.pc && p.pc.signalingState !== 'closed');
    if (targetPeers.length === 0) {
      prevCallStatsRef.current = null;
      return null;
    }

    let totalBytesSent = 0;
    let totalBytesReceived = 0;
    let totalPacketsRecv = 0;
    let totalPacketsLost = 0;
    let rttSum = 0;
    let rttCount = 0;
    let bestWidth = 0;
    let bestHeight = 0;
    let chosenRoute: string | null = null;

    await Promise.all(
      targetPeers.map(async (peer) => {
        try {
          const report = await peer.pc.getStats();
          let selectedPairId: string | null = null;
          const candidates = new Map<string, { candidateType?: string; address?: string; ip?: string }>();
          const pairs = new Map<
            string,
            {
              state?: string;
              nominated?: boolean;
              currentRoundTripTime?: number;
              bytesSent?: number;
              bytesReceived?: number;
              localCandidateId?: string;
              remoteCandidateId?: string;
            }
          >();

          report.forEach((stat: Record<string, unknown>) => {
            const type = stat.type;
            if (type === 'transport' && typeof stat.selectedCandidatePairId === 'string') {
              selectedPairId = stat.selectedCandidatePairId;
            } else if (type === 'candidate-pair' && typeof stat.id === 'string') {
              pairs.set(stat.id, {
                state: typeof stat.state === 'string' ? stat.state : undefined,
                nominated: stat.nominated === true,
                currentRoundTripTime:
                  typeof stat.currentRoundTripTime === 'number' ? stat.currentRoundTripTime : undefined,
                bytesSent: typeof stat.bytesSent === 'number' ? stat.bytesSent : undefined,
                bytesReceived: typeof stat.bytesReceived === 'number' ? stat.bytesReceived : undefined,
                localCandidateId:
                  typeof stat.localCandidateId === 'string' ? stat.localCandidateId : undefined,
                remoteCandidateId:
                  typeof stat.remoteCandidateId === 'string' ? stat.remoteCandidateId : undefined,
              });
            } else if ((type === 'local-candidate' || type === 'remote-candidate') && typeof stat.id === 'string') {
              candidates.set(stat.id, {
                candidateType: typeof stat.candidateType === 'string' ? stat.candidateType : undefined,
                address: typeof stat.address === 'string' ? stat.address : undefined,
                ip: typeof stat.ip === 'string' ? stat.ip : undefined,
              });
            } else if (type === 'outbound-rtp') {
              if (typeof stat.bytesSent === 'number') totalBytesSent += stat.bytesSent;
              if (
                stat.kind === 'video' &&
                typeof stat.frameWidth === 'number' &&
                typeof stat.frameHeight === 'number' &&
                stat.frameWidth * stat.frameHeight > bestWidth * bestHeight
              ) {
                bestWidth = stat.frameWidth;
                bestHeight = stat.frameHeight;
              }
            } else if (type === 'inbound-rtp') {
              if (typeof stat.bytesReceived === 'number') totalBytesReceived += stat.bytesReceived;
              if (typeof stat.packetsReceived === 'number') totalPacketsRecv += stat.packetsReceived;
              if (typeof stat.packetsLost === 'number' && stat.packetsLost > 0) {
                totalPacketsLost += stat.packetsLost;
              }
              if (
                stat.kind === 'video' &&
                typeof stat.frameWidth === 'number' &&
                typeof stat.frameHeight === 'number' &&
                stat.frameWidth * stat.frameHeight > bestWidth * bestHeight
              ) {
                bestWidth = stat.frameWidth;
                bestHeight = stat.frameHeight;
              }
            }
          });

          let activePair = selectedPairId ? pairs.get(selectedPairId) : undefined;
          if (!activePair) {
            for (const pair of pairs.values()) {
              if (pair.nominated && pair.state === 'succeeded') {
                activePair = pair;
                break;
              }
            }
          }
          if (activePair) {
            if (typeof activePair.currentRoundTripTime === 'number' && Number.isFinite(activePair.currentRoundTripTime)) {
              rttSum += activePair.currentRoundTripTime * 1000;
              rttCount += 1;
            }
            if (!chosenRoute && activePair.localCandidateId) {
              const lc = candidates.get(activePair.localCandidateId);
              const rc = activePair.remoteCandidateId ? candidates.get(activePair.remoteCandidateId) : undefined;
              const rawIp = lc?.address || lc?.ip || rc?.address || rc?.ip || '';
              const ipVer = rawIp ? (rawIp.includes(':') ? 'IPv6' : 'IPv4') : 'ICE';
              const candType = lc?.candidateType || rc?.candidateType || 'host';
              chosenRoute = `${ipVer} · ${candType}`;
            }
          }
        } catch {
          // Ignore stats fetch error for closed peer
        }
      }),
    );

    const now = Date.now();
    const prev = prevCallStatsRef.current;
    let txKbps = 0;
    let rxKbps = 0;
    if (prev && now > prev.at && totalBytesSent >= prev.bytesSent && totalBytesReceived >= prev.bytesReceived) {
      const dtSec = Math.max(0.2, (now - prev.at) / 1000);
      txKbps = Math.round(((totalBytesSent - prev.bytesSent) * 8) / 1000 / dtSec);
      rxKbps = Math.round(((totalBytesReceived - prev.bytesReceived) * 8) / 1000 / dtSec);
    }
    prevCallStatsRef.current = { at: now, bytesSent: totalBytesSent, bytesReceived: totalBytesReceived };

    const totalPackets = totalPacketsRecv + totalPacketsLost;
    const lossPct = totalPackets > 0 ? Math.max(0, (totalPacketsLost / totalPackets) * 100) : null;

    return {
      txKbps,
      rxKbps,
      rttMs: rttCount > 0 ? Math.round(rttSum / rttCount) : null,
      lossPct: lossPct !== null ? Math.round(lossPct * 10) / 10 : null,
      resolution: bestWidth > 0 && bestHeight > 0 ? `${bestWidth}×${bestHeight}` : '',
      route: chosenRoute || '',
      peerCount: targetPeers.length,
    };
  }, []);

  const getPeerName = useCallback((id: string): string => {
    return peersRef.current.get(id)?.name || peerNamesRef.current.get(id) || id;
  }, []);

  const getCurrentActivities = useCallback((): RoomActivityTag[] => {
    const acts: RoomActivityTag[] = ['chat'];
    if (callRef.current) {
      acts.push(callRef.current.video ? 'call' : 'voice');
    }
    if (locSharingRef.current || meetupPinRef.current) {
      acts.push('map');
    }
    if (tttGameRef.current || tttLiveGamesRef.current.size > 0) {
      acts.push('game');
    }
    return acts;
  }, []);

  // Host Lobby WebSocket & periodic heartbeat when hosting a public room on Cloudflare
  useEffect(() => {
    const isCfPublicHost =
      joined &&
      signalingMode === 'cf' &&
      roomVisibility !== 'private' &&
      Boolean(publicRoomMeta) &&
      Boolean(hostTokenRef.current) &&
      hostId === myId;

    if (!isCfPublicHost || !publicRoomMeta) {
      if (lobbyReconnectRef.current) {
        clearTimeout(lobbyReconnectRef.current);
        lobbyReconnectRef.current = null;
      }
      if (lobbyPingRef.current) {
        clearInterval(lobbyPingRef.current);
        lobbyPingRef.current = null;
      }
      if (lobbyWsRef.current) {
        const ws = lobbyWsRef.current;
        lobbyWsRef.current = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
          ws.close(1000);
        } catch {
          // Ignore
        }
      }
      return;
    }

    let cancelled = false;
    let heartbeatTick = 0;
    const sendPublishOrHeartbeat = (ws: WebSocket, kind: 'publish-room' | 'room-heartbeat') => {
      if (ws.readyState !== WebSocket.OPEN || !hostTokenRef.current) return;
      const memberCount = Math.max(1, peersRef.current.size + 1);
      const payload =
        kind === 'publish-room'
          ? {
              type: 'publish-room',
              lobbyId: publicRoomMeta.lobbyId,
              hostToken: hostTokenRef.current,
              title: publicRoomMeta.title,
              category: publicRoomMeta.category,
              access: roomVisibility === 'public-knock' ? 'knock' : 'open',
              ...(roomVisibility === 'public-open' ? { roomCode: activeRoomCodeRef.current } : {}),
              hostName: myNameRef.current || 'Host',
              memberCount,
              maxPeers: publicRoomMeta.maxPeers,
              activities: getCurrentActivities(),
            }
          : {
              type: 'room-heartbeat',
              lobbyId: publicRoomMeta.lobbyId,
              hostToken: hostTokenRef.current,
              hostName: myNameRef.current || 'Host',
              memberCount,
              activities: getCurrentActivities(),
            };
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // Ignore
      }
    };

    const connectHostLobby = () => {
      if (cancelled) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(CF_LOBBY_WS_URL);
      } catch {
        return;
      }
      lobbyWsRef.current = ws;

      ws.onopen = () => {
        if (cancelled || lobbyWsRef.current !== ws) {
          try {
            ws.close(1000);
          } catch {
            // Ignore
          }
          return;
        }
        heartbeatTick = 0;
        sendPublishOrHeartbeat(ws, 'publish-room');
        if (lobbyPingRef.current) clearInterval(lobbyPingRef.current);
        lobbyPingRef.current = setInterval(() => {
          heartbeatTick += 1;
          // Send full publish-room every 3rd tick (~60s) so even if a background tab
          // was throttled past the worker TTL, the listing automatically heals itself.
          sendPublishOrHeartbeat(ws, heartbeatTick % 3 === 0 ? 'publish-room' : 'room-heartbeat');
        }, 20_000);
      };

      ws.onmessage = (event) => {
        if (cancelled || lobbyWsRef.current !== ws || typeof event.data !== 'string') return;
        if (event.data === 'pong') return;
        let msg: Record<string, unknown>;
        try {
          const parsed = JSON.parse(event.data);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
          msg = parsed as Record<string, unknown>;
        } catch {
          return;
        }
        if (msg.type === 'room-missing' && msg.lobbyId === publicRoomMeta.lobbyId) {
          sendPublishOrHeartbeat(ws, 'publish-room');
          return;
        }
        if (
          msg.type === 'knock-request' &&
          msg.lobbyId === publicRoomMeta.lobbyId &&
          typeof msg.knockId === 'string' &&
          typeof msg.pubKeyJwk === 'object' &&
          msg.pubKeyJwk !== null
        ) {
          const req: KnockIncomingRequest = {
            knockId: msg.knockId,
            lobbyId: msg.lobbyId,
            requesterName: sanitizeDisplayName(msg.requesterName, 'Guest'),
            pubKeyJwk: msg.pubKeyJwk as JsonWebKey,
            ts: typeof msg.ts === 'number' ? msg.ts : Date.now(),
          };
          setIncomingKnocks((prev) => {
            if (prev.some((k) => k.knockId === req.knockId)) return prev;
            return [...prev.slice(-11), req];
          });
          addToast(`${req.requesterName} wants to join this room.`, 'info');
        } else if (msg.type === 'knock-cancelled' && typeof msg.knockId === 'string') {
          setIncomingKnocks((prev) => prev.filter((k) => k.knockId !== msg.knockId));
        }
      };

      ws.onclose = () => {
        if (lobbyPingRef.current) {
          clearInterval(lobbyPingRef.current);
          lobbyPingRef.current = null;
        }
        if (cancelled || lobbyWsRef.current !== ws) return;
        lobbyWsRef.current = null;
        lobbyReconnectRef.current = setTimeout(connectHostLobby, 3000);
      };

      ws.onerror = () => {
        // Handled by onclose
      };
    };

    const handleWakeOrFocus = () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      const ws = lobbyWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        sendPublishOrHeartbeat(ws, 'publish-room');
      } else if (!ws || ws.readyState === WebSocket.CLOSED) {
        if (lobbyReconnectRef.current) {
          clearTimeout(lobbyReconnectRef.current);
          lobbyReconnectRef.current = null;
        }
        connectHostLobby();
      }
    };

    connectHostLobby();
    document.addEventListener('visibilitychange', handleWakeOrFocus);
    window.addEventListener('focus', handleWakeOrFocus);
    window.addEventListener('online', handleWakeOrFocus);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleWakeOrFocus);
      window.removeEventListener('focus', handleWakeOrFocus);
      window.removeEventListener('online', handleWakeOrFocus);
      if (lobbyReconnectRef.current) {
        clearTimeout(lobbyReconnectRef.current);
        lobbyReconnectRef.current = null;
      }
      if (lobbyPingRef.current) {
        clearInterval(lobbyPingRef.current);
        lobbyPingRef.current = null;
      }
      if (lobbyWsRef.current) {
        const ws = lobbyWsRef.current;
        lobbyWsRef.current = null;
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
          ws.close(1000);
        } catch {
          // Ignore
        }
      }
    };
  }, [addToast, getCurrentActivities, hostId, joined, myId, publicRoomMeta, roomVisibility, signalingMode]);

  // Push immediate heartbeat updates to Lobby DO whenever peer count or room activities change
  useEffect(() => {
    const ws = lobbyWsRef.current;
    if (
      !ws ||
      ws.readyState !== WebSocket.OPEN ||
      !publicRoomMeta ||
      !hostTokenRef.current ||
      hostId !== myId
    ) {
      return;
    }
    try {
      ws.send(
        JSON.stringify({
          type: 'room-heartbeat',
          lobbyId: publicRoomMeta.lobbyId,
          hostToken: hostTokenRef.current,
          hostName: myNameRef.current || 'Host',
          memberCount: Math.max(1, peers.length + 1),
          activities: getCurrentActivities(),
        }),
      );
    } catch {
      // Ignore
    }
  }, [callState, getCurrentActivities, hostId, locSharing, meetupPin, myId, peers.length, publicRoomMeta, tttGame, tttLiveGames]);

  const approveKnock = useCallback(
    async (knockId: string) => {
      const target = incomingKnocks.find((k) => k.knockId === knockId);
      if (!target || !publicRoomMetaRef.current || !hostTokenRef.current) return;
      setIncomingKnocks((prev) => prev.filter((k) => k.knockId !== knockId));
      try {
        const encryptedInvite = await encryptKnockInvite(target.pubKeyJwk, {
          roomCode: activeRoomCodeRef.current,
          passphrase: roomPassphraseRef.current,
        });
        if (lobbyWsRef.current?.readyState === WebSocket.OPEN) {
          lobbyWsRef.current.send(
            JSON.stringify({
              type: 'knock-decision',
              lobbyId: publicRoomMetaRef.current.lobbyId,
              knockId,
              hostToken: hostTokenRef.current,
              approved: true,
              encryptedInvite,
            }),
          );
          addToast(`Admitted ${target.requesterName} to the room.`, 'success');
        }
      } catch {
        addToast(`Failed to send invite to ${target.requesterName}.`, 'error');
      }
    },
    [addToast, incomingKnocks],
  );

  const declineKnock = useCallback(
    (knockId: string, reason = 'Declined by host') => {
      const target = incomingKnocks.find((k) => k.knockId === knockId);
      setIncomingKnocks((prev) => prev.filter((k) => k.knockId !== knockId));
      if (
        target &&
        publicRoomMetaRef.current &&
        hostTokenRef.current &&
        lobbyWsRef.current?.readyState === WebSocket.OPEN
      ) {
        lobbyWsRef.current.send(
          JSON.stringify({
            type: 'knock-decision',
            lobbyId: publicRoomMetaRef.current.lobbyId,
            knockId,
            hostToken: hostTokenRef.current,
            approved: false,
            reason,
          }),
        );
      }
    },
    [incomingKnocks],
  );

  const kickPeer = useCallback(
    (peerId: string) => {
      if (signalingModeRef.current !== 'cf' || hostIdRef.current !== myIdRef.current) {
        addToast('Only the room host can remove participants.', 'error');
        return;
      }
      const peer = peersRef.current.get(peerId);
      const name = peer?.name || peerNamesRef.current.get(peerId) || 'Participant';
      if (cfWsRef.current?.readyState === WebSocket.OPEN) {
        try {
          cfWsRef.current.send(JSON.stringify({ type: 'kick', targetId: peerId }));
        } catch {
          // Ignore
        }
      }
      removePeer(peerId);
      addToast(`Removed ${name} from the room.`, 'info');
    },
    [addToast, removePeer],
  );

  const transferHost = useCallback(
    (peerId: string) => {
      if (signalingModeRef.current !== 'cf' || hostIdRef.current !== myIdRef.current) return;
      const targetPeer = peersRef.current.get(peerId);
      if (!targetPeer) return;
      if (cfWsRef.current?.readyState === WebSocket.OPEN) {
        try {
          cfWsRef.current.send(JSON.stringify({ type: 'transfer-host', targetId: peerId }));
        } catch {
          // Ignore
        }
      }
      sendToPeer(targetPeer, {
        type: 'host-transfer',
        newHostId: peerId,
        ...(hostTokenRef.current ? { hostToken: hostTokenRef.current } : {}),
      });
      hostIdRef.current = peerId;
      setHostId(peerId);
      addToast(`Transferred host role to ${targetPeer.name}.`, 'info');
    },
    [addToast, sendToPeer],
  );

  const toggleBlockPeer = useCallback(
    (peerId: string) => {
      const name = peersRef.current.get(peerId)?.name || peerNamesRef.current.get(peerId) || 'Peer';
      if (blockedPeerIdsRef.current.has(peerId)) {
        blockedPeerIdsRef.current.delete(peerId);
        setBlockedPeerIds(Array.from(blockedPeerIdsRef.current));
        addToast(`Unblocked ${name}.`, 'info');
      } else {
        blockedPeerIdsRef.current.add(peerId);
        setBlockedPeerIds(Array.from(blockedPeerIdsRef.current));
        setIncomingHistoryRequests((prev) => prev.filter((r) => r.requesterId !== peerId));
        if (incomingCallRef.current?.peerId === peerId) {
          setIncomingCall(null);
        }
        addToast(`Blocked ${name}. Their messages and calls will be ignored.`, 'info');
      }
    },
    [addToast],
  );

  const requestRoomHistory = useCallback(() => {
    const openPeers = Array.from(peersRef.current.values()).filter(
      (p) => p.dc && p.dc.readyState === 'open' && !blockedPeerIdsRef.current.has(p.id),
    );
    if (openPeers.length === 0) {
      addToast('Wait for at least one peer connection before requesting history.', 'info');
      return;
    }
    if (historyRequestTimerRef.current) {
      clearTimeout(historyRequestTimerRef.current);
      historyRequestTimerRef.current = null;
    }
    const requestId = makeId('hist');
    activeHistoryRequestIdRef.current = requestId;
    setHistoryRequested(true);
    openPeers.forEach((p) => {
      sendToPeer(p, {
        type: 'history-request',
        requestId,
        requesterId: myIdRef.current,
        requesterName: myNameRef.current || 'Guest',
      });
    });
    historyRequestTimerRef.current = setTimeout(() => {
      historyRequestTimerRef.current = null;
      if (activeHistoryRequestIdRef.current === requestId) {
        activeHistoryRequestIdRef.current = null;
        setHistoryRequested(false);
        addToast('No one responded to the history request yet. You can try again.', 'info');
      }
    }, 20_000);
    addToast('Asked the room to share recent chat history.', 'info');
  }, [addToast, sendToPeer]);

  const dismissHistoryRequest = useCallback((requestId: string) => {
    setIncomingHistoryRequests((prev) => prev.filter((r) => r.requestId !== requestId));
  }, []);

  const sendRoomHistoryToPeer = useCallback(
    (requestId: string, requesterId: string, requesterName: string, isAuto = false) => {
      // Notify all room peers immediately so duplicate consent prompts clear
      peersRef.current.forEach((p) => {
        if (p.dc && p.dc.readyState === 'open') {
          sendToPeer(p, {
            type: 'history-grant',
            requestId,
            granterId: myIdRef.current,
            granterName: myNameRef.current || 'Peer',
          });
        }
      });

      const targetPeer = peersRef.current.get(requesterId);
      if (!targetPeer || !targetPeer.dc || targetPeer.dc.readyState !== 'open') {
        if (!isAuto) {
          addToast(`${requesterName} disconnected before history could be sent.`, 'info');
        }
        return;
      }

      // Strictly export ONLY scope: 'room' messages (never private DMs) and exclude heavy file blobs
      const roomOnly = (messagesRef.current.room || []).slice(-MAX_HISTORY_SYNC_MESSAGES);
      const serialized = roomOnly
        .map((m) => {
          const fallbackAttachmentText = m.file
            ? m.file.name.startsWith('voice_note')
              ? '[Shared voice note]'
              : `[Shared file: ${m.file.name}]`
            : '';
          const text = (m.text || fallbackAttachmentText).trim();
          if (!text) return null;
          return {
            id: m.id,
            from: m.from,
            name: m.name,
            text: text.slice(0, MAX_TEXT_CHARS),
            ts: m.ts,
            ...(m.replyToId ? { replyToId: m.replyToId } : {}),
            ...(m.replyToSender ? { replyToSender: m.replyToSender } : {}),
            ...(m.replyToPreview ? { replyToPreview: m.replyToPreview } : {}),
            ...(m.reactions && Object.keys(m.reactions).length > 0
              ? { reactions: m.reactions }
              : {}),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const chunkSize = 25;
      const totalChunks = Math.max(1, Math.ceil(serialized.length / chunkSize));
      for (let i = 0; i < totalChunks; i += 1) {
        const chunkItems = serialized.slice(i * chunkSize, (i + 1) * chunkSize);
        sendToPeer(targetPeer, {
          type: 'history-sync',
          requestId,
          chunkIndex: i,
          totalChunks,
          senderName: myNameRef.current || 'Peer',
          items: chunkItems,
          ...(i === 0 ? { clipboardSnippets: clipboardSnippetsRef.current.slice(0, 15) } : {}),
        });
      }
      addToast(
        isAuto
          ? `Auto-shared recent room history with ${requesterName}.`
          : `Shared recent room history with ${requesterName}.`,
        'success',
      );
    },
    [addToast, sendToPeer],
  );
  sendRoomHistoryToPeerRef.current = sendRoomHistoryToPeer;

  const approveHistoryRequest = useCallback(
    (requestId: string) => {
      const pending = incomingHistoryRequestsRef.current.find((r) => r.requestId === requestId);
      if (!pending) return;
      setIncomingHistoryRequests((prev) => prev.filter((r) => r.requestId !== requestId));
      sendRoomHistoryToPeer(requestId, pending.requesterId, pending.requesterName, false);
    },
    [sendRoomHistoryToPeer],
  );

  const wipeLocalSession = useCallback(async () => {
    await leaveRoomRef.current();
    wipeLocalSessionData();
    const defaults = getDefaultSettings();
    setSettingsState(defaults);
    setLocConsented(false);
    blockedPeerIdsRef.current.clear();
    setBlockedPeerIds([]);
    addToast('Local session, saved name, settings, and blocked list wiped.', 'success');
  }, [addToast]);

  return {
    // Identity & room
    joined,
    myId,
    myName,
    signalingMode,
    roomPassphrase,
    cfState,
    turnStatus,
    customRoom,
    activeRoomCode,
    roomVisibility,
    publicRoomMeta,
    hostId,
    isHost: signalingMode === 'cf' && Boolean(hostId) && hostId === myId,
    incomingKnocks,
    blockedPeerIds,
    incomingHistoryRequests,
    historyRequested,
    historyReceivedFrom,
    joinRoom,
    leaveRoom,
    wipeLocalSession,
    approveKnock,
    declineKnock,
    kickPeer,
    transferHost,
    toggleBlockPeer,
    requestRoomHistory,
    approveHistoryRequest,
    dismissHistoryRequest,
    createManualOffer,
    cancelManualOffer,
    completeManualOffer,
    acceptManualOffer,
    removePeer,

    // Settings
    settings,
    updateSettings,

    // Navigation
    activeView,
    lastChat,
    openView,
    markThreadRead,
    setCallDrawerThread,

    // Peers & brokers
    peers,
    brokers,
    getPeerName,

    // Messaging & Clipboard
    messages,
    dmIds,
    unread,
    typingByThread,
    transfers,
    incomingOffers,
    clipboardSnippets,
    sendText,
    reactToMessage,
    shareClipboardSnippet,
    sendTyping,
    sendFile,
    acceptFileOffer,
    declineFileOffer,
    cancelTransfer,
    pauseTransfer,
    resumeTransfer,
    reselectResumeFile,
    releaseFileAttachment,
    registerUrl,

    // Location & Meetup Pin
    locConsented,
    locSharing,
    myLoc,
    peerLocs,
    locError,
    meetupPin,
    setSharedMeetupPin,
    clearSharedMeetupPin,
    startLocationSharing,
    stopLocationSharing,
    confirmLocationConsent,
    resetLocationConsent,

    // Call & Media
    callState,
    incomingCall,
    localStream,
    remoteStreams,
    streamVersion,
    previewStream,
    startPreview,
    stopPreview,
    micEnabled,
    camEnabled,
    isScreenSharing,
    facingMode,
    startCall,
    acceptIncomingCall,
    declineIncomingCall,
    endCall,
    toggleMic,
    toggleCam,
    flipCamera,
    toggleScreenShare,
    setVideoQuality,
    getCallQualityStats,

    // Tic-Tac-Toe
    tttGame,
    tttIncoming,
    tttOutgoing,
    tttLiveGames,
    sendTttInvite,
    acceptTttInvite,
    declineTttInvite,
    cancelTttInvite,
    sendTttMove,
    requestTttRematch,
    leaveTttGame,

    // Toasts
    toasts,
    addToast,
    dismissToast,
  };
}
