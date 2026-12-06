import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useStore } from '@lib/store'

/** As áreas do Letra. Ctrl+1 a Ctrl+5 trocam de aba. */
export const TABS = [
  { path: '/', label: 'Gerenciador' },
  { path: '/converter', label: 'Conversor' },
  { path: '/health', label: 'Saúde' },
  { path: '/studio', label: 'Studio' },
  { path: '/mcp', label: 'MCP' },
] as const

/** Qual aba está ativa para um caminho (Prévia, Coleções, Online e Ajustes contam como Gerenciador). */
export function tabOf(pathname: string): string {
  return TABS.find((t) => t.path !== '/' && pathname.startsWith(t.path))?.path ?? '/'
}

export function Tabs() {
  const location = useLocation()
  const navigate = useNavigate()
  const running = useStore((s) => s.indexing?.running ?? false)
  const issues = useStore((s) => s.healthIssues)
  const [warnings, setWarnings] = useState(0)
  const current = tabOf(location.pathname)
  const [pendingAi, setPendingAi] = useState(0)

  // Pedidos das IAs esperando aprovação (aba MCP).
  useEffect(() => {
    const load = () => invokeSafe<unknown[]>(COMMANDS.mcp_proposals, { onlyPending: true }).then((l) => setPendingAi(l.length)).catch(() => {})
    load()
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [])

  // Avisos recontados ao abrir, ao fim de cada leitura e quando os selos mudam.
  useEffect(() => {
    if (running) return
    invokeSafe<{ warnings: number }>(COMMANDS.get_library_summary).then((s) => setWarnings(s.warnings)).catch(() => {})
  }, [running, issues])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
      const i = Number(e.key) - 1
      if (i >= 0 && i < TABS.length) { e.preventDefault(); navigate(TABS[i].path) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  return (
    <div className="app-tabs" role="tablist" aria-label="Áreas do Letra">
      {TABS.map((t, i) => (
        <button key={t.path} type="button" role="tab" aria-selected={current === t.path} aria-keyshortcuts={`Control+${i + 1}`}
          onClick={() => navigate(t.path)}>
          {t.label}
          {t.path === '/mcp' && pendingAi > 0 && <span className="num app-tabs__count app-tabs__count--ai" title="Pedidos das IAs esperando você">{pendingAi}</span>}
          {t.path === '/health' && warnings > 0 && <span className="num app-tabs__count">{warnings.toLocaleString('pt-BR')}</span>}
        </button>
      ))}
    </div>
  )
}
