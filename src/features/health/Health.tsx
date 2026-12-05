import { useStore } from '@lib/store'
import { useEffect, useState } from 'react'
import { AlertTriangle, FileSearch, GitBranch, XCircle, CheckCircle, Trash2 } from 'lucide-react'
import { clsx } from 'clsx'
import { Button, Chip } from '@components'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'

export function Health() {
  const [report, setReport] = useState<any>(null)
  const [ignored, setIgnored] = useState<any[]>([])
  const {
    duplicates,
    conflicts,
    corruptFonts,
    missingFonts,
    setDuplicates,
    setConflicts,
    setCorruptFonts,
    setMissingFonts,
  } = useStore()

  useEffect(() => {
    Promise.all([
      invokeSafe<any[][]>(COMMANDS.find_duplicates), invokeSafe<any[][]>(COMMANDS.find_conflicts),
      invokeSafe<any[]>(COMMANDS.list_corrupt), invokeSafe<any[]>(COMMANDS.list_missing),
    ]).then(([duplicates, conflicts, corrupt, missing]) => {
      setDuplicates(duplicates); setConflicts(conflicts); setCorruptFonts(corrupt); setMissingFonts(missing)
    }).catch(console.error)
  }, [setDuplicates, setConflicts, setCorruptFonts, setMissingFonts])
  useEffect(() => { const refresh = () => Promise.all([invokeSafe<any[][]>(COMMANDS.find_duplicates),invokeSafe<any[][]>(COMMANDS.find_conflicts),invokeSafe<any[]>(COMMANDS.list_corrupt),invokeSafe<any[]>(COMMANDS.list_missing)]).then(([d,c,corrupt,missing]) => { setDuplicates(d);setConflicts(c);setCorruptFonts(corrupt);setMissingFonts(missing) }).catch(console.error); window.addEventListener('health-refresh', refresh); return () => window.removeEventListener('health-refresh', refresh) }, [setDuplicates,setConflicts,setCorruptFonts,setMissingFonts])

  useEffect(() => { invokeSafe<any>(COMMANDS.get_health_report).then(setReport).catch(console.error) }, [])
  useEffect(() => { invokeSafe<any[]>(COMMANDS.list_ignored_files).then(setIgnored).catch(console.error) }, [])
  useEffect(() => { let stop: (() => void) | undefined; createEventListener<{running:boolean}>('indexing-progress', (event) => { if (!event.payload.running) { window.dispatchEvent(new Event('health-refresh')); invokeSafe<any>(COMMANDS.get_health_report).then(setReport).catch(console.error); invokeSafe<any[]>(COMMANDS.list_ignored_files).then(setIgnored).catch(console.error) } }).then((unlisten) => { stop=unlisten }); return () => stop?.() }, [])

  const totalIssues = duplicates.length + conflicts.length + corruptFonts.length + missingFonts.length

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-bg-elevated/50">
        <h1 className="text-lg font-semibold">Saúde da Biblioteca</h1>
        <div className="flex items-center gap-3">
          <span className={clsx('px-3 py-1 rounded-full text-sm font-medium', totalIssues > 0 ? 'bg-warning-muted text-warning' : 'bg-success-muted text-success')}>
            {totalIssues > 0 ? `${totalIssues} problemas` : 'Tudo ok'}
          </span>
          {report && <span className="text-xs text-muted">{report.trackedImports} importações rastreadas</span>}
          {report && <Button variant="outline" size="sm" onClick={() => invokeSafe(COMMANDS.copy_to_clipboard, { text: JSON.stringify(report, null, 2) }).catch(console.error)}>Copiar relatório</Button>}
          {report && <Button variant="outline" size="sm" onClick={async () => { const path = await invokeSafe<string | null>(COMMANDS.save_file_dialog, { defaultName: 'letra-saude.json', filters: [['JSON', ['json']]] }); if (path) await invokeSafe(COMMANDS.export_health_report, { path }) }}>Exportar JSON</Button>}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {ignored.length > 0 && <section className="max-w-4xl mx-auto mb-6 p-4 border border-border rounded-lg"><h2 className="font-medium mb-2">Cópias ignoradas</h2>{ignored.map((file) => <div key={file.id} className="flex justify-between gap-2 text-sm"><span className="truncate">{file.path}</span><Button variant="outline" size="sm" onClick={() => invokeSafe(COMMANDS.restore_ignored_file, { fileId:file.id }).then(() => setIgnored((items) => items.filter((item) => item.id !== file.id))).catch(console.error)}>Restaurar</Button></div>)}</section>}
        {totalIssues === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center">
            <CheckCircle size={64} className="text-success mb-4" />
            <h3 className="text-lg font-medium mb-1">Biblioteca saudável</h3>
            <p className="text-sm text-muted">Nenhuma duplicata, conflito, fonte corrompida ou ausente encontrada.</p>
          </div>
        ) : (
          <div className="max-w-4xl mx-auto space-y-8">
            {duplicates.length > 0 && (
              <IssueSection
                title="Fontes Duplicadas"
                icon={<FileSearch size={18} className="text-warning" />}
                count={duplicates.length}
                description="Mesmo arquivo (hash idêntico) com nomes ou caminhos diferentes"
              >
                <DuplicatesList groups={duplicates} refreshIgnored={() => invokeSafe<any[]>(COMMANDS.list_ignored_files).then(setIgnored).catch(console.error)} />
              </IssueSection>
            )}

            {conflicts.length > 0 && (
              <IssueSection
                title="Conflitos de Nome PostScript"
                icon={<GitBranch size={18} className="text-danger" />}
                count={conflicts.length}
                description="Mesmo nome PostScript interno com arquivos diferentes — causa 'fonte mudou sozinha' no InDesign"
              >
                <ConflictsList groups={conflicts} />
              </IssueSection>
            )}

            {corruptFonts.length > 0 && (
              <IssueSection
                title="Fontes Corrompidas"
                icon={<XCircle size={18} className="text-danger" />}
                count={corruptFonts.length}
                description="Arquivos que não puderam ser lidos — o Letra ignora elas automaticamente"
              >
                <CorruptList fonts={corruptFonts} />
              </IssueSection>
            )}

            {missingFonts.length > 0 && (
              <IssueSection
                title="Fontes Ausentes"
                icon={<AlertTriangle size={18} className="text-warning" />}
                count={missingFonts.length}
                description="Fontes referenciadas em coleções cujo arquivo foi movido ou deletado"
              >
                <MissingList fonts={missingFonts} />
              </IssueSection>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function IssueSection({ title, icon, count, description, children }: any) {
  return (
    <section className="bg-bg-elevated border border-border rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-start gap-3">
        <div className="p-2 bg-warning/10 rounded-lg">{icon}</div>
        <div className="flex-1">
          <div className="flex items-baseline gap-2">
            <h2 className="font-medium text-fg">{title}</h2>
            <span className="px-2 py-0.5 text-xs bg-warning-muted text-warning rounded-full">{count} grupos</span>
          </div>
          <p className="text-sm text-muted mt-0.5">{description}</p>
        </div>
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

function DuplicatesList({ groups, refreshIgnored }: { groups: any[][], refreshIgnored: () => void }) {
  return (
    <div className="space-y-3">
      {groups.map((group, i) => (
        <div key={i} className="border border-border rounded-lg overflow-hidden">
          <div className="px-4 py-2 bg-bg border-b border-border flex items-center justify-between">
            <span className="font-medium">Grupo {i + 1} — {group.length} arquivos</span>
            <Chip variant="outline" size="sm" label={`Hash: ${(group[0]?.fileHash || group[0]?.hash || '—').slice(0, 12)}`} />
          </div>
          <div className="p-4 space-y-2 max-h-60 overflow-y-auto">
            {group.map((font, j) => (
              <div key={j} className="flex items-center justify-between p-2 bg-bg-elevated/50 rounded">
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{font.family} {font.subfamily}</p>
                  <p className="text-xs text-muted truncate">{font.filePath || font.path || 'Caminho indisponível'}</p>
                  {font.path && <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.show_in_folder, { path: font.path }).catch(console.error)}>Mostrar na pasta</Button>}
                </div>
                <div className="flex items-center gap-2">
                  <Chip variant="outline" size="sm" label={font.format} />
                  <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.ignore_duplicate_file, { fileId: font.id }).then(() => { window.dispatchEvent(new Event('health-refresh')); refreshIgnored() }).catch(console.error)}>Ignorar</Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function ConflictsList({ groups }: { groups: any[][] }) {
  return (
    <div className="space-y-3">
      {groups.map((group, i) => (
        <div key={i} className="border border-danger/30 rounded-lg overflow-hidden bg-danger-muted/20">
          <div className="px-4 py-2 bg-danger/10 border-b border-danger/30 flex items-center justify-between">
            <span className="font-medium text-danger">Conflito {i + 1} — {group.length} fontes</span>
            <Chip variant="danger" size="sm" label={`PostScript: ${group[0]?.postscriptName || '—'}`} />
          </div>
          <div className="p-4 space-y-2 max-h-60 overflow-y-auto">
            {group.map((font, j) => (
              <div key={j} className="flex items-center justify-between p-2 bg-bg-elevated/50 rounded">
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{font.family} {font.subfamily}</p>
                  <p className="text-xs text-muted truncate">{font.filePath || 'Caminho indisponível'}</p>
                </div>
                <div className="flex items-center gap-2"><Chip variant="outline" size="sm" label={font.format || '—'} /><Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.show_face_in_folder, { faceId: font.id }).catch(console.error)}>Pasta</Button><Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.ignore_duplicate_file, { fileId: font.fileId }).then(() => window.dispatchEvent(new Event('health-refresh'))).catch(console.error)}>Ignorar cópia</Button></div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function CorruptList({ fonts }: { fonts: any[] }) {
  return (
    <div className="space-y-2 max-h-96 overflow-y-auto">
      {fonts.map((font) => (
        <div key={font.id} className="p-3 bg-bg-elevated border border-border rounded-lg">
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="font-medium">{font.family} {font.subfamily}</p>
              <p className="text-sm text-muted truncate">{font.filePath}</p>
              <p className="text-xs text-danger mt-1 font-mono">{font.error || 'Erro desconhecido ao ler fonte'}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.show_face_in_folder, { faceId: font.id }).catch(console.error)}>Mostrar na pasta</Button>
            <Button variant="outline" size="sm" onClick={() => invokeSafe(COMMANDS.reindex_face, { faceId: font.id }).catch(console.error)}>Reindexar</Button>
          </div>
        </div>
      ))}
    </div>
  )
}

function MissingList({ fonts }: { fonts: any[] }) {
  return (
    <div className="space-y-2 max-h-96 overflow-y-auto">
      {fonts.map((font) => (
        <div key={font.id} className="p-3 bg-bg-elevated border border-border rounded-lg">
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1 min-w-0">
              <p className="font-medium">{font.family} {font.subfamily}</p>
              <p className="text-sm text-muted truncate">{font.filePath}</p>
            </div>
            <div className="flex items-center gap-2">
              <Chip variant="danger" size="sm" label="Arquivo não encontrado" />
              <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.show_face_in_folder, { faceId: font.id }).catch(console.error)}>Mostrar na pasta</Button>
              <Button variant="ghost" size="sm" onClick={() => invokeSafe(COMMANDS.remove_missing_face_references, { faceId: font.id }).then(() => window.dispatchEvent(new Event('health-refresh'))).catch(console.error)}>Remover referências</Button>
              <Button variant="outline" size="sm" onClick={() => invokeSafe(COMMANDS.reindex_face, { faceId: font.id }).catch(console.error)}>Procurar novamente</Button>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}
