import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, QrCode, Share2 } from 'lucide-react';
import QRCode from 'qrcode';
import { ModalShell } from './Modals';

interface InviteQrModalProps {
  roomLabel: string;
  roomCode: string | null;
  inviteUrl: string | null;
  hasPassphrase: boolean;
  onCopyUrl: () => void;
  onCopyCode: () => void;
  onClose: () => void;
}

export function InviteQrModal({
  roomLabel,
  roomCode,
  inviteUrl,
  hasPassphrase,
  onCopyUrl,
  onCopyCode,
  onClose,
}: InviteQrModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [renderError, setRenderError] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const qrValue = inviteUrl || roomCode || '';

  useEffect(() => {
    setRenderError(false);
    if (!qrValue || !canvasRef.current) return;
    let cancelled = false;
    QRCode.toCanvas(canvasRef.current, qrValue, {
      width: 224,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#141724', light: '#FFFFFF' },
    }).catch(() => {
      if (!cancelled) setRenderError(true);
    });
    return () => {
      cancelled = true;
    };
  }, [qrValue]);

  const handleCopyUrl = () => {
    onCopyUrl();
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const handleCopyCode = () => {
    onCopyCode();
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleNativeShare = async () => {
    if (!inviteUrl || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: 'Join P2P Room',
        text: hasPassphrase
          ? `Join my encrypted P2P Room (${roomLabel}).`
          : `Join my P2P Room (${roomLabel}).`,
        url: inviteUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const canShare = Boolean(inviteUrl && typeof navigator !== 'undefined' && typeof navigator.share === 'function');

  return (
    <ModalShell
      title="Invite to room"
      subtitle={
        hasPassphrase
          ? 'The QR code and link include your room key so friends join with one scan.'
          : 'Scan from another device or copy the link to join this room directly.'
      }
      maxWidthClass="max-w-[390px]"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-[var(--m3-on-surface-variant)]">Active room</div>
            <div className="font-mono text-sm font-medium text-[var(--m3-on-surface)] truncate">
              {roomLabel}
            </div>
          </div>
          {hasPassphrase && (
            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
              Key included
            </span>
          )}
        </div>

        {qrValue && !renderError ? (
          <div className="flex justify-center">
            <div className="inline-flex rounded-3xl bg-white p-3 border border-[var(--m3-outline-variant)] shadow-xs">
              <canvas
                ref={canvasRef}
                aria-label={`QR code to join ${roomLabel}`}
                className="block rounded-xl"
              />
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-4 py-6 text-center">
            <QrCode className="h-6 w-6 mx-auto text-[var(--m3-on-surface-variant)]" strokeWidth={1.6} />
            <p className="mt-2 text-xs text-[var(--m3-on-surface-variant)]">
              Host this page over HTTPS to generate a clickable QR invite link.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2">
          {inviteUrl && (
            <button
              type="button"
              onClick={handleCopyUrl}
              className="h-10 px-4 rounded-xl m3-fab text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedUrl ? (
                <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
              ) : (
                <Link2 className="h-3.5 w-3.5" strokeWidth={2} />
              )}
              <span>{copiedUrl ? 'Copied link' : 'Copy link'}</span>
            </button>
          )}

          {roomCode && (
            <button
              type="button"
              onClick={handleCopyCode}
              className="h-10 px-3.5 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedCode ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2.2} />
              ) : (
                <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
              )}
              <span>{copiedCode ? 'Copied code' : 'Copy code'}</span>
            </button>
          )}

          {canShare && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="h-10 px-3.5 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] text-[var(--m3-on-surface)] m3-state text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Share2 className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>Share</span>
            </button>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
