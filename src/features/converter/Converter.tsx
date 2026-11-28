import { useState } from 'react'
import { useStore } from '@lib/store'
import { FileText, Download, Settings, CheckCircle, AlertCircle, Loader2 } from 'lucide-react'
import { clsx } from 'clsx'
import { Button, Chip, Toggle, Select, Slider, Input } from '@components'

const FORMATS = [
  { value: 'woff2', label: 'WOFF2', desc: 'Melhor compressão para web' },
  { value: 'woff', label: 'WOFF', desc: 'Compatibilidade ampla' },
  { value: 'otf', label: 'OTF', desc: 'OpenType/CFF para desktop' },
  { value: 'ttf', label: 'TTF', desc: 'TrueType para desktop' },
  { value: 'svg', label: 'SVG (pasta)', desc: 'Um SVG por glifo' },
] as const

const SUBSET_OPTIONS = [
  { value: 'latin', label: 'Latim Básico', desc: 'A-Z, 0-9, pontuação básica' },
  { value: 'latin-ext', label: 'Latim Estendido + PT-BR', desc: 'Inclui ÇÃÕÁÉÍÓÚÂÊÔÃÕÜ' },
  { value: 'custom', label: 'Caracteres personalizados', desc: 'Apenas os glifos digitados abaixo' },
] as const

export function Converter() {
  const [selectedFormats, setSelectedFormats] = useState<FORMATS[0]['value'][]>(['woff2', 'woff'])
  const [subset, setSubset] = useState<SUBSET_OPTIONS[0]['value']>('latin-ext')
  const [customChars, setCustomChars] = useState('')
  const [outputDir, setOutputDir] = useState('')
  const [converting, setConverting] = useState(false)
  const [progress, setProgress] = useState(0)
  const [results, setResults] = useState<any[]>([])

  const { families, selectedFaceIds, converting: storeConverting, conversionProgress } = useStore()

  const facesToConvert = selectedFaceIds
    .map((id) => families.flatMap((f) => f.faces).find((face) => face.id === id))
    .filter(Boolean) as any[]

  const handleConvert = async () => {
    if (facesToConvert.length === 0) return
    setConverting(true)
    setProgress(0)
    setResults([])

    // Simular conversão
    for (let i = 0; i <= 100; i += 10) {
      await new Promise((r) => setTimeout(r, 100))
      setProgress(i)
    }

    const mockResults = facesToConvert.flatMap((face) =>
      selectedFormats.map((fmt) => ({
        face,
        format: fmt,
        success: true,
        path: `/converted/${face.family}-${face.subfamily}.${fmt}`,
        size: Math.floor(Math.random() * 50000) + 10000,
      }))
    )
    setResults(mockResults)
    setConverting(false)
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-bg-elevated/50">
        <h1 className="text-lg font-semibold">Conversor de Fontes</h1>
        <div className="flex items-center gap-2 text-sm text-muted">
          {facesToConvert.length > 0 && (
            <Chip variant="outline" size="sm" label={`${facesToConvert.length} fontes selecionadas`} />
          )}
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Painel lateral - opções */}
        <aside className="w-80 border-r border-border bg-bg-elevated/50 overflow-y-auto p-4 space-y-6">
          {facesToConvert.length === 0 ? (
            <EmptyState />
          ) : (
            <>
              <section className="space-y-3">
                <h3 className="font-medium flex items-center gap-2">
                  <FileText size={18} className="text-accent" />
                  Formatos de saída
                </h3>
                <div className="flex flex-wrap gap-2">
                  {FORMATS.map((fmt) => (
                    <label key={fmt.value} className="cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedFormats.includes(fmt.value)}
                        onChange={(e) => setSelectedFormats(e.target.checked ? [...selectedFormats, fmt.value] : selectedFormats.filter((f) => f !== fmt.value))}
                        className="sr-only"
                      />
                      <Chip
                        variant={selectedFormats.includes(fmt.value) ? 'selected' : 'outline'}
                        size="sm"
                        label={fmt.label}
                        className="cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="font-medium flex items-center gap-2">
                  <Settings size={18} className="text-accent" />
                  Subconjunto (Subset)
                </h3>
                <Select
                  options={SUBSET_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  value={subset}
                  onChange={(e) => setSubset(e.target.value as any)}
                  className="w-full"
                />
                <p className="text-xs text-muted">
                  {SUBSET_OPTIONS.find((o) => o.value === subset)?.desc}
                </p>
                {subset === 'custom' && (
                  <Input
                    value={customChars}
                    onChange={(e) => setCustomChars(e.target.value)}
                    placeholder="Digite os caracteres a incluir (ex: ABC123ÇÃÕ)"
                    hint="Apenas estes glifos serão incluídos na fonte gerada"
                  />
                )}
              </section>

              <section className="space-y-3">
                <h3 className="font-medium flex items-center gap-2">
                  <Download size={18} className="text-accent" />
                  Saída
                </h3>
                <div className="space-y-2">
                  <Toggle
                    label="Kit Web (CSS + WOFF2 + WOFF)"
                    checked={false}
                    onChange={() => {}}
                    description="Gera fonts.css com @font-face prontos"
                  />
                  <Toggle
                    label="Sufixo no nome do arquivo"
                    checked={true}
                    onChange={() => {}}
                    description="Adiciona -woff2, -subset, etc."
                  />
                  <Toggle
                    label="Pasta ao lado do original"
                    checked={true}
                     onChange={() => {}}
                    description="Desmarque para escolher pasta personalizada"
                  />
                </div>
              </section>

              <Button
                variant="primary"
                className="w-full"
                size="lg"
                onClick={handleConvert}
                disabled={converting || selectedFormats.length === 0 || facesToConvert.length === 0}
                loading={converting}
              >
                {converting ? 'Convertendo…' : 'Converter'}
              </Button>

              {converting && (
                <div className="space-y-2">
                  <div className="h-2 bg-bg border border-border rounded-full overflow-hidden">
                    <div
                      className="h-full bg-accent transition-all duration-300"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="text-sm text-muted text-center">{progress}%</p>
                </div>
              )}
            </>
          )}
        </aside>

        {/* Área principal - resultados */}
        <main className="flex-1 overflow-y-auto p-6">
          {facesToConvert.length === 0 ? (
            <DropZone onSelect={handleDropSelect} />
          ) : results.length > 0 ? (
            <ResultsList results={results} />
          ) : (
            <ReadyState faces={facesToConvert} formats={selectedFormats} />
          )}
        </main>
      </div>
    </div>
  )
}

function EmptyState() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center text-muted">
      <FileText size={48} className="mb-4 opacity-30" />
      <h3 className="text-lg font-medium mb-1">Selecione fontes para converter</h3>
      <p className="text-sm">Use a biblioteca (Ctrl+clique) ou arraste arquivos aqui</p>
    </div>
  )
}

function DropZone({ onSelect }: { onSelect: (files: File[]) => void }) {
  const [dragging, setDragging] = useState(false)

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const files = Array.from(e.dataTransfer.files).filter((f) =>
      ['.ttf', '.otf', '.woff', '.woff2'].some((ext) => f.name.toLowerCase().endsWith(ext))
    )
    if (files.length) onSelect(files)
  }

  return (
    <div
      className={clsx(
        'flex-1 flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-8 transition-colors',
        dragging ? 'border-accent bg-accent-muted/20' : 'border-border hover:border-accent/50'
      )}
      onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).click()}
    >
      <Download size={48} className={clsx('mb-4', dragging ? 'text-accent' : 'text-muted')} />
      <h3 className="text-lg font-medium mb-1">Arraste fontes aqui</h3>
      <p className="text-sm text-muted">TTF, OTF, WOFF, WOFF2</p>
      <p className="text-xs text-subtle mt-2">Ou selecione na biblioteca (painel esquerdo)</p>
    </div>
  )
}

function ReadyState({ faces, formats }: { faces: any[]; formats: string[] }) {
  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="bg-bg-elevated border border-border rounded-xl p-6">
        <h3 className="font-medium mb-4">Pronto para converter</h3>
        <div className="space-y-2 mb-4">
          {faces.map((face) => (
            <div key={face.id} className="flex items-center justify-between py-2 border-b border-border/50">
              <span className="text-sm">{face.family} {face.subfamily}</span>
              <span className="text-xs text-muted">{face.format.toUpperCase()}</span>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {formats.map((fmt) => (
            <Chip key={fmt} variant="accent" size="sm" label={fmt.toUpperCase()} />
          ))}
        </div>
      </div>
    </div>
  )
}

function ResultsList({ results }: { results: any[] }) {
  const success = results.filter((r) => r.success).length
  const failed = results.filter((r) => !r.success).length

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="flex items-center justify-between p-4 bg-bg-elevated border border-border rounded-xl">
        <div>
          <h3 className="font-medium">Conversão concluída</h3>
          <p className="text-sm text-muted">{success} sucessos {failed > 0 ? `· ${failed} falharam` : ''}</p>
        </div>
        <div className="flex items-center gap-2">
          <Chip variant={failed > 0 ? 'danger' : 'success'} size="sm" label={failed > 0 ? 'Com erros' : 'Tudo ok'} />
        </div>
      </div>

      <div className="space-y-2">
        {results.map((result, i) => (
          <div key={i} className="p-3 bg-bg-elevated border border-border rounded-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                {result.success ? (
                  <CheckCircle size={20} className="text-success" />
                ) : (
                  <AlertCircle size={20} className="text-danger" />
                )}
                <div>
                  <p className="font-medium">{result.face.family} {result.face.subfamily}</p>
                  <p className="text-sm text-muted">{result.format.toUpperCase()} · {formatBytes(result.size)}</p>
                </div>
              </div>
              <Button variant="ghost" size="sm">Mostrar na pasta</Button>
            </div>
          </div>
        ))}
      </div>

      <Button variant="primary" className="w-full mt-4" onClick={() => {}}>
        Abrir pasta de saída
      </Button>
    </div>
  )
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function handleDropSelect(files: File[]) {
  console.log('Files dropped:', files)
}