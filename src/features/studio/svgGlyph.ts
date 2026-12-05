import paper from 'paper'

/** Contornos em unidades da fonte, y para cima (como o fontTools entrega). */
export interface Glyph { name: string; unicode: number | null; advance: number; lsb: number; path: string }
export interface FontMetrics {
  unitsPerEm: number; ascender: number; descender: number; xHeight: number; capHeight: number
  fsType: number; isVariable: boolean; isCff: boolean; license: string
}
export interface StudioFont extends FontMetrics { glyphs: Glyph[] }

export const hex = (cp: number) => cp.toString(16).toUpperCase().padStart(4, '0')
export const glyphLabel = (g: Glyph) => (g.unicode != null ? String.fromCodePoint(g.unicode) : g.name)
/** Nome de arquivo do glifo: A_U+0041.svg */
export const glyphFileName = (g: Glyph) => `${g.name}${g.unicode != null ? `_U+${hex(g.unicode)}` : ''}.svg`

/**
 * SVG para o Illustrator: 1 unidade da fonte = 1 pt. Camada "Guias" com as métricas
 * e camada "Glifo" com o contorno. Os ids viram nomes de camada/objeto no Illustrator.
 */
export function glyphToSvg(g: Glyph, m: FontMetrics): string {
  const adv = Math.max(1, Math.round(g.advance))
  const h = m.ascender - m.descender
  const y = (v: number) => m.ascender - v // y da fonte -> y do SVG
  const pad = Math.round(m.unitsPerEm * 0.25)
  const line = (id: string, y1: number, color: string) =>
    `<line id="${id}" x1="${-pad}" y1="${y1}" x2="${adv + pad}" y2="${y1}" stroke="${color}" stroke-width="1"/>`
  const vline = (id: string, x: number) => `<line id="${id}" x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="#ff2bd6" stroke-width="1"/>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${adv + 2 * pad}" height="${h}" viewBox="${-pad} 0 ${adv + 2 * pad} ${h}">
  <g id="Guias">
    ${line('ascendente', y(m.ascender), '#00b7ff')}
    ${line('altura-maiuscula', y(m.capHeight), '#00b7ff')}
    ${line('altura-x', y(m.xHeight), '#00b7ff')}
    ${line('baseline', y(0), '#ff2b2b')}
    ${line('descendente', y(m.descender), '#00b7ff')}
    ${vline('origem', 0)}
    ${vline('avanco', adv)}
  </g>
  <g id="Glifo">
    <path id="${g.name}" d="${g.path}" transform="matrix(1 0 0 -1 0 ${m.ascender})" fill="#000"/>
  </g>
</svg>`
}

// Um escopo do paper.js só para conversões (sem canvas visível).
let scope: paper.PaperScope | null = null
function convScope() {
  if (!scope) { scope = new paper.PaperScope(); scope.setup(new scope.Size(1, 1)) }
  scope.activate()
  scope.project.clear()
  return scope
}

const named = (root: paper.Item, re: RegExp): paper.Item | null =>
  root.getItem({ match: (it: paper.Item) => !!it.name && re.test(it.name) }) ?? null

export interface PasteResult { path: string; advance: number; warnings: string[] }

/**
 * Converte o SVG colado (Illustrator ou arquivo) de volta para unidades da fonte.
 * Alinha pela linha "baseline" e pela "origem" das guias; sem guias, usa a posição do glifo original.
 */
export function svgToGlyph(svg: string, m: FontMetrics, original: Glyph): PasteResult {
  const s = convScope()
  const warnings: string[] = []
  const root = s.project.importSVG(svg, { expandShapes: true, insert: true }) as paper.Item | null
  if (!root) throw new Error('SVG inválido')
  const guides = named(root, /^(guias|guides)/i)
  const baseline = named(root, /^baseline/i)
  const origin = named(root, /^origem/i)
  const advLine = named(root, /^avanco/i)
  const ascLine = named(root, /^ascendente/i)

  // Junta tudo o que tem preenchimento, fora das guias. Traços não viram contorno.
  let shape: paper.PathItem | null = null
  let strokes = 0
  const items = root.getItems({ class: paper.PathItem }) as paper.PathItem[]
  for (const it of items) {
    if (guides && it.isDescendant(guides)) continue
    if (it.parent instanceof paper.CompoundPath) continue // o pai já entra inteiro
    if (!it.fillColor || it.fillColor.alpha === 0) { if (it.strokeColor) strokes++; continue }
    const clone = it.clone({ insert: false }) as paper.PathItem
    clone.transform(it.parent ? it.parent.globalMatrix : new s.Matrix())
    shape = shape ? (shape.unite(clone, { insert: false }) as paper.PathItem) : clone
  }
  if (strokes) warnings.push(`${strokes} ${strokes === 1 ? 'traço foi ignorado' : 'traços foram ignorados'}: no Illustrator use Objeto › Expandir antes de copiar.`)
  if (!shape || shape.isEmpty()) throw new Error('Nenhuma forma preenchida no SVG colado')

  const gy = (it: paper.Item | null) => (it ? it.globalMatrix.transform(it.bounds.center).y : null)
  const gx = (it: paper.Item | null) => (it ? it.globalMatrix.transform(it.bounds.center).x : null)
  const baseY = gy(baseline), ascY = gy(ascLine), x0 = gx(origin), xAdv = gx(advLine)

  let scale = 1, ox: number, oy: number
  if (baseY != null && x0 != null) {
    if (ascY != null && m.ascender > 0 && Math.abs(baseY - ascY) > 1) scale = (baseY - ascY) / m.ascender
    ox = x0; oy = baseY
  } else {
    // Sem guias: mantém o tamanho (1 pt = 1 unidade) e encaixa no canto inferior esquerdo do glifo original.
    warnings.push('O SVG colado não tem as guias: alinhei pela posição do glifo original. Copie o glifo junto com a camada Guias para alinhar pela baseline.')
    const ref = originalBounds(original)
    ox = shape.bounds.left - ref.left
    oy = shape.bounds.bottom + ref.bottom
  }
  const toFont = new s.Matrix().scale(1 / scale, -1 / scale).translate(-ox, -oy)
  shape.transform(toFont)
  const advance = xAdv != null && x0 != null ? Math.round((xAdv - x0) / scale) : original.advance
  return { path: roundPath(shape.pathData), advance, warnings }
}

/** Limites do glifo original em unidades da fonte (y para cima). */
function originalBounds(g: Glyph) {
  if (!g.path) return { left: 0, bottom: 0 }
  const p = new paper.CompoundPath({ pathData: g.path, insert: false })
  return { left: p.bounds.left, bottom: p.bounds.top } // y para cima: "top" do paper é o menor y
}

/** Números inteiros: o fontTools arredonda de qualquer jeito e o banco fica menor. */
export function roundPath(d: string) {
  return d.replace(/-?\d*\.\d+(e-?\d+)?/g, (n) => String(Math.round(Number(n))))
}
