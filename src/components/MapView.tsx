import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Clock,
  Crosshair,
  ExternalLink,
  Flag,
  Layers,
  MapPin,
  Navigation,
  Square,
  X,
} from 'lucide-react';
import {
  LOCATION_INTERVALS,
  MAP_LAYER_LABELS,
  type MapLayerKey,
  type MeetupPin,
  type PeerLocation,
} from '../types';
import {
  compassBearing8,
  escapeHtml,
  formatIntervalLabel,
  formatMapDistance,
  formatTime,
  getInitials,
  gmapsDirUrl,
  gmapsPinUrl,
  haversineMeters,
} from '../utils';

interface MapViewProps {
  visible: boolean;
  myName: string;
  locSharing: boolean;
  myLoc: PeerLocation | null;
  peerLocs: PeerLocation[];
  meetupPin?: MeetupPin | null;
  locError: string | null;
  intervalSec: number;
  layer: MapLayerKey;
  onChangeInterval: (seconds: number) => void;
  onChangeLayer: (layer: MapLayerKey) => void;
  onRequestShare: () => void;
  onStopShare: () => void;
  onSetMeetupPin?: (lat: number, lng: number, label?: string) => void;
  onClearMeetupPin?: () => void;
}

function createBaseLayer(key: MapLayerKey): L.Layer {
  switch (key) {
    case 'hybrid':
      return L.layerGroup([
        L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 19, attribution: 'Tiles &copy; Esri' },
        ),
        L.tileLayer(
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 19, pane: 'overlayPane' },
        ),
      ]);
    case 'street':
      return L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, attribution: 'Tiles &copy; Esri' },
      );
    case 'osm':
      return L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      });
    case 'topo':
      return L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        maxZoom: 17,
        attribution: '&copy; OpenTopoMap (CC-BY-SA)',
      });
    case 'sat':
    default:
      return L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { maxZoom: 19, attribution: 'Tiles &copy; Esri' },
      );
  }
}

function buildPinIcon(label: string, variant: 'me' | 'peer' | 'meetup'): L.DivIcon {
  const cls =
    variant === 'me'
      ? 'peer-map-pin is-me'
      : variant === 'meetup'
        ? 'peer-map-pin is-meetup'
        : 'peer-map-pin';
  const text = variant === 'meetup' ? 'MEET' : escapeHtml(getInitials(label));
  return L.divIcon({
    className: '',
    html: `<div class="${cls}">${text}</div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    popupAnchor: [0, -16],
  });
}

function buildPopupHtml(
  loc: { name: string; lat: number; lng: number; acc?: number | null; ts: number },
  isMe: boolean,
  origin: { lat: number; lng: number } | null,
  subtitle?: string,
): string {
  const pinUrl = gmapsPinUrl(loc.lat, loc.lng);
  const dirUrl = !isMe ? gmapsDirUrl(loc.lat, loc.lng, origin) : '';
  const accText = loc.acc ? ` · ±${Math.round(loc.acc)} m` : '';
  let distHtml = '';
  if (!isMe && origin) {
    const dist = formatMapDistance(haversineMeters(origin.lat, origin.lng, loc.lat, loc.lng));
    const bearing = compassBearing8(origin.lat, origin.lng, loc.lat, loc.lng);
    distHtml = `<div class="peer-popup-meta">${escapeHtml(dist)} · ${escapeHtml(bearing)}</div>`;
  }
  return `<div class="peer-popup-body">
    <strong>${escapeHtml(loc.name)}${isMe ? ' (You)' : ''}</strong>
    ${subtitle ? `<div class="peer-popup-time">${escapeHtml(subtitle)}</div>` : ''}
    ${distHtml}
    <div class="peer-popup-meta">${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}${accText}</div>
    <div class="peer-popup-time">Updated ${escapeHtml(formatTime(loc.ts, true))}</div>
    <div class="peer-popup-links">
      <a href="${pinUrl}" target="_blank" rel="noopener noreferrer">Google Maps ↗</a>
      ${dirUrl ? `<a href="${dirUrl}" target="_blank" rel="noopener noreferrer">Directions</a>` : ''}
    </div>
  </div>`;
}

export function MapView({
  visible,
  myName,
  locSharing,
  myLoc,
  peerLocs,
  meetupPin = null,
  locError,
  intervalSec,
  layer,
  onChangeInterval,
  onChangeLayer,
  onRequestShare,
  onStopShare,
  onSetMeetupPin,
  onClearMeetupPin,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.Layer | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const centeredSelfRef = useRef(false);
  const layerRef = useRef(layer);
  layerRef.current = layer;

  const [placingMeetup, setPlacingMeetup] = useState(false);
  const placingMeetupRef = useRef(false);
  placingMeetupRef.current = placingMeetup;
  const onSetMeetupPinRef = useRef(onSetMeetupPin);
  onSetMeetupPinRef.current = onSetMeetupPin;

  const allLocations = useMemo(() => {
    const items: Array<{ key: string; loc: PeerLocation; isMe: boolean }> = [];
    if (locSharing && myLoc) {
      items.push({ key: 'me', loc: { ...myLoc, name: myName || 'You' }, isMe: true });
    }
    peerLocs.forEach((loc) => {
      items.push({ key: loc.id, loc, isMe: false });
    });
    return items;
  }, [locSharing, myLoc, myName, peerLocs]);

  const applyBaseLayer = useCallback(
    (key: MapLayerKey) => {
      const map = mapRef.current;
      if (!map) return;
      if (baseLayerRef.current) {
        map.removeLayer(baseLayerRef.current);
      }
      const next = createBaseLayer(key).addTo(map);
      baseLayerRef.current = next;

      let errCount = 0;
      const tileLayers = next instanceof L.LayerGroup ? next.getLayers() : [next];
      tileLayers.forEach((tl) => {
        tl.on('tileerror', () => {
          errCount += 1;
          if (key !== 'sat' && key !== 'hybrid' && errCount >= 4) {
            onChangeLayer('sat');
          }
        });
      });
    },
    [onChangeLayer],
  );

  // Lazily create Leaflet map the first time MapView becomes visible
  useEffect(() => {
    if (!visible) return;
    if (!mapRef.current && containerRef.current) {
      const map = L.map(containerRef.current, { zoomControl: true }).setView([22.5726, 88.3639], 12);
      map.on('click', (ev: L.LeafletMouseEvent) => {
        if (!placingMeetupRef.current) return;
        onSetMeetupPinRef.current?.(ev.latlng.lat, ev.latlng.lng, 'Meet here');
        setPlacingMeetup(false);
      });
      mapRef.current = map;
      applyBaseLayer(layerRef.current);
    }
    const timer = setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 60);
    return () => clearTimeout(timer);
  }, [visible, applyBaseLayer]);

  // Swap base layer when selection changes
  useEffect(() => {
    if (mapRef.current) {
      applyBaseLayer(layer);
    }
  }, [layer, applyBaseLayer]);

  // Cleanup map on unmount
  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      markersRef.current.clear();
    };
  }, []);

  // Sync markers whenever locations or shared meetup pin change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const origin = locSharing && myLoc ? { lat: myLoc.lat, lng: myLoc.lng } : null;
    const activeKeys = new Set<string>();

    allLocations.forEach(({ key, loc, isMe }) => {
      activeKeys.add(key);
      const html = buildPopupHtml(loc, isMe, origin);
      const variant = isMe ? 'me' : 'peer';
      const existing = markersRef.current.get(key);
      if (!existing) {
        const marker = L.marker([loc.lat, loc.lng], {
          icon: buildPinIcon(loc.name, variant),
        })
          .addTo(map)
          .bindPopup(html);
        markersRef.current.set(key, marker);
      } else {
        existing.setLatLng([loc.lat, loc.lng]);
        existing.setIcon(buildPinIcon(loc.name, variant));
        existing.setPopupContent(html);
      }
    });

    if (meetupPin) {
      const mKey = 'meetup';
      activeKeys.add(mKey);
      const html = buildPopupHtml(
        {
          name: meetupPin.label || 'Meet here',
          lat: meetupPin.lat,
          lng: meetupPin.lng,
          ts: meetupPin.ts,
        },
        false,
        origin,
        `Pinned by ${meetupPin.senderName}`,
      );
      const existing = markersRef.current.get(mKey);
      if (!existing) {
        const marker = L.marker([meetupPin.lat, meetupPin.lng], {
          icon: buildPinIcon(meetupPin.label || 'Meet here', 'meetup'),
        })
          .addTo(map)
          .bindPopup(html);
        markersRef.current.set(mKey, marker);
      } else {
        existing.setLatLng([meetupPin.lat, meetupPin.lng]);
        existing.setIcon(buildPinIcon(meetupPin.label || 'Meet here', 'meetup'));
        existing.setPopupContent(html);
      }
    }

    Array.from(markersRef.current.entries()).forEach(([key, marker]) => {
      if (!activeKeys.has(key)) {
        map.removeLayer(marker);
        markersRef.current.delete(key);
      }
    });

    if (locSharing && myLoc && !centeredSelfRef.current && visible) {
      centeredSelfRef.current = true;
      map.setView([myLoc.lat, myLoc.lng], 15);
    }
    if (!locSharing) {
      centeredSelfRef.current = false;
    }
  }, [allLocations, meetupPin, locSharing, myLoc, visible]);

  const handleFitPeers = () => {
    const map = mapRef.current;
    if (!map) return;
    const pts: [number, number][] = allLocations.map((i) => [i.loc.lat, i.loc.lng]);
    if (meetupPin) pts.push([meetupPin.lat, meetupPin.lng]);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setView(pts[0], 15);
    } else {
      map.fitBounds(pts, { padding: [48, 48] });
    }
  };

  const focusMarker = (key: string, lat: number, lng: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([lat, lng], Math.max(map.getZoom(), 15));
    markersRef.current.get(key)?.openPopup();
  };

  const origin = locSharing && myLoc ? { lat: myLoc.lat, lng: myLoc.lng } : null;

  return (
    <div className={`${visible ? 'flex' : 'hidden'} flex-1 min-h-0 flex-col bg-[#F6F7F8] dark:bg-[#090A0C]`}>
      {/* Full-bleed interactive map */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={containerRef}
          className={`absolute inset-0 z-0 ${placingMeetup ? 'cursor-crosshair' : ''}`}
        />

        {/* Floating top controls (offset past Leaflet zoom buttons) */}
        <div className="pointer-events-none absolute top-3 left-14 right-3 z-[400] flex flex-wrap items-center justify-between gap-2">
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            {locSharing ? (
              <button
                type="button"
                onClick={onStopShare}
                className="h-9 px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-medium inline-flex items-center gap-1.5 shadow-md shadow-black/20 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Stop sharing</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onRequestShare}
                className="h-9 px-3 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium inline-flex items-center gap-1.5 shadow-md shadow-black/20 transition-colors cursor-pointer whitespace-nowrap"
              >
                <MapPin className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Share live location</span>
              </button>
            )}

            {onSetMeetupPin && (
              <button
                type="button"
                onClick={() => setPlacingMeetup((v) => !v)}
                className={`h-9 px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 shadow-md shadow-black/10 transition-colors cursor-pointer whitespace-nowrap ${
                  placingMeetup
                    ? 'bg-rose-600 border-rose-500 text-white'
                    : 'bg-white/94 hover:bg-white text-zinc-900 border-zinc-200 dark:bg-[#111216]/94 dark:hover:bg-[#181A20] dark:text-zinc-100 dark:border-zinc-800 backdrop-blur-md'
                }`}
              >
                <Flag className="h-3.5 w-3.5" strokeWidth={1.85} />
                <span>{placingMeetup ? 'Tap map to pin…' : 'Set Meet pin'}</span>
              </button>
            )}

            {meetupPin && onClearMeetupPin && (
              <button
                type="button"
                onClick={onClearMeetupPin}
                title="Remove shared meetup pin"
                className="h-9 px-2.5 rounded-xl bg-white/94 hover:bg-white text-rose-600 border border-zinc-200 dark:bg-[#111216]/94 dark:hover:bg-[#181A20] dark:text-rose-400 dark:border-zinc-800 backdrop-blur-md text-xs font-medium inline-flex items-center gap-1 shadow-md shadow-black/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Clear pin</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleFitPeers}
              disabled={allLocations.length === 0 && !meetupPin}
              className="h-9 px-3 rounded-xl bg-white/94 hover:bg-white text-zinc-900 border border-zinc-200 dark:bg-[#111216]/94 dark:hover:bg-[#181A20] dark:text-zinc-100 dark:border-zinc-800 backdrop-blur-md text-xs font-medium inline-flex items-center gap-1.5 shadow-md shadow-black/10 disabled:opacity-50 disabled:pointer-events-none transition-colors cursor-pointer whitespace-nowrap"
            >
              <Crosshair className="h-3.5 w-3.5" strokeWidth={1.85} />
              <span>Fit pins</span>
            </button>

            <label
              className="relative inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/94 hover:bg-white pl-2.5 pr-2 border border-zinc-200 focus-within:border-zinc-400 dark:bg-[#111216]/94 dark:hover:bg-[#181A20] dark:border-zinc-800 dark:focus-within:border-zinc-600 backdrop-blur-md shadow-md shadow-black/10 transition-colors cursor-pointer"
              title="Update interval"
            >
              <Clock
                className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400"
                strokeWidth={1.85}
              />
              <span className="text-xs text-zinc-500 dark:text-zinc-400 whitespace-nowrap select-none">
                Update
              </span>
              <select
                aria-label="Location update interval"
                value={intervalSec}
                onChange={(e) => onChangeInterval(Number(e.target.value))}
                className="h-full bg-transparent pr-1 text-xs font-medium tabular-nums text-zinc-900 dark:text-zinc-100 outline-none cursor-pointer"
              >
                {LOCATION_INTERVALS.map((opt) => (
                  <option
                    key={opt.seconds}
                    value={opt.seconds}
                    className="bg-white text-zinc-950 dark:bg-[#111216] dark:text-zinc-100"
                  >
                    {opt.shortLabel}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="pointer-events-auto relative inline-flex items-center">
            <Layers
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400"
              strokeWidth={1.85}
            />
            <select
              aria-label="Map layer"
              value={layer}
              onChange={(e) => onChangeLayer(e.target.value as MapLayerKey)}
              className="h-9 pl-8 pr-7 rounded-xl bg-white/94 text-zinc-900 border border-zinc-200 dark:bg-[#111216]/94 dark:text-zinc-100 dark:border-zinc-800 backdrop-blur-md text-xs font-medium shadow-md shadow-black/10 outline-none cursor-pointer"
            >
              {(Object.keys(MAP_LAYER_LABELS) as MapLayerKey[]).map((key) => (
                <option
                  key={key}
                  value={key}
                  className="bg-white text-zinc-950 dark:bg-[#111216] dark:text-zinc-100"
                >
                  {MAP_LAYER_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Floating quiet status readout */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-[400] max-w-[calc(100%-9.5rem)] sm:max-w-[calc(100%-12rem)]">
          <div className="inline-flex max-w-full items-center gap-2 rounded-xl bg-white/92 dark:bg-[#111216]/92 backdrop-blur-md border border-zinc-200 dark:border-zinc-800 px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 shadow-sm">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                locError
                  ? 'bg-red-500'
                  : locSharing || peerLocs.length > 0 || meetupPin
                    ? 'bg-emerald-500'
                    : 'bg-zinc-400 dark:bg-zinc-600'
              }`}
              aria-hidden="true"
            />
            <span className="truncate tabular-nums">
              {placingMeetup
                ? 'Click anywhere on the map to set the shared Meet here pin'
                : locError
                  ? `Location error: ${locError}`
                  : locSharing
                    ? `Sharing every ${formatIntervalLabel(intervalSec, 'short')}${myLoc?.acc ? ` · ±${Math.round(myLoc.acc)} m` : ''}`
                    : peerLocs.length > 0
                      ? `${peerLocs.length} ${peerLocs.length === 1 ? 'peer' : 'peers'} sharing`
                      : meetupPin
                        ? `Meetup pin by ${meetupPin.senderName}`
                        : 'Location off'}
            </span>
          </div>
        </div>
      </div>

      {/* Compact active sharers & meetup pin strip */}
      <div className="shrink-0 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111216] px-4 py-2.5">
        {allLocations.length === 0 && !meetupPin ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            No live locations shared yet. Enable sharing to send coordinates directly to connected peers every {formatIntervalLabel(intervalSec, 'long')}, or set a Meet here pin.
          </p>
        ) : (
          <div className="flex items-center gap-5 overflow-x-auto thin-scroll py-0.5">
            {meetupPin && (() => {
              const distLabel = origin
                ? `${formatMapDistance(haversineMeters(origin.lat, origin.lng, meetupPin.lat, meetupPin.lng))} ${compassBearing8(origin.lat, origin.lng, meetupPin.lat, meetupPin.lng)}`
                : null;
              return (
                <div key="meetup" className="flex items-center gap-2.5 shrink-0 text-xs">
                  <button
                    type="button"
                    onClick={() => focusMarker('meetup', meetupPin.lat, meetupPin.lng)}
                    className="inline-flex items-center gap-2 text-left hover:opacity-75 transition-opacity cursor-pointer"
                  >
                    <span className="h-2 w-2 rounded-xs bg-rose-600 shrink-0" />
                    <span className="font-medium text-zinc-950 dark:text-zinc-100 whitespace-nowrap">
                      {meetupPin.label || 'Meet here'}
                    </span>
                    {distLabel ? (
                      <span className="font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400 tabular-nums whitespace-nowrap">
                        {distLabel}
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                        {meetupPin.lat.toFixed(4)}, {meetupPin.lng.toFixed(4)}
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-2 border-l border-zinc-200 dark:border-zinc-800 pl-2">
                    <a
                      href={gmapsPinUrl(meetupPin.lat, meetupPin.lng)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
                    >
                      <span>Maps</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={gmapsDirUrl(meetupPin.lat, meetupPin.lng, origin)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
                    >
                      <Navigation className="h-3 w-3" />
                      <span className="hidden sm:inline">Directions</span>
                    </a>
                  </div>
                </div>
              );
            })()}

            {allLocations.map(({ key, loc, isMe }) => {
              const distLabel =
                !isMe && origin
                  ? `${formatMapDistance(haversineMeters(origin.lat, origin.lng, loc.lat, loc.lng))} ${compassBearing8(origin.lat, origin.lng, loc.lat, loc.lng)}`
                  : null;
              return (
                <div
                  key={key}
                  className="flex items-center gap-2.5 shrink-0 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => focusMarker(key, loc.lat, loc.lng)}
                    className="inline-flex items-center gap-2 text-left hover:opacity-75 transition-opacity cursor-pointer"
                  >
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        isMe ? 'bg-emerald-500' : 'bg-blue-600'
                      }`}
                    />
                    <span className="font-medium text-zinc-950 dark:text-zinc-100 whitespace-nowrap">
                      {loc.name}
                      {isMe ? ' (You)' : ''}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                      {distLabel ? `${distLabel} · ` : ''}
                      {loc.lat.toFixed(4)}, {loc.lng.toFixed(4)}
                    </span>
                  </button>
                  <div className="flex items-center gap-2 border-l border-zinc-200 dark:border-zinc-800 pl-2">
                    <a
                      href={gmapsPinUrl(loc.lat, loc.lng)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
                    >
                      <span>Maps</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    {!isMe && (
                      <a
                        href={gmapsDirUrl(loc.lat, loc.lng, origin)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Directions to ${loc.name}`}
                        aria-label={`Directions to ${loc.name}`}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
                      >
                        <Navigation className="h-3 w-3" />
                        <span className="hidden sm:inline">Directions</span>
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
