import { useState } from 'react'
import { Check, FileText, FlaskConical, Plug, X } from 'lucide-react'
import { invokeSafe, COMMANDS } from '@lib/tauri'

interface CheckRow { label: string; ok: boolean; detail: string }

/** Passo a passo para ligar o Letra no Claude Desktop, com abrir, inserir e testar. */
export function ClaudeDesktopGuide({ enabled, onToggle, connected, onChanged }: {
  enabled: boolean; onToggle: () => void; connected: boolean; onChanged: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null)
  const [checks, setChecks] = useState<CheckRow[] | null>(null)

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key); setMsg(null)
    try { const t = await fn(); if (t) setMsg({ text: t }) } catch (e) { setMsg({ text: String(e), error: true }) } finally { setBusy(null) }
  }
  const open = () => run('open', async () => `Abri ${await invokeSafe<string>(COMMANDS.mcp_open_claude_config)} no Bloco de Notas.`)
  const insert = () => run('insert', async () => { const t = await invokeSafe<string>(COMMANDS.mcp_connect, { client: 'claude-desktop' }); onChanged(); return t })
  const test = () => run('test', async () => { setChecks(await invokeSafe<CheckRow[]>(COMMANDS.mcp_test)) })

  const steps = [
    {
      title: 'Ligue o acesso das IAs',
      text: 'Sem isso o Letra recusa todas as perguntas.',
      done: enabled,
      action: <button type="button" className="mcp-btn" onClick={onToggle}>{enabled ? 'Desligar' : 'Ligar'}</button>,
    },
    {
      title: 'Abra o arquivo de configuração do Claude',
      text: 'É o claude_desktop_config.json, onde o Claude Desktop guarda os servidores MCP. Abrir é opcional: serve para você ver o que muda.',
      done: false,
      action: <button type="button" className="mcp-btn" disabled={busy === 'open'} onClick={() => open().catch(console.error)}><FileText size={14} /> Abrir claude_desktop_config.json</button>,
    },
    {
      title: 'Insira o código do Letra',
      text: 'Acrescenta o bloco "letra" em mcpServers e mantém o resto do arquivo. O arquivo antigo fica salvo com .bak.',
      done: connected,
      action: <button type="button" className="mcp-btn mcp-btn--primary" disabled={busy === 'insert'} onClick={() => insert().catch(console.error)}><Plug size={14} /> {connected ? 'Inserir de novo' : 'Inserir código do MCP'}</button>,
    },
    {
      title: 'Reinicie o Claude Desktop',
      text: 'Fechar a janela não basta: clique no ícone do Claude perto do relógio do Windows → Sair (Quit). Depois abra o Claude de novo. Se o arquivo estava aberto no Bloco de Notas, feche sem salvar.',
      done: false,
      action: null,
    },
    {
      title: 'Teste',
      text: 'Confere cada parte e diz qual falhou. Depois, no Claude, pergunte: “Quantas fontes tenho no Letra?”. O pedido aparece no Registro abaixo.',
      done: !!checks && checks.every((c) => c.ok),
      action: <button type="button" className="mcp-btn mcp-btn--primary" disabled={busy === 'test'} onClick={() => test().catch(console.error)}><FlaskConical size={14} /> {busy === 'test' ? 'Testando…' : 'Testar'}</button>,
    },
  ]

  return (
    <div className="mcp-guide">
      <ol className="mcp-steps">
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'is-done' : undefined}>
            <span className="mcp-step__n" aria-hidden="true">{s.done ? <Check size={14} /> : i + 1}</span>
            <div className="mcp-step__body">
              <strong>{s.title}</strong>
              <p>{s.text}</p>
            </div>
            {s.action}
          </li>
        ))}
      </ol>
      {msg && <p className={msg.error ? 'mcp-error' : 'mcp-ok'} role="status">{msg.text}</p>}
      {checks && (
        <ul className="mcp-checks" aria-label="Resultado do teste">
          {checks.map((c) => (
            <li key={c.label} className={c.ok ? 'is-ok' : 'is-bad'}>
              <span aria-hidden="true">{c.ok ? <Check size={14} /> : <X size={14} />}</span>
              <div><strong>{c.label}</strong><p>{c.detail}</p></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
