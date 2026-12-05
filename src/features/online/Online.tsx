import { useEffect, useState } from 'react'
import { useStore } from '@lib/store'
import { Search, Globe, Download, Cloud, ExternalLink, AlertTriangle, CheckCircle } from 'lucide-react'
import { clsx } from 'clsx'
import { Input, Chip, Button } from '@components'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'

const TABS = [
  { id: 'google', label: 'Google Fonts', icon: Globe },
  { id: 'fontsource', label: 'Fontsource', icon: Cloud },
  { id: 'dafont', label: 'DaFont', icon: ExternalLink },
] as const

export function Online() {
  const [activeTab, setActiveTab] = useState<(typeof TABS)[number]['id']>('google')
  const [searchQuery, setSearchQuery] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const { googleFontsResults, fontsourceResults, searchGoogleFonts, searchFontsource } = useStore()

  const [error, setError] = useState<string | null>(null)
  const handleSearch = async () => {
    setMessage(null)
    setError(null)
    try { if (activeTab === 'google') await searchGoogleFonts(searchQuery); else if (activeTab === 'fontsource') await searchFontsource(searchQuery) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
  }

  const results = activeTab === 'google' ? googleFontsResults : fontsourceResults

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-bg-elevated/50">
        <h1 className="text-lg font-semibold">Fontes Online</h1>
        <div className="flex-1 max-w-md">
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            placeholder={`Buscar no ${TABS.find(t => t.id === activeTab)?.label}…`}
            leftIcon={<Search size={18} />}
          />
        </div>
        <Button variant="primary" onClick={handleSearch} disabled={!searchQuery.trim()}>
          Buscar
        </Button>
      </div>
      {message && <p role="status" className="px-4 py-2 text-sm text-success bg-success-muted">{message}</p>}
      {error && <p role="alert" className="px-4 py-2 text-sm text-danger bg-danger-muted">{error}</p>}

      <div className="flex border-b border-border px-4 bg-bg-elevated/50" role="tablist">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={clsx(
                'flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-fast',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                isActive ? 'text-accent border-accent' : 'text-muted hover:text-fg hover:border-border-strong'
              )}
            >
              <Icon size={18} />
              {tab.label}
            </button>
          )
        })}
      </div>

      {activeTab === 'dafont' && (
        <DaFontTab />
      )}

      {activeTab !== 'dafont' && (
        <div className="flex-1 overflow-y-auto p-6">
          {results.length === 0 && !searchQuery ? (
            <EmptyState source={activeTab} />
          ) : results.length === 0 && searchQuery ? (
            <NoResults query={searchQuery} />
          ) : (
            <><ResultsList results={results} source={activeTab} /><ImportHistory source={activeTab === 'google' ? 'Google Fonts' : 'Fontsource'} /></>
          )}
        </div>
      )}
    </div>
  )
}

function DaFontTab() {
  const [message, setMessage] = useState<string | null>(null)
  const [details, setDetails] = useState<{imported:string[],ignored:{file:string,reason:string}[],failed:{file:string,reason:string}[],license?:string} | null>(null)
  const [history, setHistory] = useState<any[]>([])
  useEffect(() => { invokeSafe<any[]>(COMMANDS.list_import_history, { source: 'DaFont' }).then(setHistory).catch(console.error) }, [])
  return (
    <div className="flex-1 flex flex-col">
      <div className="p-4 border-b border-border bg-bg-elevated/50">
        <div className="flex items-center gap-3 text-sm text-muted">
          <AlertTriangle size={18} className="text-warning" />
          <div>
            <p className="font-medium">DaFont — Navegador Integrado</p>
            <p className="text-xs">O DaFont não tem API oficial. Esta aba abre o site para você buscar e baixar normalmente.</p>
          </div>
        </div>
      </div>
      <div className="flex-1 p-4">
        <div className="max-w-3xl mx-auto text-center py-12">
          <ExternalLink size={48} className="text-muted mb-4" />
          <h3 className="text-lg font-medium mb-2">Abrir DaFont no navegador interno</h3>
          <p className="text-sm text-muted mb-6">
            O Letra interceptará seus downloads, extrairá as fontes e as indexará automaticamente
            com selos de licença (🟢 Livre comercial · 🟡 Uso pessoal · ⚪ Verificar).
          </p>
          <p className="text-xs text-muted mb-4">Política de ZIP: arquivos com o mesmo hash são ignorados; se o nome já existir com conteúdo diferente, o Letra cria uma cópia com sufixo “-2”, “-3” etc. Pastas internas do ZIP são desconsideradas para evitar caminhos inseguros.</p>
          <Button variant="primary" size="lg" onClick={() => invokeSafe(COMMANDS.open_external, { url: 'https://www.dafont.com/' }).catch(console.error)}>
            <ExternalLink size={18} className="mr-2" />
            Abrir DaFont
          </Button>
          <Button variant="outline" size="lg" className="ml-3" onClick={async () => { const zip = await invokeSafe<string | null>(COMMANDS.open_file_dialog, { filters: [['ZIP', ['zip']]] }); if (zip) { const result = await invokeSafe<{imported:string[],ignored:{file:string,reason:string}[],failed:{file:string,reason:string}[],license?:string}>(COMMANDS.intercept_dafont_download, { zipPath: zip }); setDetails(result); setMessage(`${result.imported.length} importada(s), ${result.ignored.length} ignorada(s), ${result.failed.length} falha(s).`); setHistory(await invokeSafe<any[]>(COMMANDS.list_import_history, { source: 'DaFont' })) } }}>
            Importar ZIP baixado
          </Button>
          {message && <p role="status" className="mt-4 text-sm text-success">{message}</p>}
          {details && <div className="mt-4 text-left text-xs space-y-2"><details><summary><strong>Texto da licença</strong></summary><pre className="whitespace-pre-wrap max-h-48 overflow-auto">{details.license || 'Não encontrada — verifique manualmente.'}</pre></details><p><strong>Importadas:</strong> {details.imported.join(', ') || 'nenhuma'}</p>{details.ignored.length > 0 && <p><strong>Ignoradas:</strong> {details.ignored.map((item) => `${item.file}: ${item.reason}`).join('; ')}</p>}{details.failed.length > 0 && <p className="text-danger"><strong>Falhas (as demais foram importadas):</strong> {details.failed.map((item) => `${item.file}: ${item.reason}`).join('; ')}</p>}</div>}
          {history.length > 0 && <div className="mt-4 text-left text-xs"><strong>Histórico DaFont</strong>{history.map((item, index) => <p key={index}>{item.createdAt}: {item.imported} importada(s), {item.ignored} ignorada(s) — {item.archivePath || 'ZIP local'}</p>)}</div>}
        </div>
      </div>
    </div>
  )
}

function EmptyState({ source }: { source: string }) {
  const messages = {
    google: 'Digite um termo para buscar no catálogo do Google Fonts (900+ famílias, todas OFL/Apache)',
    fontsource: 'Busque no Fontsource — pacotes NPM prontos para uso web, mesmo catálogo do Google',
  }
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center text-muted">
      <Globe size={48} className="mb-4 opacity-30" />
      <h3 className="text-lg font-medium mb-1">{source === 'google' ? 'Google Fonts' : 'Fontsource'}</h3>
      <p className="text-sm max-w-md">{messages[source as keyof typeof messages]}</p>
    </div>
  )
}

function NoResults({ query }: { query: string }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center text-muted">
      <Search size={48} className="mb-4 opacity-30" />
      <h3 className="text-lg font-medium mb-1">Nenhum resultado</h3>
      <p className="text-sm">Nenhuma fonte encontrada para "<strong>{query}</strong>"</p>
    </div>
  )
}

function ResultsList({ results, source }: { results: any[]; source: string }) {
  const { activeFaceIds } = useStore()

  return (
    <div className="max-w-4xl mx-auto space-y-3">
      {results.map((font) => (
        <ResultCard key={font.id} font={font} source={source} isActive={activeFaceIds.has(font.id)} />
      ))}
    </div>
  )
}

function ResultCard({ font, source, isActive }: { font: any; source: string; isActive: boolean }) {
  const [done, setDone] = useState(false)
  const [indexed, setIndexed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{stage:string,received:number,total?:number | null} | null>(null)
  const isGoogle = source === 'google'
  const variants = isGoogle ? (font.variants || ['regular']) : (font.weights || [400]).map((weight: number) => String(weight))
  const [variant, setVariant] = useState(variants[0])
  const license = isGoogle ? 'OFL/Apache' : 'Verificar no pacote'
  useEffect(() => {
    let stop: (() => void) | undefined
    const key = `${isGoogle ? font.family : font.id}:${variant}`
    createEventListener<{source:string,key:string,stage:string,received:number,total?:number}>('download-progress', ({ payload }) => {
      if (payload.key === key) {
        if (payload.stage === 'complete') { setIndexed(true); setProgress(null) }
        else setProgress(payload)
      }
    }).then((unlisten) => { stop = unlisten }).catch(console.error)
    return () => stop?.()
  }, [font.family, font.id, isGoogle, variant])
  useEffect(() => {
    let stop: (() => void) | undefined
    createEventListener<{running:boolean}>('indexing-progress', ({ payload }) => { if (!payload.running && done) { setIndexed(true); setProgress(null) } }).then((unlisten) => { stop = unlisten }).catch(console.error)
    return () => stop?.()
  }, [done])
  const officialUrl = isGoogle ? `https://fonts.google.com/specimen/${String(font.family).replace(/ /g, '+')}` : `https://fontsource.org/fonts/${font.id}`

  return (
    <div className="flex items-center gap-4 p-3 bg-bg-elevated border border-border rounded-lg hover:border-border-strong transition-fast">
      <div className="w-12 h-12 flex items-center justify-center bg-bg rounded-lg border border-border font-medium text-fg">
        {font.family?.charAt(0) || '?'}
      </div>
      <div className="flex-1 min-w-0">
        <p className="font-medium truncate">{font.family}</p>
        <p className="text-sm text-muted truncate">
          {font.subsets?.join(', ') || font.category || 'Família de fontes'}
        </p>
        <div className="flex items-center gap-2 mt-1">
          <Chip variant="outline" size="sm" label={license} />
          <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.open_external, { url: officialUrl }).catch(console.error)}>Página oficial</Button>
          {font.variable && <Chip variant="accent" size="sm" label="Variável" />}
        </div>
        <select value={variant} onChange={(event) => setVariant(event.target.value)} className="mt-2 text-xs bg-bg border border-border rounded px-2 py-1" aria-label="Variante">
          {variants.map((value: string) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <Button
        variant={isActive ? 'secondary' : 'primary'}
        size="sm"
        onClick={async () => { try { setError(null); setIndexed(false); setProgress({ stage: 'preparing', received: 0 }); if (isGoogle) await invokeSafe(COMMANDS.download_and_activate_google_font, { family: font.family, variant }); else await invokeSafe(COMMANDS.download_and_activate_fontsource, { package: font.id, variant }); setDone(true); window.dispatchEvent(new Event('online-imported')) } catch (err) { setError(err instanceof Error ? err.message : String(err)); setProgress(null) } }}
        disabled={isActive || done}
      >
        {isActive ? (
          <>
            <CheckCircle size={16} /> Ativa
          </>
        ) : (
          <>
            <Download size={16} /> {indexed ? 'Importada' : done ? 'Indexando…' : 'Baixar e indexar'}
          </>
        )}
      </Button>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      {progress && <div className="text-xs text-muted min-w-28">{progress.stage === 'indexing' ? 'Indexando…' : progress.total ? `${Math.round(progress.received / progress.total * 100)}%` : 'Baixando…'}</div>}
      <details className="text-xs text-muted"><summary>Licença</summary><p className="max-w-md whitespace-pre-wrap">{font.license || (isGoogle ? 'SIL Open Font License 1.1 ou Apache License 2.0. Consulte o texto completo na página oficial da família.' : 'Consulte o texto completo da licença na página oficial do pacote Fontsource.')}</p></details>
    </div>
  )
}

function ImportHistory({ source }: { source: string }) {
  const [items, setItems] = useState<any[]>([])
  useEffect(() => {
    const refresh = () => invokeSafe<any[]>(COMMANDS.list_import_history, { source }).then(setItems).catch(console.error)
    refresh(); window.addEventListener('online-imported', refresh)
    return () => window.removeEventListener('online-imported', refresh)
  }, [source])
  if (items.length === 0) return null
  return <section className="max-w-4xl mx-auto mt-6 text-xs border border-border rounded-lg p-3"><h3 className="font-medium mb-2">Histórico de importações</h3>{items.map((item, index) => <ImportHistoryRow key={index} item={item} />)}</section>
}

function ImportHistoryRow({ item }: { item: any }) {
  const [license, setLicense] = useState<string | null>(null)
  useEffect(() => { if (item.filePath) invokeSafe<string | null>(COMMANDS.get_imported_font_license, { path: item.filePath }).then(setLicense).catch(console.error) }, [item.filePath])
  return <div className="py-1 border-t border-border/50"><span>{item.createdAt} · {item.variant || 'arquivo'} · {item.result === 'already_imported' ? 'já importada' : 'importada'} · {item.filePath || item.archivePath || '—'}</span>{item.officialUrl && <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.open_external, { url: item.officialUrl }).catch(console.error)}>Origem oficial</Button>}<details><summary>Texto da licença</summary><pre className="whitespace-pre-wrap max-h-48 overflow-auto">{license || item.license || 'Aguardando indexação dos metadados da fonte.'}</pre></details></div>
}
