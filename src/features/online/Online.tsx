import { useState } from 'react'
import { useStore } from '@lib/store'
import { Search, Globe, Download, Cloud, ExternalLink, AlertTriangle, CheckCircle } from 'lucide-react'
import { clsx } from 'clsx'
import { Input, Chip, Button } from '@components'

const TABS = [
  { id: 'google', label: 'Google Fonts', icon: Globe },
  { id: 'fontsource', label: 'Fontsource', icon: Cloud },
  { id: 'dafont', label: 'DaFont', icon: ExternalLink },
] as const

export function Online() {
  const [activeTab, setActiveTab] = useState<TABS[0]['id']>('google')
  const [searchQuery, setSearchQuery] = useState('')
  const { googleFontsResults, fontsourceResults, searchGoogleFonts, searchFontsource } = useStore()

  const handleSearch = async () => {
    if (activeTab === 'google') {
      await searchGoogleFonts(searchQuery)
    } else if (activeTab === 'fontsource') {
      await searchFontsource(searchQuery)
    }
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
            <ResultsList results={results} source={activeTab} />
          )}
        </div>
      )}
    </div>
  )
}

function DaFontTab() {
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
          <Button variant="primary" size="lg" onClick={() => {}}>
            <ExternalLink size={18} className="mr-2" />
            Abrir DaFont
          </Button>
        </div>
      </div>
    </div>
  )
}

function EmptyState({ source }: { string }) {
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
  const { activeFaceIds, toggleFaceActivation } = useStore()

  const isGoogle = source === 'google'
  const license = isGoogle ? 'OFL/Apache' : 'Verificar no pacote'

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
          {font.variable && <Chip variant="accent" size="sm" label="Variável" />}
        </div>
      </div>
      <Button
        variant={isActive ? 'secondary' : 'primary'}
        size="sm"
        onClick={() => toggleFaceActivation(font.id)}
        disabled={isActive}
      >
        {isActive ? (
          <>
            <CheckCircle size={16} /> Ativa
          </>
        ) : (
          <>
            <Download size={16} /> {isGoogle ? 'Ativar' : 'Baixar e ativar'}
          </>
        )}
      </Button>
    </div>
  )
}