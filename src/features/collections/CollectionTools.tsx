import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Printer } from 'lucide-react'
import type { FamilyGroup } from '@lib/store'
import { representativeFace } from '@features/library/filtering'
import { loadFace } from '@lib/fontLoader'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import './collectionTools.css'

/** Até quantas famílias o catálogo impresso aceita (o cache de fontes guarda 200). */
export const PRINT_MAX = 150

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'colecao'

/** Botões da vista de uma coleção: exportar .zip com cópias e imprimir catálogo. */
export function CollectionTools({ name, families }: { name: string; families: FamilyGroup[] }) {
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)

  const exportZip = async () => {
    const dest = await invokeSafe<string | null>(COMMANDS.save_file_dialog, { defaultName: `${safeName(name)}.zip`, filters: [['ZIP', ['zip']]] })
    if (!dest) return
    setBusy(true); setMsg(null)
    try {
      const ids = families.flatMap((f) => f.faces.filter((x) => !x.system).map((x) => x.id))
      const n = await invokeSafe<number>(COMMANDS.export_faces_zip, { faceIds: ids, dest })
      setMsg(`${n} ${n === 1 ? 'arquivo exportado' : 'arquivos exportados'}`)
    } catch (e) { setMsg(String(e)) } finally { setBusy(false) }
  }

  const tooMany = families.length > PRINT_MAX
  return (
    <span className="col-tools">
      {msg && <span className="col-tools__msg" role="status">{msg}</span>}
      <button type="button" className="col-tools__btn" disabled={busy} onClick={() => { exportZip().catch(console.error) }}
        title="Copia os arquivos desta coleção para um .zip (os originais ficam onde estão)">
        <Download size={14} aria-hidden="true" /> {busy ? 'Exportando…' : 'Exportar .zip'}
      </button>
      <button type="button" className="col-tools__btn" disabled={tooMany} onClick={() => setPrinting(true)}
        title={tooMany ? `Para imprimir, use até ${PRINT_MAX} famílias` : 'Catálogo com uma prévia de cada família (dá para salvar em PDF)'}>
        <Printer size={14} aria-hidden="true" /> Imprimir
      </button>
      {printing && <PrintSheet name={name} families={families} onDone={() => setPrinting(false)} />}
    </span>
  )
}

/** Catálogo para impressão: carrega as fontes, chama a impressão do Windows e some depois. */
function PrintSheet({ name, families, onDone }: { name: string; families: FamilyGroup[]; onDone: () => void }) {
  const [names, setNames] = useState<Map<number, string | null> | null>(null)

  useEffect(() => {
    let alive = true
    const reps = families.map(representativeFace)
    Promise.all(reps.map((f) => loadFace(f.id).then((css) => [f.id, css] as const))).then((pairs) => {
      if (alive) setNames(new Map(pairs))
    })
    return () => { alive = false }
  }, [families])

  useEffect(() => {
    if (!names) return
    const after = () => onDone()
    window.addEventListener('afterprint', after, { once: true })
    const t = window.setTimeout(() => window.print(), 100)
    return () => { window.clearTimeout(t); window.removeEventListener('afterprint', after) }
  }, [names, onDone])

  return createPortal(
    <div className="print-sheet" aria-hidden="true">
      <header>
        <h1>{name}</h1>
        <p>{families.length} {families.length === 1 ? 'família' : 'famílias'} · Letra · {new Date().toLocaleDateString('pt-BR')}</p>
      </header>
      {!names && <p className="print-sheet__loading">Preparando o catálogo…</p>}
      {names && families.map((fam) => {
        const rep = representativeFace(fam)
        const css = names.get(rep.id)
        return (
          <article key={fam.family}>
            <div className="print-sheet__name">{fam.family} <span>{fam.faceCount} {fam.faceCount === 1 ? 'estilo' : 'estilos'} · {rep.format}</span></div>
            <div className="print-sheet__sample" style={{ fontFamily: css ? `"${css}"` : undefined }}>
              {css ? 'Aa Bb Cc Ãã Çç 0123 — A rápida raposa marrom' : '(não foi possível ler esta fonte)'}
            </div>
          </article>
        )
      })}
    </div>,
    document.body,
  )
}

/** Trecho de CSS para usar a fonte num site ou num app. */
export function fontCss(face: { family: string; weight: number; italic: boolean; classification?: string | null }) {
  const generic = /script|hand/i.test(face.classification ?? '') ? 'cursive'
    : /mono/i.test(face.classification ?? '') ? 'monospace'
      : /serif/i.test(face.classification ?? '') && !/sans/i.test(face.classification ?? '') ? 'serif' : 'sans-serif'
  return [
    `font-family: "${face.family}", ${generic};`,
    `font-weight: ${face.weight};`,
    `font-style: ${face.italic ? 'italic' : 'normal'};`,
  ].join('\n')
}
