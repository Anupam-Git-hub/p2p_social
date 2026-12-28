import { useEffect, useState } from 'react';
import {
  BookOpen,
  Compass,
  FileUp,
  Gamepad2,
  Globe,
  Lock,
  MapPin,
  MessageSquare,
  QrCode,
  Shield,
  Users,
  Video,
  Wifi,
} from 'lucide-react';
import { CF_LIMITS, CF_TURN_ENABLED, INLINE_FILE_MAX_BYTES } from '../types';
import { ModalShell } from './Modals';

type GuideTab = 'overview' | 'how-it-works' | 'privacy' | 'tips';

const TABS: ReadonlyArray<{ id: GuideTab; label: string }> = [
  { id: 'overview', label: 'UI & features' },
  { id: 'how-it-works', label: 'How it works' },
  { id: 'privacy', label: 'Privacy & policy' },
  { id: 'tips', label: 'Tips & limits' },
];

export function LobbyGuideModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<GuideTab>('overview');
  const inlineMb = Math.round(INLINE_FILE_MAX_BYTES / (1024 * 1024));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <ModalShell
      title="Welcome to P2P Room"
      subtitle="Everything you need to know about the interface, direct peer-to-peer connections, and your privacy."
      maxWidthClass="max-w-[660px]"
      onClose={onClose}
    >
      {/* Section switcher */}
      <div
        role="tablist"
        aria-label="Guide sections"
        className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-2xl bg-[var(--m3-surface-low)] border border-[var(--m3-outline-variant)]/60 p-1"
      >
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={`min-h-[36px] px-2.5 rounded-xl text-xs whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--m3-primary-container)] text-[var(--m3-on-primary-container)] font-semibold shadow-xs'
                  : 'font-medium text-[var(--m3-on-surface-variant)] hover:text-[var(--m3-on-surface)] m3-state'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab content */}
      <div className="mt-5 space-y-5 text-xs leading-relaxed text-[var(--m3-on-surface-variant)]">
        {tab === 'overview' && (
          <>
            <section className="space-y-3">
              <h3 className="font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                Home screen layout
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-[var(--m3-on-surface)] font-medium">
                    <Globe className="h-4 w-4 text-[var(--m3-primary)] shrink-0" />
                    <span>Live rooms directory</span>
                  </div>
                  <p>
                    Browse active public rooms hosted by other users. Search by title or host,
                    filter by topic category, or click any room to join or knock.
                  </p>
                </div>

                <div className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-[var(--m3-on-surface)] font-medium">
                    <Lock className="h-4 w-4 text-[var(--m3-primary)] shrink-0" />
                    <span>Create or join a room</span>
                  </div>
                  <p>
                    Enter your display name, pick a discovery method, choose Private or Public
                    visibility, set an optional passphrase, and enter your room.
                  </p>
                </div>
              </div>
            </section>

            <section className="pt-4 border-t border-[var(--m3-outline-variant)]/70 space-y-3">
              <h3 className="font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                Inside a room workspace
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex items-start gap-2.5">
                  <MessageSquare className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--m3-on-surface)]">Shared room &amp; DMs</div>
                    <p>
                      Send text, replies, emoji reactions, voice notes, and files to everyone in
                      the room or open a private 1-on-1 DM from the People sidebar.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Video className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--m3-on-surface)]">Voice, video &amp; screen</div>
                    <p>
                      Start multi-peer calls with camera, mic, device switching, and screen share.
                      A floating mini video follows you if you browse Chat, Map, or Game.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <MapPin className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--m3-on-surface)]">Live map</div>
                    <p>
                      Opt in to broadcast your live GPS pin directly to connected peers with your
                      chosen update interval and switch between Satellite, Street, and Topo layers.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Gamepad2 className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--m3-on-surface)]">Tic-Tac-Toe</div>
                    <p>
                      Challenge connected peers to Classic or Infinity mode right inside the room, or
                      play solo against the built-in bot while chatting.
                    </p>
                  </div>
                </div>
              </div>
            </section>

            <section className="pt-4 border-t border-[var(--m3-outline-variant)]/70 flex items-start gap-2.5">
              <Users className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
              <div>
                <div className="font-medium text-[var(--m3-on-surface)]">
                  Navigation, theme &amp; settings
                </div>
                <p>
                  Switch views from the left navigation rail (bottom bar on mobile). Use the top
                  swatches or Settings to pick any of the five Material color palettes (or choose a
                  custom seed color), toggle dark mode, set a chat wallpaper, or inspect live
                  connection diagnostics.
                </p>
              </div>
            </section>
          </>
        )}

        {tab === 'how-it-works' && (
          <>
            <section className="space-y-3">
              <h3 className="font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                Step-by-step connection flow
              </h3>
              <ol className="space-y-2.5">
                <li className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3.5">
                  <div className="font-medium text-[var(--m3-on-surface)]">
                    01. Discovery &amp; encrypted handshake
                  </div>
                  <p className="mt-1">
                    When you enter a room, devices discover each other via your chosen method and
                    exchange small WebRTC setup messages (SDP &amp; ICE network candidates). In
                    encrypted modes, signaling payloads are encrypted in your browser before leaving
                    your device.
                  </p>
                </li>
                <li className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3.5">
                  <div className="font-medium text-[var(--m3-on-surface)]">
                    02. Direct WebRTC peer-to-peer mesh
                  </div>
                  <p className="mt-1">
                    Once devices complete the handshake, they open direct WebRTC DataChannels and
                    encrypted SRTP/DTLS media streams straight between browsers. No central chat or
                    media server sits in the middle.
                  </p>
                </li>
                <li className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3.5">
                  <div className="font-medium text-[var(--m3-on-surface)]">
                    03. Same-Wi-Fi &amp; mobile data behavior
                  </div>
                  <p className="mt-1">
                    If two devices share the same Wi-Fi or local router, WebRTC prefers local LAN
                    routes so chat, files, and calls stay on your local network without consuming
                    your ISP&apos;s external internet data quota. Only the tiny initial setup uses
                    internet signaling.
                  </p>
                </li>
              </ol>
            </section>

            <section className="pt-4 border-t border-[var(--m3-outline-variant)]/70 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                Four discovery methods you can choose
              </h3>
              <div className="space-y-2">
                <div className="flex items-start gap-2.5">
                  <Compass className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <span className="font-medium text-[var(--m3-on-surface)]">
                      Encrypted Cloud Signaling (Recommended):
                    </span>{' '}
                    Fastest setup over Cloudflare WebSockets, supports Private and Public Live
                    rooms, and keeps handshakes encrypted end-to-end.
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <QrCode className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <span className="font-medium text-[var(--m3-on-surface)]">
                      Direct QR / Code Pairing (Zero Server):
                    </span>{' '}
                    Contacts no signaling server at all. Scan a QR code or paste an invite/reply
                    code once—media and screen shares renegotiate automatically afterward.
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Wifi className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <span className="font-medium text-[var(--m3-on-surface)]">
                      Encrypted Public Brokers / Legacy Unencrypted:
                    </span>{' '}
                    Fallback multi-broker MQTT signaling. Choose Encrypted Public Brokers over
                    Legacy mode whenever possible for private rooms.
                  </div>
                </div>
              </div>
            </section>
          </>
        )}

        {tab === 'privacy' && (
          <>
            <section className="rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-4 space-y-2">
              <div className="flex items-center gap-2 font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                <Shield className="h-4 w-4 text-[var(--m3-primary)] shrink-0" />
                <span>Privacy Policy &amp; Zero-Storage Promise</span>
              </div>
              <p>
                P2P Room has no user accounts, no analytics trackers, and no database for your
                conversations. Chat messages, voice notes, transferred files, and live coordinates
                exist strictly in your browser&apos;s temporary memory while you are in a room and are
                cleared when you leave or close the tab.
              </p>
            </section>

            <section className="space-y-3">
              <div className="space-y-1">
                <h4 className="font-medium text-[var(--m3-on-surface)]">
                  What signaling servers can and cannot see
                </h4>
                <p>
                  Signaling servers only relay short-lived connection setup messages (and public
                  directory room titles/counts if you intentionally publish a Public room). They
                  cannot read your messages, see your files, hear your calls, or access your GPS
                  coordinates.
                </p>
              </div>

              <div className="space-y-1">
                <h4 className="font-medium text-[var(--m3-on-surface)]">
                  Network IP addresses, VPNs &amp; NAT limits
                </h4>
                <p>
                  {CF_TURN_ENABLED
                    ? 'Direct peer-to-peer connections expose your IP address to connected peers unless a TURN relay or VPN masks it.'
                    : 'This app runs direct peer-to-peer without a central TURN media relay. Connecting directly with another person reveals your network IP address to peers in that room.'}{' '}
                  For public rooms with strangers, use a VPN or Cloudflare WARP to mask your real IP.
                  Note that very strict firewalls, carrier CGNAT, or two peers behind identical
                  restrictive VPNs can sometimes block direct WebRTC connections.
                </p>
              </div>

              <div className="space-y-1">
                <h4 className="font-medium text-[var(--m3-on-surface)]">
                  End-to-end encryption &amp; Safety Fingerprints (SAS)
                </h4>
                <p>
                  WebRTC encrypts all peer streams and data channels with DTLS. Adding an optional
                  passphrase protects room handshakes further. Inside any room, click the
                  connection indicator in the sidebar footer to compare your Safety Fingerprint (SAS)
                  words or numeric code with a peer out-of-band.
                </p>
              </div>

              <div className="space-y-1">
                <h4 className="font-medium text-[var(--m3-on-surface)]">
                  Local browser data &amp; instant wipe
                </h4>
                <p>
                  Only your chosen nickname, theme, color palette, video preferences, blocked peer
                  IDs, and one-time location sharing consent are stored locally in your browser via
                  <code className="mx-1 font-mono text-[11px] text-[var(--m3-on-surface)]">
                    localStorage
                  </code>
                  so you don&apos;t have to re-enter them. You can erase all local data anytime using{' '}
                  <strong className="font-medium text-[var(--m3-on-surface)]">
                    Wipe local session
                  </strong>{' '}
                  inside Settings.
                </p>
              </div>
            </section>
          </>
        )}

        {tab === 'tips' && (
          <>
            <section className="space-y-3">
              <h3 className="font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                Practical tips for smooth sessions
              </h3>
              <div className="space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <FileUp className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--m3-on-surface)]">
                      Sending small vs. huge files
                    </div>
                    <p>
                      Files up to {inlineMb} MB stream straight into chat. Larger files prompt the
                      recipient with Accept / Decline and can stream directly to disk (OPFS / File
                      System Access) with pause and resume support so browser memory stays low.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <Users className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--m3-on-surface)]">
                      Room privacy &amp; host controls
                    </div>
                    <p>
                      Choose <strong className="font-medium text-[var(--m3-on-surface)]">Private</strong>{' '}
                      for unlisted invite-only rooms, <strong className="font-medium text-[var(--m3-on-surface)]">Public · Knock</strong>{' '}
                      to approve newcomers individually, or <strong className="font-medium text-[var(--m3-on-surface)]">Public · Open</strong>{' '}
                      for instant drop-in chat. Hosts can kick, block, or transfer host role from the
                      People sidebar.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <BookOpen className="h-4 w-4 mt-0.5 text-[var(--m3-primary)] shrink-0" />
                  <div>
                    <div className="font-medium text-[var(--m3-on-surface)]">
                      Room history sync
                    </div>
                    <p>
                      Since no server stores chat history, late joiners start with an empty chat
                      unless an existing peer approves a direct encrypted history share (configurable
                      under Settings → Room history requests).
                    </p>
                  </div>
                </div>
              </div>
            </section>

            <section className="pt-4 border-t border-[var(--m3-outline-variant)]/70 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-[var(--m3-on-surface)]">
                Cloudflare signaling free-tier limits
              </h3>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-2xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] p-3.5">
                <div>
                  <dt className="text-[11px] text-[var(--m3-on-surface-variant)]">Daily signaling</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)] tabular-nums">
                    {CF_LIMITS.requestsPerDay}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--m3-on-surface-variant)]">Room capacity</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)] tabular-nums">
                    Max {CF_LIMITS.maxPeersPerRoom} peers per room
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--m3-on-surface-variant)]">Socket rate limit</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)] tabular-nums">
                    {CF_LIMITS.rateLimit}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[var(--m3-on-surface-variant)]">P2P media &amp; files</dt>
                  <dd className="font-medium text-[var(--m3-on-surface)]">
                    Unlimited (direct device-to-device)
                  </dd>
                </div>
              </dl>
              <p className="text-[11px]">
                {CF_LIMITS.resetTime}. Need zero server limits altogether? Pick Direct QR / Code
                Pairing.
              </p>
            </section>
          </>
        )}
      </div>

      <div className="mt-6 flex items-center justify-end">
        <button
          type="button"
          onClick={onClose}
          className="h-10 px-5 rounded-xl m3-fab text-sm font-medium cursor-pointer"
        >
          Got it
        </button>
      </div>
    </ModalShell>
  );
}
