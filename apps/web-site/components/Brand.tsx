export function Brand({ href, ariaLabel, compact = false }: { href: string; ariaLabel: string; compact?: boolean }) {
  return <a className={`brand${compact ? " brand-compact" : ""}`} href={href} aria-label={ariaLabel}>
    <span className="brand-wordmark">
      <span className="brand-name">Luma<em>TL</em></span>
      <small>БИБЛИОТЕКА ИГРОВЫХ ПЕРЕВОДОВ</small>
    </span>
  </a>;
}
