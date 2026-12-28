export type VideoQuality = 'auto' | '240' | '480' | '720';
export type SignalingMode = 'cf' | 'manual' | 'mqtt-enc' | 'mqtt';
export type AspectRatio = '16:10' | '16:9' | '4:3' | '1:1';
export type TilePreset = 'Auto' | 'Fit' | 'Compact' | 'Balanced' | 'Large' | 'Full Width';
export type MapLayerKey = 'sat' | 'hybrid' | 'street' | 'osm' | 'topo';
export type ActiveView = 'room' | 'map' | 'call' | 'game' | (string & {});

export type ChatWallpaper = 'none' | 'grid' | 'dots' | 'waves' | 'geo' | 'topo';
export type MaterialPalette = 'indigo' | 'teal' | 'sage' | 'coral' | 'plum' | 'custom';

export interface Settings {
  dark: boolean;
  palette?: MaterialPalette;
  customColor?: string;
  name: string;
  pv: boolean; // preview voice note before sending
  pa: boolean; // preview attachments before sending
  w: number; // custom tile width px
  ar: AspectRatio;
  contain: boolean;
  q: VideoQuality;
  spot: boolean;
  autoGrid?: boolean;
  pip?: boolean; // show floating mini video while browsing other tabs
  locInterval: number; // seconds
  signalingMode?: SignalingMode;
  audioSinkId?: string; // preferred audiooutput deviceId
  historyShareMode?: 'ask' | 'auto' | 'off';
  chatWallpaper?: ChatWallpaper;
}

export interface SignalingOptionDef {
  id: SignalingMode;
  rank: number;
  ratingLabel: string;
  ratingTone: 'best' | 'good' | 'fair' | 'low';
  title: string;
  subtitle: string;
  summary: string;
  worksIn: string;
  mayFailIn: string;
  limitSummary: string;
  requiresCrypto: boolean;
  usesRoom: boolean;
}

export interface CfConnectionState {
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  error: string | null;
}

export type TurnStatus = 'idle' | 'loading' | 'active' | 'unavailable';

export interface BrokerDef {
  name: string;
  url: string;
  host: string;
}

export interface BrokerStatus {
  name: string;
  host: string;
  connected: boolean;
  peerCount: number;
}

export interface PeerIceDiagnostic {
  localHost: number;
  localSrflx: number;
  localRelay: number;
  remoteHost: number;
  remoteSrflx: number;
  remoteRelay: number;
  gatheringState: RTCIceGatheringState;
}

export interface PeerInfo {
  id: string;
  name: string;
  connected: boolean;
  rtt: number | null;
  via: string[];
  seen: number;
  connectionState: RTCIceConnectionState;
  micMuted?: boolean;
  camOff?: boolean;
  localFingerprint?: string;
  remoteFingerprint?: string;
  iceDiag?: PeerIceDiagnostic;
}

export type ReceiveStorageMode = 'direct' | 'opfs' | 'memory';

export interface FileAttachment {
  name: string;
  mime: string;
  size: number;
  url: string;
  text?: string;
  inline?: boolean;
  storageMode?: ReceiveStorageMode;
  savedDirect?: boolean;
  opfsName?: string;
  cleared?: boolean;
  note?: string;
}

export interface ReplyTarget {
  id: string;
  sender: string;
  preview: string;
}

export interface ChatMessage {
  id: string;
  from: string;
  name: string;
  text?: string;
  file?: FileAttachment;
  ts: number;
  replyToId?: string;
  replyToSender?: string;
  replyToPreview?: string;
  reactions?: Record<string, string[]>;
  historySharedBy?: string;
}

export type RoomVisibility = 'private' | 'public-open' | 'public-knock';
export type RoomAccess = 'open' | 'knock';
export type RoomCategory = 'chat' | 'study' | 'music' | 'gaming' | 'coding';
export type RoomActivityTag = 'chat' | 'voice' | 'call' | 'map' | 'game';

export interface PublicRoomConfig {
  visibility: RoomVisibility;
  title: string;
  category: RoomCategory;
  maxPeers: number;
  lobbyId?: string;
}

export interface PublicRoomListing {
  lobbyId: string;
  title: string;
  category: RoomCategory;
  access: RoomAccess;
  roomCode?: string;
  hostName: string;
  memberCount: number;
  maxPeers: number;
  activities: RoomActivityTag[];
  createdAt: number;
}

export interface KnockIncomingRequest {
  knockId: string;
  lobbyId: string;
  requesterName: string;
  pubKeyJwk: JsonWebKey;
  ts: number;
}

export interface KnockWaitingState {
  lobbyId: string;
  knockId: string;
  roomTitle: string;
  hostName: string;
  status: 'waiting' | 'declined' | 'error';
  message?: string;
}

export interface HistoryRequestPending {
  requestId: string;
  requesterId: string;
  requesterName: string;
  ts: number;
}

export interface ClipboardSnippet {
  id: string;
  text: string;
  senderId: string;
  senderName: string;
  ts: number;
}

export interface MeetupPin {
  lat: number;
  lng: number;
  label: string;
  senderName: string;
  ts: number;
}

export interface CallQualityStats {
  txKbps: number;
  rxKbps: number;
  rttMs: number | null;
  lossPct: number | null;
  resolution: string;
  route: string;
  peerCount: number;
}

export interface PeerLocation {
  id: string;
  name: string;
  lat: number;
  lng: number;
  acc: number | null;
  ts: number;
}

export interface CallState {
  video: boolean;
  activeIds: string[];
  pendingIds: string[];
  startedAt: number;
}

export interface IncomingCall {
  peerId: string;
  peerName: string;
  video: boolean;
}

export type TransferPauseReason = 'user' | 'peer' | 'disconnected' | 'reload';

export interface TransferProgress {
  id: string;
  thread: string;
  fileName: string;
  direction: 'sending' | 'receiving';
  progress: number; // 0..100
  senderName?: string;
  peerName?: string;
  status?: 'offer-out' | 'sending' | 'receiving' | 'paused' | 'finishing';
  size?: number;
  transferredBytes?: number;
  speedBps?: number;
  etaLabel?: string;
  waitingCount?: number;
  storageMode?: ReceiveStorageMode;
  compressed?: boolean;
  cancellable?: boolean;
  resumable?: boolean;
  pauseReason?: TransferPauseReason;
  needsFilePick?: boolean;
}

export interface IncomingFileOffer {
  key: string; // `${peerId}:${transferId}`
  transferId: string;
  peerId: string;
  senderName: string;
  thread: string;
  fileName: string;
  mimeType: string;
  size: number;
  gzip?: boolean;
  resumable?: boolean;
  headerHash?: string;
  ts: number;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export type TttMark = 'X' | 'O';
export type TttCell = TttMark | null;
export type TttVariant = 'classic' | 'infinity';
export type TttMode = 'p2p' | 'bot' | 'local';
export type TttDifficulty = 'easy' | 'medium' | 'hard';

export interface TttIncomingInvite {
  gameId: string;
  peerId: string;
  peerName: string;
  variant: TttVariant;
}

export interface TttOutgoingInvite {
  gameId: string;
  peerId: string;
  peerName: string;
  variant: TttVariant;
}

export interface TttP2PGame {
  gameId: string;
  peerId: string;
  peerName: string;
  variant: TttVariant;
  round: number;
  seq: number;
  myMark: TttMark;
  board: TttCell[];
  queues: { X: number[]; O: number[] };
  turn: TttMark;
  winner: TttMark | 'draw' | null;
  winLine: number[] | null;
  scores: { me: number; peer: number; draws: number };
  rematchMe: boolean;
  rematchPeer: boolean;
}

export interface TttLiveGame {
  gameId: string;
  playerXId: string;
  playerXName: string;
  playerOId: string;
  playerOName: string;
  variant: TttVariant;
  round: number;
  seq: number;
  board: TttCell[];
  queues: { X: number[]; O: number[] };
  turn: TttMark;
  winner: TttMark | 'draw' | null;
  winLine: number[] | null;
  scores: { X: number; O: number; draws: number };
  updatedAt: number;
}

export const SETTINGS_KEY = 'p2pmesh2';
export const CONSENT_KEY = 'p2pmesh_loc_consent_v1';
export const DEFAULT_ROOM = 'p2p-mesh-demo-room-94821';
export const CHUNK_SIZE = 16384; // Legacy Base64 JSON chunk size (for older cached peers)
export const MAX_FILE_BYTES = 16 * 1024 * 1024; // Legacy Base64 cap for older cached peers
export const INLINE_FILE_MAX_BYTES = 10 * 1024 * 1024; // Files <= 10 MB stream inline; larger prompt Accept/Decline
export const MAX_TEXT_CHARS = 20_000;
export const LOC_INTERVAL_MS = 15000;

export const CF_SIGNAL_HOST = 'p2p-signal.anupampanigrahisupernova.workers.dev';
export const CF_SIGNAL_WS_URL = `wss://${CF_SIGNAL_HOST}`;
export const CF_LOBBY_WS_URL = `wss://${CF_SIGNAL_HOST}/lobby`;
export const CF_LOBBY_HTTP_URL = `https://${CF_SIGNAL_HOST}/rooms`;
export const CF_TURN_URL = `https://${CF_SIGNAL_HOST}/turn`;
export const CF_TURN_ENABLED = false;
export const CF_SERVER_LABEL = 'Encrypted Cloud Signaling Server';

export const CHAT_WALLPAPERS: ReadonlyArray<{ id: ChatWallpaper; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'grid', label: 'Grid' },
  { id: 'dots', label: 'Dots' },
  { id: 'waves', label: 'Waves' },
  { id: 'geo', label: 'Geometric' },
  { id: 'topo', label: 'Contours' },
];

export const MATERIAL_PALETTES: ReadonlyArray<{
  id: Exclude<MaterialPalette, 'custom'>;
  label: string;
  swatch: string;
  tonal: string;
}> = [
  { id: 'indigo', label: 'Cobalt Indigo', swatch: '#3949AB', tonal: '#DCE1FF' },
  { id: 'teal', label: 'Ocean Teal', swatch: '#006A71', tonal: '#B9F0F4' },
  { id: 'sage', label: 'Forest Sage', swatch: '#2D6A4F', tonal: '#C6F1D8' },
  { id: 'coral', label: 'Terracotta Coral', swatch: '#C2412D', tonal: '#FFDAD2' },
  { id: 'plum', label: 'Royal Plum', swatch: '#6E3CBC', tonal: '#ECDCFF' },
];

export const ROOM_CATEGORIES: ReadonlyArray<{ id: RoomCategory; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'study', label: 'Study' },
  { id: 'music', label: 'Music' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'coding', label: 'Coding' },
];

export const MAX_HISTORY_SYNC_MESSAGES = 500;

export const CF_LIMITS = {
  requestsPerDay: '100,000 requests / day',
  durationPerDay: '13,000 GB-s / day',
  resetTime: 'Resets daily at 00:00 UTC',
  maxPeersPerRoom: 16,
  rateLimit: '60 messages / 10s per peer',
  maxMessageKb: 32,
};

export const SIGNALING_MODES: SignalingMode[] = ['cf', 'manual', 'mqtt-enc', 'mqtt'];

export const SIGNALING_OPTIONS: ReadonlyArray<SignalingOptionDef> = [
  {
    id: 'cf',
    rank: 1,
    ratingLabel: 'Best',
    ratingTone: 'best',
    title: 'Encrypted Cloud Signaling Server',
    subtitle: 'Cloudflare WebSocket · Zero storage',
    summary: 'Private WebSocket relay. Room, name, and passphrase stay encrypted.',
    worksIn: 'Everyday Wi-Fi & mobile (HTTPS). Media stays direct P2P.',
    mayFailIn: 'Offline, full room, or daily quota reached.',
    limitSummary: '100k req/day · 13k GB-s/day (00:00 UTC) · max 16/room',
    requiresCrypto: true,
    usesRoom: true,
  },
  {
    id: 'manual',
    rank: 2,
    ratingLabel: 'High privacy',
    ratingTone: 'good',
    title: 'Manual Copy-Paste / QR',
    subtitle: 'No server',
    summary: 'Pair via link, code, or QR — no server contacted.',
    worksIn: 'Same Wi-Fi (even offline) or any chat app; HTTP & HTTPS.',
    mayFailIn: 'Must pair each peer manually; no reusable room link.',
    limitSummary: 'No daily limit',
    requiresCrypto: false,
    usesRoom: false,
  },
  {
    id: 'mqtt-enc',
    rank: 3,
    ratingLabel: 'Good',
    ratingTone: 'fair',
    title: 'Public Brokers (Encrypted)',
    subtitle: 'EMQX · HiveMQ · Mosquitto',
    summary: 'Shared MQTT backup with encrypted handshakes.',
    worksIn: 'Backup when Cloudflare is down or full (HTTPS).',
    mayFailIn: 'Broker drops, throttling, or blocked MQTT ports.',
    limitSummary: 'No personal quota · fair-use',
    requiresCrypto: true,
    usesRoom: true,
  },
  {
    id: 'mqtt',
    rank: 4,
    ratingLabel: 'Least preferred',
    ratingTone: 'low',
    title: 'Default Public Brokers',
    subtitle: 'Unencrypted · Legacy',
    summary: 'Open MQTT for older copies of this file. Not private.',
    worksIn: 'Older copies or HTTP-only; avoid for private rooms or live map.',
    mayFailIn: 'Broker drops or blocked ports; room & names are public.',
    limitSummary: 'No personal quota · fair-use',
    requiresCrypto: false,
    usesRoom: true,
  },
];

export const LOCATION_INTERVALS: ReadonlyArray<{
  seconds: number;
  shortLabel: string;
  label: string;
}> = [
  { seconds: 10, shortLabel: '10s', label: '10 seconds' },
  { seconds: 15, shortLabel: '15s', label: '15 seconds' },
  { seconds: 30, shortLabel: '30s', label: '30 seconds' },
  { seconds: 60, shortLabel: '1 min', label: '1 minute' },
  { seconds: 90, shortLabel: '1m 30s', label: '1 min 30s' },
  { seconds: 120, shortLabel: '2 min', label: '2 minutes' },
  { seconds: 300, shortLabel: '5 min', label: '5 minutes' },
  { seconds: 600, shortLabel: '10 min', label: '10 minutes' },
];

export const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
  iceCandidatePoolSize: 4,
};

export const BROKERS: BrokerDef[] = [
  { name: 'EMQX', url: 'wss://broker.emqx.io:8084/mqtt', host: 'broker.emqx.io' },
  { name: 'HiveMQ', url: 'wss://broker.hivemq.com:8884/mqtt', host: 'broker.hivemq.com' },
  { name: 'Mosquitto', url: 'wss://test.mosquitto.org:8081', host: 'test.mosquitto.org' },
];

export const VIDEO_QUALITIES: VideoQuality[] = ['auto', '240', '480', '720'];

export interface QualitySpec {
  width: number;
  height: number;
  maxBitrate: number | null; // bps; null = browser-adaptive
  maxFramerate: number;
  label: string;
  bitrateLabel: string;
  detail: string;
}

export const RES_MAP: Record<VideoQuality, QualitySpec> = {
  auto: {
    width: 1280,
    height: 720,
    maxBitrate: null,
    maxFramerate: 30,
    label: 'Auto',
    bitrateLabel: 'Adaptive',
    detail: 'Adaptive · Up to 720p',
  },
  '240': {
    width: 320,
    height: 240,
    maxBitrate: 250_000,
    maxFramerate: 20,
    label: '240p',
    bitrateLabel: '250 kbps',
    detail: 'Low · 250 kbps · 20 fps',
  },
  '480': {
    width: 640,
    height: 480,
    maxBitrate: 500_000,
    maxFramerate: 24,
    label: '480p',
    bitrateLabel: '500 kbps',
    detail: 'Balanced · 500 kbps · 24 fps',
  },
  '720': {
    width: 1280,
    height: 720,
    maxBitrate: 1_200_000,
    maxFramerate: 30,
    label: '720p',
    bitrateLabel: '1.2 Mbps',
    detail: 'High · 1.2 Mbps · 30 fps',
  },
};

export const SIZE_PRESETS: Record<Exclude<TilePreset, 'Auto'>, { width: number; contain: boolean }> = {
  Fit: { width: 220, contain: true },
  Compact: { width: 180, contain: false },
  Balanced: { width: 280, contain: false },
  Large: { width: 380, contain: false },
  'Full Width': { width: 440, contain: false },
};

export const PLACEHOLDER_NAMES = [
  'e.g. Ranchhoddas Shamaldas Chanchad',
  'e.g. Pushpa Raj',
  'e.g. Bareilly Ki Barfi',
  'e.g. Baburao Ganpatrao Apte',
  'e.g. Kill Bill Pandey',
  'e.g. Lucknow Ki Lassi',
  'e.g. Pandit Gangadhar Vidyadhar Mayadhar Omkarnath Shastri',
];

export const EMOJIS = [
  '😀', '😂', '😍', '👍', '🙏', '🎉', '🔥', '😢', '😮', '❤️',
  '👏', '🤝', '✨', '🚀', '💯', '👌', '🤔', '😎', '🙌', '📍',
];

export const MAP_LAYER_LABELS: Record<MapLayerKey, string> = {
  sat: 'Satellite',
  hybrid: 'Hybrid',
  street: 'Street',
  osm: 'OpenStreetMap',
  topo: 'Topo',
};

export function getSignalingOption(mode: SignalingMode): SignalingOptionDef {
  return SIGNALING_OPTIONS.find((opt) => opt.id === mode) || SIGNALING_OPTIONS[0];
}

export function getDefaultSettings(): Settings {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  return {
    dark: Boolean(prefersDark),
    palette: 'indigo',
    customColor: '#B45309',
    name: '',
    pv: true,
    pa: true,
    w: 280,
    ar: '16:9',
    contain: false,
    q: 'auto',
    spot: false,
    autoGrid: true,
    pip: true,
    locInterval: 15,
    signalingMode: 'cf',
    audioSinkId: '',
    historyShareMode: 'ask',
    chatWallpaper: 'none',
  };
}
