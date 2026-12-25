interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className = '' }: BrandMarkProps) {
  return (
    <div
      style={{ width: size, height: size }}
      className={`grid shrink-0 place-items-center rounded-xl bg-[var(--m3-primary)] text-[var(--m3-on-primary)] shadow-sm shadow-[var(--m3-shadow-tint)] ${className}`}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.58)}
        height={Math.round(size * 0.58)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="7" cy="12" r="3" fill="currentColor" fillOpacity="0.22" />
        <circle cx="17" cy="7" r="3" fill="currentColor" fillOpacity="0.22" />
        <circle cx="17" cy="17" r="3" fill="currentColor" fillOpacity="0.22" />
        <path d="M9.8 10.6 14.2 8.4" />
        <path d="M9.8 13.4 14.2 15.6" />
      </svg>
    </div>
  );
}
