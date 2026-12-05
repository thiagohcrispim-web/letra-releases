> Revisão de 28/11/2026: este é um relato histórico de implementação. O estado verificado, as correções e as pendências estão em [VALIDACAO_FASE1.md](../validacao/VALIDACAO_FASE1.md). A Fase 1 ainda não está homologada nos aplicativos Adobe.

# Letra — Resumo da Fase 1 (Ativação de Fontes)

**Data:** 28/11/2026  
**Status:** ✅ Build funcional | ⏳ Pendente validação manual

---

## Stack Confirmada
| Camada | Tecnologia | Versão |
|--------|------------|--------|
| Núcleo | Tauri 2 + Rust | 2024 edition |
| UI | React 18 + TypeScript + Vite | 5.x |
| Font parsing | skrifa / read-fonts | 0.6 |
| Database | rusqlite + SQLite (bundled) | FTS5 removido → LIKE |
| Windows API | windows-rs (AddFontResourceExW, WM_FONTCHANGE) | 0.58 |
| Sidecar | Python + fontTools (PyInstaller) | 3.8+ |
| Estado | Zustand | 4.x |
| Virtualização | TanStack Virtual | 3.x |

---

## Estrutura de Pastas Criada
```
letra/
├── CLAUDE.md                 # Regras do projeto
├── Letra.md                  # Plano completo (fonte da verdade)
├── RESUMO_FASE1.md           # Este arquivo
├── src/
│   ├── app/                  # Shell, rotas, layout
│   ├── features/
│   │   ├── library/          # Lista, grade, filtros, busca
│   │   ├── preview/          # Prévia, comparar, pôster, glifos, OpenType
│   │   ├── collections/
│   │   ├── activation/       # UI de ativação/fixação
│   │   ├── health/           # Duplicadas, conflitos, corrompidas
│   │   ├── online/           # Google Fonts, Fontsource, DaFont
│   │   ├── studio/           # Editor de glifos + clipboard SVG
│   │   └── converter/
│   ├── components/           # Botões, chips, slider, toggle (próprios)
│   ├── styles/tokens.css     # Design tokens (cores, espaços, tipografia)
│   └── lib/                  # Tauri API, font loader LRU, utils
├── src-tauri/
│   ├── src/
│   │   ├── indexer/          # Varredura paralela, parse, hash, watchers
│   │   ├── db/               # Schema, migrações, queries
│   │   ├── activation/       # Windows font activation + persistência
│   │   ├── glyphs/           # Extração contornos, SVG ↔ path
│   │   ├── sidecar/          # Ponte Python fontTools
│   │   ├── commands.rs       # Comandos Tauri expostos ao frontend
│   │   └── main.rs           # Entry point, plugins, setup
│   ├── tauri.conf.json       # Config Tauri (bundle, plugins, icons)
│   ├── Cargo.toml            # Dependências Rust
│   └── build.rs              # tauri_build::build() para manifesto v6
├── sidecar/
│   ├── letra_tools.py        # CLI: convert, subset, build_otf, svgfont
│   └── build.ps1             # Gera letra-tools.exe via PyInstaller
├── tests/
│   ├── fonts/                # Fontes de teste (OFL), incluindo corrompidas
│   └── perf/                 # Biblioteca sintética 10k fontes
└── portable_letra/           # Build portátil para testes
    ├── letra.exe             # ~22 MB (embutido frontend)
    ├── webview2loader.dll    # Loader do WebView2; o runtime é uma dependência separada
    ├── letra-tools.exe       # Sidecar Python empacotado
    ├── assets/               # JS/CSS compilados
    └── index.html            # Entry point HTML
```

---

## Regras Invioláveis (de CLAUDE.md)
1. ❌ Nunca alterar/mover/apagar fontes originais do usuário
2. ❌ Nunca instalar em `C:\Windows\Fonts`
3. ⚙️ Trabalho pesado **fora da thread UI** (comandos async + eventos progresso)
4. 🛡️ Fonte inválida → marcar `corrupt` e continuar (nunca crash)
5. 💾 Escrita atômica (`.tmp` + `rename`)
6. 🎨 Sem bibliotecas UI pesadas (componentes próprios em `src/components`)
7. 📊 Metas de performance (Letra.md §4)
8. 🌐 Sem scraping/download automático DaFont (só interceptar downloads do usuário)

---

## O Que Foi Implementado

### Frontend (React + TypeScript)
- [x] **Design System** — tokens.css (paleta warm neutral + "Crispy" laranja, Inter, escala 4px)
- [x] **Componentes base** — Button, Toggle, Chip, Slider, Input, Textarea, Select
- [x] **Estado global (Zustand)** — pastas, fontes, faces, coleções, tags, favoritos, ativações, projetos glifos
- [x] **App Shell** — Layout com sidebar, header, painel direito, footer; react-router
- [x] **Features (stubs com UI real)** — Library, Preview, Collections, Activation, Health, Online, Studio, Converter, Settings
- [x] **Build Vite** — chunk `paper` lazy-loaded, sourcemaps, target es2022

### Backend (Rust)
- [x] **Cargo.toml** — dependências completas (skrifa, rusqlite, windows, notify, rayon, etc.)
- [x] **tauri.conf.json** — bundle NSIS/MSI, icons, CSP, plugins (fs, updater, clipboard-manager)
- [x] **build.rs** — `tauri_build::build()` → manifesto Common Controls 6.0 (corrige TaskDialogIndirect)
- [x] **Database (db.rs)** — schema completo, migrações, queries tipadas
  - Tabelas: folders, font_files, font_faces, collections, collection_faces, tags, face_tags, favorites, activations, glyph_projects, glyph_edits
  - Índices otimizados, triggers `updated_at`, views
  - **FTS5 removido** → busca via `LIKE '%query%'` (causa histórica não comprovada; o teste atual confirma suporte a porter unicode61)
- [x] **Activation Manager (activation.rs)** — `AddFontResourceExW` + `WM_FONTCHANGE` broadcast
  - Fix: comparação `BOOL` corrigida (`ret.0 != 0`)
  - Pin: restaura fontes fixadas no startup (lê `activations` onde `pinned=1`)
- [x] **Indexer (indexer.rs)** — varredura paralela (rayon), xxHash64, notify watchers
  - Parse metadados via skrifa/read-fonts 0.6 (TableProvider trait)
  - Hash incremental, detecção duplicatas, marcação corruptas
- [x] **Glyphs (glyphs.rs)** — `GlyphOutline` struct local, extração contornos Bézier → SVG path
- [x] **Sidecar Bridge (sidecar.rs)** — comunicação JSON/stdin com `letra-tools.exe`
- [x] **Commands (commands.rs)** — 30+ comandos Tauri expostos (CRUD completo)

### Sidecar Python
- [x] `letra_tools.py` — CLI: `convert`, `subset`, `build_otf`, `svgfont`
- [x] `build.ps1` — PyInstaller one-file (`--noconsole`)

### CI/CD
- [x] `.github/workflows/ci.yml` — lint, test, build Windows (MSI + NSIS), publish releases

---

## Problemas Resolvidos Durante o Build

| Problema | Causa | Solução |
|----------|-------|---------|
| `STATUS_ENTRYPOINT_NOT_FOUND` (0xC0000139) | WebView2 loader DLL ausente | Copiado `webview2loader.dll` real do build Rust |
| `TaskDialogIndirect` falha | Manifest sem Common Controls 6.0 | `build.rs`: `tauri_build::build()` habilitado |
| Plugin FS erro deserialização | Config Tauri v2 incompatível | `"requireLiteralLeadingDot": true, "scopeDroppedPaths": false` |
| `tauri-plugin-clipboard` não encontrado | Renomeado para `tauri-plugin-clipboard-manager` | Import corrigido em `main.rs` e `Cargo.toml` |
| `read-fonts 0.6` API変更 | `FontRef` → `TableProvider` trait | `GlyphOutline` local, outline via `GlyphOutline::from_font` |
| FTS5 tokenizer error | diagnóstico histórico incorreto: porter unicode61 funciona no SQLite atual | Removido FTS5, busca via `LIKE` |
| Frontend não carrega (localhost) | Build manual não embute assets no binário | `npx tauri build --no-bundle` + sincronizar `index.html` com hashes atuais |

---

## Build Portátil Atual
```
portable_letra/
├── letra.exe             # 22.7 MB (release, frontend embutido)
├── webview2loader.dll    # 160 KB
├── letra-tools.exe       # 360 KB (sidecar Python)
├── assets/
│   ├── index-DWsQtAe-.js     # 300 KB (app bundle)
│   ├── index-bodiTEeG.css    # 6.4 KB
│   ├── paper-6wYPwe-B.js     # 159 B (lazy chunk)
│   └── *.map                 # sourcemaps
└── index.html            # Aponta para assets corretos
```

> **Nota:** O `letra.exe` do build `tauri build --no-bundle` já contém o frontend embutido. O `index.html`/`assets/` na pasta servem apenas para fallback/debug.

---

## Como Testar a Fase 1 (Checklist)

### Pré-requisitos
- Fontes de teste em `C:\Users\Thiago\Desktop\test_fonts\` (arial.ttf, cour.ttf, times.ttf, verdana.ttf)
- Photoshop / Illustrator / InDesign abertos para verificação

### Passos
1. **Iniciar**
   ```powershell
   cd portable_letra
   .\letra.exe
   ```
   - Verificar: janela abre, sem erros no console (F12)

2. **Adicionar pasta**
   - Aba **"Ativação"** → **"Adicionar pasta"**
   - Selecionar `C:\Users\Thiago\Desktop\test_fonts`
   - Aguardar barra de progresso (indexação paralela)

3. **Ativar fonte**
   - Aba **"Biblioteca"** → localizar "Arial" (ou outra)
   - Clicar **toggle** de ativação
   - Verificar toast "Fonte ativada"

4. **Verificar no Adobe**
   - Abrir Photoshop/Illustrator/InDesign
   - Procurar "Arial" na lista de fontes → deve aparecer

5. **Testar persistência (Pin)**
   - Na biblioteca, clicar **📌 (pin)** na Arial
   - Fechar Letra completamente (Gerenciador de Tarefas se necessário)
   - Reabrir `letra.exe`
   - Verificar: Arial já vem ativa (toggle ligado)

6. **Desativar**
   - Toggle off → fonte some do Adobe em segundos

---

## Próximos Passos (Pós-Validação)

### Imediato
- [ ] Validar checklist acima
- [ ] Validar o bundler e os pré-requisitos da versão Tauri fixada antes de gerar `.msi`; não presumir WiX v4
- [ ] Rodar `npx tauri build` completo → instaladores em `src-tauri/target/release/bundle/`

### Fase 2 — Library / Preview / Collections
- [ ] Lista virtualizada completa (TanStack Virtual)
- [ ] Filtros: classificação, largura, variável, tags, favoritos
- [ ] Busca por substring (LIKE) com debounce
- [ ] Preview: texto customizado, tamanho, tracking, leading, cor
- [ ] Comparar: múltiplas faces lado a lado
- [ ] Pôster: layout tipográfico exportável (PNG/SVG)
- [ ] Glifos: grid navegável, Unicode ranges
- [ ] OpenType features: liga, kern, calt, ss01-ss20, etc.
- [ ] Coleções: CRUD, drag-drop, cores/ícones, ativação em lote

### Fase 3 — Health / Online / Studio / Converter
- [ ] Health: duplicatas (hash + nome), conflitos (família), corrompidas, faltantes
- [ ] Online: Google Fonts API, Fontsource packages, DaFont webview (intercept download)
- [ ] Studio: editor glifos (paper.js), clipboard SVG, undo/redo
- [ ] Converter: TTF↔OTF↔WOFF2, subset, variable font, web kit (CSS + @font-face)

---

## Comandos Úteis
```bash
# Desenvolvimento
npm run dev              # Vite + Tauri dev (localhost:5173)
npm run build            # Build frontend só
npm run tauri dev        # Tauri dev direto

# Rust
cd src-tauri && cargo test
cd src-tauri && cargo clippy
cd src-tauri && cargo fmt

# Build portátil limpo
npm run build
npx tauri build --no-bundle
# Copia src-tauri/target/release/letra.exe → portable_letra/

# Lint
npm run lint
npm run format

# Limpar tudo
cd src-tauri && cargo clean
rm -rf dist portable_letra/assets portable_letra/index.html
```

---

## Troubleshooting Conhecido

| Sintoma | Solução |
|---------|---------|
| App abre mas tela preta | `index.html` aponta para hashes antigos → sincronizar com `dist/assets/` |
| "ERR_CONNECTION_REFUSED" | Build manual não embutiu frontend → usar `npx tauri build --no-bundle` |
| Antivírus detecta "IDP.HELU.PSD11" | Alerta requer investigação da origem, dependências e artefato. Compilar localmente não garante segurança; falso positivo não foi comprovado. |
| Fonte não aparece no Adobe | Verificar se `WM_FONTCHANGE` broadcast chegou (reiniciar app Adobe) |
| Pin não persiste | Verificar tabela `activations` (pinned=1) e log "Restaurando X fontes fixadas" no startup |
| Build falha no WiX | Verificar a ferramenta WiX exigida pelo bundler Tauri ou usar só NSIS (`"targets": ["nsis"]` em tauri.conf.json) |

---

## Decisões Técnicas Importantes

| Decisão | Rationale |
|---------|-----------|
| FTS5 → LIKE | A busca atual usa LIKE. O SQLite 3.46.0 bundled aceita FTS5 com porter unicode61; desempenho com 50 mil fontes não foi medido |
| `read-fonts 0.6` (não 0.7) | API estável, TableProvider trait, evita breaking changes frequentes |
| SQLite `bundled` feature | Compila SQLite junto com o app; a revisão confirmou FTS5 neste build, mas o app ainda consulta via LIKE |
| Sidecar Python (não Rust `fonttools`) | `fontTools` é referência p/ subset/OTF build; reescrever em Rust = meses |
| Ativação por sessão (flags zero, após esta revisão) | Regra do projeto: nunca tocar `C:\Windows\Fonts`, nunca modificar originais |
| Componentes UI próprios | Evita dependências pesadas (Radix, shadcn, etc.); controle total de a11y, motion, theming |
| `tauri_build::build()` obrigatório | Sem manifesto v6, `TaskDialogIndirect` falha no Windows 10/11 moderno |

---

## Arquivos-Chave para Revisão
- `CLAUDE.md` — regras de trabalho
- `Letra.md` — plano mestre (fonte da verdade)
- `src-tauri/tauri.conf.json` — config bundle, plugins, icons
- `src-tauri/src/main.rs` — plugins, setup, estado Tauri
- `src-tauri/src/db.rs` — schema, queries, migrações
- `src-tauri/src/activation.rs` — Windows font API
- `src-tauri/src/indexer.rs` — scan paralelo, hash, watchers
- `src/lib/store.ts` — Zustand store completo
- `src/styles/tokens.css` — design tokens
- `sidecar/letra_tools.py` — CLI conversão/geração

---

**Próxima ação:** Validar checklist da Fase 1 acima. Não avançar: executar a homologação Adobe e verificar as pendências em VALIDACAO_FASE1.md antes de instaladores ou fases posteriores.