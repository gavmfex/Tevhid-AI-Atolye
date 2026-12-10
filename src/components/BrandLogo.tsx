import { useId } from 'react'

/** Tevhid AI Atölye işareti: altıgen atölyede parlayan merkeze bağlı ajan ağı. Tema renklerini izler. */
export default function BrandLogo({ size = 64 }: { size?: number; animated?: boolean }) {
  const id = useId()
  return <svg className="brand-logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ display: 'block', flexShrink: 0 }}>
    <defs>
      <linearGradient id={`${id}-frame`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" style={{ stopColor: 'var(--accent-bright)' }} />
        <stop offset=".45" style={{ stopColor: 'var(--accent)' }} />
        <stop offset="1" style={{ stopColor: 'var(--accent2)' }} />
      </linearGradient>
      <radialGradient id={`${id}-node`} cx=".38" cy=".32" r=".75">
        <stop offset="0" style={{ stopColor: 'var(--accent-bright)' }} />
        <stop offset="1" style={{ stopColor: 'var(--accent)' }} />
      </radialGradient>
      <radialGradient id={`${id}-orb`} cx=".42" cy=".38" r=".7">
        <stop offset="0" stopColor="#fffbe6" />
        <stop offset=".35" style={{ stopColor: 'var(--accent-bright)' }} />
        <stop offset="1" style={{ stopColor: 'var(--accent)' }} />
      </radialGradient>
      <radialGradient id={`${id}-glow`} cx=".5" cy=".5" r=".5">
        <stop offset="0" style={{ stopColor: 'var(--accent-bright)', stopOpacity: .7 }} />
        <stop offset="1" style={{ stopColor: 'var(--accent)', stopOpacity: 0 }} />
      </radialGradient>
    </defs>
    <polygon points="63.25,32.00 47.62,59.06 16.38,59.06 0.75,32.00 16.37,4.94 47.62,4.94" fill={`url(#${id}-frame)`} strokeLinejoin="round" />
    <polygon points="58.25,32.00 45.12,54.73 18.88,54.73 5.75,32.00 18.87,9.27 45.12,9.27" fill="#0b0a09" />
    <circle cx="32" cy="32" r="18" fill={`url(#${id}-glow)`} />
    {/* Ajanlar merkeze bağlı */}
    <g style={{ stroke: 'var(--accent)' }} strokeWidth="2.25" strokeLinecap="round">
      <line x1="32" y1="32" x2="32.00" y2="15.25" />
      <line x1="32" y1="32" x2="43.84" y2="20.16" />
      <line x1="32" y1="32" x2="48.75" y2="32.00" />
      <line x1="32" y1="32" x2="43.84" y2="43.84" />
      <line x1="32" y1="32" x2="32.00" y2="48.75" />
      <line x1="32" y1="32" x2="20.16" y2="43.84" />
      <line x1="32" y1="32" x2="15.25" y2="32.00" />
      <line x1="32" y1="32" x2="20.16" y2="20.16" />
    </g>
    <circle cx="32.00" cy="15.25" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="43.84" cy="20.16" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="48.75" cy="32.00" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="43.84" cy="43.84" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="32.00" cy="48.75" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="20.16" cy="43.84" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="15.25" cy="32.00" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="20.16" cy="20.16" r="3.75" fill={`url(#${id}-node)`} />
    <circle cx="32" cy="32" r="6.5" fill={`url(#${id}-orb)`} />
    <ellipse cx="30.1" cy="29.1" rx="2.75" ry="1.5" fill="#fff" opacity=".6" />
  </svg>
}
