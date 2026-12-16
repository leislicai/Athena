import { useId } from 'react'

/**
 * Athena brand mark: the prototype's Athena SVG inlined, so the package needs no
 * asset pipeline. Gradient ids stay scoped to this one page.
 *
 * The sphere gradient ends near `#293244`, which vanishes against a dark
 * canvas. Two adjustments keep it legible without redrawing the mark: an outer
 * glow in the brand violet, and a rim whose opacity steps up in dark mode.
 * Both read the Athena tokens so the two themes stay in one place.
 * @module @deepseek-ai/dsh-athena-client/client/shell/brand
 */

/** Rendered brand mark. */
export function BrandMark() {
  const uniq = useId().replace(/:/gu, '')
  return (
    <svg viewBox="0 0 96 96" width="30" height="30" role="img" aria-hidden="true" className="athena-brand">
      <defs>
        <linearGradient id={'athena-brand-base' + uniq} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#a28acb" />
          <stop offset="0.5" stopColor="#63518d" />
          <stop offset="1" stopColor="#293244" />
        </linearGradient>
        <radialGradient id={'athena-brand-shine' + uniq} cx="0.18" cy="0.1" r="0.9">
          <stop stopColor="#e0d1ff" stopOpacity="0.75" />
          <stop offset="1" stopColor="#8473be" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={'athena-brand-cyan' + uniq}>
          <stop stopColor="#70c5c5" stopOpacity="0.75" />
          <stop offset="1" stopColor="#4b7c8d" stopOpacity="0" />
        </radialGradient>
        {/* Halo sits behind the clipped group so it reads as light, not paint. */}
        <radialGradient id={'athena-brand-glow' + uniq}>
          <stop stopColor="var(--athena-accent, #6b4f96)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--athena-accent, #6b4f96)" stopOpacity="0" />
        </radialGradient>
        <clipPath id={'athena-brand-clip' + uniq}>
          <circle cx="48" cy="48" r="44" />
        </clipPath>
      </defs>
      <circle className="athena-brand-glow" cx="48" cy="48" r="48" fill={'url(#athena-brand-glow' + uniq + ')'} />
      <g clipPath={'url(#athena-brand-clip' + uniq + ')'}>
        <circle cx="48" cy="48" r="44" fill={'url(#athena-brand-base' + uniq + ')'} />
        <circle cx="35" cy="30" r="42" fill={'url(#athena-brand-shine' + uniq + ')'} />
        <circle cx="77" cy="70" r="37" fill={'url(#athena-brand-cyan' + uniq + ')'} />
        <ellipse cx="47" cy="57" rx="28" ry="34" fill="#302747" opacity="0.35" />
        <path d="M48 24C51 42 54 45 68 48C54 51 51 54 48 72C45 54 42 51 28 48C42 45 45 42 48 24Z" fill="#faf8ff" />
      </g>
      <circle className="athena-brand-rim" cx="48" cy="48" r="43.5" fill="none" stroke="#ffffff" strokeOpacity="0.25" />
    </svg>
  )
}
