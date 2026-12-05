import { useCallback, useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { Button } from '@components'
import { createEventListener, invokeSafe, COMMANDS } from '@lib/tauri'
import { EmptyState } from '@components/EmptyState'
import { HeartPulse } from 'lucide-react'
import { refreshHealthIssues } from '@lib/health'
import '../pages.css'

interface Group<T> { key: string; items: T[] }
interface HealthLists {
  duplicates: Group<{ fileId: number; path: string; mtime: number; size: number; status: string }>[]
  conflicts: Group<{ faceId: number; path: string; version: string; mtime: number }>[]
  corrupt: { fileId: number; path: string; error: string }[]
  missing: { faceId: number; fullName: string; path: string; collections: number }[]
  ignored: { fileId: number; path: string }[]
}

const date = (mtime: number) => (mtime > 0 ? new Date(mtime * 1000).toLocaleDateString('pt-BR') : '—')
const kb = (size: number) => `${Math.round(size / 1024).toLocaleString('pt-BR')} KB`
const showFile = (path: string) => invokeSafe(COMMANDS.show_in_folder, { path }).catch(console.error)

/** Saúde da biblioteca. O Letra só mostra e sugere: nunca apaga arquivo nenhum. */
export function Health() {
  const [data, setData] = useState<HealthLists | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(() => {
    invokeSafe<HealthLists>(COMMANDS.health_lists).then(setData).catch((e) => setError(String(e)))
  }, [])

  useEffect(() => {
    refresh()
    let stop: (() => void) | undefined
    createEventListener<{ running: boolean }>('indexing-progress', (e) => { if (!e.payload.running) refresh() }).then((u) => { stop = u })
    return () => stop?.()
  }, [refresh])

  const act = (cmd: string, args: Record<string, unknown>) => invokeSafe(cmd, args).then(() => { refresh(); refreshHealthIssues() }).catch((e) => setError(String(e)))
  const total = data ? data.duplicates.length + data.conflicts.length + data.corrupt.length + data.missing.length : 0

  return (
    <div className="page">
      <div className="page__head">
        <h1>Avisos</h1>
        <span className="muted">{data ? (total ? `${total} ${total === 1 ? 'aviso' : 'avisos'}` : 'Tudo certo') : 'Verificando…'}</span>
        <span style={{ marginLeft: 'auto' }} />
        <Button variant="outline" size="sm" onClick={async () => {
          const path = await invokeSafe<string | null>(COMMANDS.save_file_dialog, { defaultName: 'letra-saude.json', filters: [['JSON', ['json']]] })
          if (path) await invokeSafe(COMMANDS.export_health_report, { path }).catch((e) => setError(String(e)))
        }}>Exportar relatório</Button>
      </div>
      <div className="page__body">
        <div className="page__inner">
          {error && <p className="muted" role="alert" style={{ color: 'var(--color-danger)' }}>{error}</p>}
          <p className="muted">O Letra só aponta os problemas. Nenhum arquivo é apagado ou movido: resolva no Explorador e a biblioteca se atualiza sozinha.</p>

          {data && total === 0 && (
            <EmptyState icon={<HeartPulse size={24} />} title="Nenhum aviso">
              Nenhuma fonte duplicada, em conflito, corrompida ou faltando.
            </EmptyState>
          )}

          {!!data?.duplicates.length && <section className="card">
            <h2>Cópias duplicadas ({data?.duplicates.length ?? 0})</h2>
            <p className="muted">Arquivos idênticos em lugares diferentes. A cópia mais nova aparece primeiro; "Ignorar" esconde uma cópia da biblioteca.</p>
            {data?.duplicates.map((g) => (
              <div key={g.key} className="card" style={{ background: 'var(--color-bg)' }}>
                {g.items.map((f, i) => (
                  <FileRow key={f.fileId} path={f.path} meta={`${date(f.mtime)} · ${kb(f.size)}${i === 0 ? ' · mais nova' : ''}`}>
                    {i > 0 && <Button variant="ghost" size="sm" onClick={() => act(COMMANDS.ignore_duplicate_file, { fileId: f.fileId })}>Ignorar</Button>}
                  </FileRow>
                ))}
              </div>
            ))}
          </section>}

          {!!data?.conflicts.length && <section className="card">
            <h2>Nomes em conflito ({data?.conflicts.length ?? 0})</h2>
            <p className="muted">Mesmo nome PostScript com arquivos diferentes. Ativar os dois faz o InDesign trocar uma pela outra sem avisar.</p>
            {data?.conflicts.map((g) => (
              <div key={g.key} className="card" style={{ background: 'var(--color-bg)' }}>
                <strong style={{ fontSize: 'var(--text-sm)' }}>{g.key}</strong>
                {g.items.map((f) => <FileRow key={f.faceId} path={f.path} meta={`Versão ${f.version || '—'} · ${date(f.mtime)}`} />)}
              </div>
            ))}
          </section>}

          {!!data?.corrupt.length && <section className="card">
            <h2>Com erro de leitura ({data?.corrupt.length ?? 0})</h2>
            {data?.corrupt.map((f) => (
              <FileRow key={f.fileId} path={f.path} meta={f.error || 'Erro desconhecido'}>
                <Button variant="ghost" size="sm" onClick={() => act(COMMANDS.ignore_duplicate_file, { fileId: f.fileId })}>Ignorar</Button>
              </FileRow>
            ))}
          </section>}

          {!!data?.missing.length && <section className="card">
            <h2>Arquivos que sumiram ({data?.missing.length ?? 0})</h2>
            <p className="muted">O arquivo sumiu do disco. Se voltar para o mesmo lugar, a fonte volta sozinha.</p>
            {data?.missing.map((f) => (
              <div key={f.faceId} className="coll-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div>{f.fullName}</div>
                  <div className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.path}</div>
                </div>
                {f.collections > 0 && (
                  <Button variant="ghost" size="sm" title="Tira a fonte das coleções; o registro some na próxima indexação"
                    onClick={() => act(COMMANDS.remove_missing_face_references, { faceId: f.faceId })}>
                    Tirar de {f.collections} {f.collections === 1 ? 'coleção' : 'coleções'}
                  </Button>
                )}
              </div>
            ))}
          </section>}

          {!!data?.ignored.length && (
            <section className="card">
              <h2>Ignoradas ({data.ignored.length})</h2>
              {data.ignored.map((f) => (
                <FileRow key={f.fileId} path={f.path}>
                  <Button variant="ghost" size="sm" onClick={() => act(COMMANDS.restore_ignored_file, { fileId: f.fileId })}>Restaurar</Button>
                </FileRow>
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

function FileRow({ path, meta, children }: { path: string; meta?: string; children?: React.ReactNode }) {
  return (
    <div className="coll-row">
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 'var(--text-sm)' }} title={path}>{path}</div>
        {meta && <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>{meta}</div>}
      </div>
      <Button variant="ghost" size="sm" aria-label="Mostrar na pasta" onClick={() => showFile(path)}><FolderOpen size={14} /></Button>
      {children}
    </div>
  )
}
