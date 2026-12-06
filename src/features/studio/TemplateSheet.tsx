import { useEffect, useState } from 'react'
import { Download, Upload, X } from 'lucide-react'
import { Button } from '@components'
import { invokeSafe, createEventListener, COMMANDS } from '@lib/tauri'
import type { FontMetrics, Glyph } from './svgGlyph'

/** Um caractere lido do template preenchido. */
export interface TemplateGlyph { char: string; unicode: number; glyph_id: string; path: string; advance: number; status: 'ok' | 'empty' }
interface ReadResult { kind: 'vector' | 'image'; glyphs: TemplateGlyph[] }

type Step = { at: 'start' } | { at: 'reading'; pct: number } | { at: 'review'; result: ReadResult }

/**
 * Criar a partir de template: salva a grade (SVG para o Illustrator, PNG para o Photoshop),
 * lê o arquivo desenhado e mostra o resultado de cada célula antes de aplicar no projeto.
 */
export function TemplateSheet({ faceId, name, metrics, onApply, onClose, Preview }: {
  faceId: number
  name: string
  metrics: FontMetrics
  onApply: (glyphs: TemplateGlyph[]) => void
  onClose: () => void
  Preview: (p: { glyph: Glyph; m: FontMetrics }) => JSX.Element
}) {
  const [step, setStep] = useState<Step>({ at: 'start' })
  const [saved, setSaved] = useState<{ svg: string; png: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (step.at !== 'reading') return
    let off: (() => void) | undefined
    createEventListener<{ done: number; total: number }>('template-progress', (e) => {
      const { done, total } = e.payload
      setStep((s) => (s.at === 'reading' ? { at: 'reading', pct: Math.min(99, Math.round((done / Math.max(1, total)) * 100)) } : s))
    }).then((u) => { off = u })
    return () => off?.()
  }, [step.at])

  const save = async () => {
    setError(null)
    const dir = await invokeSafe<string | null>(COMMANDS.open_folder_dialog)
    if (!dir) return
    setBusy(true)
    try {
      setSaved(await invokeSafe<{ svg: string; png: string }>(COMMANDS.studio_template_save, { faceId, name, dir }))
    } catch (e) { setError(String(e)) } finally { setBusy(false) }
  }

  const read = async () => {
    setError(null)
    const file = await invokeSafe<string | null>(COMMANDS.open_file_dialog, { filters: [['Template preenchido', ['svg', 'png', 'jpg', 'jpeg']]] })
    if (!file) return
    setStep({ at: 'reading', pct: 0 })
    try {
      const result = await invokeSafe<ReadResult>(COMMANDS.studio_template_read, { faceId, file })
      setStep({ at: 'review', result })
    } catch (e) { setError(String(e)); setStep({ at: 'start' }) }
  }

  const ok = step.at === 'review' ? step.result.glyphs.filter((g) => g.status === 'ok') : []

  return (
    <div className="st-modal" role="dialog" aria-modal="true" aria-label="Criar a partir de template">
      <div className="st-modal__box st-tpl">
        <div className="row" style={{ alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 'var(--text-lg)', flex: 1 }}>
            {step.at === 'review' ? 'Verifique sua fonte' : 'Criar a partir de template'}
          </h2>
          <Button variant="ghost" size="sm" aria-label="Fechar" onClick={onClose}><X size={14} /></Button>
        </div>

        {step.at === 'start' && <>
          <ol className="st-tpl__steps">
            <li>
              <strong>Salve o template.</strong> Uma grade com 148 caracteres e a fonte base clarinha como guia.
              Sai um SVG (Illustrator) e um PNG (Photoshop).
              <div><Button variant="outline" size="sm" disabled={busy} onClick={save}><Download size={14} /> Salvar template…</Button></div>
              {saved && <p className="muted" role="status">Salvo em {saved.svg}<br />e {saved.png}</p>}
            </li>
            <li>
              <strong>Desenhe por cima.</strong> No Illustrator, desenhe na camada <em>Letras</em> (trave a camada
              <em> LetraTemplate</em>), expanda os traços (Objeto › Expandir) e salve como SVG. No Photoshop,
              desenhe em preto numa camada acima e exporte um PNG do mesmo tamanho. Pode deixar células vazias.
            </li>
            <li>
              <strong>Envie o arquivo alterado.</strong> Só as células desenhadas mudam; para refazer uma letra,
              é só desenhar de novo e reenviar.
              <div><Button variant="primary" size="sm" onClick={read}><Upload size={14} /> Selecionar arquivo alterado…</Button></div>
            </li>
          </ol>
        </>}

        {step.at === 'reading' && (
          <div className="st-tpl__progress" aria-live="polite">
            <span>Convertendo… {step.pct}%</span>
            <div className="st-tpl__bar"><div style={{ width: `${step.pct}%` }} /></div>
          </div>
        )}

        {step.at === 'review' && <>
          <p className="muted" style={{ margin: 0 }}>
            {ok.length} de {step.result.glyphs.length} desenhados · {step.result.kind === 'vector' ? 'vetor (curvas originais)' : 'imagem vetorizada'}.
            Depois de aplicar, dá para ajustar cada letra no editor.
          </p>
          <div className="st-tpl__grid">
            {step.result.glyphs.map((g) => (
              <div key={g.unicode} className={`st-tpl__cell${g.status === 'ok' ? '' : ' is-empty'}`} title={`${g.char} · U+${g.unicode.toString(16).toUpperCase().padStart(4, '0')}`}>
                <span className="st-tpl__label">{g.char}</span>
                {g.status === 'ok' && <Preview glyph={{ name: g.glyph_id, unicode: g.unicode, advance: g.advance, lsb: 0, path: g.path }} m={metrics} />}
              </div>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="ghost" size="sm" onClick={() => setStep({ at: 'start' })}>Enviar outro arquivo</Button>
            <Button variant="primary" size="sm" disabled={!ok.length} onClick={() => onApply(ok)}>
              Aplicar {ok.length} {ok.length === 1 ? 'letra' : 'letras'}
            </Button>
          </div>
        </>}

        {error && <p className="st-warn" role="alert" style={{ margin: 0 }}>{error}</p>}
      </div>
    </div>
  )
}
