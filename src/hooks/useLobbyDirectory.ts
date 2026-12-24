import { useCallback, useEffect, useRef, useState } from 'react';
import { decryptKnockInvite, generateKnockKeyPair } from '../crypto';
import {
  CF_LOBBY_HTTP_URL,
  CF_LOBBY_WS_URL,
  type KnockWaitingState,
  type PublicRoomListing,
  type RoomActivityTag,
  type RoomCategory,
} from '../types';
import { makeId } from '../utils';

export type LobbyDirectoryStatus = 'connecting' | 'live' | 'reconnecting' | 'unavailable';

interface UseLobbyDirectoryOptions {
  enabled: boolean;
  onKnockApproved: (invite: { roomCode: string; passphrase: string; lobbyId: string }) => void;
}

const VALID_CATEGORIES = new Set<RoomCategory>(['chat', 'study', 'music', 'gaming', 'coding']);
const VALID_ACTIVITIES = new Set<RoomActivityTag>(['chat', 'voice', 'call', 'map', 'game']);

function normalizeListing(raw: unknown): PublicRoomListing | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const lobbyId = typeof r.lobbyId === 'string' ? r.lobbyId.trim().slice(0, 48) : '';
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 60) : '';
  if (!lobbyId || !title) return null;
  const access = r.access === 'knock' ? 'knock' : 'open';
  const roomCode =
    access === 'open' && typeof r.roomCode === 'string' ? r.roomCode.trim().slice(0, 48) : undefined;
  if (access === 'open' && !roomCode) return null;
  const category = VALID_CATEGORIES.has(r.category as RoomCategory)
    ? (r.category as RoomCategory)
    : 'chat';
  const activities = Array.isArray(r.activities)
    ? r.activities.filter(
        (a): a is RoomActivityTag => typeof a === 'string' && VALID_ACTIVITIES.has(a as RoomActivityTag),
      )
    : (['chat'] as RoomActivityTag[]);

  return {
    lobbyId,
    title,
    category,
    access,
    ...(roomCode ? { roomCode } : {}),
    hostName: typeof r.hostName === 'string' && r.hostName.trim() ? r.hostName.trim().slice(0, 30) : 'Host',
    memberCount: typeof r.memberCount === 'number' && Number.isFinite(r.memberCount) ? Math.max(1, Math.round(r.memberCount)) : 1,
    maxPeers: typeof r.maxPeers === 'number' && Number.isFinite(r.maxPeers) ? Math.max(2, Math.round(r.maxPeers)) : 6,
    activities: activities.length > 0 ? activities : ['chat'],
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  };
}

export function useLobbyDirectory({ enabled, onKnockApproved }: UseLobbyDirectoryOptions) {
  const [status, setStatus] = useState<LobbyDirectoryStatus>(enabled ? 'connecting' : 'unavailable');
  const [totalRooms, setTotalRooms] = useState(0);
  const [totalUsers, setTotalUsers] = useState(0);
  const [rooms, setRooms] = useState<PublicRoomListing[]>([]);
  const [knockWaiting, setKnockWaiting] = useState<KnockWaitingState | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const attemptsRef = useRef(0);
  const everOpenedRef = useRef(false);
  const pendingKnockRef = useRef<{
    knockId: string;
    lobbyId: string;
    privateKey: CryptoKey;
  } | null>(null);
  const onKnockApprovedRef = useRef(onKnockApproved);
  onKnockApprovedRef.current = onKnockApproved;

  const applySnapshot = useCallback((data: Record<string, unknown>) => {
    const rawRooms = Array.isArray(data.rooms) ? data.rooms : [];
    const normalized = rawRooms
      .map(normalizeListing)
      .filter((item): item is PublicRoomListing => item !== null);
    const tRooms =
      typeof data.totalRooms === 'number' && Number.isFinite(data.totalRooms)
        ? Math.max(0, Math.round(data.totalRooms))
        : normalized.length;
    const tUsers =
      typeof data.totalUsers === 'number' && Number.isFinite(data.totalUsers)
        ? Math.max(0, Math.round(data.totalUsers))
        : normalized.reduce((acc, r) => acc + r.memberCount, 0);
    setRooms(normalized);
    setTotalRooms(tRooms);
    setTotalUsers(tUsers);
  }, []);

  const fetchSnapshotFallback = useCallback(async () => {
    try {
      const res = await fetch(CF_LOBBY_HTTP_URL, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
      });
      if (!res.ok) return false;
      const parsed: unknown = await res.json();
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        applySnapshot(parsed as Record<string, unknown>);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [applySnapshot]);

  const disconnect = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onmessage = null;
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      try {
        wsRef.current.close(1000);
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
  }, []);

  const connect = useCallback(() => {
    if (!enabled) {
      disconnect();
      return;
    }
    disconnect();
    setStatus(attemptsRef.current > 0 ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(CF_LOBBY_WS_URL);
    } catch {
      setStatus('unavailable');
      return;
    }
    wsRef.current = ws;

    ws.onopen = () => {
      if (wsRef.current !== ws) return;
      everOpenedRef.current = true;
      attemptsRef.current = 0;
      setStatus('live');
      if (pingTimerRef.current) clearInterval(pingTimerRef.current);
      pingTimerRef.current = setInterval(() => {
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
      if (wsRef.current !== ws || typeof event.data !== 'string') return;
      if (event.data === 'pong') return;
      let msg: Record<string, unknown>;
      try {
        const parsed = JSON.parse(event.data);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'lobby-snapshot' || msg.type === 'lobby-update') {
        applySnapshot(msg);
        return;
      }

      if (msg.type === 'knock-decision') {
        const active = pendingKnockRef.current;
        if (!active || msg.knockId !== active.knockId) return;
        if (msg.approved === true && typeof msg.encryptedInvite === 'string') {
          const encrypted = msg.encryptedInvite;
          void decryptKnockInvite(active.privateKey, encrypted).then((invite) => {
            if (pendingKnockRef.current?.knockId !== active.knockId) return;
            pendingKnockRef.current = null;
            if (!invite) {
              setKnockWaiting((prev) =>
                prev
                  ? {
                      ...prev,
                      status: 'error',
                      message: 'Could not decrypt room invitation from host.',
                    }
                  : null,
              );
              return;
            }
            setKnockWaiting(null);
            onKnockApprovedRef.current({
              roomCode: invite.roomCode,
              passphrase: invite.passphrase,
              lobbyId: active.lobbyId,
            });
          });
        } else {
          pendingKnockRef.current = null;
          const reason =
            typeof msg.reason === 'string' && msg.reason.trim()
              ? msg.reason.trim()
              : 'Your request to join was declined by the host.';
          setKnockWaiting((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'declined',
                  message: reason,
                }
              : null,
          );
        }
      }
    };

    ws.onclose = () => {
      if (pingTimerRef.current) {
        clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (wsRef.current !== ws) return;
      wsRef.current = null;
      attemptsRef.current += 1;

      if (!everOpenedRef.current && attemptsRef.current >= 2) {
        void fetchSnapshotFallback().then((ok) => {
          setStatus(ok ? 'live' : 'unavailable');
        });
      } else {
        setStatus('reconnecting');
      }

      if (pendingKnockRef.current) {
        pendingKnockRef.current = null;
        setKnockWaiting((prev) =>
          prev && prev.status === 'waiting'
            ? {
                ...prev,
                status: 'error',
                message: 'Connection to the Cloudflare lobby interrupted while waiting.',
              }
            : prev,
        );
      }

      const delay = Math.min(20_000, Math.round(1800 * Math.pow(1.6, attemptsRef.current - 1)));
      reconnectTimerRef.current = setTimeout(() => {
        connect();
      }, delay);
    };

    ws.onerror = () => {
      // Handled in onclose
    };
  }, [applySnapshot, disconnect, enabled, fetchSnapshotFallback]);

  useEffect(() => {
    if (!enabled) {
      disconnect();
      return;
    }
    attemptsRef.current = 0;
    everOpenedRef.current = false;
    connect();
    return () => {
      disconnect();
    };
  }, [connect, disconnect, enabled]);

  const refresh = useCallback(async () => {
    const ok = await fetchSnapshotFallback();
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      attemptsRef.current = 0;
      connect();
    } else if (ok) {
      setStatus('live');
    }
  }, [connect, fetchSnapshotFallback]);

  const sendKnock = useCallback(
    async (room: PublicRoomListing, requesterName: string): Promise<boolean> => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setKnockWaiting({
          lobbyId: room.lobbyId,
          knockId: '',
          roomTitle: room.title,
          hostName: room.hostName,
          status: 'error',
          message: 'Cloudflare live lobby is currently offline.',
        });
        return false;
      }
      try {
        const { privateKey, pubKeyJwk } = await generateKnockKeyPair();
        const knockId = makeId('knk');
        pendingKnockRef.current = { knockId, lobbyId: room.lobbyId, privateKey };
        setKnockWaiting({
          lobbyId: room.lobbyId,
          knockId,
          roomTitle: room.title,
          hostName: room.hostName,
          status: 'waiting',
        });
        ws.send(
          JSON.stringify({
            type: 'knock-request',
            lobbyId: room.lobbyId,
            knockId,
            requesterName,
            pubKeyJwk,
          }),
        );
        return true;
      } catch {
        setKnockWaiting({
          lobbyId: room.lobbyId,
          knockId: '',
          roomTitle: room.title,
          hostName: room.hostName,
          status: 'error',
          message: 'Encrypted knock requests require HTTPS or localhost.',
        });
        return false;
      }
    },
    [],
  );

  const cancelKnock = useCallback(() => {
    const active = pendingKnockRef.current;
    pendingKnockRef.current = null;
    if (active && wsRef.current?.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(
          JSON.stringify({
            type: 'knock-cancel',
            lobbyId: active.lobbyId,
            knockId: active.knockId,
          }),
        );
      } catch {
        // Ignore
      }
    }
    setKnockWaiting(null);
  }, []);

  return {
    status,
    totalRooms,
    totalUsers,
    rooms,
    knockWaiting,
    sendKnock,
    cancelKnock,
    refresh,
  };
}
