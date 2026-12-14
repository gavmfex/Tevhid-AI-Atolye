import { useId } from 'react'

/** Tevhid AI Atölye işareti: yumuşak köşeli altıgen atölyede ışıklı merkeze bağlı ajan ağı. Renkleri uygulama ikonununkiler
 * (desktop/icon.svg): her görünümde ve vurgu renginde aynı kalır, tema rengini izlemez. */
export default function BrandLogo({ size = 64 }: { size?: number; animated?: boolean }) {
  const id = useId()
  return <svg className="brand-logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
    <defs>
      <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffa424" />
        <stop offset=".5" stopColor="#ff8c12" />
        <stop offset="1" stopColor="#ee6f08" />
      </linearGradient>
      <linearGradient id={`${id}-node`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ffa51f" />
        <stop offset="1" stopColor="#f57a0c" />
      </linearGradient>
      <radialGradient id={`${id}-orb`} cx=".45" cy=".4" r=".65">
        <stop offset="0" stopColor="#ffc42e" />
        <stop offset=".6" stopColor="#ffa21c" />
        <stop offset="1" stopColor="#fb8a10" />
      </radialGradient>
      <radialGradient id={`${id}-glow`} cx=".5" cy=".5" r=".5">
        <stop offset="0" stopColor="#ff8a14" stopOpacity=".55" />
        <stop offset=".5" stopColor="#d9610a" stopOpacity=".22" />
        <stop offset="1" stopColor="#b84f05" stopOpacity="0" />
      </radialGradient>
    </defs>
    <path d="M62.21,30.20 Q63.25,32.00 62.21,33.80 L48.66,57.26 Q47.62,59.06 45.55,59.06 L18.45,59.06 Q16.38,59.06 15.34,57.26 L1.79,33.80 Q0.75,32.00 1.79,30.20 L15.34,6.74 Q16.37,4.94 18.45,4.94 L45.55,4.94 Q47.62,4.94 48.66,6.74 Z" fill={`url(#${id}-rim)`} />
    <path d="M59.96,30.55 Q60.80,32.00 59.96,33.45 L47.24,55.49 Q46.40,56.94 44.72,56.94 L19.28,56.94 Q17.60,56.94 16.76,55.49 L4.04,33.45 Q3.20,32.00 4.04,30.55 L16.76,8.51 Q17.60,7.06 19.28,7.06 L44.72,7.06 Q46.40,7.06 47.24,8.51 Z" fill="#0d0c0b" />
    <circle cx="32" cy="32" r="16.5" fill={`url(#${id}-glow)`} />
    {/* Ajanlar ışıklı merkeze bağlı */}
    <g stroke="#ff8f16" strokeWidth="1.3">
      <line x1="32" y1="32" x2="32.00" y2="14.75" />
      <line x1="32" y1="32" x2="44.20" y2="19.80" />
      <line x1="32" y1="32" x2="49.25" y2="32.00" />
      <line x1="32" y1="32" x2="44.20" y2="44.20" />
      <line x1="32" y1="32" x2="32.00" y2="49.25" />
      <line x1="32" y1="32" x2="19.80" y2="44.20" />
      <line x1="32" y1="32" x2="14.75" y2="32.00" />
      <line x1="32" y1="32" x2="19.80" y2="19.80" />
    </g>
    <circle cx="32.00" cy="14.75" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="44.20" cy="19.80" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="49.25" cy="32.00" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="44.20" cy="44.20" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="32.00" cy="49.25" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="19.80" cy="44.20" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="14.75" cy="32.00" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="19.80" cy="19.80" r="3.3" fill={`url(#${id}-node)`} />
    <circle cx="32" cy="32" r="6.3" fill={`url(#${id}-orb)`} />
  </svg>
}
