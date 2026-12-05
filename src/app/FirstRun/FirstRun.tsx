import { useCallback, useEffect, useState } from 'react'
import { Check, Download, Plus } from 'lucide-react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useStore } from '@lib/store'
import './firstRun.css'

/** Chave salva nas configurações quando o usuário conclui ou pula a primeira abertura. */
export const ONBOARDING_KEY = 'onboarding_done'

/** Lugar sugerido pelo núcleo (contagem rápida, só pela extensão dos arquivos). */
export interface FontLocation {
  id: string
  name: string
  path: string
  kind: 'user' | 'system'
  count: number
  partial: boolean
  added: boolean
}

interface LibrarySummary { faces: number; families: number; warnings: number }

interface Choice extends FontLocation { checked: boolean }

type Step = 'welcome' | 'locations' | 'reading'

/** Marcados de início: fontes do Windows e pastas de fontes; Documentos inteiro fica a critério do usuário. */
const DEFAULT_ON = new Set(['windows', 'windows_user', 'downloads', 'documents_fonts'])

const fmt = (n: number) => n.toLocaleString('pt-BR')

interface Props { onDone: () => void }

/** Primeira abertura em tela cheia: boas-vindas, escolher onde estão as fontes e acompanhar a leitura. */
export function FirstRun({ onDone }: Props) {
  const [step, setStep] = useState<Step>('welcome')

  const finish = useCallback(() => {
    invokeSafe(COMMANDS.set_setting, { key: ONBOARDING_KEY, value: 'true' }).catch(console.error)
    onDone()
  }, [onDone])

  return (
    <main className="fr" aria-live="polite">
      {step === 'welcome' && <Welcome onNext={() => setStep('locations')} />}
      {step === 'locations' && <Locations onSkip={finish} onNext={() => setStep('reading')} />}
      {step === 'reading' && <Reading onDone={finish} />}
    </main>
  )
}

function Welcome({ onNext }: { onNext: () => void }) {
  return (
    <section className="fr-step fr-step--center">
      <div className="fr-hero" aria-hidden="true">
        <span style={{ fontFamily: 'Georgia, serif', fontStyle: 'italic', fontWeight: 700 }}>Aa</span>
        <span style={{ fontFamily: 'Impact, sans-serif' }}>Aa</span>
        <span className="fr-hero__accent" style={{ fontFamily: '"Palatino Linotype", serif', fontWeight: 700 }}>Aa</span>
        <span style={{ fontFamily: '"Segoe Script", cursive' }}>Aa</span>
      </div>
      <h1 className="fr-title fr-title--xl">Letra</h1>
      <p className="fr-sub">Suas fontes, organizadas e prontas para usar.</p>
      <button type="button" className="fr-btn fr-btn--primary" onClick={onNext} autoFocus>Começar</button>
      <p className="fr-foot">O Letra só lê seus arquivos. Nunca move, renomeia ou apaga nada.</p>
    </section>
  )
}

function Locations({ onSkip, onNext }: { onSkip: () => void; onNext: () => void }) {
  const [choices, setChoices] = useState<Choice[] | null>(null)
  const [imported, setImported] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    invokeSafe<FontLocation[]>(COMMANDS.suggest_font_locations)
      .then((list) => setChoices(list.map((l) => ({ ...l, checked: l.added || DEFAULT_ON.has(l.id) }))))
      .catch((e) => { setError(String(e)); setChoices([]) })
  }, [])

  const addPath = useCallback((path: string) => {
    setChoices((list) => {
      const current = list ?? []
      if (current.some((c) => c.path.toLowerCase() === path.toLowerCase())) return current
      const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path
      return [...current, { id: `custom:${path}`, name, path, kind: 'user', count: -1, partial: false, added: false, checked: true }]
    })
  }, [])

  const pickFolder = async () => {
    setError(null)
    try {
      const path = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
      if (path) addPath(path)
    } catch (e) { setError(String(e)) }
  }

  // Arrastar pastas ou .zip para a janela: pastas entram na lista, .zip é importado na hora.
  useEffect(() => {
    let unlisten: (() => void) | undefined
    getCurrentWebview().onDragDropEvent((event) => {
      const p = event.payload
      if (p.type === 'enter' || p.type === 'over') setDragging(true)
      else if (p.type === 'leave') setDragging(false)
      else if (p.type === 'drop') {
        setDragging(false)
        for (const path of p.paths) {
          if (path.toLowerCase().endsWith('.zip')) {
            invokeSafe<{ faces: number }>(COMMANDS.import_dafont_zip, { zipPath: path })
              .then((r) => setImported((list) => [...list, `${path.split(/[\\/]/).pop()} · ${fmt(r.faces)} fontes`]))
              .catch((e) => setError(String(e)))
          } else {
            addPath(path)
          }
        }
      }
    }).then((fn) => { unlisten = fn }).catch(() => {})
    return () => unlisten?.()
  }, [addPath])

  const toggle = (id: string) => setChoices((list) => list?.map((c) => (c.id === id && !c.added ? { ...c, checked: !c.checked } : c)) ?? null)

  const selected = (choices ?? []).filter((c) => c.checked)
  const total = selected.reduce((sum, c) => sum + Math.max(c.count, 0), 0)
  const anyPartial = selected.some((c) => c.partial || c.count < 0)

  const confirm = async () => {
    setBusy(true); setError(null)
    try {
      const fresh = selected.filter((c) => !c.added)
      for (const c of fresh) {
        await invokeSafe(COMMANDS.add_folder, { path: c.path, watch: true, kind: c.kind })
      }
      // Tudo já estava na biblioteca: uma nova leitura mostra o progresso e o resumo.
      if (fresh.length === 0) await invokeSafe(COMMANDS.start_indexing)
      onNext()
    } catch (e) { setError(String(e)); setBusy(false) }
  }

  return (
    <section className={`fr-step${dragging ? ' is-dragging' : ''}`}>
      <header className="fr-head">
        <h1 className="fr-title">Onde estão suas fontes?</h1>
        <p className="fr-sub">Encontramos estes lugares no seu PC. Escolha o que entra na biblioteca.</p>
      </header>

      <div className="fr-card">
        {choices === null ? (
          <p className="fr-loading">Procurando fontes no seu PC…</p>
        ) : (
          <ul className="fr-list">
            {choices.map((c) => (
              <li key={c.id}>
                <button type="button" className="fr-row" role="checkbox" aria-checked={c.checked} disabled={c.added} onClick={() => toggle(c.id)}>
                  <span className="fr-check" aria-hidden="true">{c.checked && <Check size={14} strokeWidth={3} />}</span>
                  <span className="fr-row__text">
                    <span className="fr-row__name">{c.name}</span>
                    <span className="fr-row__path">{c.kind === 'system' ? `Somente leitura · ${c.path}` : c.path}</span>
                  </span>
                  <span className="fr-row__count">
                    {c.added ? 'Já na biblioteca' : c.count < 0 ? 'Nova pasta' : `${fmt(c.count)}${c.partial ? '+' : ''} fontes`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="fr-row fr-row--add" onClick={pickFolder}>
          <Plus size={18} aria-hidden="true" /> Escolher outra pasta…
        </button>
      </div>

      <div className="fr-drop" aria-hidden="true">
        <Download size={18} /> Ou arraste pastas e arquivos .zip para esta janela
      </div>
      {imported.length > 0 && (
        <ul className="fr-imported">{imported.map((t) => <li key={t}><Check size={14} aria-hidden="true" /> Importado: {t}</li>)}</ul>
      )}
      {error && <p className="fr-error" role="alert">{error}</p>}

      <footer className="fr-actions">
        <button type="button" className="fr-link" onClick={onSkip}>Pular por enquanto</button>
        <div className="fr-actions__right">
          <span className="fr-count">{fmt(total)}{anyPartial ? '+' : ''} fontes selecionadas</span>
          <button type="button" className="fr-btn fr-btn--primary" disabled={busy || selected.length === 0} onClick={confirm}>
            {busy ? 'Adicionando…' : 'Continuar'}
          </button>
        </div>
      </footer>
    </section>
  )
}

function Reading({ onDone }: { onDone: () => void }) {
  const indexing = useStore((s) => s.indexing)
  const [started, setStarted] = useState(false)
  const [summary, setSummary] = useState<LibrarySummary | null>(null)

  // O status vem do evento 'indexing-progress', já ouvido pelo App.
  useEffect(() => {
    invokeSafe<NonNullable<typeof indexing>>(COMMANDS.get_indexing_status)
      .then((s) => useStore.setState({ indexing: s })).catch(console.error)
  }, [])

  const running = indexing?.running ?? false
  useEffect(() => { if (running) setStarted(true) }, [running])

  const finished = started && !running
  useEffect(() => {
    if (!finished) return
    invokeSafe<LibrarySummary>(COMMANDS.get_library_summary).then(setSummary).catch(console.error)
  }, [finished])

  const total = indexing?.total_files ?? 0
  const done = indexing?.processed_files ?? 0
  const pct = finished ? 100 : total > 0 ? Math.round((done / total) * 100) : 0
  const families = indexing?.recent_families ?? []

  return (
    <section className="fr-step fr-step--top">
      <header className="fr-head">
        <h1 className="fr-title">{finished ? 'Tudo pronto' : 'Lendo suas fontes…'}</h1>
        <p className="fr-sub">{finished ? 'Sua biblioteca está organizada.' : 'Elas vão aparecendo aqui enquanto são lidas.'}</p>
      </header>

      <div className="fr-progress">
        <div className="fr-bar" role="progressbar" aria-label="Progresso da leitura" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="fr-bar__fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="fr-progress__meta">
          <span>{total > 0 ? `${fmt(done)} de ${fmt(total)}` : 'Procurando arquivos…'}</span>
          <span>{finished ? 'Concluído' : `${pct}%`}</span>
        </div>
      </div>

      {families.length > 0 && (
        <ul className="fr-tiles" aria-label="Famílias lidas por último">
          {families.map((f) => <li key={f} className="fr-tile">{f}</li>)}
        </ul>
      )}

      {finished && summary && (
        <p className="fr-summary">
          <span><b>{fmt(summary.faces)}</b> fontes</span>
          <span><b>{fmt(summary.families)}</b> famílias</span>
          {summary.warnings > 0 && <span className="fr-summary__warn"><b>{fmt(summary.warnings)}</b> {summary.warnings === 1 ? 'aviso' : 'avisos'} para ver depois</span>}
        </p>
      )}

      <button type="button" className={`fr-btn ${finished ? 'fr-btn--primary' : 'fr-btn--outline'}`} onClick={onDone}>
        {finished ? 'Abrir biblioteca' : 'Começar a usar agora'}
      </button>
      {!finished && <p className="fr-hint">A leitura continua em segundo plano.</p>}
    </section>
  )
}
