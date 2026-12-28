import { useState } from 'react';
import { Download, Share, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { ModalShell } from './Modals';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  // Hide inside standalone file:// HTML copies where PWAs cannot install
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install P2P Room app"
        title="Install app"
        className={
          compact
            ? 'grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)] m3-state cursor-pointer'
            : 'h-9 px-3.5 rounded-xl bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)] m3-state text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer'
        }
      >
        <Download className="h-4 w-4 shrink-0" strokeWidth={1.9} />
        {!compact && <span>Install app</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install P2P Room on iOS"
          title="Add to Home Screen"
          className={
            compact
              ? 'grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)] m3-state cursor-pointer'
              : 'h-9 px-3.5 rounded-xl bg-[var(--m3-secondary-container)] text-[var(--m3-on-secondary-container)] m3-state text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer'
          }
        >
          <Share className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
          {!compact && <span>Install</span>}
        </button>

        {showIOSGuide && (
          <ModalShell
            title="Install on iPhone or iPad"
            subtitle="Add P2P Room to your home screen for quick full-screen access."
            maxWidthClass="max-w-sm"
            onClose={() => setShowIOSGuide(false)}
          >
            <ol className="space-y-2.5 text-sm leading-relaxed text-[var(--m3-on-surface-variant)]">
              <li className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3">
                1. Tap the <strong className="font-medium text-[var(--m3-on-surface)]">Share</strong>{' '}
                button in Safari&apos;s toolbar.
              </li>
              <li className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3">
                2. Scroll down and tap{' '}
                <strong className="font-medium text-[var(--m3-on-surface)]">
                  Add to Home Screen
                </strong>
                .
              </li>
              <li className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3">
                3. Tap <strong className="font-medium text-[var(--m3-on-surface)]">Add</strong> in
                the top-right corner.
              </li>
            </ol>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="h-10 px-5 rounded-xl m3-fab text-sm font-medium cursor-pointer"
              >
                Got it
              </button>
            </div>
          </ModalShell>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4 left-4 z-[920] flex items-center gap-2 rounded-2xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/90 px-3.5 py-2 text-xs font-medium text-amber-900 dark:text-amber-100 m3-elevated"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      <span>Offline — local LAN P2P and cached UI remain available</span>
    </div>
  );
}
