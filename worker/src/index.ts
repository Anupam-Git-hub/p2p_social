import { DurableObject } from 'cloudflare:workers';

export interface Env {
  ROOM_DO: DurableObjectNamespace<SignalRoom>;
  LOBBY_DO: DurableObjectNamespace<LobbyDurableObject>;
  ALLOWED_ORIGINS?: string;
}

type RoomAccess = 'open' | 'knock';
type RoomCategory = 'chat' | 'study' | 'music' | 'gaming' | 'coding';
type RoomActivity = 'chat' | 'voice' | 'call' | 'map' | 'game';

interface LobbyRoomRecord {
  lobbyId: string;
  hostToken: string;
  hostClientId: string;
  title: string;
  category: RoomCategory;
  access: RoomAccess;
  roomCode?: string; // Present ONLY for 'open' rooms; omitted for 'knock' rooms
  hostName: string;
  memberCount: number;
  maxPeers: number;
  activities: RoomActivity[];
  createdAt: number;
  lastHeartbeatAt: number;
}

interface PendingKnockRecord {
  knockId: string;
  lobbyId: string;
  requesterClientId: string;
  createdAt: number;
}

interface RoomPeerAttachment {
  id: string;
  joinedAt: number;
  msgWindowStart: number;
  msgCount: number;
}

interface LobbyClientAttachment {
  clientId: string;
  msgWindowStart: number;
  msgCount: number;
}

const ALLOWED_CATEGORIES = new Set<RoomCategory>(['chat', 'study', 'music', 'gaming', 'coding']);
const ALLOWED_ACTIVITIES = new Set<RoomActivity>(['chat', 'voice', 'call', 'map', 'game']);
const MAX_ROOM_PEERS = 16;
const MAX_WS_MSG_BYTES = 32 * 1024;
const RATE_LIMIT_WINDOW_MS = 10_000;
const RATE_LIMIT_MAX_MSGS = 60;
const ROOM_HEARTBEAT_TTL_MS = 150_000;
const KNOCK_TTL_MS = 120_000;
const MAX_PUBLIC_ROOMS = 200;

function isOriginAllowed(origin: string | null, allowedVar?: string): boolean {
  const raw = (allowedVar || '*').trim();
  if (!raw || raw === '*') return true;
  if (!origin) return true; // Native Android / curl without browser Origin header
  const allowedList = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allowedList.includes('*')) return true;
  return allowedList.includes(origin.toLowerCase());
}

function corsHeaders(origin: string | null, allowedVar?: string): Record<string, string> {
  const raw = (allowedVar || '*').trim();
  const allowOrigin = raw === '*' || !raw ? '*' : origin && isOriginAllowed(origin, raw) ? origin : 'null';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function sanitizeText(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeId(value: unknown, maxLen = 64): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
}

function sanitizeActivities(value: unknown): RoomActivity[] {
  if (!Array.isArray(value)) return ['chat'];
  const out: RoomActivity[] = [];
  for (const item of value) {
    if (typeof item === 'string' && ALLOWED_ACTIVITIES.has(item as RoomActivity)) {
      if (!out.includes(item as RoomActivity)) out.push(item as RoomActivity);
    }
    if (out.length >= 5) break;
  }
  return out.length > 0 ? out : ['chat'];
}

function toPublicListing(rec: LobbyRoomRecord) {
  return {
    lobbyId: rec.lobbyId,
    title: rec.title,
    category: rec.category,
    access: rec.access,
    ...(rec.access === 'open' && rec.roomCode ? { roomCode: rec.roomCode } : {}),
    hostName: rec.hostName,
    memberCount: rec.memberCount,
    maxPeers: rec.maxPeers,
    activities: rec.activities,
    createdAt: rec.createdAt,
  };
}

function checkRateLimit(attachment: { msgWindowStart: number; msgCount: number }): boolean {
  const now = Date.now();
  if (now - attachment.msgWindowStart > RATE_LIMIT_WINDOW_MS) {
    attachment.msgWindowStart = now;
    attachment.msgCount = 1;
    return true;
  }
  attachment.msgCount += 1;
  return attachment.msgCount <= RATE_LIMIT_MAX_MSGS;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const headers = corsHeaders(origin, env.ALLOWED_ORIGINS);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (!isOriginAllowed(origin, env.ALLOWED_ORIGINS)) {
      return Response.json({ error: 'Origin not allowed' }, { status: 403, headers });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return Response.json(
        { ok: true, service: 'p2p-signal', lobby: true },
        { status: 200, headers: { ...headers, 'Cache-Control': 'no-store' } },
      );
    }

    if (url.pathname === '/rooms' || url.pathname === '/lobby') {
      const lobbyId = env.LOBBY_DO.idFromName('global-lobby');
      const stub = env.LOBBY_DO.get(lobbyId);
      const res = await stub.fetch(request);
      if (url.pathname === '/rooms') {
        const resHeaders = new Headers(res.headers);
        Object.entries(headers).forEach(([k, v]) => resHeaders.set(k, v));
        resHeaders.set('Cache-Control', 'no-store');
        return new Response(res.body, { status: res.status, headers: resHeaders });
      }
      return res;
    }

    const wsMatch = url.pathname.match(/^\/ws\/([a-zA-Z0-9_-]{8,128})$/);
    if (wsMatch) {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426, headers });
      }
      const roomHash = wsMatch[1];
      const id = env.ROOM_DO.idFromName(roomHash);
      const stub = env.ROOM_DO.get(id);
      return stub.fetch(request);
    }

    return Response.json({ error: 'Not found' }, { status: 404, headers });
  },
};

export class SignalRoom extends DurableObject<Env> {
  private hostId: string | null = null;
  private kickedNoticeAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.recomputeHost();
  }

  private recomputeHost(): string | null {
    const sockets = this.ctx.getWebSockets();
    let oldestId: string | null = null;
    let oldestAt = Number.POSITIVE_INFINITY;
    let currentHostAlive = false;

    for (const sock of sockets) {
      const att = sock.deserializeAttachment() as RoomPeerAttachment | null;
      if (!att?.id) continue;
      if (this.hostId && att.id === this.hostId) {
        currentHostAlive = true;
      }
      if (att.joinedAt < oldestAt) {
        oldestAt = att.joinedAt;
        oldestId = att.id;
      }
    }

    if (!currentHostAlive) {
      this.hostId = oldestId;
    }
    return this.hostId;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const existingSockets = this.ctx.getWebSockets();
    if (existingSockets.length >= MAX_ROOM_PEERS) {
      return Response.json({ error: 'Room is full' }, { status: 429 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const peerId = `cf_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const now = Date.now();
    const attachment: RoomPeerAttachment = {
      id: peerId,
      joinedAt: now,
      msgWindowStart: now,
      msgCount: 0,
    };

    const existingPeerIds: string[] = [];
    for (const sock of existingSockets) {
      const att = sock.deserializeAttachment() as RoomPeerAttachment | null;
      if (att?.id) existingPeerIds.push(att.id);
    }

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    if (!this.hostId || existingPeerIds.length === 0) {
      this.hostId = peerId;
    }

    server.send(
      JSON.stringify({
        type: 'welcome',
        id: peerId,
        peers: existingPeerIds,
        hostId: this.hostId,
      }),
    );

    const joinedPayload = JSON.stringify({
      type: 'peer-joined',
      id: peerId,
      hostId: this.hostId,
    });
    for (const sock of existingSockets) {
      try {
        sock.send(joinedPayload);
      } catch {
        // Ignore broken sockets; webSocketClose handles cleanup
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    if (message === 'ping') {
      ws.send('pong');
      return;
    }
    if (message.length > MAX_WS_MSG_BYTES) return;

    const att = ws.deserializeAttachment() as RoomPeerAttachment | null;
    if (!att?.id) return;
    if (!checkRateLimit(att)) {
      ws.serializeAttachment(att);
      return;
    }
    ws.serializeAttachment(att);

    let parsed: Record<string, unknown>;
    try {
      const raw = JSON.parse(message);
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return;
      parsed = raw as Record<string, unknown>;
    } catch {
      return;
    }

    const type = parsed.type;
    if (type === 'signal' && typeof parsed.to === 'string' && typeof parsed.payload === 'string') {
      const targetId = parsed.to.slice(0, 64);
      const out = JSON.stringify({
        type: 'signal',
        from: att.id,
        payload: parsed.payload,
      });
      for (const sock of this.ctx.getWebSockets()) {
        const peerAtt = sock.deserializeAttachment() as RoomPeerAttachment | null;
        if (peerAtt?.id === targetId) {
          try {
            sock.send(out);
          } catch {
            // Ignore
          }
          break;
        }
      }
      return;
    }

    if (type === 'broadcast' && typeof parsed.payload === 'string') {
      const out = JSON.stringify({
        type: 'broadcast',
        from: att.id,
        payload: parsed.payload,
      });
      for (const sock of this.ctx.getWebSockets()) {
        if (sock === ws) continue;
        try {
          sock.send(out);
        } catch {
          // Ignore
        }
      }
      return;
    }

    if (type === 'kick' && typeof parsed.targetId === 'string') {
      const currentHost = this.recomputeHost();
      if (!currentHost || currentHost !== att.id) return;
      const targetId = parsed.targetId.slice(0, 64);
      if (!targetId || targetId === att.id) return;

      for (const sock of this.ctx.getWebSockets()) {
        const peerAtt = sock.deserializeAttachment() as RoomPeerAttachment | null;
        if (peerAtt?.id === targetId) {
          try {
            sock.send(JSON.stringify({ type: 'kicked', by: att.id }));
            sock.close(4003, 'Removed by room host');
          } catch {
            // Ignore
          }
          break;
        }
      }
      this.broadcastPeerLeft(targetId, this.hostId);
      return;
    }

    if (type === 'transfer-host' && typeof parsed.targetId === 'string') {
      const currentHost = this.recomputeHost();
      if (!currentHost || currentHost !== att.id) return;
      const targetId = parsed.targetId.slice(0, 64);
      if (!targetId || targetId === att.id) return;

      const exists = this.ctx.getWebSockets().some((sock) => {
        const peerAtt = sock.deserializeAttachment() as RoomPeerAttachment | null;
        return peerAtt?.id === targetId;
      });
      if (!exists) return;

      this.hostId = targetId;
      const notice = JSON.stringify({ type: 'host-changed', hostId: targetId });
      for (const sock of this.ctx.getWebSockets()) {
        try {
          sock.send(notice);
        } catch {
          // Ignore
        }
      }
    }
  }

  private broadcastPeerLeft(leftId: string, nextHostId: string | null): void {
    const out = JSON.stringify({
      type: 'peer-left',
      id: leftId,
      hostId: nextHostId,
    });
    for (const sock of this.ctx.getWebSockets()) {
      const peerAtt = sock.deserializeAttachment() as RoomPeerAttachment | null;
      if (peerAtt?.id === leftId) continue;
      try {
        sock.send(out);
      } catch {
        // Ignore
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as RoomPeerAttachment | null;
    if (!att?.id) return;
    if (this.hostId === att.id) {
      this.hostId = null;
    }
    const nextHost = this.recomputeHost();
    this.broadcastPeerLeft(att.id, nextHost);
    void this.kickedNoticeAt;
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}

export class LobbyDurableObject extends DurableObject<Env> {
  private rooms = new Map<string, LobbyRoomRecord>();
  private pendingKnocks = new Map<string, PendingKnockRecord>();
  private loaded = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    const saved = await this.ctx.storage.get<Record<string, LobbyRoomRecord>>('rooms');
    if (saved && typeof saved === 'object') {
      const now = Date.now();
      for (const [id, rec] of Object.entries(saved)) {
        if (rec && now - rec.lastHeartbeatAt < ROOM_HEARTBEAT_TTL_MS) {
          this.rooms.set(id, rec);
        }
      }
    }
    this.loaded = true;
  }

  private async persistRooms(): Promise<void> {
    const obj: Record<string, LobbyRoomRecord> = {};
    this.rooms.forEach((rec, id) => {
      obj[id] = rec;
    });
    await this.ctx.storage.put('rooms', obj);
    if (this.rooms.size > 0 || this.pendingKnocks.size > 0) {
      await this.ctx.storage.setAlarm(Date.now() + 15_000);
    }
  }

  private buildSnapshot() {
    const list = Array.from(this.rooms.values())
      .sort((a, b) => b.memberCount - a.memberCount || b.createdAt - a.createdAt)
      .map(toPublicListing);
    const totalUsers = list.reduce((sum, r) => sum + r.memberCount, 0);
    return {
      type: 'lobby-snapshot',
      totalRooms: list.length,
      totalUsers,
      rooms: list,
      updatedAt: Date.now(),
    };
  }

  private broadcastSnapshot(): void {
    const payload = JSON.stringify(this.buildSnapshot());
    for (const sock of this.ctx.getWebSockets()) {
      try {
        sock.send(payload);
      } catch {
        // Ignore
      }
    }
  }

  private sweepExpired(): boolean {
    const now = Date.now();
    let changed = false;
    this.rooms.forEach((rec, id) => {
      if (now - rec.lastHeartbeatAt > ROOM_HEARTBEAT_TTL_MS) {
        this.rooms.delete(id);
        changed = true;
      }
    });
    this.pendingKnocks.forEach((knock, kId) => {
      if (now - knock.createdAt > KNOCK_TTL_MS || !this.rooms.has(knock.lobbyId)) {
        this.pendingKnocks.delete(kId);
      }
    });
    return changed;
  }

  async alarm(): Promise<void> {
    await this.ensureLoaded();
    const changed = this.sweepExpired();
    if (changed) {
      this.broadcastSnapshot();
    }
    await this.persistRooms();
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureLoaded();
    const url = new URL(request.url);

    if (url.pathname === '/rooms') {
      if (this.sweepExpired()) {
        await this.persistRooms();
      }
      return Response.json(this.buildSnapshot());
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const now = Date.now();
    const attachment: LobbyClientAttachment = {
      clientId: `lob_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
      msgWindowStart: now,
      msgCount: 0,
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    if (this.sweepExpired()) {
      await this.persistRooms();
    }
    server.send(JSON.stringify(this.buildSnapshot()));
    return new Response(null, { status: 101, webSocket: client });
  }

  private findClientSocket(clientId: string): WebSocket | null {
    for (const sock of this.ctx.getWebSockets()) {
      const att = sock.deserializeAttachment() as LobbyClientAttachment | null;
      if (att?.clientId === clientId) return sock;
    }
    return null;
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    if (message === 'ping') {
      ws.send('pong');
      return;
    }
    if (message.length > MAX_WS_MSG_BYTES) return;

    await this.ensureLoaded();
    const att = ws.deserializeAttachment() as LobbyClientAttachment | null;
    if (!att?.clientId) return;
    if (!checkRateLimit(att)) {
      ws.serializeAttachment(att);
      return;
    }
    ws.serializeAttachment(att);

    let msg: Record<string, unknown>;
    try {
      const parsed = JSON.parse(message);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    const type = msg.type;

    if (type === 'publish-room' || type === 'update-room') {
      const lobbyId = sanitizeId(msg.lobbyId, 48);
      const hostToken = sanitizeId(msg.hostToken, 96);
      if (!lobbyId || hostToken.length < 16) return;

      const existing = this.rooms.get(lobbyId);
      if (existing && existing.hostToken !== hostToken) {
        return; // Prevent tampering with another host's listing
      }
      if (!existing && this.rooms.size >= MAX_PUBLIC_ROOMS) {
        this.sweepExpired();
        if (this.rooms.size >= MAX_PUBLIC_ROOMS) return;
      }

      const access: RoomAccess = msg.access === 'knock' ? 'knock' : 'open';
      const title = sanitizeText(msg.title, 60, existing?.title || 'Public Room');
      const hostName = sanitizeText(msg.hostName, 30, existing?.hostName || 'Host');
      const category = ALLOWED_CATEGORIES.has(msg.category as RoomCategory)
        ? (msg.category as RoomCategory)
        : existing?.category || 'chat';
      const maxPeersRaw = typeof msg.maxPeers === 'number' ? Math.round(msg.maxPeers) : existing?.maxPeers || 6;
      const maxPeers = Math.max(2, Math.min(MAX_ROOM_PEERS, maxPeersRaw));
      const countRaw = typeof msg.memberCount === 'number' ? Math.round(msg.memberCount) : existing?.memberCount || 1;
      const memberCount = Math.max(1, Math.min(maxPeers, countRaw));
      const activities = sanitizeActivities(msg.activities);
      const roomCode =
        access === 'open'
          ? sanitizeText(msg.roomCode, 48, existing?.roomCode || '').replace(/[^a-zA-Z0-9_-]/g, '-')
          : undefined;

      if (access === 'open' && !roomCode) return;

      const now = Date.now();
      const record: LobbyRoomRecord = {
        lobbyId,
        hostToken,
        hostClientId: att.clientId,
        title,
        category,
        access,
        ...(access === 'open' ? { roomCode } : {}),
        hostName,
        memberCount,
        maxPeers,
        activities,
        createdAt: existing?.createdAt || now,
        lastHeartbeatAt: now,
      };
      this.rooms.set(lobbyId, record);
      await this.persistRooms();
      this.broadcastSnapshot();
      return;
    }

    if (type === 'room-heartbeat') {
      const lobbyId = sanitizeId(msg.lobbyId, 48);
      const hostToken = sanitizeId(msg.hostToken, 96);
      const existing = this.rooms.get(lobbyId);
      if (!existing) {
        try {
          ws.send(JSON.stringify({ type: 'room-missing', lobbyId }));
        } catch {
          // Ignore
        }
        return;
      }
      if (existing.hostToken !== hostToken) return;

      let changed = existing.hostClientId !== att.clientId;
      existing.hostClientId = att.clientId;
      existing.lastHeartbeatAt = Date.now();

      if (typeof msg.memberCount === 'number') {
        const clamped = Math.max(1, Math.min(existing.maxPeers, Math.round(msg.memberCount)));
        if (clamped !== existing.memberCount) {
          existing.memberCount = clamped;
          changed = true;
        }
      }
      if (Array.isArray(msg.activities)) {
        const nextAct = sanitizeActivities(msg.activities);
        if (JSON.stringify(nextAct) !== JSON.stringify(existing.activities)) {
          existing.activities = nextAct;
          changed = true;
        }
      }
      if (typeof msg.hostName === 'string') {
        const nextHostName = sanitizeText(msg.hostName, 30, existing.hostName);
        if (nextHostName !== existing.hostName) {
          existing.hostName = nextHostName;
          changed = true;
        }
      }

      await this.persistRooms();
      if (changed) this.broadcastSnapshot();
      return;
    }

    if (type === 'unpublish-room') {
      const lobbyId = sanitizeId(msg.lobbyId, 48);
      const hostToken = sanitizeId(msg.hostToken, 96);
      const existing = this.rooms.get(lobbyId);
      if (!existing || existing.hostToken !== hostToken) return;

      this.rooms.delete(lobbyId);
      this.pendingKnocks.forEach((knock, kId) => {
        if (knock.lobbyId !== lobbyId) return;
        const knockerSock = this.findClientSocket(knock.requesterClientId);
        if (knockerSock) {
          try {
            knockerSock.send(
              JSON.stringify({
                type: 'knock-decision',
                lobbyId,
                knockId: knock.knockId,
                approved: false,
                reason: 'Room closed',
              }),
            );
          } catch {
            // Ignore
          }
        }
        this.pendingKnocks.delete(kId);
      });
      await this.persistRooms();
      this.broadcastSnapshot();
      return;
    }

    if (type === 'knock-request') {
      const lobbyId = sanitizeId(msg.lobbyId, 48);
      const knockId = sanitizeId(msg.knockId, 64);
      const requesterName = sanitizeText(msg.requesterName, 30, 'Guest');
      const room = this.rooms.get(lobbyId);
      if (!room || room.access !== 'knock' || !knockId) return;

      if (room.memberCount >= room.maxPeers) {
        ws.send(
          JSON.stringify({
            type: 'knock-decision',
            lobbyId,
            knockId,
            approved: false,
            reason: 'Room is full',
          }),
        );
        return;
      }

      const pubKeyJwk = msg.pubKeyJwk;
      if (
        typeof pubKeyJwk !== 'object' ||
        pubKeyJwk === null ||
        Array.isArray(pubKeyJwk) ||
        (pubKeyJwk as Record<string, unknown>).kty !== 'EC'
      ) {
        return;
      }

      const hostSock = this.findClientSocket(room.hostClientId);
      if (!hostSock) {
        ws.send(
          JSON.stringify({
            type: 'knock-decision',
            lobbyId,
            knockId,
            approved: false,
            reason: 'Room host is unavailable right now',
          }),
        );
        return;
      }

      this.pendingKnocks.set(knockId, {
        knockId,
        lobbyId,
        requesterClientId: att.clientId,
        createdAt: Date.now(),
      });

      hostSock.send(
        JSON.stringify({
          type: 'knock-request',
          lobbyId,
          knockId,
          requesterName,
          pubKeyJwk,
          ts: Date.now(),
        }),
      );
      await this.ctx.storage.setAlarm(Date.now() + 15_000);
      return;
    }

    if (type === 'knock-decision') {
      const lobbyId = sanitizeId(msg.lobbyId, 48);
      const knockId = sanitizeId(msg.knockId, 64);
      const hostToken = sanitizeId(msg.hostToken, 96);
      const room = this.rooms.get(lobbyId);
      if (!room || room.hostToken !== hostToken) return;

      const knock = this.pendingKnocks.get(knockId);
      if (!knock || knock.lobbyId !== lobbyId) return;
      this.pendingKnocks.delete(knockId);

      const knockerSock = this.findClientSocket(knock.requesterClientId);
      if (!knockerSock) return;

      const approved = msg.approved === true;
      knockerSock.send(
        JSON.stringify({
          type: 'knock-decision',
          lobbyId,
          knockId,
          approved,
          ...(approved && typeof msg.encryptedInvite === 'string'
            ? { encryptedInvite: msg.encryptedInvite.slice(0, 8192) }
            : {}),
          ...(!approved && typeof msg.reason === 'string'
            ? { reason: sanitizeText(msg.reason, 80, 'Declined by host') }
            : {}),
        }),
      );
      return;
    }

    if (type === 'knock-cancel') {
      const lobbyId = sanitizeId(msg.lobbyId, 48);
      const knockId = sanitizeId(msg.knockId, 64);
      const knock = this.pendingKnocks.get(knockId);
      if (!knock || knock.requesterClientId !== att.clientId) return;
      this.pendingKnocks.delete(knockId);
      const room = this.rooms.get(lobbyId);
      if (room) {
        const hostSock = this.findClientSocket(room.hostClientId);
        if (hostSock) {
          try {
            hostSock.send(JSON.stringify({ type: 'knock-cancelled', knockId }));
          } catch {
            // Ignore
          }
        }
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as LobbyClientAttachment | null;
    if (!att?.clientId) return;

    this.pendingKnocks.forEach((knock, kId) => {
      if (knock.requesterClientId === att.clientId) {
        this.pendingKnocks.delete(kId);
        const room = this.rooms.get(knock.lobbyId);
        if (room) {
          const hostSock = this.findClientSocket(room.hostClientId);
          if (hostSock) {
            try {
              hostSock.send(JSON.stringify({ type: 'knock-cancelled', knockId: kId }));
            } catch {
              // Ignore
            }
          }
        }
      }
    });

    // If a solo host disconnects unexpectedly, speed up room expiry to ~10s so dead rooms clear fast
    let touched = false;
    const now = Date.now();
    this.rooms.forEach((rec) => {
      if (rec.hostClientId === att.clientId && rec.memberCount <= 1) {
        rec.lastHeartbeatAt = Math.min(rec.lastHeartbeatAt, now - (ROOM_HEARTBEAT_TTL_MS - 10_000));
        touched = true;
      }
    });
    if (touched) {
      await this.persistRooms();
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
