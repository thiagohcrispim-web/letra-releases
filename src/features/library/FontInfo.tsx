import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, Eraser, ExternalLink, FolderOpen, Pencil, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '@lib/store'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { useFocusTrap } from '@lib/useFocusTrap'
import { HEALTH_LABEL } from '@lib/health'
import { embeddingLabel, featureLabel, sizeLabel, webUrl, weightLabel, widthLabel } from '@lib/fontInfo'
import { useFontDetails } from '@features/preview/useFontDetails'
import { PreviewText } from './PreviewText'
import './fontInfo.css'

const CLASS_LABEL: Record<string, string> = { serif: 'Serif', sans: 'Sans', script: 'Script', display: 'Display', mono: 'Mono' }

/** Linha "rótulo · valor" com uma frase curta dizendo para que serve; some quando não há valor. */
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  if (children == null || children === '' || children === false) return null
  return (
    <div className="fi-row">
      <dt>{label}</dt>
      <dd>
        <div className="fi-val">{children}</div>
        {hint && <p className="fi-hint">{hint}</p>}
      </dd>
    </div>
  )
}

function Link({ url, children }: { url: string | null; children: ReactNode }) {
  if (!url) return <>{children}</>
  return (
    <button type="button" className="fi-link" title={url} onClick={() => invokeSafe(COMMANDS.open_external, { url }).catch(console.error)}>
      {children} <ExternalLink size={12} aria-hidden="true" />
    </button>
  )
}

/** "+ Info": tudo o que se sabe de uma fonte, numa folha à direita. Só lê; não muda nada. */
export function FontInfo({ faceId, onClose }: { faceId: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, true, onClose)
  const families = useStore((s) => s.families)
  const collections = useStore((s) => s.collections)
  const tags = useStore((s) => s.tags)
  const faceTags = useStore((s) => s.faceTags)
  const activeIds = useStore((s) => s.activeFaceIds)
  const pinnedIds = useStore((s) => s.pinnedFaceIds)
  const favIds = useStore((s) => s.favoriteFaceIds)
  const healthIssues = useStore((s) => s.healthIssues)
  const face = useMemo(() => families.flatMap((f) => f.faces).find((f) => f.id === faceId) ?? null, [families, faceId])
  const { details, error } = useFontDetails(face ? faceId : null)
  const [copied, setCopied] = useState(false)
  const navigate = useNavigate()

  if (!face) return null
  const names = details?.names
  const inCollections = collections.filter((c) => c.faceIds.includes(faceId)).map((c) => c.name)
  const faceTagNames = (faceTags.get(faceId) ?? []).map((id) => tags.find((t) => t.id === id)?.name).filter(Boolean) as string[]
  const state = [activeIds.has(faceId) && 'Ativa', pinnedIds.has(faceId) && 'Fixada', favIds.has(faceId) && 'Favorita'].filter(Boolean).join(' · ') || 'Desativada'
  const embed = embeddingLabel(details?.embedding ?? face.embeddingFlags)
  const health = healthIssues[face.filePath]
  const hasAccents = face.scripts.includes('pt-BR')
  const copyPs = () => navigator.clipboard.writeText(face.postscriptName).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(console.error)

  return (
    <div className="fi-backdrop" onClick={onClose}>
      <aside ref={ref} className="fi" role="dialog" aria-modal="true" aria-label={`Informações de ${face.fullName}`} onClick={(e) => e.stopPropagation()}>
        <header className="fi-head">
          <div className="fi-title">
            <PreviewText faceId={face.id} text={face.family} size={34} />
            <p>{face.subfamily}</p>
          </div>
          <button type="button" className="fi-close" aria-label="Fechar" onClick={onClose}><X size={16} /></button>
        </header>

        <div className="fi-body">
          {health && (
            <section className={`fi-health fi-health--${health}`}>
              <strong>{HEALTH_LABEL[health].label}</strong> {HEALTH_LABEL[health].title}.
              {face.error && <span className="fi-muted"> {face.error}</span>}
            </section>
          )}

          <section>
            <h3>Identidade</h3>
            <dl>
              <Row label="Família" hint="Nome que aparece no menu de fontes do Photoshop, Illustrator e InDesign.">{face.family}</Row>
              <Row label="Estilo" hint="A variação dentro da família (Regular, Bold, Italic…).">{face.subfamily}</Row>
              <Row label="Nome completo" hint="Nome que o Word e o Windows mostram.">{face.fullName}</Row>
              <Row label="Nome PostScript" hint="Nome interno que o InDesign e o PDF guardam. Copie para achar a fonte que falta num arquivo.">
                <span className="fi-ps num">{face.postscriptName}</span>
                <button type="button" className="fi-icon" aria-label="Copiar nome PostScript" title="Copiar (é o nome que o InDesign usa)" onClick={copyPs}>
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </Row>
              <Row label="Versão" hint="Duas cópias com versões diferentes podem mudar a quebra de linha. Mande ao cliente a mesma versão.">{(names?.version ?? face.version)?.replace(/^Version\s*/i, '')}</Row>
              <Row label="Fabricante" hint="Quem distribui a fonte. É com quem se compra ou renova a licença."><Link url={webUrl(names?.vendorUrl)}>{names?.manufacturer ?? face.foundry ?? (names?.vendorUrl ? 'Site' : null)}</Link></Row>
              <Row label="Designer" hint="Quem desenhou. Útil para dar crédito ou achar fontes parecidas."><Link url={webUrl(names?.designerUrl)}>{names?.designer ?? face.designer ?? (names?.designerUrl ? 'Site' : null)}</Link></Row>
              <Row label="Descrição" hint="Texto que o próprio autor colocou na fonte.">{names?.description}</Row>
            </dl>
          </section>

          <section>
            <h3>Arquivo</h3>
            <dl>
              <Row label="Formato" hint="OTF e TTF são para instalar; WOFF e WOFF2, para sites. TTC junta vários estilos num arquivo.">{face.format.toUpperCase()}</Row>
              <Row label="Tamanho" hint="Pesa no envio e no site: acima de 200 KB vale gerar um kit web no Conversor."><span className="num">{sizeLabel(face.fileSize)}</span></Row>
              <Row label="Modificado" hint="Ajuda a saber qual cópia é a mais nova."><span className="num">{face.fileMtime > 0 ? new Date(face.fileMtime * 1000).toLocaleDateString('pt-BR') : ''}</span></Row>
              <Row label="Local" hint="Onde o arquivo está. O Letra nunca move nem altera o original.">
                <span className="fi-path" title={face.filePath}>{face.filePath}</span>
                <button type="button" className="fi-icon" aria-label="Mostrar na pasta" onClick={() => invokeSafe(COMMANDS.show_face_in_folder, { faceId }).catch(console.error)}><FolderOpen size={13} /></button>
              </Row>
              <Row label="Situação" hint="Ativa aparece nos programas agora. Fixada volta ativa quando o Letra abre.">{state}</Row>
              <Row label="Coleções" hint="Onde você guardou a fonte para achar depois.">{inCollections.join(', ')}</Row>
              <Row label="Tags" hint="Palavras para filtrar a biblioteca. Aperte T na lista para mudar.">{faceTagNames.length > 0 && <span className="fi-chips">{faceTagNames.map((t) => <span key={t} className="fi-chip">{t}</span>)}</span>}</Row>
            </dl>
          </section>

          <section>
            <h3>Licença</h3>
            <dl>
              <Row label="Embutir em PDF e web" hint="Diz se o arquivo pode levar a fonte dentro (PDF para gráfica, site). Se não pode, o PDF sai com outra fonte."><span className={embed.ok ? undefined : 'fi-warn'}>{embed.text}</span></Row>
              <Row label="Licença" hint="O que você pode fazer com a fonte. Leia antes de usar em logo, site ou produto à venda.">{names?.license ?? face.license ? <span className="fi-long">{names?.license ?? face.license}</span> : null}</Row>
              <Row label="Link da licença" hint="O texto completo, no site do autor.">{webUrl(names?.licenseUrl) && <Link url={webUrl(names?.licenseUrl)}>{names!.licenseUrl}</Link>}</Row>
              <Row label="Copyright" hint="De quem são os direitos."><span className="fi-long">{names?.copyright}</span></Row>
              <Row label="Marca" hint="O nome da fonte é marca registrada: não dá para lançar outra fonte com o mesmo nome.">{names?.trademark}</Row>
            </dl>
            {!details && !error && <p className="fi-muted">Lendo o arquivo…</p>}
            {error && <p className="fi-muted">Não deu para ler o arquivo: {error}</p>}
          </section>

          <section>
            <h3>Desenho</h3>
            <dl>
              <Row label="Peso" hint="Grossura do traço, de 100 (fino) a 900 (pesado). 400 é o normal e 700, o negrito."><span className="num">{weightLabel(face.weight)}</span></Row>
              <Row label="Largura" hint="Condensada cabe mais texto na linha; expandida ocupa mais espaço.">{widthLabel(face.width)}</Row>
              <Row label="Itálica" hint="Itálica de verdade é desenhada à parte. Sem ela, os programas só inclinam a letra (fica pior).">{face.italic ? 'Sim' : 'Não'}</Row>
              <Row label="Tipo" hint="Serif para leitura longa e tom clássico; Sans para telas e interfaces; Script imita escrita à mão; Display é para títulos grandes; Mono tem todas as letras da mesma largura (código, tabelas).">{face.classification ? CLASS_LABEL[face.classification] ?? face.classification : null}</Row>
              <Row label="Variável" hint="Um arquivo só com todos os pesos e larguras. Ajuste nos eixos abaixo, no painel de caractere do programa.">{face.isVariable ? 'Sim' : 'Não'}</Row>
            </dl>
            {!!details?.axes.length && (<>
              <p className="fi-hint">Cada eixo é um controle deslizante: o primeiro valor é o mínimo, o segundo, o máximo.</p>
              <ul className="fi-axes">
                {details.axes.map((a) => (
                  <li key={a.tag}><span>{a.name}</span><span className="num">{a.tag} · {a.min}–{a.max} (padrão {a.default})</span></li>
                ))}
              </ul>
            </>)}
          </section>

          <section>
            <h3>Caracteres</h3>
            <dl>
              <Row label="Glifos" hint="Quantos desenhos a fonte tem. Abaixo de ~230 costuma faltar acento; acima de 500 há alternativas e outros idiomas."><span className="num">{face.glyphCount.toLocaleString('pt-BR')}</span></Row>
              <Row label="Caracteres mapeados" hint="Quantas letras e símbolos dá para digitar. Os outros glifos só aparecem pelos recursos OpenType.">{details && <span className="num">{details.codepoints.length.toLocaleString('pt-BR')}</span>}</Row>
              <Row label="Acentos e ç" hint="Sem eles, “ação” sai com uma letra de outra fonte ou um quadrado. Confira antes de usar em português.">{hasAccents ? 'Sim, todos do português' : <span className="fi-warn">Faltam acentos ou ç</span>}</Row>
            </dl>
            {details && (
              details.features.length > 0
                ? <><p className="fi-hint">Recursos OpenType: ligue no painel OpenType do Illustrator, InDesign ou Photoshop (ou na prévia do Letra) para trocar letras por versões alternativas.</p>
                  <span className="fi-chips">{details.features.map((t) => <span key={t} className="fi-chip" title={t}>{featureLabel(t)}</span>)}</span></>
                : <p className="fi-muted">Sem recursos OpenType.</p>
            )}
          </section>
        </div>
        <footer className="fi-foot">
          <button type="button" className="fi-edit" onClick={() => { onClose(); navigate(`/font-info?face=${faceId}`) }}><Pencil size={14} aria-hidden="true" /> Editar Font Info</button>
          <button type="button" className="fi-clean" title="Abre a Font Info com descrição, sites, ID único e anotações de ferramenta já removidos. Créditos e licença ficam."
            onClick={() => { onClose(); navigate(`/font-info?face=${faceId}&clean=1`) }}><Eraser size={14} aria-hidden="true" /> Remover metadados</button>
          <p className="fi-hint">Os dois salvam uma cópia nova; o arquivo original não muda.</p>
        </footer>
      </aside>
    </div>
  )
}
