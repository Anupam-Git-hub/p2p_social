import { useEffect, useState } from 'react';
import { Pipette } from 'lucide-react';
import { DEFAULT_CUSTOM_COLOR, normalizeHexColor } from '../theme';

const QUICK_SEEDS = [
  { hex: '#B45309', label: 'Amber' },
  { hex: '#BE123C', label: 'Crimson' },
  { hex: '#0284C7', label: 'Sky' },
  { hex: '#0D9488', label: 'Lagoon' },
  { hex: '#CA8A04', label: 'Gold' },
  { hex: '#DB2777', label: 'Rose' },
  { hex: '#4F46E5', label: 'Electric' },
  { hex: '#475569', label: 'Slate' },
];

export const CUSTOM_RING_GRADIENT =
  'conic-gradient(from 0deg, #EF4444, #F59E0B, #10B981, #06B6D4, #3B82F6, #8B5CF6, #EC4899, #EF4444)';

interface CustomColorControlProps {
  value: string;
  onChange: (hex: string) => void;
  compact?: boolean;
}

export function CustomColorControl({
  value,
  onChange,
  compact = false,
}: CustomColorControlProps) {
  const normalized = normalizeHexColor(value) || DEFAULT_CUSTOM_COLOR;
  const [hexDraft, setHexDraft] = useState(normalized);

  useEffect(() => {
    setHexDraft(normalized);
  }, [normalized]);

  const handleDraftChange = (raw: string) => {
    const cleaned = raw.startsWith('#') ? raw : `#${raw}`;
    setHexDraft(cleaned.slice(0, 7).toUpperCase());
    const valid = normalizeHexColor(cleaned);
    if (valid) {
      onChange(valid);
    }
  };

  const handleDraftBlur = () => {
    const valid = normalizeHexColor(hexDraft);
    if (valid) {
      setHexDraft(valid);
      onChange(valid);
    } else {
      setHexDraft(normalized);
    }
  };

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="flex items-center gap-2.5">
        <label
          title="Pick a custom seed color"
          className="relative h-9 w-9 shrink-0 rounded-xl border border-[var(--m3-outline-variant)] overflow-hidden cursor-pointer shadow-xs grid place-items-center"
          style={{ backgroundColor: normalized }}
        >
          <input
            type="color"
            aria-label="Custom seed color picker"
            value={normalized}
            onChange={(e) => {
              const valid = normalizeHexColor(e.target.value);
              if (valid) onChange(valid);
            }}
            className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
          />
          <Pipette className="h-3.5 w-3.5 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)] pointer-events-none" />
        </label>

        <input
          type="text"
          inputMode="text"
          aria-label="Custom seed hex color"
          value={hexDraft}
          onChange={(e) => handleDraftChange(e.target.value)}
          onBlur={handleDraftBlur}
          maxLength={7}
          spellCheck={false}
          className="min-w-0 flex-1 h-9 rounded-xl border border-[var(--m3-outline-variant)] bg-[var(--m3-surface-low)] px-2.5 font-mono text-xs uppercase text-[var(--m3-on-surface)] outline-none focus:border-[var(--m3-primary)]"
        />
      </div>

      <div className="grid grid-cols-8 gap-1.5" role="group" aria-label="Quick seed colors">
        {QUICK_SEEDS.map((seed) => {
          const active = normalized === seed.hex;
          return (
            <button
              key={seed.hex}
              type="button"
              aria-label={seed.label}
              title={seed.label}
              onClick={() => onChange(seed.hex)}
              style={{ backgroundColor: seed.hex }}
              className={`h-5 w-full rounded-full transition-transform cursor-pointer hover:scale-110 ${
                active
                  ? 'ring-2 ring-[var(--m3-on-surface)] ring-offset-1 ring-offset-[var(--m3-surface-card)]'
                  : 'ring-1 ring-black/10'
              }`}
            />
          );
        })}
      </div>

      {!compact && (
        <div className="flex items-center gap-2 pt-0.5 text-[11px] text-[var(--m3-on-surface-variant)]">
          <span
            className="h-4 w-4 rounded-md shrink-0 border border-black/10"
            style={{ backgroundColor: 'var(--m3-primary)' }}
            title="Primary"
          />
          <span
            className="h-4 w-4 rounded-md shrink-0 border border-black/10"
            style={{ backgroundColor: 'var(--m3-primary-container)' }}
            title="Tonal container"
          />
          <span
            className="h-4 w-4 rounded-md shrink-0 border border-[var(--m3-outline-variant)]"
            style={{ backgroundColor: 'var(--m3-surface-container)' }}
            title="Surface"
          />
          <span className="truncate">Auto-tuned for light &amp; dark contrast</span>
        </div>
      )}
    </div>
  );
}
