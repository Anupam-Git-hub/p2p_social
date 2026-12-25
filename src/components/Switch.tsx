interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
  ariaLabel?: string;
  forceDark?: boolean;
}

export function Switch({ checked, onChange, id, ariaLabel, forceDark = false }: SwitchProps) {
  const trackClass = forceDark
    ? checked
      ? 'bg-[var(--m3-primary)] border-[var(--m3-primary)]'
      : 'bg-white/15 border-white/25'
    : checked
      ? 'bg-[var(--m3-primary)] border-[var(--m3-primary)]'
      : 'bg-[var(--m3-surface-high)] border-[var(--m3-outline)]';

  const thumbClass = forceDark
    ? checked
      ? 'translate-x-[21px] scale-100 bg-[var(--m3-on-primary)]'
      : 'translate-x-[4px] scale-[0.82] bg-zinc-200'
    : checked
      ? 'translate-x-[21px] scale-100 bg-[var(--m3-on-primary)]'
      : 'translate-x-[4px] scale-[0.82] bg-[var(--m3-outline)]';

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--m3-primary)] ${trackClass}`}
    >
      <span
        className={`pointer-events-none block h-4.5 w-4.5 rounded-full shadow-xs transition-transform duration-200 ${thumbClass}`}
      />
    </button>
  );
}
