import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'

interface Item { id: string; label: string; hint: string; run: () => void }

const PAGES: Array<[string, string]> = [
  ['/', 'Biblioteca'], ['/preview', 'Prévia'], ['/collections', 'Coleções'], ['/health', 'Saúde'],
  ['/online', 'Fontes online'], ['/studio', 'Studio'], ['/settings', 'Ajustes'],
]

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Ctrl+K: pular para uma família, uma tela ou uma ação, só com o teclado. */
export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const families = useStore((s) => s.families)
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); setQuery(''); setIndex(0) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => { if (open) inputRef.current?.focus() }, [open])

  const items = useMemo<Item[]>(() => {
    const q = norm(query.trim())
    const actions: Item[] = [
      ...PAGES.map(([path, label]) => ({ id: `p${path}`, label, hint: 'Ir para', run: () => navigate(path) })),
      { id: 'a-deact', label: 'Desativar todas as fontes', hint: 'Ação', run: () => {
        invokeSafe(COMMANDS.deactivate_all).then(() => invokeSafe<number[]>(COMMANDS.get_active_faces)).then((ids) => useStore.getState().setActiveFaces(ids)).catch(console.error)
      } },
      { id: 'a-conv', label: 'Conversor', hint: 'Abrir', run: () => useStore.setState({ converterOpen: true }) },
      { id: 'a-theme', label: 'Alternar tema', hint: 'Ação', run: () => {
        const t = useStore.getState().theme
        useStore.getState().setTheme(t === 'dark' ? 'light' : 'dark')
      } },
    ]
    const hitActions = actions.filter((a) => !q || norm(a.label).includes(q))
    const hitFamilies = q
      ? families.filter((f) => norm(f.family).includes(q)).slice(0, 30).map((f) => ({
          id: `f${f.family}`, label: f.family, hint: `${f.faceCount} estilos`,
          run: () => { useStore.getState().setPanelFamily(f.family); navigate('/') },
        }))
      : []
    return [...hitFamilies, ...hitActions]
  }, [query, families, navigate])

  if (!open) return null
  const run = (item?: Item) => { if (!item) return; setOpen(false); item.run() }

  return (
    <div className="cmdk" role="dialog" aria-modal="true" aria-label="Paleta de comandos" onClick={() => setOpen(false)}>
      <div className="cmdk__box" onClick={(e) => e.stopPropagation()}>
        <input ref={inputRef} value={query} placeholder="Família, tela ou ação…" aria-label="Buscar comando"
          onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
            else if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(i + 1, items.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)) }
            else if (e.key === 'Enter') run(items[index])
          }} />
        <ul role="listbox">
          {items.map((item, i) => (
            <li key={item.id} role="option" aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => run(item)}>
              <span>{item.label}</span><span className="cmdk__hint">{item.hint}</span>
            </li>
          ))}
          {items.length === 0 && <li className="cmdk__hint">Nada encontrado</li>}
        </ul>
      </div>
    </div>
  )
}
