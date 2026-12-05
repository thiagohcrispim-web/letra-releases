import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { Studio } from '@features/studio/Studio'
import './studioView.css'

/** Studio em tela própria, fora da casca da biblioteca: só o editor e um Voltar. */
export function StudioView() {
  const navigate = useNavigate()
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/'))
  useEffect(() => {
    // Esc volta, se o foco não estiver num campo ou no editor de contornos.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement).closest('input, textarea, select, canvas')) return
      back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <div className="sv">
      <header className="sv-bar">
        <button type="button" className="sv-back" onClick={back}><ChevronLeft size={18} aria-hidden="true" /> Voltar</button>
        <span className="sv-title">Studio</span>
      </header>
      <main className="sv-body"><Studio /></main>
    </div>
  )
}
