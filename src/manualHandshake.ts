const encoder = new TextEncoder();
const decoder = new TextDecoder();

const MAX_ENCODED_LEN = 32_000;
const MAX_DECOMPRESSED_BYTES = 64_000;
const MAX_SDP_LEN = 48_000;
export const MAX_QR_CHARS = 2900;

export interface ManualSignalPayload {
  t: 'o' | 'a'; // offer | answer
  i: string; // peer id
  n: string; // display name
  s: string; // SDP
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const bin = atob(normalized + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function runTransformStream(
  stream: CompressionStream | DecompressionStream,
  data: Uint8Array,
  maxOutBytes: number,
  tooLargeMessage: string,
  timeoutMs: number,
): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);

  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();

  // Pull from readable concurrently while writing/closing so TransformStream
  // backpressure (common in Chromium and WebKit CompressionStream) can never deadlock.
  const writeDone = writer
    .write(copy)
    .then(() => writer.close())
    .catch((err) => {
      void reader.cancel(err).catch(() => {});
      throw err;
    });
  void writeDone.catch(() => {});

  const readDone = (async (): Promise<Uint8Array> => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxOutBytes) {
          void writer.abort().catch(() => {});
          await reader.cancel().catch(() => {});
          throw new Error(tooLargeMessage);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  })();
  void readDone.catch(() => {});

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void writer.abort().catch(() => {});
        void reader.cancel().catch(() => {});
        reject(new Error('Stream transform timed out'));
      }, timeoutMs);
    });
    const [out] = await Promise.race([Promise.all([readDone, writeDone]), timeout]);
    return out;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function compressRaw(data: Uint8Array): Promise<Uint8Array> {
  return runTransformStream(
    new CompressionStream('deflate-raw'),
    data,
    MAX_DECOMPRESSED_BYTES,
    'Payload too large',
    1500,
  );
}

async function decompressRaw(data: Uint8Array): Promise<Uint8Array> {
  return runTransformStream(
    new DecompressionStream('deflate-raw'),
    data,
    MAX_DECOMPRESSED_BYTES,
    'Payload too large',
    2000,
  );
}

export async function encodeManualPayload(payload: ManualSignalPayload): Promise<string> {
  const rawBytes = encoder.encode(JSON.stringify(payload));
  if (typeof CompressionStream !== 'undefined') {
    try {
      const compressed = await compressRaw(rawBytes);
      if (compressed.byteLength > 0 && compressed.byteLength < rawBytes.byteLength) {
        return `z.${bytesToBase64Url(compressed)}`;
      }
    } catch {
      // Fall back to uncompressed encoding if compression fails or times out
    }
  }
  return `r.${bytesToBase64Url(rawBytes)}`;
}

export function extractManualCode(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  // Accept a pasted invite/reply URL containing #offer= / #answer=
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('#offer=') || trimmed.includes('#answer=')) {
    try {
      const parsed = new URL(trimmed);
      const frag = new URLSearchParams(parsed.hash.replace(/^#/, ''));
      const fromFrag = frag.get('offer') || frag.get('answer');
      if (fromFrag) return fromFrag.trim();
      const fromSearch = parsed.searchParams.get('offer') || parsed.searchParams.get('answer');
      if (fromSearch) return fromSearch.trim();
    } catch {
      const match = trimmed.match(/[#&?](?:offer|answer)=([A-Za-z0-9._-]+)/);
      if (match) return match[1].trim();
    }
  }
  return trimmed.replace(/\s+/g, '');
}

export async function decodeManualPayload(input: string): Promise<ManualSignalPayload | null> {
  const code = extractManualCode(input);
  if (!code || code.length > MAX_ENCODED_LEN) return null;

  try {
    let bytes: Uint8Array;
    if (code.startsWith('z.')) {
      if (typeof DecompressionStream === 'undefined') return null;
      bytes = await decompressRaw(base64UrlToBytes(code.slice(2)));
    } else if (code.startsWith('r.')) {
      bytes = base64UrlToBytes(code.slice(2));
    } else {
      return null;
    }
    if (bytes.byteLength > MAX_DECOMPRESSED_BYTES) return null;

    const parsed = JSON.parse(decoder.decode(bytes));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;

    const rec = parsed as Record<string, unknown>;
    if (rec.t !== 'o' && rec.t !== 'a') return null;
    if (typeof rec.i !== 'string' || !/^[a-zA-Z0-9_-]{4,48}$/.test(rec.i)) return null;
    if (typeof rec.s !== 'string' || !rec.s.startsWith('v=0') || rec.s.length > MAX_SDP_LEN) {
      return null;
    }
    const name =
      typeof rec.n === 'string'
        ? rec.n.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || 'Guest'
        : 'Guest';

    return { t: rec.t, i: rec.i, n: name, s: rec.s };
  } catch {
    return null;
  }
}

export function buildManualShareUrl(kind: 'offer' | 'answer', code: string): string | null {
  try {
    if (window.location.protocol !== 'https:' && window.location.protocol !== 'http:') {
      return null;
    }
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = `${kind}=${code}`;
    return url.toString();
  } catch {
    return null;
  }
}

function isPublicCandidate(candidate: RTCIceCandidate): boolean {
  if (candidate.type === 'srflx' || candidate.type === 'relay') return true;
  return /\btyp\s+(srflx|relay)\b/.test(candidate.candidate);
}

export function waitForIceGathering(
  pc: RTCPeerConnection,
  timeoutMs = 2800,
): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    let hasAnyCandidate = false;
    let hasPublic = false;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let hostTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(hardTimer);
      if (settleTimer) clearTimeout(settleTimer);
      if (hostTimer) clearTimeout(hostTimer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      pc.removeEventListener('icecandidate', onCandidate);
      resolve();
    };

    const schedulePublicSettle = () => {
      if (hasPublic || done) return;
      hasPublic = true;
      hasAnyCandidate = true;
      if (hostTimer) {
        clearTimeout(hostTimer);
        hostTimer = null;
      }
      settleTimer = setTimeout(finish, 300);
    };

    const scheduleHostFallback = () => {
      if (hasAnyCandidate || hasPublic || done) return;
      hasAnyCandidate = true;
      // Offline / LAN-only networks never return STUN; finish once STUN has had a fair chance.
      const wait = Math.min(2000, timeoutMs);
      hostTimer = setTimeout(finish, wait);
    };

    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };

    const onCandidate = (ev: RTCPeerConnectionIceEvent) => {
      if (!ev.candidate) {
        finish();
        return;
      }
      if (isPublicCandidate(ev.candidate)) {
        schedulePublicSettle();
      } else if (ev.candidate.candidate) {
        scheduleHostFallback();
      }
    };

    const hardTimer = setTimeout(finish, timeoutMs);
    pc.addEventListener('icegatheringstatechange', onChange);
    pc.addEventListener('icecandidate', onCandidate);

    // Check any candidates already present in the SDP before listeners were attached.
    const existingSdp = pc.localDescription?.sdp || '';
    if (/\r?\na=candidate:.*\btyp\s+(srflx|relay)\b/.test(existingSdp)) {
      schedulePublicSettle();
    } else if (/\r?\na=candidate:/.test(existingSdp)) {
      scheduleHostFallback();
    }
  });
}
