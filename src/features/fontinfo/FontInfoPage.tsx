import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Eraser, FolderOpen } from 'lucide-react'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { ask } from '@lib/confirm'
import { LIBRARY_CHANGED } from '@lib/trash'
import {
  cleanupSummary, diffFontInfo, EMBEDDING_OPTIONS, hasChanges, metadataCleanup, WIDTH_CLASSES,
  type FontInfoData, type FontInfoMetrics, type FontInfoNames,
} from '@lib/fontInfoEdit'
import './fontInfoPage.css'

/** Campo com rótulo, explicação curta e unidade. */
function Field({ label, hint, unit, warn, children }: { label: string; hint: string; unit?: string; warn?: boolean; children: ReactNode }) {
  return (
    <label className={`fip-field${warn ? ' fip-field--warn' : ''}`}>
      <span className="fip-label">{label}</span>
      <span className="fip-input">{children}{unit && <span className="fip-unit">{unit}</span>}</span>
      <span className="fip-hint">{hint}</span>
    </label>
  )
}

const PANOSE_FAMILY = ['Qualquer', 'Não se aplica', 'Texto e títulos', 'Manuscrita', 'Decorativa', 'Símbolos']
const PANOSE_NAMES = ['Tipo', 'Serifa', 'Peso', 'Proporção', 'Contraste', 'Variação do traço', 'Haste', 'Forma da letra', 'Linha média', 'Altura-x']

/** Desenho das linhas da fonte, para entender ascendente, descendente, altura-x e maiúsculas. */
function MetricsDiagram({ m, family }: { m: FontInfoMetrics; family: string | null }) {
  const top = Math.max(m.ascent, m.capHeight, 1) + Math.max(0, m.lineGap) / 2
  const bottom = Math.min(m.descent, -1)
  const span = top - bottom || 1
  const H = 170
  const y = (v: number) => ((top - v) / span) * H
  const lines: Array<[string, number, string]> = [
    ['Ascendente', m.ascent, 'var(--color-fg-muted)'], ['Maiúsculas', m.capHeight, 'var(--color-accent)'],
    ['Altura-x', m.xHeight, 'var(--color-accent)'], ['Linha de base', 0, 'var(--color-fg)'], ['Descendente', m.descent, 'var(--color-fg-muted)'],
  ]
  return (
    <svg className="fip-diagram" viewBox={`0 0 420 ${H}`} role="img" aria-label="Linhas da fonte">
      <text x="24" y={y(0)} fontSize={(m.capHeight || m.ascent) / span * H} style={{ fontFamily: family ?? 'inherit' }} fill="var(--color-fg)">Hxgá</text>
      {lines.map(([name, v, color]) => (
        <g key={name}>
          <line x1="0" x2="300" y1={y(v)} y2={y(v)} stroke={color} strokeWidth={name === 'Linha de base' ? 1.5 : 1} strokeDasharray={name === 'Linha de base' ? undefined : '4 3'} />
          <text x="306" y={y(v) + 4} fontSize="11" fill="var(--color-fg-muted)">{name} <tspan className="num">{v}</tspan></text>
        </g>
      ))}
    </svg>
  )
}

/** Font Info: ver e editar nomes, métricas e créditos. Salva sempre uma cópia nova; o original fica intacto. */
export function FontInfoPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const faceId = Number(params.get('face'))
  const face = useStore((s) => s.families.flatMap((f) => f.faces).find((f) => f.id === faceId) ?? null)
  const [original, setOriginal] = useState<FontInfoData | null>(null)
  const [info, setInfo] = useState<FontInfoData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [format, setFormat] = useState<'original' | 'woff' | 'woff2'>('original')
  const [cssFamily, setCssFamily] = useState<string | null>(null)

  useEffect(() => {
    if (!faceId) return
    setError(null)
    invokeSafe<FontInfoData>(COMMANDS.get_font_info, { faceId })
      .then((d) => {
        setOriginal(d)
        const copy = structuredClone(d)
        if (params.get('clean') === '1') copy.names = { ...copy.names, ...metadataCleanup(copy).names }
        setInfo(copy)
      })
      .catch((e) => setError(String(e)))
    import('@lib/fontLoader').then(({ loadFace }) => loadFace(faceId)).then(setCssFamily).catch(() => setCssFamily(null))
  }, [faceId, params])

  const changes = useMemo(() => (original && info ? diffFontInfo(original, info) : {}), [original, info])
  const changed = hasChanges(changes)

  if (!face) return <div className="page"><p className="fip-muted">Fonte não encontrada na biblioteca.</p></div>

  const setName = (k: keyof FontInfoNames) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setInfo((i) => (i ? { ...i, names: { ...i.names, [k]: e.target.value } } : i))
  const setMetric = (k: keyof FontInfoMetrics) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setInfo((i) => (i ? { ...i, metrics: { ...i.metrics, [k]: e.target.value === '' ? 0 : Number(e.target.value) } } : i))
  const num = (k: keyof FontInfoMetrics, step = 1) => info && (
    <input type="number" step={step} value={info.metrics[k]} onChange={setMetric(k)} />
  )
  const text = (k: keyof FontInfoNames, multi = false) => info && (
    multi ? <textarea rows={3} value={info.names[k]} onChange={setName(k)} /> : <input type="text" value={info.names[k]} onChange={setName(k)} spellCheck={false} />
  )

  const save = async () => {
    if (!info || !original) return
    const sameName = !changes.names?.family && !changes.names?.postscript
    if (sameName && !(await ask('A cópia vai ter o mesmo nome da original. Se as duas estiverem ativas, o InDesign pode trocar uma pela outra.\n\nDica: mude o nome da família (ex.: “… Editada”).\n\nSalvar mesmo assim?', 'Salvar'))) return
    setBusy(true); setError(null)
    try {
      const path = await invokeSafe<string>(COMMANDS.save_font_info_copy, { faceId, format, changes })
      setSaved(path)
      window.dispatchEvent(new Event(LIBRARY_CHANGED))
    } catch (e) { setError(String(e)) } finally { setBusy(false) }
  }

  const cleanup = () => {
    if (!info) return
    const list = cleanupSummary(info)
    if (!list.length) { window.alert('Esta fonte não tem metadados extras para tirar.'); return }
    const c = metadataCleanup(info)
    setInfo({ ...info, names: { ...info.names, ...c.names } })
  }

  return (
    <div className="page fip">
      <div className="page__head fip-head">
        <button type="button" className="fip-back" aria-label="Voltar" onClick={() => navigate(-1)}><ArrowLeft size={16} /></button>
        <div>
          <h1>Font Info</h1>
          <p className="fip-muted">{face.fullName} · as mudanças viram uma <strong>cópia nova</strong> em Documentos\Letra – Editadas. O arquivo original não muda.</p>
        </div>
      </div>

      {error && <p className="fip-error" role="alert">{error}</p>}
      {!info && !error && <p className="fip-muted">Lendo a fonte…</p>}

      {info && (
        <div className="fip-cols">
          <div className="fip-main">
            <section>
              <h2>Nomes</h2>
              <p className="fip-intro">Como a fonte aparece nos programas. Mudar a família é o jeito seguro de ter a cópia ativa junto com a original.</p>
              <Field label="Família" hint="Nome no menu de fontes. Use um nome novo para não brigar com a original.">{text('family')}</Field>
              <Field label="Estilo" hint="A variação dentro da família: Regular, Bold, Black, Italic…">{text('style')}</Field>
              <Field label="Nome completo" hint="O que o Word e o Windows mostram. Normalmente “Família Estilo”.">{text('fullName')}</Field>
              <Field label="Nome PostScript" hint="Nome interno gravado no InDesign e no PDF. Só letras, números e hífen, sem espaço.">{text('postscript')}</Field>
              <Field label="Versão" hint="Ajuda a saber se o cliente tem a mesma fonte que você. Mude ao entregar uma versão nova.">{text('version')}</Field>
              <Field label="Descrição" hint="Texto livre sobre a fonte. Alguns programas mostram como dica.">{text('description', true)}</Field>
              <Field label="ID único" hint="Identificador que a ferramenta que gerou a fonte criou. Pode ficar vazio.">{text('uniqueId')}</Field>
            </section>

            <section>
              <h2>Métricas principais</h2>
              <p className="fip-intro">Definem o tamanho da letra dentro da caixa e o espaço entre linhas. <strong>Mudar aqui muda o espaçamento do texto em todos os programas</strong>; documentos já feitos com esta fonte podem reorganizar.</p>
              <MetricsDiagram m={info.metrics} family={cssFamily} />
              <Field label="Unidades por em (UPM)" unit="un." warn hint="A grade em que as letras foram desenhadas (1000 em OTF, 2048 em TTF). Mudar escala a fonte inteira para a nova grade; o tamanho visível continua igual.">{num('upm')}</Field>
              <Field label="Ascendente" unit="un." warn hint="Até onde sobem letras como b, d, h. Junto com o descendente, define a altura da linha.">{num('ascent')}</Field>
              <Field label="Descendente" unit="un." warn hint="Até onde descem g, p, y (número negativo). Se for curto demais, o pé do g é cortado em alguns programas.">{num('descent')}</Field>
              <Field label="Altura das maiúsculas" unit="un." hint="Altura do H. Programas usam para alinhar ícones e números com o texto.">{num('capHeight')}</Field>
              <Field label="Altura-x" unit="un." hint="Altura do x minúsculo. Quanto maior, mais legível em tamanho pequeno.">{num('xHeight')}</Field>
              <Field label="Entrelinha extra (line gap)" unit="un." warn hint="Espaço somado entre uma linha e outra. Zero deixa as linhas mais juntas.">{num('lineGap')}</Field>
            </section>

            <section>
              <h2>Outras métricas</h2>
              <Field label="Peso" unit="100–900" hint="Grossura do traço: 400 normal, 700 negrito. Define a ordem no menu de estilos e o botão Negrito do Word.">{num('weight', 100)}</Field>
              <Field label="Largura" hint="Condensada ou expandida. Os programas agrupam os estilos por isso.">
                <select value={info.metrics.width} onChange={setMetric('width')}>{WIDTH_CLASSES.map((w, i) => i > 0 && <option key={i} value={i}>{w}</option>)}</select>
              </Field>
              <Field label="Ângulo do itálico" unit="graus" hint="Inclinação da letra (negativo inclina para a direita). Zero em fontes retas; o cursor do texto acompanha esse ângulo.">{num('italicAngle', 0.5)}</Field>
              <Field label="Posição do sublinhado" unit="un." hint="Onde o traço do sublinhado passa, abaixo da linha de base.">{num('underlinePosition')}</Field>
              <Field label="Espessura do sublinhado" unit="un." hint="Grossura do traço do sublinhado.">{num('underlineThickness')}</Field>
              <Field label="Posição do tachado" unit="un." hint="Altura do traço do tachado (riscado). Bom ficar no meio da altura-x.">{num('strikeoutPosition')}</Field>
              <Field label="Espessura do tachado" unit="un." hint="Grossura do traço do tachado.">{num('strikeoutSize')}</Field>
            </section>

            <section>
              <h2>Classificação PANOSE</h2>
              <p className="fip-intro">Dez números que descrevem o desenho. O Windows e alguns programas usam para sugerir uma fonte parecida quando esta falta. Na dúvida, deixe como está.</p>
              <div className="fip-panose">
                {info.panose.map((v, i) => (
                  <label key={i}>
                    <span>{PANOSE_NAMES[i]}</span>
                    {i === 0
                      ? <select value={v} onChange={(e) => setInfo({ ...info, panose: info.panose.map((x, j) => (j === 0 ? Number(e.target.value) : x)) })}>{PANOSE_FAMILY.map((n, j) => <option key={j} value={j}>{n}</option>)}</select>
                      : <input type="number" min={0} max={15} value={v} onChange={(e) => setInfo({ ...info, panose: info.panose.map((x, j) => (j === i ? Number(e.target.value) : x)) })} />}
                  </label>
                ))}
              </div>
            </section>

            <section>
              <h2>Créditos e licença</h2>
              <p className="fip-intro">Quem fez a fonte e o que pode ser feito com ela. Licenças como a OFL exigem manter estes avisos em qualquer cópia.</p>
              <Field label="Designer" hint="Quem desenhou a fonte.">{text('designer')}</Field>
              <Field label="Site do designer" hint="Link para o portfólio de quem desenhou.">{text('designerUrl')}</Field>
              <Field label="Fabricante" hint="Quem distribui. É com quem se compra ou renova a licença.">{text('manufacturer')}</Field>
              <Field label="Site do fabricante" hint="Onde comprar ou baixar a fonte.">{text('manufacturerUrl')}</Field>
              <Field label="Licença" hint="O que pode ser feito com a fonte. Não mude o sentido do texto do autor.">{text('license', true)}</Field>
              <Field label="Link da licença" hint="Onde ler a licença completa.">{text('licenseUrl')}</Field>
              <Field label="Copyright" hint="De quem são os direitos. Precisa continuar na cópia.">{text('copyright', true)}</Field>
              <Field label="Marca" hint="Se o nome da fonte é marca registrada.">{text('trademark')}</Field>
              <Field label="Embutir em PDF e web" hint="O que o arquivo diz que pode ser embutido. Mudar aqui não muda a licença de verdade: siga o que o autor permite.">
                <select value={info.embedding ?? 0} onChange={(e) => setInfo({ ...info, embedding: Number(e.target.value) })}>
                  {EMBEDDING_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  {info.embedding != null && !EMBEDDING_OPTIONS.some((o) => o.value === info.embedding) && <option value={info.embedding}>Outro ({info.embedding})</option>}
                </select>
              </Field>
            </section>
          </div>

          <aside className="fip-side">
            <div className="fip-card">
              <h3>Salvar cópia</h3>
              <p className="fip-muted">{changed ? `${Object.values(changes).reduce((n, v) => n + (Array.isArray(v) || typeof v !== 'object' ? 1 : Object.keys(v).length), 0)} mudança(s)` : 'Nada mudou ainda.'}</p>
              <label className="fip-format">
                <span>Formato</span>
                <select value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
                  <option value="original">{info.isCff ? 'OTF' : 'TTF'} (para instalar)</option>
                  <option value="woff2">WOFF2 (para sites)</option>
                  <option value="woff">WOFF (sites antigos)</option>
                </select>
              </label>
              <button type="button" className="fip-save" disabled={!changed || busy} onClick={() => save().catch(console.error)}>
                {busy ? 'Salvando…' : 'Salvar como nova fonte'}
              </button>
              {saved && (
                <p className="fip-ok">
                  Salva e já na biblioteca.
                  <button type="button" className="fip-link" onClick={() => invokeSafe(COMMANDS.show_in_folder, { path: saved }).catch(console.error)}><FolderOpen size={13} /> Mostrar</button>
                </p>
              )}
              <hr />
              <button type="button" className="fip-clean" onClick={cleanup}><Eraser size={14} aria-hidden="true" /> Remover metadados</button>
              <p className="fip-hint">Tira descrição, sites, ID único e anotações de ferramenta na versão. Copyright, licença, marca e designer ficam. Depois é só salvar a cópia.</p>
              {info.isVariable && <p className="fip-hint">Fonte variável: as métricas valem para todos os pesos.</p>}
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
