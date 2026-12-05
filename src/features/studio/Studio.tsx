import { useState } from 'react'
import { useStore } from '@lib/store'
import { Clipboard, Copy, Plus, Trash2, Download, Upload, RotateCcw, RotateCw, Grid, Layers } from 'lucide-react'
import { clsx } from 'clsx'
import { Button, Chip, Input } from '@components'
import { invokeSafe, COMMANDS } from '@lib/tauri'

export function Studio() {
  const { currentProject, setCurrentProject, createGlyphProject, generateEditedFont, exportGlyphsSvg, importGlyphsSvg } = useStore()
  const [clipboardSvg, setClipboardSvg] = useState('')
  const [previewBefore, setPreviewBefore] = useState<string | null>(null)

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-bg-elevated/50">
        <h1 className="text-lg font-semibold">Letra Studio</h1>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={async () => { if (!currentProject) return; const dir = await invokeSafe<string | null>(COMMANDS.open_folder_dialog); if (dir) await invokeSafe(COMMANDS.export_glyphs_svg, { projectId: currentProject.id, outputDir: dir }) }}>
            <Download size={16} /> Exportar SVG
          </Button>
          <Button variant="outline" size="sm" onClick={async () => { if (!currentProject) return; const dir = await invokeSafe<string | null>(COMMANDS.open_folder_dialog); if (dir) await invokeSafe(COMMANDS.import_glyphs_svg, { projectId: currentProject.id, inputDir: dir }) }}>
            <Upload size={16} /> Importar SVG
          </Button>
          <Button variant="primary" size="sm" onClick={() => generateEditedFont().catch(console.error)} disabled={!currentProject}>
            <RotateCw size={16} /> Gerar Fonte (.otf)
          </Button>
        </div>
      </div>

      {currentProject ? (
        <EditorView project={currentProject} />
      ) : (
        <LandingView />
      )}
    </div>
  )
}

function LandingView() {
  const { families, createGlyphProject } = useStore()
  const [selectedFaceId, setSelectedFaceId] = useState<number | null>(null)
  const [newFamilyName, setNewFamilyName] = useState('')

  const handleCreate = () => {
    if (!selectedFaceId || !newFamilyName.trim()) return
    createGlyphProject({
      sourceFaceId: selectedFaceId,
      newFamilyName: newFamilyName.trim(),
    })
  }

  return (
    <div className="flex-1 flex items-center justify-center p-8">
      <div className="w-full max-w-2xl space-y-6">
        <div className="text-center">
          <Grid size={48} className="mx-auto text-accent mb-4" />
          <h2 className="text-2xl font-semibold mb-1">Editor de Glifos</h2>
          <p className="text-muted">Edite fontes via Illustrator (Ctrl+C/Ctrl+V) ou use o editor interno</p>
        </div>

        <div className="bg-bg-elevated border border-border rounded-xl p-6 space-y-4">
          <h3 className="font-medium">Novo Projeto de Edição</h3>

          <div className="space-y-2">
            <label className="block text-sm font-medium">Fonte base</label>
            <select
              value={selectedFaceId || ''}
              onChange={(e) => setSelectedFaceId(Number(e.target.value))}
              className="w-full px-3 py-2 bg-bg border border-border rounded-lg text-sm focus:border-accent focus:ring-2 focus:ring-accent-muted"
            >
              <option value="">Selecione uma fonte</option>
              {families.flatMap((f) => f.faces).map((face) => (
                <option key={face.id} value={face.id}>
                  {face.family} — {face.subfamily}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label className="block text-sm font-medium">Nome da nova família</label>
            <Input
              value={newFamilyName}
              onChange={(e) => setNewFamilyName(e.target.value)}
              placeholder="Ex: Minha Fonte Letra"
              hint="Será gerada como uma nova fonte, o original não é alterado"
            />
          </div>

          <Button variant="primary" className="w-full" size="lg" onClick={handleCreate} disabled={!selectedFaceId || !newFamilyName.trim()}>
            Criar projeto e abrir editor
          </Button>
        </div>

        <div className="bg-bg-elevated border border-border rounded-xl p-6 space-y-4">
          <h3 className="font-medium">Fluxo com Illustrator</h3>
          <ol className="space-y-2 text-sm text-muted">
            <li className="flex items-start gap-2"><span className="flex-shrink-0 w-5 h-5 rounded-full bg-accent/20 text-accent text-xs flex items-center justify-center">1</span> No Letra: selecione um glifo → <kbd className="px-1.5 py-0.5 text-xs bg-bg border border-border rounded">Ctrl+C</kbd> (copia SVG com guias)</li>
            <li className="flex items-start gap-2"><span className="flex-shrink-0 w-5 h-5 rounded-full bg-accent/20 text-accent text-xs flex items-center justify-center">2</span> No Illustrator: <kbd className="px-1.5 py-0.5 text-xs bg-bg border border-border rounded">Ctrl+V</kbd> → edite o contorno</li>
            <li className="flex items-start gap-2"><span className="flex-shrink-0 w-5 h-5 rounded-full bg-accent/20 text-accent text-xs flex items-center justify-center">3</span> No Illustrator: selecione o glifo editado → <kbd className="px-1.5 py-0.5 text-xs bg-bg border border-border rounded">Ctrl+C</kbd></li>
            <li className="flex items-start gap-2"><span className="flex-shrink-0 w-5 h-5 rounded-full bg-accent/20 text-accent text-xs flex items-center justify-center">4</span> No Letra Studio: <kbd className="px-1.5 py-0.5 text-xs bg-bg border border-border rounded">Ctrl+V</kbd> → confirme a prévia antes/depois</li>
          </ol>
        </div>
      </div>
    </div>
  )
}

function EditorView({ project }: { project: any }) {
  const [activeTab, setActiveTab] = useState<'canvas' | 'svg'>('canvas')

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="px-4 py-3 border-b border-border bg-bg-elevated/50">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="font-medium">{project.newFamilyName}</span>
            <Chip variant="outline" size="sm" label={`Base: face ${project.sourceFaceId}`} />
            <Chip variant="accent" size="sm" label="Projeto ativo" />
          </div>
          <Button variant="ghost" size="sm" onClick={() => {}}>
            <RotateCcw size={16} /> Fechar projeto
          </Button>
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Toolbar esquerda */}
        <aside className="w-14 border-r border-border bg-bg-elevated/50 flex flex-col items-center py-4 gap-1" aria-label="Ferramentas">
          {['select', 'pen', 'node', 'measure'].map((tool) => (
            <button key={tool} className="p-2 rounded-lg text-muted hover:text-fg hover:bg-bg-hover transition-fast" aria-label={tool}>
              <Layers size={18} />
            </button>
          ))}
        </aside>

        {/* Canvas principal */}
        <main className="flex-1 relative overflow-auto bg-pattern-grid" style={{ backgroundImage: 'linear-gradient(rgba(0,0,0,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(0,0,0,0.03) 1px, transparent 1px)', backgroundSize: '20px 20px' }}>
          <div className="flex h-full items-center justify-center text-muted">
            <div className="text-center">
              <Grid size={48} className="mx-auto mb-3 opacity-30" />
              <p>Editor de glifos (paper.js)</p>
              <p className="text-sm mt-1">Carregue o paper.js dinamicamente para editar contornos Bézier</p>
            </div>
          </div>
        </main>

        {/* Painel direito */}
        <aside className="w-80 border-l border-border bg-bg-elevated/50 overflow-y-auto p-4">
          <div className="space-y-4">
            <div>
              <h4 className="font-medium mb-2">Glifo selecionado</h4>
              <div className="p-3 bg-bg border border-border rounded-lg text-center text-muted">
                Nenhum glifo selecionado
              </div>
            </div>

            <div>
              <h4 className="font-medium mb-2">Linha de teste</h4>
              <Input placeholder="Digite para testar…" />
            </div>

            <div>
              <h4 className="font-medium mb-2">Métricas</h4>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <Metric label="Avanço" value="—" />
                <Metric label="LSB" value="—" />
                <Metric label="RSB" value="—" />
                <Metric label="Unicode" value="—" />
              </div>
            </div>

            <div className="pt-4 border-t border-border">
              <Button variant="primary" className="w-full" onClick={() => {}}>
                Gerar .otf e ativar para testar
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-2 bg-bg border border-border rounded-lg">
      <p className="text-xs text-muted">{label}</p>
      <p className="font-mono font-medium">{value}</p>
    </div>
  )
}
