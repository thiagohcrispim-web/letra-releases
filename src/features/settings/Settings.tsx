import { useStore } from '@lib/store'
import { Moon, Sun, Monitor, HardDrive, Database, Shield, Bell, Wrench, Info, Github, ExternalLink } from 'lucide-react'
import { clsx } from 'clsx'
import { Button, Toggle, Input, Select } from '@components'

export function Settings() {
  const { theme, setTheme } = useStore()

  const themes = [
    { value: 'system', label: 'Sistema', icon: Monitor, desc: 'Segue o Windows (claro/escuro)' },
    { value: 'light', label: 'Claro', icon: Sun, desc: 'Sempre tema claro' },
    { value: 'dark', label: 'Escuro', icon: Moon, desc: 'Sempre tema escuro' },
  ] as const

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="px-4 py-3 border-b border-border bg-bg-elevated/50">
        <h1 className="text-lg font-semibold">Ajustes</h1>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-2xl mx-auto space-y-8">
          {/* Aparência */}
          <section className="bg-bg-elevated border border-border rounded-xl p-6 space-y-6">
            <h2 className="flex items-center gap-2 font-medium">
              <Moon size={20} className="text-accent" />
              Aparência
            </h2>

            <div className="space-y-3">
              <label className="block text-sm font-medium">Tema</label>
              <div className="grid grid-cols-3 gap-3">
                {themes.map((t) => {
                  const Icon = t.icon
                  const isActive = theme === t.value
                  return (
                    <button
                      key={t.value}
                      onClick={() => setTheme(t.value)}
                      className={clsx(
                        'p-4 rounded-lg border-2 text-left transition-fast',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        isActive ? 'border-accent bg-accent-muted' : 'border-border hover:border-accent/50'
                      )}
                      aria-pressed={isActive}
                    >
                      <Icon size={24} className={clsx('mx-auto mb-2', isActive ? 'text-accent' : 'text-muted')} />
                      <p className="font-medium text-center">{t.label}</p>
                      <p className="text-xs text-muted text-center mt-1">{t.desc}</p>
                    </button>
                  )
                })}
              </div>
            </div>
          </section>

          {/* Biblioteca */}
          <section className="bg-bg-elevated border border-border rounded-xl p-6 space-y-6">
            <h2 className="flex items-center gap-2 font-medium">
              <HardDrive size={20} className="text-accent" />
              Biblioteca
            </h2>

            <div className="space-y-4">
              <Toggle
                label="Observar pastas automaticamente"
                checked={true}
                onChange={() => {}}
                description="Novas fontes aparecem sozinhas, removidas somem"
              />
              <Toggle
                label="Indexar em segundo plano"
                checked={true}
                onChange={() => {}}
                description="Não trava a interface durante a indexação"
              />
              <Toggle
                label="Prévia preguiçosa (lazy load)"
                checked={true}
                onChange={() => {}}
                description="Carrega fonte só quando visível na tela"
              />

              <div className="pt-4 border-t border-border">
                <h3 className="font-medium mb-3">Pastas indexadas</h3>
                <div className="space-y-2">
                  <FolderRow path="C:\\Users\\Thiago\\Fonts" count={1240} watching />
                  <FolderRow path="C:\\Design\\Typefaces" count={342} watching />
                </div>
                <Button variant="outline" className="w-full mt-2" onClick={() => {}}>
                  + Adicionar pasta
                </Button>
              </div>
            </div>
          </section>

          {/* Ativação */}
          <section className="bg-bg-elevated border border-border rounded-xl p-6 space-y-6">
            <h2 className="flex items-center gap-2 font-medium">
              <Shield size={20} className="text-accent" />
              Ativação
            </h2>

            <div className="space-y-4">
              <Toggle
                label="Restaurar fontes fixadas ao iniciar"
                checked={true}
                onChange={() => {}}
                description="Fontes com pin voltam ativas automaticamente"
              />
              <Toggle
                label="Iniciar com o Windows (minimizado na bandeja)"
                checked={false}
                onChange={() => {}}
                description="Mantém fontes fixadas ativas mesmo com Letra fechado"
              />
              <Toggle
                label="Avisar sobre apps Adobe abertos"
                checked={true}
                onChange={() => {}}
                description="Mostra dica se Photoshop/Illustrator/InDesign estiverem abertos"
              />
            </div>
          </section>

          {/* Dados */}
          <section className="bg-bg-elevated border border-border rounded-xl p-6 space-y-6">
            <h2 className="flex items-center gap-2 font-medium">
              <Database size={20} className="text-accent" />
              Dados e Privacidade
            </h2>

            <div className="space-y-4">
              <div className="flex items-center justify-between p-4 bg-bg border border-border rounded-lg">
                <div>
                  <p className="font-medium">Local do banco de dados</p>
                  <p className="text-sm text-muted font-mono">%APPDATA%\\Letra\\letra.db</p>
                </div>
                <Button variant="ghost" size="sm">Abrir pasta</Button>
              </div>

              <div className="flex items-center justify-between p-4 bg-bg border border-border rounded-lg">
                <div>
                  <p className="font-medium">Backup automático</p>
                  <p className="text-sm text-muted">Mantém últimas 7 cópias diárias</p>
                </div>
                <Button variant="ghost" size="sm">Ver backups</Button>
              </div>

              <div className="flex items-center justify-between p-4 bg-bg border border-border rounded-lg">
                <div>
                  <p className="font-medium">Logs de diagnóstico</p>
                  <p className="text-sm text-muted">Últimos 30 dias</p>
                </div>
                <Button variant="ghost" size="sm">Copiar diagnóstico</Button>
              </div>

              <Toggle
                label="Enviar relatórios de erro anônimos"
                checked={false}
                onChange={() => {}}
                description="Ajuda a melhorar o Letra (nunca inclui caminhos ou nomes de fontes)"
              />
            </div>
          </section>

          {/* Sobre */}
          <section className="bg-bg-elevated border border-border rounded-xl p-6 space-y-6">
            <h2 className="flex items-center gap-2 font-medium">
              <Info size={20} className="text-accent" />
              Sobre o Letra
            </h2>

            <div className="space-y-4">
              <div className="flex items-center gap-4 p-4 bg-bg border border-border rounded-lg">
                <div className="w-16 h-16 rounded-xl bg-accent/10 flex items-center justify-center">
                  <Wrench size={32} className="text-accent" />
                </div>
                <div>
                  <p className="font-semibold">Letra v0.1.0 (Fase 0)</p>
                  <p className="text-sm text-muted">Gerenciador, editor e conversor de fontes para Windows</p>
                  <p className="text-xs text-subtle mt-1">Feito por CrispyPixel · Tauri 2 + React + Rust</p>
                </div>
              </div>

              <div className="flex gap-3">
                <Button variant="outline" onClick={() => {}}>
                  <Github size={16} className="mr-2" />
                  GitHub
                </Button>
                <Button variant="outline" onClick={() => {}}>
                  <ExternalLink size={16} className="mr-2" />
                  Documentação
                </Button>
                <Button variant="outline" onClick={() => {}}>
                  <Wrench size={16} className="mr-2" />
                  Verificar atualizações
                </Button>
              </div>

              <div className="pt-4 border-t border-border text-sm text-muted">
                <p>Licenças de terceiros: Tauri, React, Rust crates, fontTools (Python)</p>
                <p className="mt-1">O Letra não coleta dados pessoais. Funciona 100% offline.</p>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}

function FolderRow({ path, count, watching }: { path: string; count: number; watching: boolean }) {
  return (
    <div className="flex items-center justify-between p-3 bg-bg border border-border rounded-lg">
      <div className="flex-1 min-w-0">
        <p className="font-mono text-sm truncate">{path}</p>
        <p className="text-xs text-muted">{count} fontes</p>
      </div>
      <div className="flex items-center gap-2">
        <span className={clsx('px-2 py-0.5 text-xs rounded-full', watching ? 'bg-success-muted text-success' : 'bg-muted text-muted')}>
          {watching ? 'Observando' : 'Parado'}
        </span>
        <Button variant="ghost" size="sm">Remover</Button>
      </div>
    </div>
  )
}