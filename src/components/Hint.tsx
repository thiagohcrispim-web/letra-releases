import { useEffect, useState } from 'react'
import { Lightbulb } from 'lucide-react'
import { markHintSeen, nextHint } from '@lib/hints'

/** Mostra a próxima dica pontual que a pessoa ainda não viu. */
export function Hint() {
  const [hint, setHint] = useState(() => nextHint())
  useEffect(() => {
    const update = () => setHint(nextHint())
    window.addEventListener('letra-hints', update)
    return () => window.removeEventListener('letra-hints', update)
  }, [])
  if (!hint) return null
  return (
    <div className="hint" role="note">
      <Lightbulb size={14} aria-hidden="true" />
      <span>{hint.text}</span>
      <button type="button" onClick={() => markHintSeen(hint.id)}>Entendi</button>
    </div>
  )
}
