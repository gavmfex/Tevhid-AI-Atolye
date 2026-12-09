import { useId } from 'react'

/** Tevhid AI Atölye işareti: tema renklerini izleyen çekiç-T monogramı. */
export default function BrandLogo({ size = 64 }: { size?: number; animated?: boolean }) {
  const id = useId()
  return <svg className="brand-logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
    <defs>
      <linearGradient id={`${id}-tile`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" style={{ stopColor: 'var(--accent-bright)' }} />
        <stop offset=".55" style={{ stopColor: 'var(--accent)' }} />
        <stop offset="1" style={{ stopColor: 'var(--accent2)' }} />
      </linearGradient>
    </defs>
    <rect x="4" y="4" width="56" height="56" rx="16" fill={`url(#${id}-tile)`} />
    <rect x="4.5" y="4.5" width="55" height="55" rx="15.5" fill="none" stroke="#fff" strokeOpacity=".25" />
    {/* Çekiç başı = T'nin üst çizgisi, sap = gövde */}
    <path d="M15 17.5a3 3 0 0 1 3-3h24.5l6.5 5.5-6.5 5.5H18a3 3 0 0 1-3-3Z" style={{ fill: 'var(--bg-deep)' }} />
    <rect x="27.5" y="24" width="9" height="26" rx="3" style={{ fill: 'var(--bg-deep)' }} />
    {/* Kıvılcım */}
    <path d="M47 38l1.6 3.9 3.9 1.6-3.9 1.6L47 49l-1.6-3.9-3.9-1.6 3.9-1.6Z" style={{ fill: 'var(--bg-deep)' }} opacity=".85" />
  </svg>
}
