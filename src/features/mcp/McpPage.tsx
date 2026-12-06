import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Plug } from 'lucide-react'
import { invokeSafe, COMMANDS } from '@lib/tauri'
import { LIBRARY_CHANGED } from '@lib/trash'
import { ClaudeDesktopGuide } from './ClaudeDesktopGuide'
import { ProposalCard } from './ProposalCard'
import type { Proposal } from './proposals'
import { CLIENTS, EXAMPLES, TOOLS, toolLabel } from './mcpText'
import './mcp.css'

interface ClientState { id: string; connected: boolean; snippet: string; configPath: string | null }
interface McpState { exe: string; exeFound: boolean; clients: ClientState[] }
interface LogRow { id: number; at: string; client: string; tool: string; args: string; ok: boolean; summary: string }

const ENABLED_KEY = 'mcp_enabled'
const LEVEL_KEY = 'mcp_level'

/** Aba MCP: deixar Claude, Codex ou Gemini consultarem as fontes do Letra. Fase M1: só leitura. */
export function McpPage() {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [level, setLevel] = useState<'read' | 'propose' | 'organize'>('read')
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [showDone, setShowDone] = useState(false)
  const [state, setState] = useState<McpState | null>(null)
  const [log, setLog] = useState<LogRow[]>([])
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const refresh = useCallback(() => {
    invokeSafe<McpState>(COMMANDS.mcp_state).then(setState).catch((e) => setMsg({ text: String(e), error: true }))
  }, [])

  useEffect(() => {
    invokeSafe<Record<string, string>>(COMMANDS.get_settings).then((s) => { setEnabled(s[ENABLED_KEY] === 'true'); setLevel(s[LEVEL_KEY] === 'propose' || s[LEVEL_KEY] === 'organize' ? s[LEVEL_KEY] as 'propose' | 'organize' : 'read') }).catch(() => setEnabled(false))
    refresh()
    // Registro ao vivo enquanto a aba está aberta.
    const load = () => {
      invokeSafe<LogRow[]>(COMMANDS.mcp_log, { limit: 100 }).then(setLog).catch(() => {})
      invokeSafe<Proposal[]>(COMMANDS.mcp_proposals, { onlyPending: false }).then(setProposals).catch(() => {})
    }
    load()
    const t = setInterval(load, 2000)
    return () => clearInterval(t)
  }, [refresh])

  const toggle = async () => {
    const next = !enabled
    await invokeSafe(COMMANDS.set_setting, { key: ENABLED_KEY, value: String(next) })
    setEnabled(next)
  }

  const changeLevel = async (next: 'read' | 'propose' | 'organize') => {
    await invokeSafe(COMMANDS.set_setting, { key: LEVEL_KEY, value: next })
    setLevel(next)
  }
  const reloadProposals = () => invokeSafe<Proposal[]>(COMMANDS.mcp_proposals, { onlyPending: false }).then(setProposals).catch(() => {})
  const pendingProps = proposals.filter((p) => p.status === 'pending')
  const doneProps = proposals.filter((p) => p.status !== 'pending')

  const connect = async (id: string) => {
    setBusy(id); setMsg(null)
    try { setMsg({ text: await invokeSafe<string>(COMMANDS.mcp_connect, { client: id }) }); refresh() }
    catch (e) { setMsg({ text: String(e), error: true }) }
    finally { setBusy(null) }
  }

  const copy = (key: string, text: string) => navigator.clipboard.writeText(text).then(() => { setCopied(key); setTimeout(() => setCopied(null), 1500) }).catch(console.error)

  return (
    <div className="page mcp">
      <div className="mcp-head">
        <div>
          <h1>MCP</h1>
          <p className="mcp-muted">Conecte uma IA (Claude, Codex, Gemini) às suas fontes. Ela consulta a biblioteca e responde com base nas fontes que você tem.</p>
        </div>
      </div>

      <section className="mcp-switch">
        <div>
          <h2>Permitir que IAs acessem o Letra</h2>
          <p className="mcp-muted">
            A IA nunca altera, ativa ou apaga suas fontes. No máximo propõe cópias novas ou uma organização, que só acontecem quando você aprova. Desligado, toda pergunta é recusada.
          </p>
        </div>
        <button type="button" role="switch" aria-checked={!!enabled} aria-label="Permitir que IAs acessem o Letra"
          className={`mcp-toggle${enabled ? ' is-on' : ''}`} disabled={enabled === null} onClick={() => toggle().catch(console.error)}>
          <span />
        </button>
      </section>

      <section className="mcp-level">
        <h2>O que a IA pode fazer</h2>
        <div className="mcp-seg" role="radiogroup" aria-label="Nível de acesso">
          <button type="button" role="radio" aria-checked={level === 'read'} onClick={() => changeLevel('read').catch(console.error)}>
            <strong>Só ver</strong><span>Busca e lê fontes. Não cria nada.</span>
          </button>
          <button type="button" role="radio" aria-checked={level === 'propose'} onClick={() => changeLevel('propose').catch(console.error)}>
            <strong>Ver e propor fontes</strong><span>Também propõe cópias (kerning, acentos, métricas) e conversões. Nada é gerado sem você aprovar aqui.</span>
          </button>
          <button type="button" role="radio" aria-checked={level === 'organize'} onClick={() => changeLevel('organize').catch(console.error)}>
            <strong>Ver, propor fontes e organizar</strong><span>Também propõe coleções, tags e favoritos. Nunca ativa nem apaga.</span>
          </button>
        </div>
      </section>

      {msg && <p className={msg.error ? 'mcp-error' : 'mcp-ok'} role="status">{msg.text}</p>}

      {(pendingProps.length > 0 || doneProps.length > 0) && (
        <section>
          <h2>Pedidos das IAs {pendingProps.length > 0 && <span className="num mcp-count">{pendingProps.length}</span>}</h2>
          <p className="mcp-muted">Confira o antes e depois. Aprovar gera uma fonte nova; o arquivo original nunca muda.</p>
          {pendingProps.length === 0 && <p className="mcp-empty">Nenhum pedido esperando.</p>}
          <div className="mcp-props">
            {pendingProps.map((p) => <ProposalCard key={p.id} p={p} onDecided={(text, error) => { setMsg({ text, error }); reloadProposals(); if (!error) window.dispatchEvent(new Event(LIBRARY_CHANGED)) }} />)}
          </div>
          {doneProps.length > 0 && (
            <>
              <button type="button" className="mcp-link" onClick={() => setShowDone(!showDone)}>{showDone ? 'Esconder' : 'Mostrar'} pedidos anteriores ({doneProps.length})</button>
              {showDone && <div className="mcp-props">{doneProps.map((p) => <ProposalCard key={p.id} p={p} onDecided={(text, error) => setMsg({ text, error })} />)}</div>}
            </>
          )}
        </section>
      )}
      {state && !state.exeFound && <p className="mcp-error">O servidor (letra-mcp.exe) não foi encontrado em {state.exe}.</p>}

      <section>
        <h2>Claude Desktop, passo a passo</h2>
        <p className="mcp-muted">Cinco passos. Se algo não funcionar, o botão Testar mostra qual parte falhou.</p>
        <ClaudeDesktopGuide enabled={!!enabled} onToggle={() => toggle().catch(console.error)}
          connected={!!state?.clients.find((c) => c.id === 'claude-desktop')?.connected} onChanged={refresh} />
      </section>

      <section>
        <h2>Outras IAs</h2>
        <p className="mcp-muted">Um clique grava a configuração no programa escolhido (o arquivo antigo fica salvo com .bak). Se preferir, copie o trecho e cole você mesmo.</p>
        <ul className="mcp-clients">
          {state?.clients.filter((c) => c.id !== 'claude-desktop').map((c) => (
            <li key={c.id}>
              <div className="mcp-client__head">
                <span className={`mcp-dot${c.connected ? ' is-on' : ''}`} aria-hidden="true" />
                <strong>{CLIENTS[c.id]?.name ?? c.id}</strong>
                <span className="mcp-muted">{c.connected ? 'Conectado' : 'Não conectado'}</span>
                <span className="mcp-spacer" />
                <button type="button" className="mcp-btn" onClick={() => copy(c.id, c.snippet)}>
                  {copied === c.id ? <Check size={14} /> : <Copy size={14} />} Copiar
                </button>
                <button type="button" className="mcp-btn mcp-btn--primary" disabled={busy === c.id || !state.exeFound} onClick={() => connect(c.id).catch(console.error)}>
                  <Plug size={14} /> {busy === c.id ? 'Conectando…' : c.connected ? 'Conectar de novo' : 'Conectar'}
                </button>
              </div>
              <p className="mcp-hint">{CLIENTS[c.id]?.how}{c.configPath ? ` (${c.configPath})` : ''}</p>
            </li>
          ))}
        </ul>
      </section>

      <div className="mcp-cols">
        <section>
          <h2>Ferramentas</h2>
          <ul className="mcp-list">{Object.entries(TOOLS).map(([k, v]) => <li key={k}>{v} <code>{k}</code></li>)}</ul>
          <p className="mcp-hint">As três últimas só funcionam em “Ver e propor fontes”.</p>
        </section>
        <section>
          <h2>Experimente pedir</h2>
          <ul className="mcp-list mcp-examples">
            {EXAMPLES.map((ex) => (
              <li key={ex}><button type="button" onClick={() => copy(ex, ex)} title="Copiar">{copied === ex ? <Check size={13} /> : <Copy size={13} />} {ex}</button></li>
            ))}
          </ul>
        </section>
      </div>

      <section>
        <h2>Registro</h2>
        <p className="mcp-muted">Tudo o que as IAs pediram ao Letra, do mais recente ao mais antigo.</p>
        {log.length === 0
          ? <p className="mcp-empty">Nenhum pedido ainda.</p>
          : (
            <table className="mcp-log">
              <thead><tr><th>Quando</th><th>IA</th><th>O quê</th><th>Resultado</th></tr></thead>
              <tbody>
                {log.map((r) => (
                  <tr key={r.id} className={r.ok ? undefined : 'is-error'}>
                    <td className="num">{r.at.slice(5, 16).replace('T', ' ')}</td>
                    <td>{CLIENTS[r.client]?.name ?? r.client}</td>
                    <td title={r.args}>{toolLabel(r.tool)}</td>
                    <td>{r.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </section>
    </div>
  )
}
