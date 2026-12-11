import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import './intro-animation.css'

// İlk açılış animasyonu (2026-12-11, maket workspace/maketler/atolye/ilk-acilis-animasyon.html): before the first tour
// a short film in five parts (the Workshop, handing out work, questions, finished work, setting up) plays over the
// whole window. "Skip the introduction", Escape or "Let's start" on its last frame hand over to the tour
// (Onboarding.tsx). With reduced motion it opens on the last frame, still.

interface Scene { id: 'intro' | 'dispatch' | 'question' | 'complete' | 'start'; at: number; step: string; title: string; copy: string }
const scenes = (): Scene[] => [
  { id: 'intro', at: 0, step: t('Workshop'), title: t('Welcome to the Workshop'), copy: t('Your personal workspace where you run your projects with AI agents such as Claude and Codex.') },
  { id: 'dispatch', at: 4.5, step: t('Handing out work'), title: t('Beyin hands out the work'), copy: t('It splits the project into parts. Each chat works on its own part.') },
  { id: 'question', at: 10, step: t('Questions'), title: t('When a decision is needed, it is your turn'), copy: t('The chat\'s question comes to you. Your answer keeps the work going.') },
  { id: 'complete', at: 15.5, step: t('Finished work'), title: t('Finished work in one place'), copy: t('You see the finished work in the Command Center.') },
  { id: 'start', at: 21, step: t('Setting up'), title: t('Let\'s take the first step'), copy: t('Connect your agents, then open your first chat with Beyin.') },
]
const DURATION = 26
const ANSWER_AT = 13
const reducedMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

/** The names the copy shows in bold. */
function Rich({ text }: { text: string }) {
  const bold = [t('Command Center'), 'Claude', 'Codex']
  const parts = text.split(new RegExp(`(${bold.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`))
  return <>{parts.map((part, index) => bold.includes(part) ? <strong key={index}>{part}</strong> : <Fragment key={index}>{part}</Fragment>)}</>
}

const Use = ({ id, className = 'ia-icon' }: { id: string; className?: string }) => <svg className={className} aria-hidden="true" viewBox="0 0 24 24"><use href={`#ia-${id}`} /></svg>

function Symbols() {
  return <svg className="ia-defs" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="ia-brain-paint" gradientUnits="userSpaceOnUse" x1="3" y1="5" x2="21" y2="20"><stop stopColor="#ffaddd" /><stop offset="1" stopColor="#bd96ff" /></linearGradient>
      <symbol id="ia-brain" viewBox="0 0 24 24">
        <g stroke="url(#ia-brain-paint)" fill="none" strokeWidth=".63" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 5.2C11.2 3.9 9.4 3.4 8 4.2C6.6 3.9 5.1 4.9 4.9 6.5C3.5 7.2 2.9 8.9 3.6 10.3C2.6 11.5 2.7 13.4 3.9 14.4C3.6 16.1 4.7 17.6 6.3 17.9C6.9 19.5 8.7 20.4 10.3 19.8C10.9 20.3 11.5 20.4 12 20.1V5.2C12.8 3.9 14.6 3.4 16 4.2C17.4 3.9 18.9 4.9 19.1 6.5C20.5 7.2 21.1 8.9 20.4 10.3C21.4 11.5 21.3 13.4 20.1 14.4C20.4 16.1 19.3 17.6 17.7 17.9C17.1 19.5 15.3 20.4 13.7 19.8C13.1 20.3 12.5 20.4 12 20.1" />
          <path d="M3.6 10.3C4.8 11 6.5 10.8 7.3 9.6C8.2 8.4 10.2 8.2 12 8.6H13.4L15.2 6.8M6.9 15.9C6.5 14.6 7.6 13 9.2 12.5C10.2 12.2 11.2 12.3 12 12.3H14.4M6.3 17.9C7.1 16.9 8.6 16.6 9.7 16.9C10.7 17.2 11.4 16.3 12 16H13.4L15 17.6M8 4.2C8 5.7 9.1 6.7 10.5 6.7M3.9 14.4C5.2 14 6.3 14.5 6.9 15.9M4.9 6.5C5.6 7.3 6.8 7.5 7.7 7M17.6 12.3H19M16.8 10.5V9.3L18.1 8M16.8 14.1V15.2L17.7 16.1" />
          <rect x="14.4" y="10.5" width="3.2" height="3.6" rx=".5" fill="#cda3ff31" />
        </g>
        <g fill="url(#ia-brain-paint)"><circle cx="15.2" cy="6.8" r=".55" /><circle cx="19" cy="12.3" r=".55" /><circle cx="15" cy="17.6" r=".55" /><circle cx="18.1" cy="8" r=".55" /><circle cx="17.7" cy="16.1" r=".55" /></g>
      </symbol>
      <symbol id="ia-claude" viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M5.5 5.5l13 13m0-13-13 13M9 4l6 16m5-11L4 15m0-6 16 6m-5-11L9 20" /></symbol>
      <symbol id="ia-codex" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="3" /><path d="m8 9 3 3-3 3m5 0h3" /></symbol>
      <symbol id="ia-project" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></symbol>
      <symbol id="ia-question" viewBox="0 0 24 24"><path d="M9 9a3 3 0 1 1 4.4 2.7c-1.3.7-1.4 1.2-1.4 2.3m0 3h.01" /><circle cx="12" cy="12" r="9" /></symbol>
      <symbol id="ia-command" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M3 9h18m-12 0v11m4-7h4m-4 3h4" /></symbol>
      <symbol id="ia-check" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></symbol>
      <symbol id="ia-link" viewBox="0 0 24 24"><path d="M10 14l4-4m-5 6-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m0 8a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1" /></symbol>
      <symbol id="ia-chat" viewBox="0 0 24 24"><path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 5h8m-8 4h5" /></symbol>
      <symbol id="ia-arrow" viewBox="0 0 24 24"><path d="M4 12h15m-6-6 6 6-6 6" /></symbol>
      <symbol id="ia-skip" viewBox="0 0 24 24"><path d="m4 7 5 5-5 5m7-10 5 5-5 5m9-10v10" /></symbol>
      <symbol id="ia-pause" viewBox="0 0 24 24"><path d="M9 6v12m6-12v12" /></symbol>
      <symbol id="ia-play" viewBox="0 0 24 24"><path d="m9 5 10 7-10 7Z" /></symbol>
      <symbol id="ia-restart" viewBox="0 0 24 24"><path d="M5 11a7 7 0 1 1 2 6M5 5v6h6" /></symbol>
    </defs>
  </svg>
}

export default function IntroAnimation({ onDone }: { onDone: () => void }) {
  const list = scenes()
  const [still] = useState(reducedMotion)
  const elapsed = useRef(still ? DURATION : 0)
  const [playing, setPlaying] = useState(!still)
  const [scene, setScene] = useState(still ? list.length - 1 : 0)
  const [answered, setAnswered] = useState(false)
  const [ended, setEnded] = useState(still)
  const fills = useRef<(HTMLSpanElement | null)[]>([])
  const startButton = useRef<HTMLButtonElement>(null)
  const playButton = useRef<HTMLButtonElement>(null)

  // Scene, answer and the timeline's bars follow the clock; the bars are drawn straight onto the page.
  const render = useCallback(() => {
    const time = elapsed.current
    let index = 0
    list.forEach((item, i) => { if (item.at <= time) index = i })
    setScene(index)
    setAnswered(list[index].id === 'question' && time >= ANSWER_AT)
    setEnded(time >= DURATION)
    list.forEach((item, i) => {
      const end = list[i + 1]?.at ?? DURATION
      const fill = fills.current[i]
      if (fill) fill.style.transform = `scaleX(${Math.min(1, Math.max(0, (time - item.at) / (end - item.at)))})`
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { render() }, [render])
  useEffect(() => {
    if (!playing) return
    let previous: number | null = null, frame = 0
    const tick = (now: number) => {
      if (previous !== null) elapsed.current = Math.min(DURATION, elapsed.current + (now - previous) / 1000)
      previous = now
      render()
      if (elapsed.current < DURATION) frame = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, render])

  const seek = (time: number, play = playing) => { elapsed.current = time; render(); setPlaying(play && time < DURATION) }
  const togglePlay = () => { if (ended) seek(0, true); else setPlaying(value => !value) }

  useEffect(() => { (still ? startButton : playButton).current?.focus() }, [still])
  useEffect(() => {
    const press = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); onDone() } }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [onDone])

  const current = list[scene]
  const show = (...ids: Scene['id'][]) => ids.includes(current.id)
  const playLabel = ended ? t('Watch again') : playing ? t('Pause') : t('Play')
  const agentIcon = (name: 'claude' | 'codex') => <span className={`ia-agent-icon${name === 'codex' ? ' codex' : ''}`}><Use id={name} /></span>

  return createPortal(<div className="ia-backdrop" data-intro-animation role="dialog" aria-modal="true" aria-label={t('Introduction')}>
    <Symbols />
    <main className="ia-window" data-scene={current.id} data-playing={playing} data-answered={answered}>
      <header className="ia-bar">
        <div className="ia-brand"><span className="ia-mark"><Use id="brain" /></span>{t('Workshop')}</div>
        <div className="ia-actions">
          <button ref={playButton} type="button" className="ia-control" aria-label={playLabel} title={playLabel} onClick={togglePlay}><Use id={ended ? 'restart' : playing ? 'pause' : 'play'} /></button>
          {!ended && <button type="button" className="ia-skip" onClick={onDone}>{t('Skip the introduction')}<Use id="skip" /></button>}
        </div>
      </header>

      <div className="ia-content">
        <div className="ia-copy" aria-live="polite" aria-atomic="true">
          <h1>{current.title}</h1>
          <p><Rich text={current.copy} /></p>
        </div>

        <div className="ia-canvas" aria-label={t('How the Workshop works')}>
          <div className="ia-brain">
            <svg className="ia-brain-art" aria-hidden="true" viewBox="0 0 24 24"><use href="#ia-brain" /></svg>
            <span className="ia-brain-name">{t('The Workshop\'s Beyin')}</span>
          </div>

          {show('intro') && <div className="ia-layer">
            <svg className="ia-diagram" aria-hidden="true" viewBox="0 0 920 360" preserveAspectRatio="none"><path className="subtle" d="M212 169C278 169 322 169 386 169M534 169C598 169 642 169 708 169" /></svg>
            <div className="ia-intro-agent left ia-enter">{agentIcon('claude')}Claude</div>
            <div className="ia-intro-agent right ia-enter">{agentIcon('codex')}Codex</div>
          </div>}

          {show('dispatch', 'question') && <div className="ia-layer">
            <svg className="ia-diagram" aria-hidden="true" viewBox="0 0 920 360" preserveAspectRatio="none">
              <path d="M460 49V105M410 162C365 162 335 162 303 162M510 162C555 162 585 162 617 162" />
              <path className="signal" pathLength="100" d="M410 162C365 162 335 162 303 162M510 162C555 162 585 162 617 162" />
            </svg>
            <div className="ia-project ia-enter"><Use id="project" />{t('New project')}</div>
            <article className="ia-task ia-plate left ia-enter">
              <div className="ia-agent">{agentIcon('claude')}{t('Claude chat')}</div>
              <h2>{t('Interface draft')}</h2>
              <p className="ia-state">{current.id === 'question' && !answered ? t('Waiting for an answer') : t('Working')}</p>
            </article>
            <article className="ia-task ia-plate right ia-enter">
              <div className="ia-agent">{agentIcon('codex')}{t('Codex chat')}</div>
              <h2>{t('First prototype')}</h2>
              <p className="ia-state">{t('Working')}</p>
            </article>
          </div>}

          {show('question') && <div className="ia-layer">
            <svg className="ia-diagram" aria-hidden="true" viewBox="0 0 920 360" preserveAspectRatio="none"><path className="question-wire" d="M212 218V250Q212 282 246 282H330" /></svg>
            <aside className="ia-question ia-plate ia-enter">
              <span className="ia-agent-icon ia-question-icon"><Use id="question" /></span>
              <div><small>{t('Claude asks')}</small><b>{t('Should the opening be plain?')}</b></div>
              <span className="ia-answer" aria-hidden={!answered}>{t('You · Keep it plain.')}</span>
            </aside>
          </div>}

          {show('complete') && <div className="ia-layer">
            <svg className="ia-diagram" aria-hidden="true" viewBox="0 0 920 360" preserveAspectRatio="none"><path d="M320 180H462" /><path className="signal green" pathLength="100" d="M320 180H462" /></svg>
            <section className="ia-dashboard ia-plate ia-enter" aria-label={t('Command Center')}>
              <div className="ia-panel-title"><Use id="command" />{t('Command Center')}</div>
              <div className="ia-result ia-enter"><Use id="check" /><span>{t('Interface draft')}</span><span>{t('Completed')}</span></div>
              <div className="ia-result ia-enter"><Use id="check" /><span>{t('First prototype')}</span><span>{t('Completed')}</span></div>
            </section>
          </div>}

          {show('start') && <div className="ia-layer">
            <div className="ia-start ia-enter">
              <div className="ia-choices">
                <div className="ia-choice"><Use id="link" />{t('Connect Claude and Codex')}</div>
                <div className="ia-choice"><Use id="chat" />{t('Meet Beyin')}</div>
              </div>
              <button ref={startButton} type="button" className="ia-primary" data-intro-start onClick={onDone}>{t('Let\'s start')}<Use id="arrow" /></button>
            </div>
          </div>}
        </div>

        <footer className="ia-footer">
          <nav className="ia-timeline" aria-label={t('Parts of the introduction')}>
            {list.map((item, i) => <button key={item.id} type="button" className="ia-step" aria-current={i === scene ? 'step' : undefined} onClick={() => seek(item.at, !still)}>
              <span className="ia-track"><span className="ia-fill" ref={element => { fills.current[i] = element }} /></span>{item.step}
            </button>)}
          </nav>
        </footer>
      </div>
    </main>
  </div>, document.body)
}
