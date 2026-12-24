const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PBKDF2_ITERATIONS = 600_000;
const IV_BYTES = 12;
const MAX_CIPHERTEXT_B64 = 48_000;

export interface RoomCrypto {
  roomHash: string; // 64 lowercase hex chars; safe to send to signaling server
  aesKey: CryptoKey; // non-extractable AES-256-GCM key; stays in browser
}

export function isWebCryptoAvailable(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      typeof crypto !== 'undefined' &&
      crypto.subtle &&
      typeof crypto.getRandomValues === 'function',
  );
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Derives an opaque 64-hex room identifier and an independent, non-extractable
 * AES-256-GCM encryption key from the room code and optional passphrase.
 * Because the two halves are independent and the room ID is hashed once more,
 * the signaling server cannot derive the encryption key or read the room name.
 */
export async function deriveRoomCrypto(
  roomCode: string,
  passphrase: string,
): Promise<RoomCrypto> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto requires HTTPS or localhost.');
  }
  const secretBytes = encoder.encode(`${roomCode}\u0000${passphrase.trim()}`);
  const saltBytes = encoder.encode(`p2p-room-v1:salt:${roomCode}`);

  const baseKey = await crypto.subtle.importKey('raw', secretBytes, 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
      },
      baseKey,
      512,
    ),
  );

  const topicSeed = derived.subarray(0, 32);
  const keySeed = derived.slice(32, 64);

  const hashBuf = await crypto.subtle.digest('SHA-256', topicSeed);
  const roomHash = bytesToHex(new Uint8Array(hashBuf));

  const aesKey = await crypto.subtle.importKey(
    'raw',
    keySeed,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );

  return { roomHash, aesKey };
}

export async function encryptSignalPayload(
  aesKey: CryptoKey,
  payload: Record<string, unknown>,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plain = encoder.encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plain);
  const cipher = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(IV_BYTES + cipher.length);
  combined.set(iv, 0);
  combined.set(cipher, IV_BYTES);
  return bytesToBase64(combined);
}

export async function decryptSignalPayload(
  aesKey: CryptoKey,
  encoded: unknown,
): Promise<Record<string, unknown> | null> {
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > MAX_CIPHERTEXT_B64) {
    return null;
  }
  try {
    const combined = base64ToBytes(encoded);
    if (combined.length < IV_BYTES + 16) return null;
    const iv = combined.slice(0, IV_BYTES);
    const cipher = combined.slice(IV_BYTES);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipher);
    const parsed = JSON.parse(decoder.decode(plainBuf));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export const SAS_WORDS = [
  'amber', 'anchor', 'apple', 'atlas', 'aurora', 'beacon', 'birch', 'breeze',
  'bridge', 'canyon', 'cedar', 'cinder', 'cloud', 'clover', 'cobalt', 'comet',
  'copper', 'coral', 'crater', 'crest', 'crimson', 'crystal', 'cypress', 'dawn',
  'delta', 'drift', 'dune', 'echo', 'ember', 'emerald', 'falcon', 'fern',
  'fjord', 'flint', 'forest', 'frost', 'galaxy', 'glacier', 'granite', 'grove',
  'harbor', 'haven', 'hazel', 'horizon', 'indigo', 'island', 'ivory', 'jade',
  'jasper', 'kestrel', 'lagoon', 'lantern', 'larch', 'laurel', 'linen', 'lotus',
  'lunar', 'maple', 'marble', 'meadow', 'mesa', 'mist', 'monarch', 'moss',
] as const;

export interface SasFingerprint {
  words: string;
  wordList: string[];
  code: string;
  dtlsBound?: boolean;
}

export function extractDtlsFingerprint(sdp?: string | null): string | undefined {
  if (!sdp || typeof sdp !== 'string') return undefined;
  const match = sdp.match(/a=fingerprint:(sha-\d+)\s+([0-9a-fA-F:]+)/);
  if (!match) return undefined;
  return `${match[1].toLowerCase()}:${match[2].toUpperCase()}`;
}

export function normalizeSasRoom(rawRoom: string): string {
  return (
    rawRoom
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 48) || 'p2p-mesh-demo-room-94821'
  );
}

async function digestToSas(input: string, dtlsBound = false): Promise<SasFingerprint | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle?.digest) {
    return null;
  }
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  const d = new Uint8Array(buf);
  const wordList = [
    SAS_WORDS[d[0] % 64],
    SAS_WORDS[d[1] % 64],
    SAS_WORDS[d[2] % 64],
    SAS_WORDS[d[3] % 64],
  ];
  const num = (((d[4] << 16) | (d[5] << 8) | d[6]) >>> 0) % 1_000_000;
  return {
    words: wordList.join(' · '),
    wordList,
    code: String(num).padStart(6, '0'),
    dtlsBound,
  };
}

export async function computeRoomSas(
  rawRoom: string,
  passphrase: string,
): Promise<SasFingerprint | null> {
  const cleanRoom = normalizeSasRoom(rawRoom);
  const cleanPass = passphrase.trim();
  return digestToSas(`p2p-room-sas-v1:${cleanRoom}:${cleanPass}`, false);
}

export async function computePeerSas(
  rawRoom: string,
  passphrase: string,
  localPeerId: string,
  remotePeerId: string,
  localFingerprint?: string,
  remoteFingerprint?: string,
): Promise<SasFingerprint | null> {
  const cleanRoom = normalizeSasRoom(rawRoom);
  const cleanPass = passphrase.trim();
  const ids = [localPeerId.trim(), remotePeerId.trim()].sort();
  if (localFingerprint && remoteFingerprint) {
    const fps = [localFingerprint.trim(), remoteFingerprint.trim()].sort();
    return digestToSas(
      `p2p-sas-dtls-v1:${cleanRoom}:${cleanPass}:${ids[0]}:${ids[1]}:${fps[0]}:${fps[1]}`,
      true,
    );
  }
  return digestToSas(`p2p-sas-v1:${cleanRoom}:${cleanPass}:${ids[0]}:${ids[1]}`, false);
}

export interface KnockKeyPair {
  privateKey: CryptoKey;
  pubKeyJwk: JsonWebKey;
}

export async function generateKnockKeyPair(): Promise<KnockKeyPair> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto requires HTTPS or localhost.');
  }
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey'],
  );
  const pubKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { privateKey: pair.privateKey, pubKeyJwk };
}

export async function encryptKnockInvite(
  requesterPubKeyJwk: JsonWebKey,
  invite: { roomCode: string; passphrase: string },
): Promise<string> {
  if (!isWebCryptoAvailable()) {
    throw new Error('Web Crypto requires HTTPS or localhost.');
  }
  const requesterPubKey = await crypto.subtle.importKey(
    'jwk',
    requesterPubKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ephemeral = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey'],
  );
  const sharedKey = await crypto.subtle.deriveKey(
    { name: 'ECDH', public: requesterPubKey },
    ephemeral.privateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const epk = await crypto.subtle.exportKey('jwk', ephemeral.publicKey);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plain = encoder.encode(JSON.stringify(invite));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sharedKey, plain),
  );
  return JSON.stringify({
    v: 1,
    epk,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(cipher),
  });
}

export async function decryptKnockInvite(
  privateKey: CryptoKey,
  encoded: string,
): Promise<{ roomCode: string; passphrase: string } | null> {
  if (!isWebCryptoAvailable() || !encoded) return null;
  try {
    const parsed = JSON.parse(encoded) as {
      v?: unknown;
      epk?: JsonWebKey;
      iv?: unknown;
      ct?: unknown;
    };
    if (
      parsed.v !== 1 ||
      !parsed.epk ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.ct !== 'string'
    ) {
      return null;
    }
    const senderPub = await crypto.subtle.importKey(
      'jwk',
      parsed.epk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    );
    const sharedKey = await crypto.subtle.deriveKey(
      { name: 'ECDH', public: senderPub },
      privateKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const iv = Uint8Array.from(base64ToBytes(parsed.iv));
    const ct = Uint8Array.from(base64ToBytes(parsed.ct));
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      sharedKey,
      ct,
    );
    const invite = JSON.parse(decoder.decode(plainBuf)) as {
      roomCode?: unknown;
      passphrase?: unknown;
    };
    if (typeof invite.roomCode !== 'string' || !invite.roomCode.trim()) return null;
    return {
      roomCode: invite.roomCode.trim().slice(0, 48),
      passphrase: typeof invite.passphrase === 'string' ? invite.passphrase.slice(0, 128) : '',
    };
  } catch {
    return null;
  }
}


