import { useEffect, useRef, useState, type DragEvent } from 'react'
import { ArrowLeft, ArrowRight, ImageUp, X } from 'lucide-react'
import { openImage } from '@lib/imageLetters'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import './identifyFont.css'

/** Formatos aceitos em "Identificar fonte" e o limite de tamanho. */
export const IDENTIFY_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp']
export const IDENTIFY_MAX_MB = 15
const MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

export const OPEN_IDENTIFY = 'letra:open-identify'
/** Abre a tela de upload; com um caminho, já entra com a imagem carregada. */
export const openIdentify = (path?: string) => window.dispatchEvent(new CustomEvent(OPEN_IDENTIFY, { detail: path ?? null }))

/** Confere formato e tamanho. Devolve a mensagem de erro ou null. */
export function checkIdentifyFile(name: string, bytes: number): string | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (!IDENTIFY_EXTS.includes(ext)) return 'Formato não aceito. Use JPG, JPEG, PNG, GIF ou WEBP.'
  if (bytes > IDENTIFY_MAX_MB * 1024 * 1024) return `Imagem grande demais (máx. ${IDENTIFY_MAX_MB} MB).`
  return null
}

interface Picked { src: string; name: string }

/** Tela "Identificar fonte": escolher ou soltar uma imagem, depois Avançar abre a busca. */
export function IdentifyFont({ initialPath, onClose }: { initialPath: string | null; onClose: () => void }) {
  const [picked, setPicked] = useState<Picked | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Imagem solta no botão da barra: chega como caminho do disco.
  useEffect(() => {
    if (!initialPath) return
    const name = initialPath.split(/[\\/]/).pop() ?? initialPath
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    if (!IDENTIFY_EXTS.includes(ext)) { setError(checkIdentifyFile(name, 0)); return }
    invokeSafe<string>(COMMANDS.read_image_file, { path: initialPath })
      .then((src) => {
        // base64 ocupa 4/3 do arquivo
        const bytes = Math.round(((src.length - src.indexOf(',') - 1) * 3) / 4)
        const err = checkIdentifyFile(name, bytes)
        if (err) setError(err); else { setError(null); setPicked({ src, name }) }
      })
      .catch((e) => setError(String(e)))
  }, [initialPath])

  const load = (file: File) => {
    const err = checkIdentifyFile(file.name, file.size) ?? (MIMES.includes(file.type) ? null : 'Formato não aceito. Use JPG, JPEG, PNG, GIF ou WEBP.')
    if (err) { setError(err); return }
    const reader = new FileReader()
    reader.onload = () => { if (typeof reader.result === 'string') { setError(null); setPicked({ src: reader.result, name: file.name }) } }
    reader.onerror = () => setError('Não consegui ler a imagem.')
    reader.readAsDataURL(file)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const file = e.dataTransfer.files[0]
    if (file) load(file)
  }

  const next = () => {
    if (!picked) return
    onClose()
    openImage(picked.src)
  }

  return (
    <div className="idf-backdrop" onClick={onClose}>
      <div className="idf" role="dialog" aria-modal="true" aria-labelledby="idf-title" onClick={(e) => e.stopPropagation()}>
        <header className="idf-head">
          <div>
            <h2 id="idf-title">Identificar fonte</h2>
            <p>Envie um print ou foto com texto. O Letra procura as fontes parecidas na sua biblioteca.</p>
          </div>
          <button type="button" className="idf-close" aria-label="Fechar" onClick={onClose}><X size={16} /></button>
        </header>

        <div
          className={`idf-drop${over ? ' is-over' : ''}${picked ? ' has-image' : ''}`}
          role="button" tabIndex={0} aria-label="Selecionar imagem"
          onClick={() => input.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click() } }}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          {picked ? (
            <>
              <img src={picked.src} alt="" />
              <span className="idf-name">{picked.name} · clique para trocar</span>
            </>
          ) : (
            <>
              <ImageUp size={28} aria-hidden="true" />
              <strong>Solte a imagem aqui</strong>
              <span>ou clique para selecionar</span>
              <span className="idf-formats">JPG, JPEG, PNG, GIF ou WEBP · até {IDENTIFY_MAX_MB} MB</span>
            </>
          )}
          <input ref={input} type="file" hidden accept=".jpg,.jpeg,.png,.gif,.webp,image/jpeg,image/png,image/gif,image/webp"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = '' }} />
        </div>

        {error && <p className="idf-error" role="alert">{error}</p>}

        <footer className="idf-foot">
          <button type="button" className="idf-btn" onClick={onClose}><ArrowLeft size={14} /> Voltar</button>
          <button type="button" className="idf-btn idf-btn--primary" disabled={!picked} onClick={next}>Avançar <ArrowRight size={14} /></button>
        </footer>
      </div>
    </div>
  )
}
