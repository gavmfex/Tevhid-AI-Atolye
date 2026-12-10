import type { CSSProperties } from 'react'
import type { AgentId } from './types'
import BrandLogo from '../components/BrandLogo'

export function AgentLogo({ agent, size = 18 }: { agent: AgentId; size?: number }) {
  if (agent === 'claude') return <svg data-agent={agent} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="agent-logo">{Array.from({ length: 12 }, (_, index) => <path key={index} d={`M12 ${index % 2 ? 3 : 1.8}V9`} transform={`rotate(${index * 30} 12 12)`} />)}</svg>
  if (agent === 'codex') return <svg data-agent={agent} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" aria-hidden="true" className="agent-logo">{Array.from({ length: 6 }, (_, index) => <path key={index} d="M12 3.5c-3.7-2-7.7 1-6.5 5L12 12l5.5-3.2V5.9L12 3.5Z" transform={`rotate(${index * 60} 12 12)`} />)}</svg>
  if (agent === 'kimi') return <svg data-agent={agent} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true" className="agent-logo"><rect x="2" y="2" width="20" height="20" rx="6" fill="currentColor" fillOpacity=".12" strokeWidth="1" /><path d="M8 6v12M16 6l-7 6 7 6" /></svg>
  return <Icon name="terminal" size={size} className="agent-logo agent-logo-terminal" />
}

export function BrandMark({ size = 30 }: { size?: number }) {
  return <BrandLogo size={size} />
}
export function Icon({ name, size = 18, style, className = '' }: { name: string; size?: number; style?: CSSProperties; className?: string }) {
  const paths: Record<string, string> = {
    'check-circle': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 12l3 3 5-6',
    clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
    star: 'm12 3 2.8 5.7 6.3.9-4.5 4.4 1 6.2-5.6-3-5.6 3 1-6.2L2.9 9.6l6.3-.9Z',
    bookmark: 'M6 3h12v18l-6-4-6 4Z',
    tag: 'M3 3h8l10 10-8 8L3 11ZM7 7h.01',
    // Chat labels (the Labels page offers them; see ChatLabelsPage.tsx).
    blocked: 'M7 3h10l5 9-5 9H7l-5-9ZM8 12h8', dropped: 'M7 3h10l4 4v10l-4 4H7l-4-4V7ZM8 8l8 8M16 8l-8 8', urgent: 'M9 3h6l5 9-5 9H9l-5-9ZM12 7v6M12 17h.01', high: 'M5 13l7-8 7 8M5 20l7-8 7 8', low: 'M12 3v15M6 12l6 6 6-6M5 21h14',
    pencil: 'm4 16 12-12 4 4L8 20l-5 1ZM13 7l4 4M4 16l4 4', swatch: 'M4 4h16v16H4ZM4 12h16M12 4v16M4 4l8 8M12 12l8 8', bone: 'M9 3a2 2 0 0 1 3 2v2l5 5h2a2 2 0 1 1 2 3 2 2 0 0 1-3 3 2 2 0 0 1-3-2v-2l-5-5H8a2 2 0 0 1-2-3 2 2 0 0 1 3-3Z', terrain: 'M2 18 8 6l5 8 3-5 6 9ZM5 21h14', layout: 'M3 4h18v16H3ZM3 9h18M10 9v11', sparkle: 'm12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z', sound: 'M3 10v4M7 6v12M11 3v18M15 8v8M19 5v14', gamepad: 'M7 6h10a5 5 0 0 1 5 5v5a3 3 0 0 1-5 2l-2-3H9l-2 3a3 3 0 0 1-5-2v-5a5 5 0 0 1 5-5ZM6 10h4M8 8v4M16 10h.01M19 12h.01', book: 'M12 6C8 3 5 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-3-1-6-1-10 2ZM12 6v15', wrench: 'M14 3a6 6 0 0 0-7 7l-5 5a3 3 0 0 0 4 4l5-5a6 6 0 0 0 7-7l-4 4-4-4Z', package: 'M3 7 12 3l9 4v13H3ZM3 7h18M12 3v4M9 12h6',
    feature: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 17h7M17.5 13.5v7', improve: 'M4 20h16M6 16l4-5 4 2 5-8M14 5h5v5', bug: 'M8 7h8l2 4v6l-3 4H9l-3-4v-6ZM9 3l3 4 3-4M2 10l4 2M18 12l4-2M2 18l4-2M18 16l4 2', research: 'M15 15l6 6M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z', plan: 'M4 4h5v5H4ZM15 15h5v5h-5ZM6.5 9v8.5H15M9 6.5h8.5V15', decision: 'M3 6h6l3 6-3 6H3l3-6ZM13 6h8M15 12h6M13 18h8', reuse: 'M20 6v6h-6M4 18v-6h6M6 6a8 8 0 0 1 13 2M18 18a8 8 0 0 1-13-2', topic: 'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M8 8h8v8H8Z', basket: 'M4 10h16l-2 11H6ZM2 10h20M8 10l4-7 4 7', shop: 'M4 10v11h16V10M2 10l3-7h14l3 7ZM9 21v-6h5v6', weights: 'M2 8v8M5 5v14M19 5v14M22 8v8M5 12h14',
    flag: 'M5 21V4h13l-3 4 3 4H5', heart: 'M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z', puzzle: 'M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4Z', palette: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-2 0-3 2-1 3-1c2 0 4-1 4-4 0-4-4-8-9-8ZM8 10h.01M12 7h.01M16 10h.01', video: 'M3 6h13v12H3ZM16 10l5-3v10l-5-3', users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21a7 7 0 0 1 14 0M16 3a4 4 0 0 1 0 8M18 14a7 7 0 0 1 4 7', map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15M15 6v15', trophy: 'M7 3h10v7a5 5 0 0 1-10 0ZM7 5H3v2a4 4 0 0 0 4 4M17 5h4v2a4 4 0 0 1-4 4M12 15v4M8 21h8', gift: 'M3 9h18v4H3ZM5 13v8h14v-8M12 9v12M12 9c-2-5-7-5-7-2s4 2 7 2ZM12 9c2-5 7-5 7-2s-4 2-7 2Z', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6Z', rocket: 'M12 3c4 2 6 6 6 10l-3 3H9l-3-3c0-4 2-8 6-10ZM9 16l-3 5M15 16l3 5M12 9h.01', bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10c1 1 1 2 1 3h6c0-1 0-2 1-3a6 6 0 0 0-4-10Z', link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', code: 'm8 6-6 6 6 6M16 6l6 6-6 6', clipboard: 'M8 4h8v3H8ZM6 5H4v16h16V5h-2', archive: 'M3 4h18v4H3ZM5 8v12h14V8M10 12h4', filter: 'M3 5h18M6 12h12M9 19h6', layers: 'M12 3 3 8l9 5 9-5ZM3 13l9 5 9-5', monitor: 'M3 4h18v12H3ZM8 20h8M12 16v4', tablet: 'M4 3h16v18H4ZM11 17h2',
    screens: 'M2 4h20v13H2ZM8 21h8M12 17v4', cursor: 'M5 3l13 7-6 1.5L9 18Z', note: 'M4 4h16v11l-5 5H4ZM15 20v-5h5', text: 'M5 7V4h14v3M12 4v16M9 20h6', camera: 'M3 7h4l2-3h6l2 3h4v13H3ZM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', home: 'M3 11 12 3l9 8M5 10v10h14V10', square: 'M5 5h14v14H5Z', play: 'M7 4v16l13-8Z', focus: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
    projects: 'M7 5h10a5 5 0 0 1 5 5v5a3 3 0 0 1-5.2 2L15 15H9l-1.8 2A3 3 0 0 1 2 15v-5a5 5 0 0 1 5-5ZM6 10h4M8 8v4M15 10h.01M18 12h.01',
    download: 'M12 3v12M7 10l5 5 5-5M4 21h16', record: 'M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z',
    bolt: 'M13 2 4 14h7l-1 8 9-12h-7Z', pool: 'M3 7c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0M3 12c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0M3 17c2 1.5 4 1.5 6 0s4-1.5 6 0 4 1.5 6 0', columns: 'M3 4h18v16H3ZM12 4v16', rows: 'M3 4h18v16H3ZM3 12h18',
    help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM9.1 8a3 3 0 0 1 5.8 1c0 2-3 2-3 4M12 17h.01',
    mcp: 'M8 3v5M16 3v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v4',
    skills: 'M12 3 2 8l10 5 10-5ZM5 10v7l7 4 7-4v-7M22 8v7', settings: 'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6',
    undo: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
    eraser: 'M15 4l6 6-9.5 9.5H7l-4-4Zm-6.5 6.5 6 6M11.5 19.5H21',
    lock: 'M6 11h12v10H6ZM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
    handoff: 'M3 12h12M11 7l5 5-5 5M20 4v16', warning: 'M12 3 2 20h20ZM12 10v4M12 17h.01', check: 'M5 13l4 4L19 7',
    defter: 'M5 3h12a2 2 0 0 1 2 2v16H7a2 2 0 0 1-2-2ZM5 17a2 2 0 0 1 2-2h12M9 7h6M9 10h4',
    branch: 'M6 3v12M18 9a3 3 0 1 0 0-.01M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM18 9c0 6-12 3-12 9', tree: 'M4 4h6v4H4ZM14 10h6v4h-6ZM14 18h6v3h-6ZM7 8v12h7M7 12h7',
    trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
    mockup: 'M4 4h16v16H4ZM4 9h16M10 9v11M13 13h4M13 16h3',
    emoji: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8.5 14.2a4.5 4.5 0 0 0 7 0M9 9.6h.01M15 9.6h.01',
    flask: 'M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9', engine: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1',
    box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9ZM12 12l8-4.5M12 12v9M12 12 4 7.5', list: 'M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11',
    unity: 'M12 2.5 20.5 7v10L12 21.5 3.5 17V7ZM12 2.5V12M12 12l8.5 5M12 12l-8.5 5', blender: 'M14 19a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM14 15.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM3 9h8M6 5.5l6 6',
    phone: 'M7 2.5h10v19H7ZM11 18.5h2', 'phone-shot': 'M7 2.5h10v19H7ZM12 6.5v7M9.5 11 12 13.5l2.5-2.5M11 18h2', pixel: 'M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h3v3h-3ZM17 17h3v3h-3Z',
    'net-right': 'M3 10h5v4H3ZM16 4h5v4h-5ZM16 16h5v4h-5ZM8 12h4M12 6v12M12 6h4M12 18h4', 'net-down': 'M10 3h4v5h-4ZM4 16h4v5H4ZM16 16h4v5h-4ZM12 8v4M6 12h12M6 12v4M18 12v4',
    commit: 'M3 12h6M15 12h6M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', push: 'M12 20V8M7 13l5-5 5 5M5 4h14',
    'commit-push': 'M3 17h4M13 17h8M10 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM10 11V3M6 7l4-4 4 4',
    plus: 'M12 5v14M5 12h14', close: 'm6 6 12 12M18 6 6 18', folder: 'M3 7V5h6l2 2h10v13H3Z', files: 'M7 3h10l4 4v14H7ZM3 7v14',
    chats: 'M4 4h16v12H9l-5 4Z M8 8h8M8 12h5', workspace: 'M3 4h18v15H3ZM3 8h18M8 8v11', search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z',
    arrow: 'm9 5 7 7-7 7', back: 'm15 5-7 7 7 7', up: 'm5 15 7-7 7 7', external: 'M14 3h7v7M21 3 10 14M10 3H3v18h18v-7',
    mic: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8', stop: 'M6 6h12v12H6Z', power: 'M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0',
    keyboard: 'M2 5h20v14H2ZM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 13h.1M10 13h.1M14 13h.1M18 13h.1M7 16h10',
    send: 'm4 4 17 8-17 8 4-8ZM8 12h13',
    // The Beyin box (VoiceDock.tsx): open the full chat, and its send button, as in its mockup.
    expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7', 'send-up': 'M4 12 20 4l-6 16-2.5-6.5Z',
    pin: 'm8 3 8 0-1 7 4 4H5l4-4ZM12 14v7', more: 'M5 12h.1M12 12h.1M19 12h.1',
    terminal: 'm5 7 5 5-5 5M13 17h6', bell: 'M5 16h14l-2-3V8a5 5 0 0 0-10 0v5ZM10 20h4', refresh: 'M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 2M18 18A8 8 0 0 1 5 16',
    sidebar: 'M3 4h18v16H3ZM9 4v16M5.5 8h1.5M5.5 11h1.5', compose: 'M12 4H4v16h16v-8M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8l-3.6.8.8-3.6Z', down: 'm5 9 7 7 7-7',
    history: 'M3 5v5h5M4 9a9 9 0 1 1 0 6M12 7v5l3 2', attach: 'm8 13 7-7a3 3 0 0 1 4 4L9 20a5 5 0 0 1-7-7L13 2M5 15l9-9', clean: 'm9 4 11 11M6 7l11 11-4 4L2 11ZM2 22h20',
    edit: 'M4 20h4L19 9l-4-4L4 16ZM13 7l4 4', grip: 'M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1',
    doc: 'M6.5 3.5h7l4 4V20.5h-11ZM13.5 3.5v4h4M9 12h6M9 15.5h6', image: 'M4 5h16v14H4ZM9 9.5a1.5 1.5 0 1 1 0 .01M4 17l5-5 4 4 2.5-2.5L20 17', reply: 'M9 7l-5 5 5 5M4 12h10a6 6 0 0 1 6 6v1',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', eyeoff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.6M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a10 10 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
  }
  return <svg className={`ui-icon ${className}`.trim()} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden="true"><path d={paths[name] || paths.files} /></svg>
}
