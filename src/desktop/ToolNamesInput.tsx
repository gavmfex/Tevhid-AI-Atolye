import { useState } from 'react'

/** Keep the comma while the next name is being typed; only the saved value is normalised. */
export default function ToolNamesInput({ value, onChange, label, placeholder }: { value: string[]; onChange: (value: string[]) => void; label: string; placeholder?: string }) {
  const joined = value.join(', ')
  const [seen, setSeen] = useState(joined)
  const [text, setText] = useState(joined)
  if (seen !== joined) { setSeen(joined); setText(joined) }
  return <input aria-label={label} value={text} placeholder={placeholder} onChange={event => {
    const raw = event.target.value
    const names = raw.split(',').map(name => name.trim()).filter(Boolean)
    setText(raw); setSeen(names.join(', ')); onChange(names)
  }} />
}
