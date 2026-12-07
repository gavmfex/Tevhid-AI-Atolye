import type { CSSProperties } from 'react'
import { Icon } from './Icons'
import './ultra-job-icon.css'

type Glyph = {
  colors: [neon: string, neonBright: string, neonDay: string]
  neon: string[]
}

const glyphs: Record<string, Glyph> = {
  palette: {
    colors: ['#e1a9ff', '#f7e0ff', '#763ea8'],
    neon: [
      'M39 30c4-2 7-6 6-11C43 7 29 2 18 7 7 11 2 21 6 32c3 8 12 12 19 11',
      'M14 22h.1m5-7h.1m8-3h.1m8 4h.1m-9 18 13-15 4 4-13 15-7 3Zm10-12 4 4',
    ],
  },
  box: {
    colors: ['#5dfcf1', '#c1fffe', '#087278'],
    neon: [
      'm24 3 19 11v20L24 45 5 34V14Z',
      'M5 14l19 11 19-11M24 25v20m-8-35 19 11',
    ],
  },
  layout: {
    colors: ['#b9fa63', '#e8ff9a', '#497316'],
    neon: [
      'M5 8h38v33H5Z',
      'M5 17h38M16 17v24m-7-29h.1m5 0h.1M22 23h14m-14 6h9',
    ],
  },
  sound: {
    colors: ['#ff7fcb', '#ffd1ec', '#a31772'],
    neon: [
      'M5 18h9l12-9v30l-12-9H5Z',
      'M33 17c5 3 5 11 0 14m5-19c9 6 9 18 0 24',
    ],
  },
  code: {
    colors: ['#77aeff', '#d1e2ff', '#265aaa'],
    neon: [
      'm17 12-11 12 11 12m14-24 11 12-11 12',
      'm28 7-8 34',
    ],
  },
  research: {
    colors: ['#ffb66f', '#fff0ae', '#8d460e'],
    neon: [
      'M34 19a15 15 0 1 1-30 0 15 15 0 0 1 30 0Z',
      'm30 30 14 14m-31-25a6 6 0 0 1 6-6',
    ],
  },
  terrain: {
    colors: ['#a6ee70', '#e6ffc6', '#48691c'],
    neon: [
      'M3 40 15 21l6 6L30 9l15 31Z',
      'm25 20 5-4 5 5M8 34l7-5',
    ],
  },
  bone: {
    colors: ['#ffae8a', '#ffe2be', '#9d421c'],
    neon: [
      'M32 40 12 20a6 6 0 1 1-5-10 6 6 0 1 1 11 1l19 19a6 6 0 1 1 6 10 6 6 0 1 1-11 0Z',
      'm16 16 16 16',
    ],
  },
  package: {
    colors: ['#ffc476', '#fff0bd', '#8e4c1b'],
    neon: [
      'M8 19v23h32V19M8 19l-6-8 15-6 7 8 7-8 15 6-6 8-16-6Zm16-6v29',
      'M13 28h6',
    ],
  },
  emoji: {
    colors: ['#ffdc61', '#fff6b6', '#795900'],
    neon: [
      'M44 24a20 20 0 1 1-40 0 20 20 0 0 1 40 0Z',
      'M14 19h.1m20 0h.1m-19 9q9 12 18 0',
    ],
  },
  book: {
    colors: ['#8fd9ff', '#d8f1ff', '#316985'],
    neon: [
      'M24 13Q14 5 4 8v30q10-3 20 5 10-8 20-5V8q-10-3-20 5Zm0 0v30',
      'm10 16 8 3m-8 5 8 3m12-8 8-3m-8 11 8-3',
    ],
  },
  bug: {
    colors: ['#ff8c9e', '#ffd6d9', '#973a55'],
    neon: [
      'M13 21c0-8 4-12 11-12s11 4 11 12v8c0 9-5 14-11 14s-11-5-11-14Z',
      'm16 8-4-5m20 5 4-5M4 14l9 6M4 34l9-6m22-8 9-6m-9 14 9 6M13 20h22m-11 0v22',
    ],
  },
  gamepad: {
    colors: ['#bfa9ff', '#efddff', '#634d9a'],
    neon: [
      'M13 11h22c5 0 8 3 9 8l2 13c1 7-4 10-9 6l-5-5H16l-5 5c-5 4-10 1-9-6l2-13c1-5 4-8 9-8Z',
      'M13 17v11m-5-6h10m13-3h.1m7 7h.1',
    ],
  },
  video: {
    colors: ['#fab2df', '#ffdaf0', '#963a71'],
    neon: [
      'M8 10h20a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V15a5 5 0 0 1 5-5Zm25 9 11-7v24l-11-7',
      'm15 17 11 7-11 7Z',
    ],
  },
  plan: {
    colors: ['#f5c78c', '#fff0c2', '#81561f'],
    neon: [
      'M17 8H9v36h30V8h-8M17 4h14v10H17Z',
      'm14 24 3 3 5-6m-8 14 3 3 5-6m5-8h7m-7 11h7',
    ],
  },
  sparkle: {
    colors: ['#ffce83', '#fff0c1', '#875521'],
    neon: [
      'm22 5 5 13 13 5-13 5-5 13-5-13-13-5 13-5Z',
      'm39 30 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z',
    ],
  },
}

export function UltraJobIcon({ name, size }: { name: string; size: number }) {
  if (!Object.prototype.hasOwnProperty.call(glyphs, name)) return <Icon name={name} size={size} />

  const glyph = glyphs[name]
  const [neon, neonBright, neonDay] = glyph.colors
  const style = {
    '--job-neon': neon, '--job-neon-bright': neonBright, '--job-neon-day': neonDay,
  } as CSSProperties

  return <svg className="ut-job-icon" data-ultra-job-icon={name} width={size} height={size} viewBox="0 0 48 48" style={style} aria-hidden="true">
    <g className="ut-job-neon">
      {glyph.neon.map((path, index) => <path key={path} className={index ? 'ut-job-neon-detail' : undefined} d={path} />)}
    </g>
  </svg>
}
