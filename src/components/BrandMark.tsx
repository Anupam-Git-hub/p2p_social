interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className = '' }: BrandMarkProps) {
  return (
    <div
      style={{ width: size, height: size }}
      className={`grid shrink-0 place-items-center rounded-lg bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950 ${className}`}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.56)}
        height={Math.round(size * 0.56)}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="7" cy="12" r="3.2" />
        <circle cx="17" cy="7" r="3.2" />
        <circle cx="17" cy="17" r="3.2" />
        <path d="M9.9 10.6 14.1 8.4" />
        <path d="M9.9 13.4 14.1 15.6" />
      </svg>
    </div>
  );
}
