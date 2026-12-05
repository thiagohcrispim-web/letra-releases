# Letra

> **Gerenciador, editor e conversor de fontes para Windows** — feito por um designer para designers.
> Um produto **CrispyPixel**.

**Estado atual:** protótipo em validação. A lista abaixo apresenta objetivos do produto, não funcionalidades integralmente entregues. Consulte [a validação da Fase 1](docs/validacao/VALIDACAO_FASE1.md) para resultados e pendências.

**A frase do produto:** *"Suas fontes, na mão."*

---

## ✨ O que torna o Letra diferente

| # | Diferencial | Detalhes |
|---|-------------|----------|
| 1 | **Leve de verdade** | Abre em < 1s, usa < 80 MB RAM, aguenta 50 mil fontes |
| 2 | **Ativa sem instalar** | `AddFontResourceExW` + `WM_FONTCHANGE` — nada em `C:\Windows\Fonts` |
| 3 | **Conversa com o Illustrator** | Ctrl+C/Ctrl+V de glifos via SVG com guias métricas |
| 4 | **Converte tudo** | TTF, OTF, WOFF, WOFF2, SVG + kit web pronto |
| 5 | **Bonito e simples** | Interface neutra, foco na tipografia, zero poluição |

---

## 🏗 Stack Técnica

```
┌─────────────────────────────────────────────────────────┐
│  INTERFACE  ·  React 18 + TypeScript + Vite             │
│  Zustand (estado) · TanStack Virtual (listas)           │
│  paper.js (editor) · CSS Modules + Design Tokens        │
├─────────────────────────────────────────────────────────┤
│  NÚCLEO  ·  Rust (Tauri 2 commands + eventos)           │
│  skrifa/read-fonts → leitura de fontes                  │
│  rusqlite (SQLite + FTS5) → índice e busca              │
│  notify → observar pastas                               │
│  windows crate → AddFontResourceExW / WM_FONTCHANGE     │
│  rayon → indexação paralela                             │
├─────────────────────────────────────────────────────────┤
│  SIDECAR  ·  Python + fontTools (PyInstaller)           │
│  conversão TTF↔OTF, WOFF, WOFF2, subset, SVG font       │
│  geração de .otf a partir de glifos editados            │
└─────────────────────────────────────────────────────────┘
```

---

## 🚀 Começando

### Pré-requisitos

- **Node.js 20+** (recomendado via [fnm](https://github.com/Schniz/fnm) ou [nvm](https://github.com/nvm-sh/nvm))
- **Rust stable** (`rustup default stable`)
- **Python 3.11+** (para build do sidecar)
- **Windows 10/11** (alvo principal)

### Instalação

```bash
# Clone
git clone https://github.com/thiagohcrispim-web/letra.git
cd letra

# Dependências do frontend
npm install

# Build do sidecar (Python + fontTools)
cd sidecar
.\build.ps1
cd ..

# Desenvolvimento (Vite + Tauri)
npm run tauri dev
```

### Scripts úteis

```bash
npm run dev           # Somente servidor Vite
npm run build         # Build do frontend
npm run tauri dev     # App Tauri e servidor Vite
npx tsc --noEmit      # Verificação TypeScript
npm run lint          # ESLint (configuração atual precisa de migração para v9)
npm run format        # Prettier

# Rust
cd src-tauri && cargo test
cd src-tauri && cargo clippy
cd src-tauri && cargo fmt
```

---

## 📦 Estrutura do Projeto

```
letra/
├── CLAUDE.md                 # Regras do projeto para Claude Code
├── Letra.md                  # Plano mestre completo
├── README.md                 # Este arquivo
├── package.json
├── tsconfig.json
├── vite.config.ts
├── index.html
├── src/
│   ├── main.tsx              # Entry point React
│   ├── app/                  # Shell, rotas, layout
│   ├── features/             # Módulos por funcionalidade
│   │   ├── library/          # Biblioteca (lista, grade, filtros)
│   │   ├── preview/          # Prévia, comparar, pôster
│   │   ├── collections/      # Coleções, tags, favoritos
│   │   ├── activation/       # Ativação, pin, bandeja
│   │   ├── health/           # Duplicadas, conflitos, corrompidas
│   │   ├── online/           # Google Fonts, Fontsource, DaFont
│   │   ├── studio/           # Editor de glifos (Letra Studio)
│   │   └── converter/        # Conversor + kit web
│   ├── components/           # Componentes base (Button, Toggle, Chip, Slider, Input)
│   ├── styles/
│   │   ├── tokens.css        # Design tokens (cores, espaçamento, tipografia)
│   │   └── global.css        # Reset + utilitários
│   └── lib/                  # Tauri invoke, font loader LRU, store Zustand
├── src-tauri/                # Núcleo Rust
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── src/
│   │   ├── main.rs           # Entry point Tauri
│   │   ├── commands.rs       # Comandos expostos ao frontend
│   │   ├── db/               # SQLite + FTS5 (schema, migrações, queries)
│   │   ├── indexer/          # Varredura, parse, hash, watcher
│   │   ├── activation/       # AddFontResourceExW + WM_FONTCHANGE
│   │   ├── glyphs/           # Extração de contornos, SVG ↔ path
│   │   └── sidecar/          # Ponte com Python/fontTools
│   └── migrations/
│       └── schema.sql        # Schema SQLite
├── sidecar/                  # Python + fontTools
│   ├── letra_tools.py        # CLI: convert, subset, build_otf, svgfont
│   └── build.ps1             # Gera letra-tools.exe via PyInstaller
├── tests/
│   ├── fonts/                # Fontes de teste (OFL), incluindo corrompidas
│   └── perf/                 # Biblioteca sintética de 10k fontes
└── .github/workflows/ci.yml  # CI/CD GitHub Actions
```

---

## 🎯 Roadmap (Fases)

| Fase | Foco | Critério de Pronto |
|------|------|-------------------|
| **0** | Fundação | Instalador abre janela vazia < 1s, tema claro/escuro |
| **1** ⚠️ | **Prova de ativação** | Fonte aparece no Photoshop/Illustrator/InDesign |
| **2** | Indexação | 10k fontes em < 30s, reabrir < 1s |
| **3** | Biblioteca + Prévia | Lista virtualizada 60fps, busca < 50ms |
| **4** | Ativação completa + Coleções | Pin persiste no reboot, 200 fontes em < 2s |
| **5** | Ferramentas de designer | Comparar, pôster, glifos, OpenType, variáveis |
| **6** | Saúde + Online | Diagnóstico correto, Google Fonts 1-clique, DaFont interceptado |
| **7** | Letra Studio | Editar no Illustrator → colar → gerar .otf → testar no Photoshop |
| **8** | Conversor | Lote 50 fontes → WOFF2 + CSS kit funciona no navegador |
| **9** | Polimento + Lançamento | Onboarding, acessibilidade, updater, testes finais |

---

## 🔒 Segurança e Robustez

- **Parser em sandbox:** `skrifa` trata qualquer arquivo como não confiável
- **Sidecar isolado:** `fontTools` roda em processo separado; timeout 60s
- **Tauri com permissões mínimas:** interface só acessa comandos necessários
- **Escrita atômica:** `.tmp` + `rename` — nunca deixa fonte pela metade
- **Backup do banco:** cópia diária automática (mantém últimas 7)
- **Atualização automática:** Tauri updater assinado (repo `letra-releases`)

---

## 📄 Licença

MIT © 2026 CrispyPixel

---

## 🔗 Links

- **Releases:** [github.com/thiagohcrispim-web/letra-releases](https://github.com/thiagohcrispim-web/letra-releases)
- **Plano mestre:** [Letra.md](Letra.md)
- **Regras do projeto:** [CLAUDE.md](CLAUDE.md)