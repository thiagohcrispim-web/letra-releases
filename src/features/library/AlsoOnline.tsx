import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Globe } from 'lucide-react'
import { filterCatalog, getCatalog, norm } from '@lib/catalog'
import { useStore } from '@lib/store'

/**
 * Busca unificada: com algo digitado na busca, conta quantas famílias do Google Fonts
 * e do Fontsource batem e que ainda não estão na biblioteca. Os catálogos vêm do cache.
 */
export function AlsoOnline({ query }: { query: string }) {
  const navigate = useNavigate()
  const families = useStore((s) => s.families)
  const [count, setCount] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      const owned = new Set(families.map((f) => norm(f.family)))
      Promise.allSettled([getCatalog('google'), getCatalog('fontsource')]).then((res) => {
        if (!alive) return
        const names = new Set<string>()
        for (const r of res) if (r.status === 'fulfilled') {
          for (const it of filterCatalog(r.value, query)) if (!owned.has(norm(it.family))) names.add(norm(it.family))
        }
        setCount(names.size)
      })
    }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [query, families])

  if (!count) return null
  return (
    <button type="button" className="lib-online" onClick={() => navigate(`/online?tab=all&q=${encodeURIComponent(query)}`)}>
      <Globe size={14} aria-hidden="true" />
      Também online: <strong>{count} {count === 1 ? 'resultado' : 'resultados'}</strong> para “{query.trim()}”
      <span className="lib-online__go" aria-hidden="true">›</span>
    </button>
  )
}
