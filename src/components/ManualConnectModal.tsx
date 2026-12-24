import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { buildManualShareUrl, MAX_QR_CHARS } from '../manualHandshake';
import type { PeerInfo } from '../types';
import { ModalShell } from './Modals';

interface BarcodeDetectorResult {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<BarcodeDetectorResult[]>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

interface ManualConnectModalProps {
  peers: PeerInfo[];
  initialOffer?: string;
  initialAnswer?: string;
  onCreateOffer: () => Promise<{ code: string }>;
  onCancelOffer: () => void;
  onCompleteOffer: (answerRaw: string) => Promise<{ peerId: string; peerName: string }>;
  onAcceptOffer: (offerRaw: string) => Promise<{ code: string; peerId: string; peerName: string }>;
  onDiscardJoinPeer?: (peerId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  onClose: () => void;
}

const qrEncoder = new TextEncoder();

function QrCanvas({ value, label }: { value: string; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderFailed, setRenderFailed] = useState(false);
  const bytes = useMemo(() => (value ? qrEncoder.encode(value) : null), [value]);
  const tooLong = Boolean(bytes && bytes.byteLength > MAX_QR_CHARS);

  useEffect(() => {
    setRenderFailed(false);
    if (tooLong || !bytes || bytes.byteLength === 0 || !canvasRef.current) return;
    let cancelled = false;
    QRCode.toCanvas(canvasRef.current, [{ data: bytes, mode: 'byte' }], {
      width: 224,
      margin: 2,
      errorCorrectionLevel: 'L',
      color: { dark: '#09090B', light: '#FFFFFF' },
    }).catch(() => {
      if (!cancelled) setRenderFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [bytes, tooLong]);

  if (tooLong || renderFailed) {
    return (
      <div className="w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#181A20] px-4 py-5 text-center">
        <QrCode className="h-6 w-6 mx-auto text-zinc-400 dark:text-zinc-500" strokeWidth={1.6} />
        <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
          {tooLong
            ? 'This payload is too long for a single QR code. Switch to Code mode or copy and send it directly.'
            : 'Could not render QR code. Use Copy code or Copy link below.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex justify-center">
      <div className="inline-flex rounded-2xl bg-white p-2.5 border border-zinc-200 dark:border-zinc-700 shadow-xs">
        <canvas ref={canvasRef} aria-label={label} className="block rounded-lg" />
      </div>
    </div>
  );
}

function QrScanner({
  onScan,
  onClose,
}: {
  onScan: (value: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const [status, setStatus] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let busy = false;

    const stopAll = () => {
      active = false;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
    };

    const start = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setError('Camera scanning requires HTTPS or localhost with camera access.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch {
        if (!active) return;
        setStatus('error');
        setError('Could not access the camera. Check permissions or paste the code instead.');
        return;
      }

      if (!active) {
        stopAll();
        return;
      }

      const video = videoRef.current;
      if (!video) {
        stopAll();
        return;
      }
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // Autoplay restriction handled by playsInline + muted
      }
      if (!active) {
        stopAll();
        return;
      }
      setStatus('scanning');

      const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
        .BarcodeDetector;
      let detector: BarcodeDetectorLike | null = null;
      if (typeof Detector === 'function') {
        try {
          detector = new Detector({ formats: ['qr_code'] });
        } catch {
          detector = null;
        }
      }

      const offscreen = document.createElement('canvas');
      const ctx = offscreen.getContext('2d', { willReadFrequently: true });

      const scanFrame = async () => {
        if (!active || busy) return;
        if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
          return;
        }
        busy = true;
        try {
          if (detector) {
            const results = await detector.detect(video);
            const hit = results.find((r) => typeof r.rawValue === 'string' && r.rawValue.trim());
            if (hit?.rawValue && active) {
              const value = hit.rawValue.trim();
              stopAll();
              onScanRef.current(value);
              return;
            }
          } else if (ctx) {
            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
            const w = Math.max(1, Math.round(video.videoWidth * scale));
            const h = Math.max(1, Math.round(video.videoHeight * scale));
            if (offscreen.width !== w) offscreen.width = w;
            if (offscreen.height !== h) offscreen.height = h;
            ctx.drawImage(video, 0, 0, w, h);
            const imageData = ctx.getImageData(0, 0, w, h);
            const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' });
            if (decoded?.data && active) {
              const value = decoded.data.trim();
              stopAll();
              onScanRef.current(value);
              return;
            }
          }
        } catch {
          // Ignore transient frame decode errors
        } finally {
          busy = false;
        }
      };

      timer = setInterval(() => {
        void scanFrame();
      }, 140);
    };

    void start();
    return stopAll;
  }, []);

  return (
    <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-950 text-white overflow-hidden">
      <div className="relative aspect-[4/3] w-full bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover ${status === 'scanning' ? 'opacity-100' : 'opacity-0'}`}
        />
        {status === 'scanning' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-44 w-44 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]" />
          </div>
        )}
        {status === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-zinc-300">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>Starting camera…</span>
          </div>
        )}
        {status === 'error' && (
          <div className="absolute inset-0 flex items-center justify-center p-5 text-center text-xs leading-relaxed text-zinc-300">
            {error}
          </div>
        )}
      </div>
      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[#111216] border-t border-white/[0.08]">
        <span className="text-xs text-zinc-400">
          {status === 'scanning' ? 'Point camera at the QR code' : 'QR scanner'}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

export function ManualConnectModal({
  peers,
  initialOffer = '',
  initialAnswer = '',
  onCreateOffer,
  onCancelOffer,
  onCompleteOffer,
  onAcceptOffer,
  onDiscardJoinPeer,
  onNotify,
  onClose,
}: ManualConnectModalProps) {
  const [tab, setTab] = useState<'create' | 'join'>(() => (initialOffer ? 'join' : 'create'));

  // Create invite flow
  const [offerCode, setOfferCode] = useState('');
  const [offerQrMode, setOfferQrMode] = useState<'code' | 'link'>('code');
  const [creatingOffer, setCreatingOffer] = useState(false);
  const [showOfferRaw, setShowOfferRaw] = useState(false);
  const [answerInput, setAnswerInput] = useState('');
  const [completing, setCompleting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createPeer, setCreatePeer] = useState<{ id: string; name: string } | null>(null);

  // Join invite flow
  const [offerInput, setOfferInput] = useState(() => initialOffer);
  const [replyCode, setReplyCode] = useState('');
  const [replyQrMode, setReplyQrMode] = useState<'code' | 'link'>('code');
  const [accepting, setAccepting] = useState(false);
  const [showReplyRaw, setShowReplyRaw] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinPeer, setJoinPeer] = useState<{ id: string; name: string } | null>(null);

  // Shared UI state
  const [scannerTarget, setScannerTarget] = useState<'answer' | 'offer' | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cancel any uncompleted offer cleanly if the modal unmounts (close button, Escape, back button)
  const mountedRef = useRef(true);
  const offerReqIdRef = useRef(0);
  const hasPendingOfferRef = useRef(false);
  hasPendingOfferRef.current = Boolean((offerCode || creatingOffer) && !createPeer);
  const onCancelOfferRef = useRef(onCancelOffer);
  onCancelOfferRef.current = onCancelOffer;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      offerReqIdRef.current += 1;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (hasPendingOfferRef.current) {
        onCancelOfferRef.current();
      }
    };
  }, []);

  const offerShareUrl = useMemo(
    () => (offerCode ? buildManualShareUrl('offer', offerCode) : null),
    [offerCode],
  );
  const replyShareUrl = useMemo(
    () => (replyCode ? buildManualShareUrl('answer', replyCode) : null),
    [replyCode],
  );

  const activeOfferQr = offerQrMode === 'link' && offerShareUrl ? offerShareUrl : offerCode;
  const activeReplyQr = replyQrMode === 'link' && replyShareUrl ? replyShareUrl : replyCode;

  const createPeerConnected = useMemo(
    () => Boolean(createPeer && peers.some((p) => p.id === createPeer.id && p.connected)),
    [createPeer, peers],
  );
  const joinPeerConnected = useMemo(
    () => Boolean(joinPeer && peers.some((p) => p.id === joinPeer.id && p.connected)),
    [joinPeer, peers],
  );

  const copyText = useCallback(
    async (key: string, text: string, successMessage: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        onNotify(successMessage, 'success');
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1800);
      } catch {
        onNotify('Could not access clipboard. Expand the code to copy manually.', 'error');
      }
    },
    [onNotify],
  );

  const handleGenerateOffer = async () => {
    const reqId = ++offerReqIdRef.current;
    setCreateError(null);
    setCreatingOffer(true);
    setCreatePeer(null);
    setShowOfferRaw(false);
    setOfferQrMode('code');
    try {
      const res = await onCreateOffer();
      if (!mountedRef.current || reqId !== offerReqIdRef.current) {
        return;
      }
      setOfferCode(res.code);
    } catch (err) {
      if (!mountedRef.current || reqId !== offerReqIdRef.current) return;
      setCreateError(err instanceof Error ? err.message : 'Could not generate invite.');
    } finally {
      if (mountedRef.current && reqId === offerReqIdRef.current) {
        setCreatingOffer(false);
      }
    }
  };

  const handleResetCreate = () => {
    offerReqIdRef.current += 1;
    onCancelOffer();
    setOfferCode('');
    setCreatingOffer(false);
    setAnswerInput('');
    setShowOfferRaw(false);
    setCreateError(null);
    setCreatePeer(null);
    setScannerTarget(null);
  };

  const handleCompleteOffer = async () => {
    if (!answerInput.trim()) return;
    setCreateError(null);
    setCompleting(true);
    try {
      const res = await onCompleteOffer(answerInput);
      if (!mountedRef.current) return;
      setCreatePeer({ id: res.peerId, name: res.peerName });
      setScannerTarget(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setCreateError(err instanceof Error ? err.message : 'Could not apply reply code.');
    } finally {
      if (mountedRef.current) setCompleting(false);
    }
  };

  const handleAcceptOffer = async () => {
    if (!offerInput.trim()) return;
    setJoinError(null);
    setAccepting(true);
    setJoinPeer(null);
    setShowReplyRaw(false);
    setReplyQrMode('code');
    try {
      const res = await onAcceptOffer(offerInput);
      if (!mountedRef.current) return;
      setReplyCode(res.code);
      setJoinPeer({ id: res.peerId, name: res.peerName });
      setScannerTarget(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setJoinError(err instanceof Error ? err.message : 'Could not accept invite code.');
    } finally {
      if (mountedRef.current) setAccepting(false);
    }
  };

  const handleResetJoin = () => {
    if (joinPeer && !joinPeerConnected) {
      onDiscardJoinPeer?.(joinPeer.id);
    }
    setOfferInput('');
    setReplyCode('');
    setShowReplyRaw(false);
    setJoinError(null);
    setJoinPeer(null);
    setScannerTarget(null);
  };

  return (
    <ModalShell
      title="Pair directly"
      subtitle="No server involved. Exchange a code, link, or QR once—calls and media update automatically afterward."
      maxWidthClass="max-w-[490px]"
      onClose={onClose}
    >
      {/* Mode switcher */}
      <div
        role="tablist"
        aria-label="Manual pairing role"
        className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-[#181A20]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'create'}
          onClick={() => {
            setTab('create');
            setScannerTarget(null);
          }}
          className={`h-9 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            tab === 'create'
              ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
              : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
          }`}
        >
          Create invite
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'join'}
          onClick={() => {
            setTab('join');
            setScannerTarget(null);
          }}
          className={`h-9 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            tab === 'join'
              ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
              : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
          }`}
        >
          Join invite
        </button>
      </div>

      {/* CREATE INVITE TAB */}
      {tab === 'create' && (
        <div className="mt-4 space-y-4">
          {initialAnswer && !offerCode && !createPeer && (
            <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/30 p-3.5 space-y-2.5">
              <p className="text-xs leading-relaxed text-blue-950 dark:text-blue-200">
                A reply link was opened in this tab. Copy it and paste it back into the original
                tab where you generated the invite.
              </p>
              <button
                type="button"
                onClick={() => void copyText('init-answer', initialAnswer, 'Reply code copied')}
                className="h-9 px-3 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedKey === 'init-answer' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedKey === 'init-answer' ? 'Copied reply code' : 'Copy reply code'}</span>
              </button>
            </div>
          )}

          {createPeer ? (
            <div
              className={`rounded-2xl border p-4 space-y-3 ${
                createPeerConnected
                  ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30'
                  : 'border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#181A20]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {createPeerConnected ? (
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                    <Check className="h-4 w-4" strokeWidth={2.2} />
                  </span>
                ) : (
                  <Loader2 className="h-5 w-5 shrink-0 animate-spin text-zinc-500 dark:text-zinc-400" />
                )}
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-950 dark:text-zinc-100 truncate">
                    {createPeerConnected
                      ? `Connected to ${createPeer.name}`
                      : `Connecting to ${createPeer.name}…`}
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    {createPeerConnected
                      ? 'Direct peer channel is open for chat, calls, files, and map.'
                      : 'Completing direct WebRTC handshake. Keep both devices open.'}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium transition-colors cursor-pointer"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={handleResetCreate}
                  className="h-10 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-white dark:hover:bg-[#111216] text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors cursor-pointer"
                >
                  Pair another peer
                </button>
              </div>
            </div>
          ) : !offerCode ? (
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#181A20] p-5 text-center space-y-3">
              <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                Create a one-time invite, send or show it to your peer, then paste or scan their
                reply back here.
              </p>
              <button
                type="button"
                disabled={creatingOffer}
                onClick={() => void handleGenerateOffer()}
                className="h-10 px-4 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                {creatingOffer ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Preparing invite…</span>
                  </>
                ) : (
                  <>
                    <QrCode className="h-3.5 w-3.5" />
                    <span>Generate invite</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <>
              {/* Step 1: Share invite */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    1. Send invite to peer
                  </span>
                  <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#181A20] p-0.5">
                    <button
                      type="button"
                      onClick={() => setOfferQrMode('code')}
                      className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                        offerQrMode === 'code'
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      Code
                    </button>
                    <button
                      type="button"
                      disabled={!offerShareUrl}
                      title={offerShareUrl ? 'Encode shareable link' : 'Requires HTTPS or HTTP hosting'}
                      onClick={() => setOfferQrMode('link')}
                      className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${
                        offerQrMode === 'link'
                          ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                          : 'text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      Link
                    </button>
                  </div>
                </div>

                <QrCanvas value={activeOfferQr} label="Invite QR code" />

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText('offer-code', offerCode, 'Invite code copied')}
                    className="h-10 px-3.5 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {copiedKey === 'offer-code' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey === 'offer-code' ? 'Copied code' : 'Copy code'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!offerShareUrl}
                    title={offerShareUrl ? 'Copy invite link' : 'Requires HTTPS or HTTP hosting'}
                    onClick={() =>
                      offerShareUrl && void copyText('offer-link', offerShareUrl, 'Invite link copied')
                    }
                    className="h-10 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-[#1A1C22] disabled:opacity-40 disabled:pointer-events-none text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {copiedKey === 'offer-link' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Link2 className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey === 'offer-link' ? 'Copied link' : 'Copy link'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResetCreate}
                    className="h-10 px-3 rounded-xl text-xs font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-[#1A1C22] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Start over</span>
                  </button>
                </div>

                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShowOfferRaw((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    <span>{showOfferRaw ? 'Hide code' : 'Show code'}</span>
                    {showOfferRaw ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                </div>

                {showOfferRaw && (
                  <textarea
                    readOnly
                    value={activeOfferQr}
                    onFocus={(e) => e.currentTarget.select()}
                    rows={3}
                    className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#181A20] px-3 py-2 text-xs font-mono text-zinc-800 dark:text-zinc-200 outline-none resize-none break-all"
                  />
                )}
              </div>

              {/* Step 2: Receive reply */}
              <div className="pt-4 border-t border-zinc-200/80 dark:border-zinc-800/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="manual-answer-input"
                    className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    2. Paste or scan their reply
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setScannerTarget((cur) => (cur === 'answer' ? null : 'answer'))
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white cursor-pointer"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>{scannerTarget === 'answer' ? 'Hide scanner' : 'Scan QR'}</span>
                  </button>
                </div>

                {scannerTarget === 'answer' && (
                  <QrScanner
                    onScan={(val) => {
                      setAnswerInput(val);
                      setScannerTarget(null);
                      setCreateError(null);
                    }}
                    onClose={() => setScannerTarget(null)}
                  />
                )}

                <textarea
                  id="manual-answer-input"
                  rows={2}
                  value={answerInput}
                  onChange={(e) => {
                    setAnswerInput(e.target.value);
                    setCreateError(null);
                  }}
                  placeholder="Paste reply code or #answer= link…"
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#181A20] px-3 py-2.5 text-sm sm:text-xs font-mono text-zinc-950 dark:text-zinc-100 placeholder:font-sans placeholder:text-zinc-500 outline-none focus:border-zinc-400 dark:focus:border-zinc-600 resize-none"
                />

                <button
                  type="button"
                  disabled={completing || !answerInput.trim()}
                  onClick={() => void handleCompleteOffer()}
                  className="h-10 w-full rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-45 disabled:pointer-events-none dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {completing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Connecting…</span>
                    </>
                  ) : (
                    <span>Connect</span>
                  )}
                </button>
              </div>
            </>
          )}

          {createError && (
            <p className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {createError}
            </p>
          )}
        </div>
      )}

      {/* JOIN INVITE TAB */}
      {tab === 'join' && (
        <div className="mt-4 space-y-4">
          {joinPeerConnected && joinPeer ? (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                  <Check className="h-4 w-4" strokeWidth={2.2} />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-zinc-950 dark:text-zinc-100 truncate">
                    Connected to {joinPeer.name}
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    Direct peer channel is open for chat, calls, files, and map.
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium transition-colors cursor-pointer"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={handleResetJoin}
                  className="h-10 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-white dark:hover:bg-[#111216] text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors cursor-pointer"
                >
                  Pair another peer
                </button>
              </div>
            </div>
          ) : !replyCode ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="manual-offer-input"
                  className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  1. Paste or scan peer's invite
                </label>
                <button
                  type="button"
                  onClick={() => setScannerTarget((cur) => (cur === 'offer' ? null : 'offer'))}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white cursor-pointer"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span>{scannerTarget === 'offer' ? 'Hide scanner' : 'Scan QR'}</span>
                </button>
              </div>

              {scannerTarget === 'offer' && (
                <QrScanner
                  onScan={(val) => {
                    setOfferInput(val);
                    setScannerTarget(null);
                    setJoinError(null);
                  }}
                  onClose={() => setScannerTarget(null)}
                />
              )}

              <textarea
                id="manual-offer-input"
                rows={3}
                value={offerInput}
                onChange={(e) => {
                  setOfferInput(e.target.value);
                  setJoinError(null);
                }}
                placeholder="Paste invite code or #offer= link…"
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#181A20] px-3 py-2.5 text-sm sm:text-xs font-mono text-zinc-950 dark:text-zinc-100 placeholder:font-sans placeholder:text-zinc-500 outline-none focus:border-zinc-400 dark:focus:border-zinc-600 resize-none"
              />

              <button
                type="button"
                disabled={accepting || !offerInput.trim()}
                onClick={() => void handleAcceptOffer()}
                className="h-10 w-full rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-45 disabled:pointer-events-none dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {accepting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Creating reply…</span>
                  </>
                ) : (
                  <span>Create reply</span>
                )}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  2. Send reply back to {joinPeer?.name || 'peer'}
                </span>
                <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#181A20] p-0.5">
                  <button
                    type="button"
                    onClick={() => setReplyQrMode('code')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      replyQrMode === 'code'
                        ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    Code
                  </button>
                  <button
                    type="button"
                    disabled={!replyShareUrl}
                    title={replyShareUrl ? 'Encode shareable link' : 'Requires HTTPS or HTTP hosting'}
                    onClick={() => setReplyQrMode('link')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${
                      replyQrMode === 'link'
                        ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    Link
                  </button>
                </div>
              </div>

              <QrCanvas value={activeReplyQr} label="Reply QR code" />

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void copyText('reply-code', replyCode, 'Reply code copied')}
                  className="h-10 px-3.5 rounded-xl bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copiedKey === 'reply-code' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedKey === 'reply-code' ? 'Copied reply' : 'Copy reply code'}</span>
                </button>
                <button
                  type="button"
                  disabled={!replyShareUrl}
                  title={replyShareUrl ? 'Copy reply link' : 'Requires HTTPS or HTTP hosting'}
                  onClick={() =>
                    replyShareUrl && void copyText('reply-link', replyShareUrl, 'Reply link copied')
                  }
                  className="h-10 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-[#1A1C22] disabled:opacity-40 disabled:pointer-events-none text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {copiedKey === 'reply-link' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Link2 className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedKey === 'reply-link' ? 'Copied link' : 'Copy reply link'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetJoin}
                  className="h-10 px-3 rounded-xl text-xs font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-[#1A1C22] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Start over</span>
                </button>
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowReplyRaw((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                >
                  <span>{showReplyRaw ? 'Hide code' : 'Show code'}</span>
                  {showReplyRaw ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>

              {showReplyRaw && (
                <textarea
                  readOnly
                  value={activeReplyQr}
                  onFocus={(e) => e.currentTarget.select()}
                  rows={3}
                  className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#F6F7F8] dark:bg-[#181A20] px-3 py-2 text-xs font-mono text-zinc-800 dark:text-zinc-200 outline-none resize-none break-all"
                />
              )}

              <div className="rounded-xl bg-[#F6F7F8] dark:bg-[#181A20] border border-zinc-200/80 dark:border-zinc-800 px-3.5 py-2.5 flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                <span>
                  Waiting for {joinPeer?.name || 'your peer'} to scan or paste your reply…
                </span>
              </div>
            </div>
          )}

          {joinError && (
            <p className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {joinError}
            </p>
          )}
        </div>
      )}
    </ModalShell>
  );
}
