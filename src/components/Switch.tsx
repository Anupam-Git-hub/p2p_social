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
      ? 'bg-zinc-100'
      : 'bg-zinc-700'
    : checked
      ? 'bg-zinc-950 dark:bg-zinc-100'
      : 'bg-zinc-200 dark:bg-zinc-700';

  const thumbClass = forceDark
    ? checked
      ? 'translate-x-[22px] bg-zinc-950'
      : 'translate-x-[3px] bg-zinc-200'
    : checked
      ? 'translate-x-[22px] bg-white dark:bg-zinc-950'
      : 'translate-x-[3px] bg-white dark:bg-zinc-200';

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${trackClass}`}
    >
      <span
        className={`pointer-events-none block h-4.5 w-4.5 rounded-full shadow-xs transition-transform duration-200 ${thumbClass}`}
      />
    </button>
  );
}
