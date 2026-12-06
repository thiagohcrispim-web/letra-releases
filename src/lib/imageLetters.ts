/** Fase 13 — separa as letras de um recorte de imagem para comparar com as fontes (sem interface, testável). */

export const GRID = 16
const BASIC = /^[A-Za-z0-9]$/

export interface Mask { width: number; height: number; ink: Uint8Array }
export interface Box { x0: number; y0: number; x1: number; y1: number }
interface Component extends Box { pixels: number[] }
export interface ImageLetter extends Box { parts: Component[] }
export interface LetterPayload { ch: string; bbox: [number, number, number, number]; bits: number[] }

/** Cinza de 0 (preto) a 255 (branco). */
export function toGray(rgba: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(rgba.length / 4)
  for (let i = 0; i < out.length; i++) {
    const a = rgba[i * 4 + 3] / 255
    // Transparente conta como branco (print de logo com fundo transparente).
    out[i] = Math.round((0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) * a + 255 * (1 - a))
  }
  return out
}

/** Limiar automático (Otsu). */
export function otsu(gray: Uint8Array): number {
  const hist = new Array<number>(256).fill(0)
  for (const v of gray) hist[v]++
  const total = gray.length
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]
  let sumB = 0, wB = 0, best = 0, threshold = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue
    const wF = total - wB; if (!wF) break
    sumB += t * hist[t]
    const mB = sumB / wB, mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) ** 2
    if (between > best) { best = between; threshold = t }
  }
  return threshold
}

/**
 * Tinta = 1. `offset` ajusta o limiar (controle de contraste). Se a borda do recorte for escura,
 * o texto é claro no fundo escuro: inverte sozinho.
 */
export function binarize(gray: Uint8Array, width: number, height: number, offset = 0): Mask {
  const t = Math.max(1, Math.min(254, otsu(gray) + offset))
  let dark = 0, border = 0
  for (let x = 0; x < width; x++) { border += 2; dark += (gray[x] <= t ? 1 : 0) + (gray[(height - 1) * width + x] <= t ? 1 : 0) }
  for (let y = 0; y < height; y++) { border += 2; dark += (gray[y * width] <= t ? 1 : 0) + (gray[y * width + width - 1] <= t ? 1 : 0) }
  const invert = dark > border / 2
  const ink = new Uint8Array(gray.length)
  for (let i = 0; i < gray.length; i++) ink[i] = (gray[i] <= t) !== invert ? 1 : 0
  return { width, height, ink }
}

/** Manchas de tinta ligadas (8 vizinhos). Pontinhos de sujeira são descartados. */
export function components(mask: Mask): Component[] {
  const { width, height, ink } = mask
  const seen = new Uint8Array(ink.length)
  const out: Component[] = []
  const stack: number[] = []
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue
    const c: Component = { x0: width, y0: height, x1: -1, y1: -1, pixels: [] }
    stack.push(start); seen[start] = 1
    while (stack.length) {
      const p = stack.pop()!
      const x = p % width, y = (p - x) / width
      c.pixels.push(p)
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
        const q = ny * width + nx
        if (ink[q] && !seen[q]) { seen[q] = 1; stack.push(q) }
      }
    }
    out.push(c)
  }
  const tallest = Math.max(1, ...out.map((c) => c.y1 - c.y0 + 1))
  // Sujeira: bem menor que a letra mais alta e com poucos pixels. Pingo do i e acentos ficam.
  return out.filter((c) => c.pixels.length >= 3 && (c.y1 - c.y0 + 1) >= tallest * 0.04)
}

/**
 * Monta as letras: manchas grandes viram letras (as que se sobrepõem muito na horizontal se juntam);
 * marcas pequenas (pingo do i, acentos, cedilha) vão para a letra com o centro mais próximo.
 * Assim o acento do "ô" não gruda no T de "Tô", mesmo passando por baixo da barra do T.
 */
export function groupLetters(comps: Component[]): ImageLetter[] {
  const tallest = Math.max(1, ...comps.map((c) => c.y1 - c.y0 + 1))
  const isMark = (c: Component) => (c.y1 - c.y0 + 1) < tallest * 0.35
  const big = comps.filter((c) => !isMark(c)).sort((a, b) => a.x0 - b.x0)
  const marks = big.length ? comps.filter(isMark) : []
  const letters: ImageLetter[] = []
  for (const c of big.length ? big : [...comps].sort((a, b) => a.x0 - b.x0)) {
    const last = letters[letters.length - 1]
    if (last) {
      const overlap = Math.min(last.x1, c.x1) - Math.max(last.x0, c.x0) + 1
      const narrow = Math.min(last.x1 - last.x0 + 1, c.x1 - c.x0 + 1)
      if (overlap >= narrow * 0.7) { absorb(last, c); continue }
    }
    letters.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, parts: [c] })
  }
  const center = (b: Box) => (b.x0 + b.x1) / 2
  for (const m of marks) {
    let best = letters[0]
    for (const l of letters) if (Math.abs(center(l.parts[0]) - center(m)) < Math.abs(center(best.parts[0]) - center(m))) best = l
    absorb(best, m)
  }
  return letters
}

function absorb(l: ImageLetter, c: Component) {
  l.parts.push(c)
  l.x0 = Math.min(l.x0, c.x0); l.x1 = Math.max(l.x1, c.x1)
  l.y0 = Math.min(l.y0, c.y0); l.y1 = Math.max(l.y1, c.y1)
}

/** Largura esperada de cada caractere, em relação a uma letra comum (i estreito, m largo). */
function relWidth(ch: string): number {
  if ("iljIí!.,:;|'".includes(ch)) return 0.45
  if ('ftrJ1'.includes(ch)) return 0.65
  if ('mwMW'.includes(ch)) return 1.5
  if (ch >= 'A' && ch <= 'Z') return 1.15
  return 1
}

/**
 * Letras coladas: quando a imagem tem menos letras que o texto digitado, corta as manchas até chegar à conta.
 * Escolhe os cortes que somam o menor custo: tinta na coluna do corte (onde as letras se encostam ela é fina)
 * mais uma penalidade quando o pedaço foge da largura esperada daquele caractere (sabemos o texto: "i" é
 * estreito, "m" é largo). Também decide quantos pedaços cada mancha vira. Devolve as letras e os x dos cortes.
 */
export function splitLetters(letters: ImageLetter[], width: number, text: string): { letters: ImageLetter[]; cuts: number[] } {
  const chars = [...text].filter((c) => c.trim()).map((c) => c.normalize('NFD')[0])
  const target = chars.length
  const need = target - letters.length
  if (!letters.length || need <= 0) return { letters, cuts: [] }
  const unit = letters.reduce((s, l) => s + l.x1 - l.x0 + 1, 0) / chars.reduce((s, c) => s + relWidth(c), 0)
  const minW = Math.max(2, Math.round(unit * 0.2))
  const pen = (d: number, ch: number) => { const e = unit * relWidth(chars[ch]); return 0.5 * ((d - e) / e) ** 2 }
  const info = letters.map((l) => {
    const w = l.x1 - l.x0 + 1
    const pixels = l.parts.flatMap((c) => c.pixels)
    const profile = new Uint32Array(w)
    for (const p of pixels) profile[(p % width) - l.x0]++
    const h = l.y1 - l.y0 + 1
    return { w, pixels, ink: (x: number) => profile[x] / h }
  })
  // Melhor forma de cortar a mancha i em k pedaços, o primeiro sendo o caractere `start` (prog. dinâmica).
  const best = (i: number, start: number, k: number): { cost: number; cuts: number[] } => {
    const { w, ink } = info[i]
    if (k === 1) return { cost: pen(w, start), cuts: [] }
    if (w < k * minW) return { cost: Infinity, cuts: [] }
    let prev = new Float64Array(w).fill(Infinity)
    const from: Int32Array[] = []
    for (let x = minW; x <= w - minW; x++) prev[x] = pen(x, start) + ink(x)
    for (let j = 2; j < k; j++) {
      const cur = new Float64Array(w).fill(Infinity), back = new Int32Array(w).fill(-1)
      for (let x = j * minW; x <= w - minW; x++) {
        for (let y = (j - 1) * minW; y <= x - minW; y++) {
          const v = prev[y] + pen(x - y, start + j - 1)
          if (v < cur[x]) { cur[x] = v; back[x] = y }
        }
        cur[x] += ink(x)
      }
      from.push(back); prev = cur
    }
    let end = -1, cost = Infinity
    for (let x = 0; x < w; x++) { const v = prev[x] + pen(w - x, start + k - 1); if (v < cost) { cost = v; end = x } }
    if (end < 0) return { cost: Infinity, cuts: [] }
    const cuts = [end]
    for (let j = from.length - 1; j >= 0; j--) cuts.unshift(from[j][cuts[0]])
    return { cost, cuts }
  }
  // Quantos caracteres cada mancha leva: programação dinâmica sobre as manchas, na ordem.
  const n = letters.length
  const memo = new Map<string, { cost: number; cuts: number[] }>()
  const get = (i: number, start: number, k: number) => {
    const key = `${i}:${start}:${k}`
    let v = memo.get(key)
    if (!v) { v = best(i, start, k); memo.set(key, v) }
    return v
  }
  // dp[pos] = menor custo usando `pos` caracteres nas manchas já vistas.
  let dp = new Float64Array(target + 1).fill(Infinity); dp[0] = 0
  const pick: Int32Array[] = []
  for (let i = 0; i < n; i++) {
    const next = new Float64Array(target + 1).fill(Infinity), ch = new Int32Array(target + 1)
    const maxK = target - (n - 1 - i) // cada mancha seguinte precisa de pelo menos 1
    for (let pos = 0; pos <= target; pos++) {
      if (!Number.isFinite(dp[pos])) continue
      for (let k = 1; pos + k <= maxK && k <= need + 1; k++) {
        const v = dp[pos] + get(i, pos, k).cost
        if (v < next[pos + k]) { next[pos + k] = v; ch[pos + k] = k }
      }
    }
    pick.push(ch); dp = next
  }
  if (!Number.isFinite(dp[target])) return { letters, cuts: [] }
  const take = new Array<number>(n), starts = new Array<number>(n)
  for (let i = n - 1, r = target; i >= 0; i--) { take[i] = pick[i][r]; r -= take[i]; starts[i] = r }
  const extra = take.map((k) => k - 1)
  const table = (i: number) => get(i, starts[i], take[i])
  const out: ImageLetter[] = []
  const cuts: number[] = []
  letters.forEach((l, i) => {
    if (!extra[i]) { out.push(l); return }
    const at = table(i).cuts.map((x) => l.x0 + x)
    cuts.push(...at)
    const edges = [l.x0, ...at, l.x1 + 1]
    for (let j = 0; j + 1 < edges.length; j++) {
      const own = info[i].pixels.filter((p) => { const x = p % width; return x >= edges[j] && x < edges[j + 1] })
      if (!own.length) continue
      const c: Component = { x0: width, y0: Infinity, x1: -1, y1: -1, pixels: own }
      for (const p of own) { const x = p % width, y = (p - x) / width; c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y) }
      out.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, parts: [c] })
    }
  })
  return { letters: out, cuts }
}

/** Altura da palavra no modo "palavra inteira" (igual ao núcleo). */
export const WORD_ROWS = 32
export interface WordPayload { text: string; width: number; bits: number[] }

/**
 * Palavra inteira, para letras coladas (script): a tinta toda esticada para WORD_ROWS linhas, mantendo a
 * proporção. `text` leva só as letras sem acento que a busca conhece.
 */
export function wordPayload(text: string, letters: ImageLetter[], width: number): WordPayload | null {
  // Texto com acento: os desenhos guardados são das letras sem acento, então as marcas pequenas saem.
  const accented = [...text].some((c) => c.normalize('NFD').length > 1)
  const tallest = Math.max(1, ...letters.map((l) => l.y1 - l.y0 + 1))
  const parts = letters.flatMap((l) => l.parts).filter((c) => !accented || (c.y1 - c.y0 + 1) >= tallest * 0.35)
  if (!parts.length) return null
  const box = parts.reduce<Box>((b, c) => ({ x0: Math.min(b.x0, c.x0), y0: Math.min(b.y0, c.y0), x1: Math.max(b.x1, c.x1), y1: Math.max(b.y1, c.y1) }),
    { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity })
  const w = box.x1 - box.x0 + 1, h = box.y1 - box.y0 + 1
  const cols = Math.max(4, Math.min(400, Math.round((WORD_ROWS * w) / h)))
  const bits = sampleGrid(width, parts, box, cols, WORD_ROWS)
  const base = [...text].map((c) => c.normalize('NFD')[0]).filter((c) => BASIC.test(c)).join('')
  return base ? { text: base, width: cols, bits } : null
}

/** Bitmap 16×16 de 1 bit da tinta esticada para a caixa (mesmo formato do núcleo: linha 0 = topo). */
export function letterBits(width: number, parts: Component[], box: Box): number[] {
  return sampleGrid(width, parts, box, GRID, GRID)
}

/** Grade `cols`×`rows` de 1 bit: cada célula olha os pixels que cobre (pelo menos um) e liga com ≥ metade de tinta. */
function sampleGrid(width: number, parts: Component[], box: Box, cols: number, rows: number): number[] {
  const w = box.x1 - box.x0 + 1, h = box.y1 - box.y0 + 1
  const ink = new Uint8Array(w * h)
  for (const c of parts) for (const p of c.pixels) {
    const x = p % width, y = (p - x) / width
    if (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) ink[(y - box.y0) * w + (x - box.x0)] = 1
  }
  // Soma acumulada: contagem de tinta de qualquer retângulo em tempo constante.
  const sum = new Uint32Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = ink[y * w + x] + sum[y * (w + 1) + x + 1] + sum[(y + 1) * (w + 1) + x] - sum[y * (w + 1) + x]
  const bits = new Array<number>(Math.ceil((cols * rows) / 8)).fill(0)
  for (let r = 0; r < rows; r++) {
    const y0 = Math.min(h - 1, Math.floor((r / rows) * h)), y1 = Math.max(y0 + 1, Math.ceil(((r + 1) / rows) * h))
    for (let c = 0; c < cols; c++) {
      const x0 = Math.min(w - 1, Math.floor((c / cols) * w)), x1 = Math.max(x0 + 1, Math.ceil(((c + 1) / cols) * w))
      const n = sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]
      if (n * 2 >= (x1 - x0) * (y1 - y0)) { const i = r * cols + c; bits[i >> 3] |= 1 << (i & 7) }
    }
  }
  return bits
}

/**
 * Casa o texto digitado com as letras da imagem, da esquerda para a direita (espaços não contam).
 * Letra acentuada compara só o corpo (a maior mancha) com a letra sem acento.
 */
export function pairLetters(text: string, letters: ImageLetter[], width: number): { payload: LetterPayload[]; typed: number } {
  const chars = [...text].filter((c) => c.trim())
  const payload: LetterPayload[] = []
  chars.forEach((ch, i) => {
    const l = letters[i]
    if (!l) return
    const base = ch.normalize('NFD')[0]
    if (!BASIC.test(base)) return
    let parts = l.parts
    if (base !== ch && parts.length > 1) parts = [parts.reduce((a, b) => (b.pixels.length > a.pixels.length ? b : a))]
    const box = parts.reduce<Box>((b, c) => ({ x0: Math.min(b.x0, c.x0), y0: Math.min(b.y0, c.y0), x1: Math.max(b.x1, c.x1), y1: Math.max(b.y1, c.y1) }),
      { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity })
    payload.push({ ch: base, bbox: [box.x0, box.y0, box.x1 + 1, box.y1 + 1], bits: letterBits(width, parts, box) })
  })
  return { payload, typed: chars.length }
}

/** Abrir a folha "Achar fonte por imagem" de qualquer lugar (detail = data URL ou URL da imagem). */
export const OPEN_IMAGE = 'letra:open-image'
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']
export const isImage = (path: string) => IMAGE_EXTS.includes(path.split('.').pop()?.toLowerCase() ?? '')
export const openImage = (src: string) => window.dispatchEvent(new CustomEvent(OPEN_IMAGE, { detail: src }))
