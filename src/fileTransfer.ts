import { zip } from 'fflate';
import type { ReceiveStorageMode } from './types';

export const FRAME_HEADER_BYTES = 5; // 4B big-endian streamId + 1B flags (0x00 data, 0x01 EOF)
export const LEGACY_FRAME_HEADER_BYTES = 4; // 4B big-endian streamId (binV=1, empty payload = EOF)
export const FRAME_FLAG_DATA = 0x00;
export const FRAME_FLAG_EOF = 0x01;
export const MAX_ZIP_BUNDLE_BYTES = 250 * 1024 * 1024; // 250 MB safety cap for in-browser zip bundling
export const MAX_BIN_PAYLOAD_BYTES = 240 * 1024; // 240 KB (+ 5B header < 256 KB modern SCTP limit)
export const LEGACY_BIN_PAYLOAD_BYTES = 60 * 1024; // 60 KB safe cap for older binV=1 peers & step-down
export const MIN_BIN_PAYLOAD_BYTES = 4 * 1024;
export const DEFAULT_BIN_PAYLOAD_BYTES = 16 * 1024;

export const READ_BLOCK_BYTES = 2 * 1024 * 1024; // 2 MB sender read-ahead block (cuts Android storage IPC)
export const WRITE_BATCH_BYTES = 2 * 1024 * 1024; // 2 MB receiver write-coalescing batch

export const DC_HIGH_WATER_BYTES = 4 * 1024 * 1024; // 4 MB DataChannel send ceiling (4x below Chromium's 16 MB cap)
export const DC_LOW_WATER_BYTES = 1024 * 1024; // 1 MB resume threshold

// Receiver-disk sliding credit window (caps receiver RAM even when disk is slower than network)
export const LEGACY_FLOW_WINDOW_BYTES = 4 * 1024 * 1024; // 4 MB for older binV=1 peers
export const FLOW_WINDOW_BYTES_MOBILE = 8 * 1024 * 1024; // 8 MB on mobile
export const FLOW_WINDOW_BYTES_DESKTOP = 12 * 1024 * 1024; // 12 MB on desktop
export const FLOW_WINDOW_BYTES = LEGACY_FLOW_WINDOW_BYTES;
export const FLOW_ACK_INTERVAL_BYTES = 2 * 1024 * 1024; // Up to 2 MB (1 MB on 4 MB window)
export const MAX_QUEUED_WRITE_BYTES = 32 * 1024 * 1024; // 32 MB hard abuse guard

export const GZIP_MIN_BYTES = 64 * 1024; // Skip gzip overhead on tiny files

export const MAX_MEMORY_FILE_BYTES_MOBILE = 200 * 1024 * 1024;
export const MAX_MEMORY_FILE_BYTES_DESKTOP = 512 * 1024 * 1024;

export const MAX_PENDING_OFFERS = 30;
export const MAX_OFFERS_PER_PEER = 10;
export const MAX_CONCURRENT_BIN_RECEIVES = 12;
export const MAX_BIN_RECEIVES_PER_PEER = 6;

export const OPFS_TMP_DIR = 'p2p-room-tmp';

export const RESUMABLE_LEDGER_KEY = 'p2p_resumable_transfers_v1';
export const RESUMABLE_TTL_MS = 24 * 60 * 60 * 1000;

export interface ResumableTransferMeta {
  id: string; // `${role}:${transferId}`
  role: 'recv' | 'send';
  transferId: string;
  roomHash: string;
  peerId: string;
  peerName: string;
  thread: string;
  fileName: string;
  mimeType: string;
  size: number;
  headerHash: string;
  opfsName?: string;
  savedBytes: number;
  updatedAt: number;
}

export interface SaveFilePickerWritable {
  write(data: BufferSource): Promise<void>;
  seek?: (position: number) => Promise<void>;
  truncate?: (size: number) => Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}

export interface SaveFilePickerHandle {
  name?: string;
  createWritable(options?: { keepExistingData?: boolean }): Promise<SaveFilePickerWritable>;
}

interface WindowWithSavePicker extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    excludeAcceptAllOption?: boolean;
  }) => Promise<SaveFilePickerHandle>;
}

export type DirectPickerResult =
  | { status: 'picked'; handle: SaveFilePickerHandle }
  | { status: 'cancelled' }
  | { status: 'unsupported' };

export interface ReceiveSink {
  readonly mode: ReceiveStorageMode;
  readonly opfsName?: string;
  write(chunk: Uint8Array): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<{ blob?: Blob; opfsName?: string }>;
  abort(): Promise<void>;
  release?(): Promise<void>; // Detaches handles without deleting partial OPFS temp file
}

export async function computeFileHeaderHash(file: Blob): Promise<string> {
  const sliceLen = Math.min(file.size, 65_536);
  const headBuf = sliceLen > 0 ? await file.slice(0, sliceLen).arrayBuffer() : new ArrayBuffer(0);
  const combined = new Uint8Array(8 + headBuf.byteLength);
  const view = new DataView(combined.buffer);
  const hi = Math.floor(file.size / 0x100000000);
  const lo = file.size >>> 0;
  view.setUint32(0, hi, false);
  view.setUint32(4, lo, false);
  if (headBuf.byteLength > 0) {
    combined.set(new Uint8Array(headBuf), 8);
  }
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', combined);
      return Array.from(new Uint8Array(digest).subarray(0, 8), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
    } catch {
      // Fallback below
    }
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < combined.length; i++) {
    h1 ^= combined[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= combined[i] ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function loadResumableLedger(now = Date.now()): ResumableTransferMeta[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RESUMABLE_LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: ResumableTransferMeta[] = [];
    let pruned = false;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') {
        pruned = true;
        continue;
      }
      const r = item as Partial<ResumableTransferMeta>;
      if (
        (r.role !== 'recv' && r.role !== 'send') ||
        typeof r.transferId !== 'string' ||
        !r.transferId ||
        typeof r.fileName !== 'string' ||
        typeof r.size !== 'number' ||
        !Number.isFinite(r.size) ||
        typeof r.headerHash !== 'string' ||
        typeof r.savedBytes !== 'number' ||
        !Number.isFinite(r.savedBytes) ||
        typeof r.updatedAt !== 'number' ||
        now - r.updatedAt > RESUMABLE_TTL_MS
      ) {
        pruned = true;
        continue;
      }
      valid.push({
        id: `${r.role}:${r.transferId}`,
        role: r.role,
        transferId: r.transferId,
        roomHash: typeof r.roomHash === 'string' ? r.roomHash : '',
        peerId: typeof r.peerId === 'string' ? r.peerId : '',
        peerName: typeof r.peerName === 'string' ? r.peerName : 'Peer',
        thread: typeof r.thread === 'string' ? r.thread : 'room',
        fileName: sanitizeTransferFileName(r.fileName),
        mimeType: typeof r.mimeType === 'string' ? r.mimeType : 'application/octet-stream',
        size: r.size,
        headerHash: r.headerHash,
        opfsName: typeof r.opfsName === 'string' ? r.opfsName : undefined,
        savedBytes: Math.max(0, Math.min(r.size, Math.floor(r.savedBytes))),
        updatedAt: r.updatedAt,
      });
    }
    if (pruned) saveResumableLedger(valid);
    return valid;
  } catch {
    return [];
  }
}

export function saveResumableLedger(entries: ResumableTransferMeta[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (entries.length === 0) {
      localStorage.removeItem(RESUMABLE_LEDGER_KEY);
    } else {
      localStorage.setItem(RESUMABLE_LEDGER_KEY, JSON.stringify(entries.slice(0, 24)));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertResumableLedgerEntry(entry: ResumableTransferMeta): void {
  const list = loadResumableLedger();
  const next = list.filter((x) => x.id !== entry.id);
  next.unshift(entry);
  saveResumableLedger(next);
}

export function removeResumableLedgerEntry(role: 'recv' | 'send', transferId: string): void {
  const id = `${role}:${transferId}`;
  const list = loadResumableLedger();
  const next = list.filter((x) => x.id !== id);
  if (next.length !== list.length) {
    saveResumableLedger(next);
  }
}

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function sanitizeTransferFileName(raw: unknown): string {
  if (typeof raw !== 'string') return 'file';
  let cleaned = raw
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(0, 180)
    .replace(/[. ]+$/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'file';
  if (WINDOWS_RESERVED_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned;
}

export function computePayloadChunkSize(
  sctpMaxMessageSize?: number | null,
  maxCap = MAX_BIN_PAYLOAD_BYTES,
): number {
  if (sctpMaxMessageSize === Infinity) {
    return Math.min(maxCap, LEGACY_BIN_PAYLOAD_BYTES);
  }
  if (
    typeof sctpMaxMessageSize !== 'number' ||
    !Number.isFinite(sctpMaxMessageSize) ||
    sctpMaxMessageSize <= 0
  ) {
    return DEFAULT_BIN_PAYLOAD_BYTES;
  }
  const usable = Math.floor(sctpMaxMessageSize) - FRAME_HEADER_BYTES;
  if (usable < MIN_BIN_PAYLOAD_BYTES) return MIN_BIN_PAYLOAD_BYTES;
  return Math.min(maxCap, usable);
}

export function partialCacheKey(peerId: string, fileName: string, totalBytes: number): string {
  return `${peerId}:${sanitizeTransferFileName(fileName)}:${Math.max(0, Math.floor(totalBytes))}`;
}

export function encodeBinaryFrame(
  streamId: number,
  payload?: Uint8Array,
  isEof = false,
  binVersion = 2,
): Uint8Array<ArrayBuffer> {
  const payloadLen = isEof ? 0 : payload ? payload.byteLength : 0;
  if (binVersion < 2) {
    const frame = new Uint8Array(new ArrayBuffer(LEGACY_FRAME_HEADER_BYTES + payloadLen));
    const view = new DataView(frame.buffer, frame.byteOffset, LEGACY_FRAME_HEADER_BYTES);
    view.setUint32(0, streamId >>> 0, false);
    if (!isEof && payload && payloadLen > 0) {
      frame.set(payload, LEGACY_FRAME_HEADER_BYTES);
    }
    return frame;
  }
  const flags = isEof || payloadLen === 0 ? FRAME_FLAG_EOF : FRAME_FLAG_DATA;
  const frame = new Uint8Array(new ArrayBuffer(FRAME_HEADER_BYTES + payloadLen));
  const view = new DataView(frame.buffer, frame.byteOffset, FRAME_HEADER_BYTES);
  view.setUint32(0, streamId >>> 0, false);
  view.setUint8(4, flags);
  if (!isEof && payload && payloadLen > 0) {
    frame.set(payload, FRAME_HEADER_BYTES);
  }
  return frame;
}

export function decodeBinaryFrame(
  data: ArrayBuffer,
  binVersion = 2,
): { streamId: number; flags: number; isEof: boolean; payload: Uint8Array } | null {
  if (data.byteLength < LEGACY_FRAME_HEADER_BYTES) return null;
  if (binVersion < 2) {
    const view4 = new DataView(data, 0, LEGACY_FRAME_HEADER_BYTES);
    const streamId = view4.getUint32(0, false);
    const payload = new Uint8Array(data, LEGACY_FRAME_HEADER_BYTES);
    const isEof = payload.byteLength === 0;
    return {
      streamId,
      flags: isEof ? FRAME_FLAG_EOF : FRAME_FLAG_DATA,
      isEof,
      payload,
    };
  }
  if (data.byteLength === LEGACY_FRAME_HEADER_BYTES) {
    const view4 = new DataView(data, 0, LEGACY_FRAME_HEADER_BYTES);
    return {
      streamId: view4.getUint32(0, false),
      flags: FRAME_FLAG_EOF,
      isEof: true,
      payload: new Uint8Array(0),
    };
  }
  const view = new DataView(data, 0, FRAME_HEADER_BYTES);
  const streamId = view.getUint32(0, false);
  const flags = view.getUint8(4);
  const isEof = (flags & FRAME_FLAG_EOF) !== 0;
  const payload = new Uint8Array(data, FRAME_HEADER_BYTES);
  return { streamId, flags, isEof, payload };
}

export function formatEta(remainingBytes: number, bytesPerSec: number): string {
  if (!Number.isFinite(remainingBytes) || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) {
    return '';
  }
  if (remainingBytes <= 0) return '0s';
  const totalSec = Math.max(1, Math.ceil(remainingBytes / bytesPerSec));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins === 0 ? `${hrs}h` : `${hrs}h ${String(remMins).padStart(2, '0')}m`;
}

export function isLikelyMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

export function getMemoryFallbackLimit(): number {
  return isLikelyMobile() ? MAX_MEMORY_FILE_BYTES_MOBILE : MAX_MEMORY_FILE_BYTES_DESKTOP;
}

export function getPreferredFlowWindow(): number {
  return isLikelyMobile() ? FLOW_WINDOW_BYTES_MOBILE : FLOW_WINDOW_BYTES_DESKTOP;
}

export function getFlowAckInterval(windowBytes: number): number {
  return Math.max(512 * 1024, Math.min(FLOW_ACK_INTERVAL_BYTES, Math.floor(windowBytes / 4)));
}

export function getMaxGzipWireBytes(originalSize: number): number {
  // Gzip stored blocks add at most ~5 bytes per 65,535 bytes (~0.008%) plus small framing headers
  return originalSize + Math.ceil(originalSize * 0.002) + 65_536;
}

export function canUseGzipStreams(): boolean {
  return (
    typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'
  );
}

const COMPRESSIBLE_EXTS = new Set([
  'txt', 'log', 'csv', 'tsv', 'json', 'jsonl', 'ndjson', 'xml', 'yaml', 'yml', 'toml',
  'ini', 'conf', 'cfg', 'env', 'md', 'markdown', 'rst', 'html', 'htm', 'css', 'scss',
  'less', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'kt', 'c', 'cc', 'cpp',
  'h', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'sh', 'bash', 'zsh', 'ps1', 'bat', 'sql',
  'graphql', 'gql', 'proto', 'svg', 'bmp', 'tif', 'tiff', 'wav', 'aiff', 'tar', 'stl',
  'obj', 'ply', 'dae', 'vcf', 'ics', 'tex', 'srt', 'vtt', 'ass', 'map', 'patch', 'diff',
  'geojson', 'kml', 'gpx', 'rtf', 'ps', 'eps', 'psd',
]);

const COMPRESSIBLE_MIMES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/ecmascript',
  'application/x-javascript',
  'application/typescript',
  'application/sql',
  'application/x-sql',
  'application/x-ndjson',
  'application/x-tar',
  'application/rtf',
  'application/graphql',
  'application/geo+json',
  'image/svg+xml',
  'image/bmp',
  'image/x-ms-bmp',
  'image/tiff',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
]);

export function shouldCompressFile(fileName: string, mimeType: string, size: number): boolean {
  if (size < GZIP_MIN_BYTES) return false;
  const dot = fileName.lastIndexOf('.');
  if (dot > 0 && dot < fileName.length - 1) {
    const ext = fileName.slice(dot + 1).toLowerCase();
    if (COMPRESSIBLE_EXTS.has(ext)) return true;
  }
  const baseMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (!baseMime) return false;
  if (baseMime.startsWith('text/')) return true;
  return COMPRESSIBLE_MIMES.has(baseMime);
}

export function canUseDirectSavePicker(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext) return false;
  try {
    // Cross-origin iframes throw SecurityError on showSaveFilePicker; check safely
    if (window.self !== window.top) return false;
  } catch {
    return false;
  }
  return typeof (window as WindowWithSavePicker).showSaveFilePicker === 'function';
}

export function canUseOpfs(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.isSecureContext &&
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.getDirectory === 'function',
  );
}

export function getPreferredStorageMode(): ReceiveStorageMode {
  if (canUseDirectSavePicker()) return 'direct';
  if (canUseOpfs()) return 'opfs';
  return 'memory';
}

export async function getAvailableStorageQuota(): Promise<number | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const est = await navigator.storage.estimate();
    if (typeof est.quota === 'number' && Number.isFinite(est.quota) && est.quota > 0) {
      const usage = typeof est.usage === 'number' && Number.isFinite(est.usage) ? est.usage : 0;
      return Math.max(0, est.quota - usage);
    }
    return null;
  } catch {
    return null;
  }
}

export function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg = 'message' in err ? String((err as { message: unknown }).message) : '';
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota|no space|disk full/i.test(msg)
  );
}

/**
 * Must be invoked directly inside a user click gesture (before any other await)
 * so Chrome/Edge/Brave/Opera preserve transient user activation.
 */
export async function openDirectFilePicker(suggestedName: string): Promise<DirectPickerResult> {
  if (!canUseDirectSavePicker()) return { status: 'unsupported' };
  const picker = (window as WindowWithSavePicker).showSaveFilePicker;
  if (!picker) return { status: 'unsupported' };
  try {
    const handle = await picker({
      suggestedName: sanitizeTransferFileName(suggestedName),
      excludeAcceptAllOption: false,
    });
    return { status: 'picked', handle };
  } catch (err) {
    const name =
      err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
    if (name === 'AbortError') return { status: 'cancelled' };
    // SecurityError / NotAllowedError (e.g., restricted context or iframe) -> fall back cleanly
    return { status: 'unsupported' };
  }
}

function toStandaloneArrayBuffer(chunk: Uint8Array, zeroCopyIfFull = false): ArrayBuffer {
  if (
    zeroCopyIfFull &&
    chunk.byteOffset === 0 &&
    chunk.byteLength === chunk.buffer.byteLength &&
    chunk.buffer instanceof ArrayBuffer
  ) {
    return chunk.buffer;
  }
  const copy = new Uint8Array(new ArrayBuffer(chunk.byteLength));
  copy.set(chunk);
  return copy.buffer;
}

/**
 * Coalesces many small network chunks into contiguous 2 MB writes before handing them
 * to a disk sink, eliminating thousands of slow cross-process file-system IPC round-trips.
 */
export function createBufferedSink(
  inner: ReceiveSink,
  flushBytes = WRITE_BATCH_BYTES,
): ReceiveSink {
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  let closed = false;
  let opChain: Promise<void> = Promise.resolve();

  const runSerialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = opChain.then(fn, fn);
    opChain = p.then(
      () => undefined,
      () => undefined,
    );
    return p;
  };

  const flushPending = async () => {
    if (pendingBytes === 0) return;
    const total = pendingBytes;
    const merged = new Uint8Array(new ArrayBuffer(total));
    let offset = 0;
    for (let i = 0; i < pending.length; i++) {
      const part = pending[i];
      merged.set(part, offset);
      offset += part.byteLength;
    }
    pending = [];
    pendingBytes = 0;
    await inner.write(merged);
  };

  return {
    mode: inner.mode,
    opfsName: inner.opfsName,
    write(chunk: Uint8Array) {
      return runSerialized(async () => {
        if (closed || chunk.byteLength === 0) return;
        pending.push(chunk);
        pendingBytes += chunk.byteLength;
        if (pendingBytes >= flushBytes) {
          await flushPending();
        }
      });
    },
    flush() {
      return runSerialized(async () => {
        if (closed) return;
        await flushPending();
        await inner.flush();
      });
    },
    close() {
      return runSerialized(async () => {
        if (closed) return {};
        closed = true;
        try {
          await flushPending();
          return await inner.close();
        } catch (err) {
          pending = [];
          pendingBytes = 0;
          await inner.abort().catch(() => {});
          throw err;
        }
      });
    },
    abort() {
      return runSerialized(async () => {
        if (closed) return;
        closed = true;
        pending = [];
        pendingBytes = 0;
        await inner.abort();
      });
    },
    release() {
      return runSerialized(async () => {
        if (closed) return;
        closed = true;
        try {
          await flushPending();
        } finally {
          pending = [];
          pendingBytes = 0;
          if (inner.release) {
            await inner.release();
          } else {
            await inner.abort();
          }
        }
      });
    },
  };
}

/**
 * Streams incoming gzip-compressed chunks through DecompressionStream while strictly
 * bounding output against the expected uncompressed size (prevents gzip bombs & truncation).
 */
export function createGzipDecodeSink(
  inner: ReceiveSink,
  expectedSize: number,
  onDecompressed?: (deltaBytes: number) => void,
): ReceiveSink {
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  let totalOut = 0;
  let closed = false;
  let aborted = false;
  let readErr: unknown = null;

  const readLoop = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (aborted) return;
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (totalOut + value.byteLength > expectedSize) {
          throw new Error('Decompressed file exceeded declared size');
        }
        await inner.write(value);
        if (aborted) return;
        totalOut += value.byteLength;
        onDecompressed?.(value.byteLength);
      }
    } catch (err) {
      if (!aborted) {
        readErr = err;
        writer.abort(err).catch(() => {});
      }
    }
  })();

  return {
    mode: inner.mode,
    opfsName: inner.opfsName,
    async write(chunk: Uint8Array) {
      if (closed || aborted || chunk.byteLength === 0) return;
      if (readErr) throw readErr;
      try {
        await writer.write(new Uint8Array(toStandaloneArrayBuffer(chunk)));
      } catch (err) {
        throw readErr ?? err;
      }
      if (readErr) throw readErr;
    },
    async flush() {
      await inner.flush();
    },
    async close() {
      if (closed) return {};
      closed = true;
      try {
        if (readErr) throw readErr;
        try {
          await writer.close();
        } catch (err) {
          if (!readErr) readErr = err;
        }
        await readLoop;
        if (readErr) throw readErr;
        if (totalOut !== expectedSize) {
          throw new Error('Compressed stream ended early');
        }
        return await inner.close();
      } catch (err) {
        aborted = true;
        await Promise.allSettled([writer.abort(), reader.cancel(), readLoop]);
        await inner.abort().catch(() => {});
        throw err;
      }
    },
    async abort() {
      if (aborted) return;
      aborted = true;
      closed = true;
      await Promise.allSettled([writer.abort(), reader.cancel(), readLoop]);
      await inner.abort();
    },
  };
}

export async function createDirectSink(handle: SaveFilePickerHandle): Promise<ReceiveSink> {
  const writable = await handle.createWritable();
  let closed = false;
  return createBufferedSink({
    mode: 'direct',
    async write(chunk: Uint8Array) {
      if (closed || chunk.byteLength === 0) return;
      await writable.write(toStandaloneArrayBuffer(chunk, true));
    },
    async flush() {
      // FileSystemWritableFileStream commits writes as soon as write() resolves
    },
    async close() {
      if (closed) return {};
      closed = true;
      try {
        await writable.close();
        return {};
      } catch (err) {
        await writable.abort().catch(() => {});
        throw err;
      }
    },
    async abort() {
      if (closed) return;
      closed = true;
      try {
        await writable.abort();
      } catch {
        // Ignore abort errors
      }
    },
  });
}

// Inline Web Worker source for OPFS createSyncAccessHandle (supports fresh & offset-resumed writes)
const OPFS_WORKER_SOURCE = `
let handle = null;
let offset = 0;
let chain = Promise.resolve();
self.onmessage = (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  chain = chain.then(async () => {
    const id = msg.id;
    try {
      if (msg.cmd === 'open') {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle(msg.dir, { create: true });
        const fh = await dir.getFileHandle(msg.name, { create: !msg.existingOnly });
        if (typeof fh.createSyncAccessHandle !== 'function') {
          throw new Error('SyncAccessHandle unavailable');
        }
        handle = await fh.createSyncAccessHandle();
        let startAt = 0;
        try {
          if (typeof msg.resumeOffset === 'number' && msg.resumeOffset > 0) {
            const cur = await handle.getSize();
            startAt = Math.min(cur, msg.resumeOffset);
            if (cur !== startAt) await handle.truncate(startAt);
          } else {
            await handle.truncate(0);
          }
        } catch (tErr) {
          try { await handle.close(); } catch {}
          handle = null;
          throw tErr;
        }
        offset = startAt;
        self.postMessage({ id, ok: true, size: offset });
      } else if (msg.cmd === 'write') {
        if (!handle) throw new Error('File handle not open');
        const view = new Uint8Array(msg.buf);
        let writtenTotal = 0;
        while (writtenTotal < view.byteLength) {
          const slice = writtenTotal === 0 ? view : view.subarray(writtenTotal);
          const n = await handle.write(slice, { at: offset });
          if (!n || n <= 0) throw new Error('Short OPFS write');
          writtenTotal += n;
          offset += n;
        }
        self.postMessage({ id, ok: true });
      } else if (msg.cmd === 'flush') {
        if (handle) {
          try { await handle.flush(); } catch {}
        }
        self.postMessage({ id, ok: true, size: offset });
      } else if (msg.cmd === 'close') {
        if (handle) {
          try { await handle.flush(); } catch {}
          try { await handle.close(); } catch {}
          handle = null;
        }
        self.postMessage({ id, ok: true, size: offset });
      }
    } catch (err) {
      self.postMessage({
        id,
        ok: false,
        name: err && err.name ? String(err.name) : 'Error',
        message: err && err.message ? String(err.message) : 'OPFS worker error',
      });
    }
  });
};
`;

async function createOpfsWorkerSink(
  dir: FileSystemDirectoryHandle,
  fileHandle: FileSystemFileHandle,
  opfsName: string,
  safeMime: string,
  resumeOffset = 0,
  existingOnly = false,
): Promise<{ sink: ReceiveSink; resumedBytes: number }> {
  if (typeof Worker === 'undefined') {
    throw new Error('Worker unavailable');
  }
  const scriptBlob = new Blob([OPFS_WORKER_SOURCE], { type: 'text/javascript' });
  const scriptUrl = URL.createObjectURL(scriptBlob);
  const revokeScriptUrl = () => {
    try {
      URL.revokeObjectURL(scriptUrl);
    } catch {
      // Ignore
    }
  };
  let worker: Worker;
  try {
    worker = new Worker(scriptUrl);
  } catch (err) {
    revokeScriptUrl();
    throw err;
  }

  let seq = 1;
  let closed = false;
  const pending = new Map<number, { resolve: (size: number) => void; reject: (err: Error) => void }>();

  const rejectAll = (err: Error) => {
    pending.forEach((p) => p.reject(err));
    pending.clear();
  };

  worker.onmessage = (
    ev: MessageEvent<{ id?: number; ok?: boolean; size?: number; name?: string; message?: string }>,
  ) => {
    const data = ev.data;
    if (!data || typeof data.id !== 'number') return;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.ok) {
      entry.resolve(typeof data.size === 'number' ? data.size : 0);
    } else {
      const err = new Error(data.message || 'OPFS write failed');
      err.name = data.name || 'Error';
      entry.reject(err);
    }
  };
  worker.onerror = () => {
    rejectAll(new Error('OPFS worker error'));
  };

  const rpc = (payload: Record<string, unknown>, transfer?: Transferable[]) =>
    new Promise<number>((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject });
      try {
        if (transfer && transfer.length > 0) {
          worker.postMessage({ ...payload, id }, transfer);
        } else {
          worker.postMessage({ ...payload, id });
        }
      } catch (err) {
        pending.delete(id);
        reject(err instanceof Error ? err : new Error('Worker postMessage failed'));
      }
    });

  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let resumedBytes = 0;
  try {
    resumedBytes = await Promise.race([
      rpc({
        cmd: 'open',
        dir: OPFS_TMP_DIR,
        name: opfsName,
        resumeOffset,
        existingOnly,
      }),
      new Promise<never>((_, reject) => {
        openTimer = setTimeout(() => reject(new Error('OPFS worker open timed out')), 4000);
      }),
    ]);
  } catch (err) {
    rejectAll(err instanceof Error ? err : new Error('OPFS worker open failed'));
    try {
      worker.terminate();
    } catch {
      // Ignore
    }
    throw err;
  } finally {
    if (openTimer) clearTimeout(openTimer);
    revokeScriptUrl();
  }

  const sink = createBufferedSink({
    mode: 'opfs',
    opfsName,
    async write(chunk: Uint8Array) {
      if (closed || chunk.byteLength === 0) return;
      const buf = toStandaloneArrayBuffer(chunk, true);
      await rpc({ cmd: 'write', buf }, [buf]);
    },
    async flush() {
      if (closed) return;
      await rpc({ cmd: 'flush' });
    },
    async close() {
      if (closed) return {};
      closed = true;
      try {
        try {
          await rpc({ cmd: 'close' });
        } finally {
          try {
            worker.terminate();
          } catch {
            // Ignore
          }
        }
        const rawFile = await fileHandle.getFile();
        // slice() returns a disk-backed Blob with the sanitized MIME (no RAM copy)
        const blob = rawFile.slice(0, rawFile.size, safeMime);
        return { blob, opfsName };
      } catch (err) {
        await dir.removeEntry(opfsName).catch(() => {});
        throw err;
      }
    },
    async release() {
      if (closed) return;
      closed = true;
      try {
        await Promise.race([
          rpc({ cmd: 'close' }),
          new Promise<number>((r) => setTimeout(() => r(0), 600)),
        ]);
      } catch {
        // Ignore
      }
      rejectAll(new Error('OPFS worker released'));
      try {
        worker.terminate();
      } catch {
        // Ignore
      }
    },
    async abort() {
      if (closed) return;
      closed = true;
      try {
        await Promise.race([
          rpc({ cmd: 'close' }),
          new Promise<number>((r) => setTimeout(() => r(0), 400)),
        ]);
      } catch {
        // Ignore
      }
      rejectAll(new Error('Transfer aborted'));
      try {
        worker.terminate();
      } catch {
        // Ignore
      }
      try {
        await dir.removeEntry(opfsName);
      } catch {
        // Ignore
      }
    },
  });

  return { sink, resumedBytes };
}

async function openOpfsHandleSink(
  dir: FileSystemDirectoryHandle,
  fileHandle: FileSystemFileHandle,
  opfsName: string,
  safeMime: string,
  resumeOffset: number,
  existingOnly: boolean,
): Promise<{ sink: ReceiveSink; resumedBytes: number }> {
  try {
    return await createOpfsWorkerSink(
      dir,
      fileHandle,
      opfsName,
      safeMime,
      resumeOffset,
      existingOnly,
    );
  } catch {
    // Fall back to FileSystemWritableFileStream if blob workers or SyncAccessHandle are blocked
  }

  const maybeWritable = fileHandle as FileSystemFileHandle & {
    createWritable?: (opts?: { keepExistingData?: boolean }) => Promise<SaveFilePickerWritable>;
  };

  if (typeof maybeWritable.createWritable === 'function') {
    let startAt = 0;
    const writable = await maybeWritable.createWritable(
      resumeOffset > 0 ? { keepExistingData: true } : undefined,
    );
    if (resumeOffset > 0) {
      const curFile = await fileHandle.getFile();
      startAt = Math.min(curFile.size, resumeOffset);
      if (curFile.size !== startAt && writable.truncate) {
        await writable.truncate(startAt);
      }
      if (writable.seek) {
        await writable.seek(startAt);
      } else {
        await writable.abort().catch(() => {});
        throw new Error('OPFS seek unavailable');
      }
    }
    let closed = false;
    const sink = createBufferedSink({
      mode: 'opfs',
      opfsName,
      async write(chunk: Uint8Array) {
        if (closed || chunk.byteLength === 0) return;
        await writable.write(toStandaloneArrayBuffer(chunk, true));
      },
      async flush() {
        // FileSystemWritableFileStream commits writes as each write() resolves
      },
      async close() {
        if (closed) return {};
        closed = true;
        try {
          await writable.close();
          const rawFile = await fileHandle.getFile();
          const blob = rawFile.slice(0, rawFile.size, safeMime);
          return { blob, opfsName };
        } catch (err) {
          await writable.abort().catch(() => {});
          await dir.removeEntry(opfsName).catch(() => {});
          throw err;
        }
      },
      async release() {
        if (closed) return;
        closed = true;
        // Closing a FileSystemWritableFileStream commits existing flushed bytes atomically on OPFS
        await writable.close().catch(() => writable.abort().catch(() => {}));
      },
      async abort() {
        if (closed) return;
        closed = true;
        try {
          await writable.abort();
        } catch {
          // Ignore
        }
        try {
          await dir.removeEntry(opfsName);
        } catch {
          // Ignore
        }
      },
    });
    return { sink, resumedBytes: startAt };
  }

  throw new Error('OPFS writer unavailable');
}

export async function createOpfsSink(safeMime: string): Promise<ReceiveSink> {
  if (!canUseOpfs()) throw new Error('OPFS unavailable');
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(OPFS_TMP_DIR, { create: true });
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')
      : Math.random().toString(36).slice(2, 10);
  const opfsName = `f_${Date.now().toString(36)}_${rand}`;
  const fileHandle = await dir.getFileHandle(opfsName, { create: true });

  try {
    const opened = await openOpfsHandleSink(dir, fileHandle, opfsName, safeMime, 0, false);
    return opened.sink;
  } catch (err) {
    try {
      await dir.removeEntry(opfsName);
    } catch {
      // Ignore
    }
    throw err;
  }
}

export async function openOpfsSinkForResume(
  opfsName: string,
  safeMime: string,
  expectedOffset: number,
): Promise<{ sink: ReceiveSink; resumedBytes: number }> {
  if (!opfsName || !canUseOpfs() || /[\\/]/.test(opfsName)) {
    throw new Error('Invalid OPFS resume path');
  }
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(OPFS_TMP_DIR, { create: false });
  const fileHandle = await dir.getFileHandle(opfsName, { create: false });
  return openOpfsHandleSink(dir, fileHandle, opfsName, safeMime, expectedOffset, true);
}

export function createMemorySink(safeMime: string, maxBytes: number): ReceiveSink {
  let parts: ArrayBuffer[] = [];
  let total = 0;
  let closed = false;
  return {
    mode: 'memory',
    async write(chunk: Uint8Array) {
      if (closed || chunk.byteLength === 0) return;
      if (total + chunk.byteLength > maxBytes) {
        const err = new Error('Memory transfer limit exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      parts.push(toStandaloneArrayBuffer(chunk));
      total += chunk.byteLength;
    },
    async flush() {
      // In-memory parts are always immediately consistent
    },
    async close() {
      if (closed) return {};
      closed = true;
      const blob = new Blob(parts, { type: safeMime });
      parts = [];
      return { blob };
    },
    async abort() {
      closed = true;
      parts = [];
    },
  };
}

export async function deleteOpfsTempFile(opfsName: string): Promise<void> {
  if (!opfsName || !canUseOpfs() || /[\\/]/.test(opfsName)) return;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_TMP_DIR);
    await dir.removeEntry(opfsName);
  } catch {
    // Ignore missing entry
  }
}

export async function cleanupStaleOpfsTempFiles(
  maxAgeMs = 2 * 60 * 60 * 1000,
  protectedOpfsNames?: Set<string>,
): Promise<void> {
  if (!canUseOpfs()) return;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = (await root.getDirectoryHandle(OPFS_TMP_DIR)) as FileSystemDirectoryHandle & {
      entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    };
    if (typeof dir.entries !== 'function') return;
    const now = Date.now();
    for await (const [name] of dir.entries()) {
      if (protectedOpfsNames?.has(name)) continue;
      const m = /^f_([0-9a-z]+)_/i.exec(name);
      const createdAt = m ? parseInt(m[1], 36) : 0;
      if (!createdAt || !Number.isFinite(createdAt) || now - createdAt > maxAgeMs) {
        try {
          await dir.removeEntry(name, { recursive: true });
        } catch {
          // Ignore file currently locked by another tab
        }
      }
    }
  } catch {
    // Ignore missing directory
  }
}

export function triggerBrowserDownload(url: string, fileName: string): boolean {
  if (typeof document === 'undefined' || !url) return false;
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeTransferFileName(fileName);
    a.rel = 'noopener';
    a.className = 'hidden';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        a.remove();
      } catch {
        // Ignore
      }
    }, 150);
    return true;
  } catch {
    return false;
  }
}

export function waitForBufferedAmountLow(
  dc: RTCDataChannel,
  isAborted: () => boolean,
  highWater = DC_HIGH_WATER_BYTES,
): Promise<boolean> {
  if (isAborted() || dc.readyState !== 'open') return Promise.resolve(false);
  if (dc.bufferedAmount <= highWater) return Promise.resolve(true);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      dc.removeEventListener('bufferedamountlow', onLow);
      dc.removeEventListener('close', onClose);
      dc.removeEventListener('error', onClose);
      resolve(ok);
    };
    const onLow = () => {
      if (isAborted() || dc.readyState !== 'open') finish(false);
      else if (dc.bufferedAmount <= highWater) finish(true);
    };
    const onClose = () => finish(false);
    // Safety poll handles browsers where bufferedamountlow is missed or abort flipped mid-wait
    const timer = setInterval(onLow, 20);
    dc.addEventListener('bufferedamountlow', onLow);
    dc.addEventListener('close', onClose);
    dc.addEventListener('error', onClose);
  });
}

function normalizeZipEntryPath(rawPath: string): string {
  const parts = rawPath
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  if (parts.length === 0) return 'file';
  return parts.map((p, i) => (i === parts.length - 1 ? sanitizeTransferFileName(p) : p.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '_'))).join('/');
}

function uniqueZipPath(used: Set<string>, candidate: string): string {
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  const slash = candidate.lastIndexOf('/');
  const dir = slash >= 0 ? candidate.slice(0, slash + 1) : '';
  const base = slash >= 0 ? candidate.slice(slash + 1) : candidate;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let n = 2;
  while (used.has(`${dir}${stem} (${n})${ext}`)) n++;
  const chosen = `${dir}${stem} (${n})${ext}`;
  used.add(chosen);
  return chosen;
}

export async function bundleFilesToZip(files: File[], archiveName?: string): Promise<File> {
  if (files.length === 0) {
    throw new Error('No files selected');
  }
  let declaredTotal = 0;
  for (const file of files) {
    declaredTotal += file.size;
  }
  if (declaredTotal > MAX_ZIP_BUNDLE_BYTES) {
    throw new Error(
      `Selected files exceed the ${Math.round(MAX_ZIP_BUNDLE_BYTES / (1024 * 1024))} MB in-browser zip limit. Send large files individually or zip them first.`,
    );
  }
  const entries: Record<string, Uint8Array> = {};
  const usedPaths = new Set<string>();
  let totalRawBytes = 0;
  let compressibleCount = 0;
  let firstFolderName = '';

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    if (!firstFolderName && rel.includes('/')) {
      firstFolderName = rel.split('/')[0] || '';
    }
    const normalized = normalizeZipEntryPath(rel || file.name || 'file');
    const finalPath = uniqueZipPath(usedPaths, normalized);
    const bytes = new Uint8Array(await file.arrayBuffer());
    totalRawBytes += bytes.byteLength;
    if (totalRawBytes > MAX_ZIP_BUNDLE_BYTES) {
      throw new Error(
        `Selected files exceed the ${Math.round(MAX_ZIP_BUNDLE_BYTES / (1024 * 1024))} MB in-browser zip limit. Send large files individually or zip them first.`,
      );
    }
    entries[finalPath] = bytes;
    if (shouldCompressFile(file.name, file.type, Math.max(file.size, GZIP_MIN_BYTES))) {
      compressibleCount++;
    }
    if (i > 0 && i % 10 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const level: 0 | 6 =
    totalRawBytes > 50 * 1024 * 1024 || compressibleCount === 0 ? 0 : 6;
  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, { level }, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });

  const defaultBase = firstFolderName
    ? `${sanitizeTransferFileName(firstFolderName)}.zip`
    : `bundle-${files.length}-files.zip`;
  const chosenName = archiveName
    ? sanitizeTransferFileName(archiveName.endsWith('.zip') ? archiveName : `${archiveName}.zip`)
    : defaultBase;

  return new File([zipped as Uint8Array<ArrayBuffer>], chosenName, {
    type: 'application/zip',
    lastModified: Date.now(),
  });
}

