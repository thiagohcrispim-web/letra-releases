import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Check, ExternalLink, RefreshCw } from 'lucide-react'
import { Button } from '@components'
import { useStore } from '@lib/store'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'
import { loadRemoteFont } from './remoteFont'
import '../pages.css'
import '../preview/preview.css'
import './online.css'

type Source = 'google' | 'fontsource'
type Tab = 'all' | Source | 'dafont'
interface CatalogItem { id: string; family: string; category: string; variants: string[]; previewUrl: string | null }

const LABEL: Record<Tab, string> = { all: 'Em todo lugar', google: 'Google Fonts', fontsource: 'Fontsource', dafont: 'DaFont' }
const CATEGORY: Record<string, string> = { 'sans-serif': 'Sans', serif: 'Serif', display: 'Display', handwriting: 'Script', monospace: 'Mono' }
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

// Catálogos ficam na memória durante a sessão (o núcleo já guarda em disco por 7 dias).
const catalogs: Partial<Record<Source, Promise<CatalogItem[]>>> = {}
function getCatalog(source: Source, refresh = false) {
  if (refresh || !catalogs[source]) {
    catalogs[source] = invokeSafe<CatalogItem[]>(COMMANDS.online_catalog, { source, refresh })
    catalogs[source]!.catch(() => { delete catalogs[source] })
  }
  return catalogs[source]!
}

function useCatalog(source: Source) {
  const [items, setItems] = useState<CatalogItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let alive = true
    setError(null)
    getCatalog(source, version > 0).then((c) => alive && setItems(c)).catch((e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [source, version])
  return { items, error, refresh: () => { setItems(null); setVersion((v) => v + 1) } }
}

/** Fontes online: Google Fonts e Fontsource pela API oficial; DaFont só pelo navegador, com download do próprio usuário. */
export function Online() {
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'google')
  const [query, setQuery] = useState(params.get('q') ?? '')
  useEffect(() => {
    const q = params.get('q'); const t = params.get('tab') as Tab | null
    if (q !== null) setQuery(q)
    if (t) setTab(t)
  }, [params])

  return (
    <div className="page">
      <div className="page__head">
        <h1>Fontes online</h1>
        <input className="on-search" value={query} placeholder="Buscar família… (Ctrl+Shift+F busca em todo lugar)" aria-label="Buscar fontes online"
          onChange={(e) => { setQuery(e.target.value); setParams({ tab, q: e.target.value }, { replace: true }) }} autoFocus />
        <div className="pv-tabs" role="tablist" style={{ marginLeft: 'auto' }}>
          {(Object.keys(LABEL) as Tab[]).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setParams({ tab: t, q: query }, { replace: true }) }}>{LABEL[t]}</button>
          ))}
        </div>
      </div>
      {tab === 'all' ? <Everywhere query={query} onTab={setTab} />
        : tab === 'dafont' ? <DaFont query={query} />
        : <CatalogList key={tab} source={tab} query={query} />}
    </div>
  )
}

/** Famílias já na biblioteca, por nome normalizado. */
function useLibraryNames() {
  const families = useStore((s) => s.families)
  return useMemo(() => new Set(families.map((f) => norm(f.family))), [families])
}

function filterCatalog(items: CatalogItem[], query: string) {
  const q = norm(query)
  return q ? items.filter((it) => norm(it.family).includes(q)) : items
}

function CatalogList({ source, query }: { source: Source; query: string }) {
  const { items, error, refresh } = useCatalog(source)
  const owned = useLibraryNames()
  const list = useMemo(() => filterCatalog(items ?? [], query), [items, query])
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({ count: list.length, getScrollElement: () => scrollRef.current, estimateSize: () => 76, overscan: 8 })

  if (error) return <div className="page__body"><p className="muted" role="alert">{error}</p></div>
  if (!items) return <div className="page__body"><p className="muted">Carregando catálogo…</p></div>
  return (
    <div className="page__body" ref={scrollRef} style={{ padding: 0 }}>
      <div className="row row--between on-bar">
        <span className="muted">{list.length.toLocaleString('pt-BR')} famílias · todas com licença aberta (uso comercial liberado)</span>
        <Button variant="ghost" size="sm" onClick={refresh} title="Baixar o catálogo de novo"><RefreshCw size={14} /> Atualizar catálogo</Button>
      </div>
      <div style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map((row) => {
          const it = list[row.index]
          return (
            <div key={it.id} style={{ position: 'absolute', top: row.start, left: 0, right: 0, height: row.size }}>
              <CatalogRow source={source} item={it} owned={owned.has(norm(it.family))} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function CatalogRow({ source, item, owned }: { source: Source; item: CatalogItem; owned: boolean }) {
  const previewText = useStore((s) => s.previewText.trim() ? s.previewText : '')
  const [family, setFamily] = useState<string | null>(null)
  const [state, setState] = useState<{ busy: boolean; progress?: string; error?: string; done?: boolean }>({ busy: false })

  useEffect(() => {
    let alive = true
    if (item.previewUrl) loadRemoteFont(item.previewUrl).then((n) => alive && setFamily(n))
    return () => { alive = false }
  }, [item.previewUrl])

  const install = async () => {
    setState({ busy: true, progress: 'Baixando…' })
    const key = `${source}:${item.id}`
    const stop = await createEventListener<{ key: string; done: number; total: number }>('download-progress', (e) => {
      if (e.payload.key === key) setState({ busy: true, progress: `Baixando ${e.payload.done} de ${e.payload.total}…` })
    })
    try {
      await invokeSafe<number[]>(COMMANDS.install_online_family, { source, id: item.id })
      setState({ busy: false, done: true })
      useStore.getState().checkAdobe()
    } catch (err) {
      setState({ busy: false, error: String(err) })
    } finally { stop() }
  }

  return (
    <div className="on-row">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="on-row__meta">
          <strong>{item.family}</strong>
          <span>{CATEGORY[item.category] ?? item.category} · {item.variants.length} {item.variants.length === 1 ? 'estilo' : 'estilos'}</span>
          <span className="lic lic--free">Livre comercial</span>
          {owned && <span className="lic">Na biblioteca</span>}
        </div>
        <div className="on-row__preview" style={{ fontFamily: family ? `"${family}"` : undefined, opacity: family ? 1 : 0.15 }}>{previewText || item.family}</div>
        {state.error && <div className="muted" role="alert" style={{ color: 'var(--color-danger)' }}>{state.error}</div>}
      </div>
      {state.done ? <span className="muted"><Check size={14} /> Ativada</span>
        : <Button variant={owned ? 'outline' : 'primary'} size="sm" disabled={state.busy} onClick={() => install().catch(console.error)}
            title="Baixa todos os estilos para a pasta do Letra e ativa">
            {state.busy ? state.progress : owned ? 'Baixar de novo e ativar' : 'Ativar'}
          </Button>}
    </div>
  )
}

/** Busca unificada: Biblioteca · Google · Fontsource, e atalho para o DaFont. */
function Everywhere({ query, onTab }: { query: string; onTab: (t: Tab) => void }) {
  const families = useStore((s) => s.families)
  const owned = useLibraryNames()
  const navigate = useNavigate()
  const google = useCatalog('google')
  const fontsource = useCatalog('fontsource')
  const q = norm(query)
  if (!q) return <div className="page__body"><p className="muted">Digite um nome para buscar na biblioteca, no Google Fonts e no Fontsource ao mesmo tempo.</p></div>
  const local = families.filter((f) => norm(f.family).includes(q))
  const section = (source: Source, cat: ReturnType<typeof useCatalog>) => {
    const hits = filterCatalog(cat.items ?? [], query)
    return (
      <section className="card">
        <div className="row row--between"><h2>{LABEL[source]} ({hits.length})</h2>{hits.length > 8 && <Button variant="ghost" size="sm" onClick={() => onTab(source)}>Ver todos</Button>}</div>
        {cat.error && <p className="muted">{cat.error}</p>}
        {!cat.items && !cat.error && <p className="muted">Carregando…</p>}
        {hits.slice(0, 8).map((it) => <CatalogRow key={it.id} source={source} item={it} owned={owned.has(norm(it.family))} />)}
      </section>
    )
  }
  return (
    <div className="page__body">
      <div className="page__inner">
        <section className="card">
          <h2>Biblioteca ({local.length})</h2>
          {local.slice(0, 8).map((f) => (
            <div key={f.family} className="coll-row" role="button" tabIndex={0} style={{ cursor: 'pointer' }}
              onClick={() => { useStore.getState().setPanelFamily(f.family); navigate('/') }}>
              <span style={{ flex: 1 }}>{f.family}</span><span className="muted">{f.faceCount} estilos</span>
            </div>
          ))}
        </section>
        {section('google', google)}
        {section('fontsource', fontsource)}
        <section className="card">
          <h2>DaFont</h2>
          <p className="muted">O DaFont não tem API. A busca abre no navegador do Letra e você baixa o que quiser.</p>
          <div><Button variant="outline" size="sm" onClick={() => invokeSafe(COMMANDS.open_dafont_window, { query }).catch(console.error)}>
            <ExternalLink size={14} /> Procurar “{query}” no DaFont</Button></div>
        </section>
      </div>
    </div>
  )
}

interface DaFontResult { ok: boolean; faces?: number; license?: string; error?: string }

function DaFont({ query }: { query: string }) {
  const [log, setLog] = useState<DaFontResult[]>([])
  useEffect(() => {
    let stop: (() => void) | undefined
    createEventListener<DaFontResult>('dafont-imported', (e) => setLog((l) => [e.payload, ...l].slice(0, 10))).then((u) => { stop = u })
    return () => stop?.()
  }, [])
  const importZip = async () => {
    const path = await invokeSafe<string | null>(COMMANDS.open_file_dialog, { filters: [['ZIP', ['zip']]] })
    if (!path) return
    try {
      const r = await invokeSafe<{ faces: number; license: string }>(COMMANDS.import_dafont_zip, { zipPath: path })
      setLog((l) => [{ ok: true, ...r }, ...l])
    } catch (err) { setLog((l) => [{ ok: false, error: String(err) }, ...l]) }
  }
  return (
    <div className="page__body">
      <div className="page__inner">
        <section className="card">
          <h2>DaFont</h2>
          <p className="muted">O site abre numa janela do Letra. Procure e clique em <strong>Download</strong> normalmente: o Letra pega o .zip,
            extrai em <code>Baixadas\DaFont</code>, indexa e marca a licença pelo readme. Nada é baixado sem o seu clique.</p>
          <p className="muted">A maioria das fontes do DaFont é grátis <strong>só para uso pessoal</strong>. Confira o selo antes de usar num trabalho de cliente.</p>
          <div className="row">
            <Button variant="primary" size="sm" onClick={() => invokeSafe(COMMANDS.open_dafont_window, { query }).catch(console.error)}>
              <ExternalLink size={14} /> {query ? `Procurar “${query}” no DaFont` : 'Abrir DaFont'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => importZip().catch(console.error)}>Importar .zip já baixado</Button>
          </div>
        </section>
        {log.length > 0 && (
          <section className="card">
            <h2>Importadas agora</h2>
            {log.map((r, i) => (
              <div key={i} className="coll-row">
                {r.ok ? <><span style={{ flex: 1 }}>{r.faces} {r.faces === 1 ? 'estilo' : 'estilos'} na biblioteca</span><LicenseBadge hint={r.license} /></>
                  : <span style={{ color: 'var(--color-danger)' }}>{r.error}</span>}
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  )
}

export function LicenseBadge({ hint }: { hint?: string | null }) {
  const cls = hint === 'Livre comercial' ? 'lic lic--free' : hint === 'Uso pessoal' ? 'lic lic--personal' : 'lic lic--check'
  return <span className={cls}>{hint || 'Verificar licença'}</span>
}
