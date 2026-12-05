import type { FamilyGroup, FontFace, LibraryFilters } from '@lib/store'

export const CLASSIFICATIONS = [
  { value: 'serif', label: 'Serif' },
  { value: 'sans', label: 'Sans' },
  { value: 'script', label: 'Script' },
  { value: 'display', label: 'Display' },
  { value: 'mono', label: 'Mono' },
] as const

export const PREVIEW_PRESETS = [
  { label: 'Pangrama', text: 'A rápida raposa marrom salta sobre o cão preguiçoso.' },
  { label: 'Acentos', text: 'Ação, coração, pão, à vista: Çà Ãé Õú.' },
  { label: 'Alfabeto', text: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz' },
  { label: 'Números', text: '0123456789 R$ 1.234,56 — 50% (2026)' },
  { label: 'Aa', text: 'Aa' },
  { label: 'Parágrafo', text: 'Tipografia é a arte de dispor letras para que o texto seja legível, claro e agradável. Uma boa fonte some na leitura e deixa a mensagem aparecer.' },
] as const

/** Face que representa a família na lista: a mais próxima de Regular 400, não itálica. */
export function representativeFace(family: FamilyGroup): FontFace {
  return family.faces.reduce((best, face) => (score(face) < score(best) ? face : best), family.faces[0])
}
const score = (f: FontFace) => Math.abs(f.weight - 400) + (f.italic ? 1000 : 0) + Math.abs(f.width - 100)

/** Distância de edição limitada: tolera 1 erro a cada 4 letras digitadas. */
function fuzzyIncludes(haystack: string, needle: string): boolean {
  if (haystack.includes(needle)) return true
  const maxErrors = Math.floor(needle.length / 4)
  if (maxErrors === 0) return false
  // Compara a busca contra cada palavra (e o nome inteiro) do alvo.
  return [haystack, ...haystack.split(/\s+/)].some((word) => editDistance(word.slice(0, needle.length + maxErrors), needle) <= maxErrors)
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

export interface FilterContext {
  query: string
  /** Ids vindos do índice FTS (designer, foundry, tags). null = busca ainda não respondeu. */
  ftsIds: Set<number> | null
  filters: LibraryFilters
  activeIds: Set<number>
  favoriteIds: Set<number>
  /** Restringe a uma coleção (ids de faces). */
  onlyFaceIds?: Set<number> | null
  /** face_id -> ids das tags (para o filtro por tag). */
  faceTags?: Map<number, number[]>
}

/** Formato mostrado no selo: Variável tem prioridade; Type 1 junta PFB/PFM. */
export function displayFormat(face: Pick<FontFace, 'format' | 'isVariable'>): string {
  const f = face.format.toUpperCase()
  if (f === 'PFB' || f === 'PFM' || f === 'PFA') return 'Type 1'
  return f
}

/** Caminho em formato comparável (barras e maiúsculas do Windows). */
export const normPath = (p: string) => stripLongPrefix(p).replace(/\//g, '\\').toLowerCase()

/** Tira o prefixo longo do Windows (\\?\G:\...) que os caminhos canônicos dos arquivos têm. */
export const stripLongPrefix = (p: string) => (p.startsWith('\\\\?\\') ? p.slice(4) : p)

/** Pasta como prefixo comparável, sempre terminando em barra. */
export const folderPrefix = (p: string) => normPath(p).replace(/\\*$/, '\\')

/** Uma face passa nos filtros de atributo (sem a busca por texto). */
export function faceMatches(face: FontFace, ctx: FilterContext): boolean {
  const f = ctx.filters
  if (ctx.onlyFaceIds && !ctx.onlyFaceIds.has(face.id)) return false
  if (f.classification.length && !f.classification.includes(face.classification ?? '')) return false
  if (f.variableOnly && !face.isVariable) return false
  if (f.activeOnly && !ctx.activeIds.has(face.id)) return false
  if (f.favoritesOnly && !ctx.favoriteIds.has(face.id)) return false
  if (f.ptBrOnly && !face.scripts.includes('pt-BR')) return false
  if (f.commercialOnly && licenseCategory(face) !== 'free') return false
  if (f.italic !== null && face.italic !== f.italic) return false
  if (face.weight < f.weightRange[0] || face.weight > f.weightRange[1]) return false
  if (face.width < f.widthRange[0] || face.width > f.widthRange[1]) return false
  if (f.formats.length && !f.formats.includes(displayFormat(face))) return false
  if (f.folder && !normPath(face.filePath).startsWith(folderPrefix(f.folder))) return false
  if (f.tagIds.length) {
    const tags = ctx.faceTags?.get(face.id)
    if (!tags || !f.tagIds.every((t) => tags.includes(t))) return false
  }
  return true
}

/** Filtra famílias; uma família aparece se alguma face passar em tudo. */
export function filterFamilies(families: FamilyGroup[], ctx: FilterContext): FamilyGroup[] {
  const q = normalize(ctx.query)
  return families.filter((family) => {
    const nameHit = !q || fuzzyIncludes(normalize(family.family), q)
    return family.faces.some((face) => {
      if (!faceMatches(face, ctx)) return false
      return nameHit || (ctx.ftsIds?.has(face.id) ?? false)
    })
  })
}

export function hasActiveFilters(f: LibraryFilters): boolean {
  return f.classification.length > 0 || f.variableOnly || f.activeOnly || f.favoritesOnly || f.ptBrOnly || f.commercialOnly ||
    f.italic !== null || f.formats.length > 0 || f.tagIds.length > 0 || f.folder !== null || f.weightRange[0] > 100 || f.weightRange[1] < 900 || f.widthRange[0] > 50 || f.widthRange[1] < 200
}

/** Categoria de licença: selo da origem (Google, Fontsource, DaFont) ou texto de licença da própria fonte. */
export function licenseCategory(face: FontFace): 'free' | 'personal' | 'check' {
  if (face.licenseHint === 'Livre comercial') return 'free'
  if (face.licenseHint === 'Uso pessoal') return 'personal'
  if (face.source === 'Google' || face.source === 'Fontsource') return 'free'
  const text = (face.license ?? '').toLowerCase()
  if (/open font license|ofl|apache license|public domain|ubuntu font licen/.test(text)) return 'free'
  return 'check'
}
