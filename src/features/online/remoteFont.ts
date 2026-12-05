/** Carrega fontes remotas (catálogo online) só para a prévia; nada é salvo em disco. */
const loaded = new Map<string, Promise<string | null>>()

export function loadRemoteFont(url: string): Promise<string | null> {
  let p = loaded.get(url)
  if (!p) {
    const name = `letra-remote-${loaded.size}`
    p = new FontFace(name, `url("${url}")`).load()
      .then((face) => { document.fonts.add(face); return name })
      .catch(() => null)
    loaded.set(url, p)
  }
  return p
}
