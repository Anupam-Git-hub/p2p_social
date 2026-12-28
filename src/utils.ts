import {
  CHAT_WALLPAPERS,
  CONSENT_KEY,
  DEFAULT_ROOM,
  getDefaultSettings,
  LOCATION_INTERVALS,
  MATERIAL_PALETTES,
  SETTINGS_KEY,
  SIGNALING_MODES,
  VIDEO_QUALITIES,
  type ChatWallpaper,
  type MaterialPalette,
  type Settings,
  type SignalingMode,
  type VideoQuality,
} from './types';
import { DEFAULT_CUSTOM_COLOR, normalizeHexColor } from './theme';

export function isValidChatWallpaper(value: unknown): value is ChatWallpaper {
  return typeof value === 'string' && CHAT_WALLPAPERS.some((w) => w.id === value);
}

export function isValidMaterialPalette(value: unknown): value is MaterialPalette {
  return (
    value === 'custom' ||
    (typeof value === 'string' && MATERIAL_PALETTES.some((p) => p.id === value))
  );
}

export function isValidQuality(value: unknown): value is VideoQuality {
  return typeof value === 'string' && (VIDEO_QUALITIES as string[]).includes(value);
}

export function isValidSignalingMode(value: unknown): value is SignalingMode {
  return typeof value === 'string' && (SIGNALING_MODES as string[]).includes(value);
}

export function loadSettings(): Settings {
  const defaults = getDefaultSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const merged = { ...defaults, ...parsed };
    if (
      typeof merged.locInterval !== 'number' ||
      !LOCATION_INTERVALS.some((item) => item.seconds === merged.locInterval)
    ) {
      merged.locInterval = defaults.locInterval;
    }
    if (!isValidQuality(merged.q)) {
      merged.q = defaults.q;
    }
    if (!isValidSignalingMode(merged.signalingMode)) {
      merged.signalingMode = defaults.signalingMode;
    }
    if (!isValidChatWallpaper(merged.chatWallpaper)) {
      merged.chatWallpaper = defaults.chatWallpaper;
    }
    if (!isValidMaterialPalette(merged.palette)) {
      merged.palette = defaults.palette;
    }
    merged.customColor = normalizeHexColor(merged.customColor) || DEFAULT_CUSTOM_COLOR;
    return merged;
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function loadLocConsent(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveLocConsent(value: boolean): void {
  try {
    if (value) localStorage.setItem(CONSENT_KEY, '1');
    else localStorage.removeItem(CONSENT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function wipeLocalSessionData(): void {
  const keys = [
    SETTINGS_KEY,
    CONSENT_KEY,
    'p2pmesh_pip_pos_v1',
    'p2pmesh_ttt_mute',
    'p2p_resumable_transfers_v1',
  ];
  try {
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
  try {
    sessionStorage.clear();
  } catch {
    // Ignore storage errors
  }
}

export function evaluatePassphraseStrength(pass: string): {
  level: 'empty' | 'weak' | 'fair' | 'strong';
  message: string;
} {
  const clean = pass.trim();
  if (!clean) {
    return {
      level: 'empty',
      message: 'Add a passphrase (or generate one) to lock signaling keys for private rooms.',
    };
  }
  const hasLower = /[a-z]/.test(clean);
  const hasUpper = /[A-Z]/.test(clean);
  const hasDigit = /\d/.test(clean);
  const hasSymbol = /[^a-zA-Z0-9]/.test(clean);
  const variety = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  const uniqueChars = new Set(clean.toLowerCase()).size;
  const commonWeak = /^(password|pass|1234|qwerty|admin|secret|room|test|hello|abc)/i.test(clean);

  if (clean.length < 8 || uniqueChars < 4 || (commonWeak && clean.length < 14)) {
    return {
      level: 'weak',
      message: 'Weak passphrase — short or common phrases can be guessed offline.',
    };
  }
  if (clean.length >= 14 && variety >= 3) {
    return {
      level: 'strong',
      message: 'Strong passphrase.',
    };
  }
  if (clean.length >= 10 && variety >= 2) {
    return {
      level: 'fair',
      message: 'Fair passphrase — longer mixed phrases add extra protection.',
    };
  }
  return {
    level: 'weak',
    message: 'Weak passphrase — use at least 10+ characters with mixed letters or numbers.',
  };
}

export function sanitizeRoom(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48);
}

export function sanitizeDisplayName(input: unknown, fallback = 'Guest'): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
  return cleaned || fallback;
}

export function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomIndex(max: number): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % max;
  }
  return Math.floor(Math.random() * max);
}

const ROOM_ADJECTIVES = [
  'calm', 'amber', 'crisp', 'north', 'slate', 'clear', 'cedar', 'quiet', 'lunar', 'silver',
  'bright', 'coral', 'maple', 'river', 'frost', 'swift',
];
const ROOM_NOUNS = [
  'harbor', 'studio', 'mesa', 'bridge', 'cove', 'summit', 'field', 'orbit', 'meadow', 'ridge',
  'beacon', 'grove', 'delta', 'plaza', 'pine', 'haven',
];

export function generateRoomCode(): string {
  const adj = ROOM_ADJECTIVES[randomIndex(ROOM_ADJECTIVES.length)];
  const noun = ROOM_NOUNS[randomIndex(ROOM_NOUNS.length)];
  const suffix = randomHex(4);
  return `${adj}-${noun}-${suffix}`;
}

export function generatePassphrase(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chars: string[] = [];
  for (let i = 0; i < 16; i++) {
    chars.push(alphabet[randomIndex(alphabet.length)]);
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}

export interface InitialInviteParams {
  room: string;
  passphrase: string;
  mode: SignalingMode | null;
  manualOffer: string;
  manualAnswer: string;
}

export function getInitialInviteFromUrl(): InitialInviteParams {
  const empty: InitialInviteParams = {
    room: '',
    passphrase: '',
    mode: null,
    manualOffer: '',
    manualAnswer: '',
  };
  try {
    const hashRaw = window.location.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(hashRaw);
    const searchParams = new URLSearchParams(window.location.search);

    const manualOffer = (hashParams.get('offer') || '').trim().slice(0, 32000);
    const manualAnswer = (hashParams.get('answer') || '').trim().slice(0, 32000);
    if (manualOffer || manualAnswer) {
      return { ...empty, mode: 'manual', manualOffer, manualAnswer };
    }

    const rawMode = hashParams.get('m') || searchParams.get('m');
    const mode = isValidSignalingMode(rawMode) ? rawMode : null;

    const rawRoom = hashParams.get('room') || searchParams.get('room') || '';
    const room = rawRoom ? sanitizeRoom(rawRoom) : '';

    // Only read passphrases from the URL fragment (#), never query strings
    const passphrase = (hashParams.get('k') || '').trim().slice(0, 128);

    return {
      room,
      passphrase,
      mode: mode || (passphrase ? 'cf' : searchParams.get('room') && !hashParams.get('room') ? 'mqtt' : null),
      manualOffer: '',
      manualAnswer: '',
    };
  } catch {
    return empty;
  }
}

export function isHttpOrigin(): boolean {
  try {
    return (
      (window.location.protocol === 'https:' || window.location.protocol === 'http:') &&
      window.location.hostname !== 'appassets.androidplatform.net'
    );
  } catch {
    return false;
  }
}

export function buildInviteUrl(
  customRoom: string | null,
  mode: SignalingMode = 'cf',
  passphrase = '',
): string {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('m');
    url.searchParams.delete('k');
    url.hash = '';

    if (mode === 'mqtt') {
      // Keep query param for backward compatibility with older HTML copies
      if (customRoom && customRoom !== DEFAULT_ROOM) {
        url.searchParams.set('room', customRoom);
      }
      return url.toString();
    }

    const frag = new URLSearchParams();
    frag.set('m', mode);
    if (customRoom && customRoom !== DEFAULT_ROOM) {
      frag.set('room', customRoom);
    }
    if (passphrase.trim() && (mode === 'cf' || mode === 'mqtt-enc')) {
      frag.set('k', passphrase.trim());
    }
    url.hash = frag.toString();
    return url.toString();
  } catch {
    return window.location.href;
  }
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatIntervalLabel(seconds: number, mode: 'short' | 'long' = 'short'): string {
  const preset = LOCATION_INTERVALS.find((item) => item.seconds === seconds);
  if (preset) return mode === 'short' ? preset.shortLabel : preset.label;
  if (seconds < 60) return mode === 'short' ? `${seconds}s` : `${seconds} seconds`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (rem === 0) {
    return mode === 'short' ? `${mins} min` : mins === 1 ? '1 minute' : `${mins} minutes`;
  }
  return mode === 'short' ? `${mins}m ${rem}s` : `${mins} min ${rem}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 100 ? mb.toFixed(1) : mb.toFixed(0)} MB`;
  const gb = mb / 1024;
  if (gb < 1024) return `${gb.toFixed(2)} GB`;
  return `${(gb / 1024).toFixed(2)} TB`;
}

export function formatTime(ts: number, withSeconds = false): string {
  return new Date(ts).toLocaleTimeString(
    [],
    withSeconds
      ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
      : { hour: '2-digit', minute: '2-digit' },
  );
}

export function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"]/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return ch;
    }
  });
}

export function getInitials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_TONES = [
  'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/75 dark:text-indigo-100',
  'bg-teal-100 text-teal-800 dark:bg-teal-900/75 dark:text-teal-100',
  'bg-rose-100 text-rose-800 dark:bg-rose-900/75 dark:text-rose-100',
  'bg-amber-100 text-amber-900 dark:bg-amber-900/75 dark:text-amber-100',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/75 dark:text-emerald-100',
  'bg-violet-100 text-violet-800 dark:bg-violet-900/75 dark:text-violet-100',
];

export function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

export function gmapsPinUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
}

export function gmapsDirUrl(
  lat: number,
  lng: number,
  origin?: { lat: number; lng: number } | null,
): string {
  const dest = encodeURIComponent(`${lat},${lng}`);
  if (origin) {
    return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(`${origin.lat},${origin.lng}`)}&destination=${dest}`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
}

export function playJoinChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
    osc.onended = () => {
      ctx.close().catch(() => {});
    };
  } catch {
    // Autoplay policy may block before user gesture
  }
}

export function makeId(prefix = 'id'): string {
  return `${prefix}_${randomHex(5)}${Date.now().toString(36).slice(-4)}`;
}

export function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function buildReplyPreview(text?: string, fileName?: string): string {
  const raw = (text || '').replace(/\s+/g, ' ').trim() || (fileName ? `[File] ${fileName}` : '');
  if (raw.length <= 90) return raw;
  return `${raw.slice(0, 87).trimEnd()}...`;
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return R * c;
}

export function formatMapDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  if (km < 10) return `${km.toFixed(2)} km`;
  return `${km.toFixed(1)} km`;
}

const COMPASS_SECTORS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type CompassSector8 = (typeof COMPASS_SECTORS_8)[number];

export function compassBearing8(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): CompassSector8 {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLam = toRad(lng2 - lng1);
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const idx = Math.round(deg / 45) % 8;
  return COMPASS_SECTORS_8[idx];
}

export function sanitizeRoomTitle(input: unknown, fallback = 'Public Room'): string {
  if (typeof input !== 'string') return fallback;
  const cleaned = input
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return cleaned || fallback;
}


