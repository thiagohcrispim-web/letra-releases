# Letra — regras do projeto

Letra é um gerenciador, editor e conversor de fontes para Windows.
O plano completo está em Letra.md. Leia antes de qualquer fase.

## Stack (não trocar sem perguntar)
- Tauri 2 + Rust no núcleo; React + TypeScript + Vite na interface
- skrifa/read-fonts para ler fontes; rusqlite com FTS5; notify; rayon
- windows crate para AddFontResourceExW / RemoveFontResourceExW / WM_FONTCHANGE
- Zustand, TanStack Virtual, paper.js (só no Studio)
- Sidecar Python + fontTools empacotado com PyInstaller (só conversão/geração)

## Regras invioláveis
1. Nunca alterar, mover ou apagar arquivos de fonte originais do usuário.
2. Nunca instalar fontes em C:\Windows\Fonts.
3. Nenhum trabalho pesado na thread da interface. Use comandos async + eventos de progresso.
4. Fonte inválida nunca pode causar crash: marcar como corrupt e seguir.
5. Escrita de arquivos sempre atômica (.tmp + rename).
6. Sem bibliotecas de UI pesadas; componentes próprios em src/components.
7. Respeitar as metas de performance da seção 4 do plano.
8. Nada de scraping ou download automático do DaFont: só interceptar downloads que o
   próprio usuário iniciou na webview. Google Fonts e Fontsource só via API oficial.

## Forma de trabalhar
- Trabalhamos uma fase por vez. Não adiante fases futuras.
- Antes de codar: mostre o plano da fase e a lista de arquivos, e espere aprovação.
- Ao terminar: explique como testar e confira o critério de pronto da fase.
- Comentários e textos da interface em português do Brasil.

## Estrutura de pastas (fonte)
```
letra/
├── CLAUDE.md
├── Letra.md
├── src/
│   ├── app/              # shell, rotas, layout
│   ├── features/
│   │   ├── library/      # lista, grade, filtros, busca
│   │   ├── preview/      # prévia, comparar, pôster, glifos, OpenType
│   │   ├── collections/
│   │   ├── activation/
│   │   ├── health/       # duplicadas, conflitos, corrompidas
│   │   ├── online/       # Google Fonts, Fontsource, aba DaFont, busca unificada
│   │   ├── studio/       # editor de glifos + clipboard SVG
│   │   └── converter/
│   ├── components/       # botões, chips, slider, toggle (próprios)
│   ├── styles/tokens.css # cores, espaços, tipografia
│   └── lib/              # chamadas tauri, font loader, LRU
├── src-tauri/
│   ├── src/
│   │   ├── indexer/      # varredura, parse, hash, watcher
│   │   ├── db/           # schema, migrações, queries
│   │   ├── activation/   # API do Windows
│   │   ├── glyphs/       # extração de contornos, SVG <-> path
│   │   ├── sidecar/      # ponte com o fontTools
│   │   └── commands.rs   # comandos expostos à interface
│   └── tauri.conf.json
├── sidecar/              # Python + fontTools
│   ├── letra_tools.py    # CLI: convert, subset, build_otf, svgfont
│   └── build.ps1         # gera letra-tools.exe via PyInstaller
└── tests/
    ├── fonts/            # fontes de teste (OFL), incluindo corrompidas
    └── perf/             # biblioteca sintética de 10k fontes
```

## Comandos úteis
```bash
# Desenvolvimento
npm run dev              # Vite + Tauri dev
npm run build            # Build produção
npm run tauri dev        # Tauri dev direto

# Rust
cd src-tauri && cargo test
cd src-tauri && cargo clippy
cd src-tauri && cargo fmt

# Lint
npm run lint
npm run format
```

## Como testar a Fase 1 (Ativação)
1. `npm run tauri dev` — abre o app
2. Vá em **Ativação** no menu lateral
3. Clique em "Adicionar pasta" e selecione uma pasta com .ttf/.otf
4. Aguarde indexação
5. Na biblioteca, ative uma fonte (toggle)
6. Abra Photoshop/Illustrator/InDesign e verifique se a fonte aparece
7. Desative e verifique se some
8. Fixe (pin) uma fonte, feche o app, reabra — deve voltar ativa