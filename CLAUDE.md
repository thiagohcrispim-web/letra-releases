# Letra — regras do projeto

Letra é um gerenciador, editor e conversor de fontes para Windows.
O plano completo está em Letra.md. Leia antes de qualquer fase.

## Stack (não trocar sem perguntar)
- Tauri 2 + Rust no núcleo; React + TypeScript + Vite na interface
- skrifa/read-fonts para ler fontes; rusqlite com FTS5; notify; rayon
- windows crate para AddFontResourceExW / RemoveFontResourceExW / WM_FONTCHANGE
- Zustand, TanStack Virtual, paper.js (só no Studio)
- Sidecar Python + fontTools empacotado com PyInstaller (só conversão/geração)
- MCP: crate rmcp, binário src-tauri/src/bin/letra-mcp.rs (stdio) + src/mcp_core.rs e src/mcp_setup.rs (aprovado em 06/12/2026)

## Regras invioláveis
1. Nunca alterar, mover ou apagar arquivos de fonte originais do usuário.
   Exceção única (aprovada em 05/12/2026): "Mover para a Lixeira" — só para a Lixeira do Windows
   (restaurável), nunca exclusão definitiva; sempre com confirmação; nunca fontes do sistema nem arquivos
   fora das pastas adicionadas; nas duplicadas, a cópia mais nova sempre fica e só vão cópias idênticas
   (mesmo hash). Código em src-tauri/src/trash.rs.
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
│   │   ├── indexer.rs    # varredura, parse, hash, watcher
│   │   ├── db.rs         # schema, migrações, queries (SQL em migrations/)
│   │   ├── activation.rs # API do Windows
│   │   ├── glyphs.rs     # extração de contornos, SVG <-> path
│   │   ├── sidecar.rs    # ponte com o fontTools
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

## Testes automáticos
```bash
cargo test --manifest-path src-tauri/Cargo.toml   # ativação, pin, sidecar
python tests/test_sidecar.py                      # conversões do sidecar
npm test                                          # frontend (vitest)
npx tsc --noEmit
npm run lint                                      # 0 erros esperados
```

## Estado das fases
- Fase 0 — feita.
- Fase 1 — pronta neste PC (ver docs/validacao/VALIDACAO_ADOBE.md). Pendente: instalador em máquina limpa
  e limpeza de registros após encerramento forçado.
- Fase 2 — funcional (ver docs/validacao/VALIDACAO_FASE2.md). Benchmark de 10 mil fontes: 2,9 s (Fase 9).
- Fase 3 — feita (biblioteca virtualizada, prévia, filtros, busca, painel da família).
- Fase 4 — feita (coleções com arrastar, coleções inteligentes, tags, favoritos, bandeja, iniciar com
  o Windows, Desativar tudo, aviso Adobe). Pendente: testes manuais e meta de 10 mil fontes.
- Fase 5 — feita (prévia com OpenType e eixos, comparar, pôster, mapa de glifos, suporta meu texto, Ctrl+K).
- Fase 6 — feita (saúde, Google Fonts/Fontsource com ativação direta, DaFont pelo navegador, busca
  unificada Ctrl+Shift+F, filtro de licença). Pendente: teste com o DaFont real e meta de 3 s.
- Fase 7 — feita (Studio: copiar/colar SVG com guias, exportar/importar SVG, gerar fonte, ativar para
  testar, editor paper.js). Pendente: teste real Illustrator → Photoshop.
- Fase 8 — feita (conversor em lote TTF/OTF/WOFF/WOFF2/SVG com troca real de contornos, subset, kit web,
  menu de contexto na Biblioteca, progresso e cancelar). Pendente: abrir o kit no navegador em uso real.
- Pós-Fase 9 (antes da alpha): tags em lote (T), tags automáticas por pasta numerada e conteúdo,
  selos de formato, agrupar/ordenar, painel Mais filtros, textos de prévia salvos (Ctrl+T) e modos do
  mapa de glifos. Pasta real (41 mil arquivos no Google Drive): indexação de 43 min na 1ª vez.
- Alpha 0.2.0-alpha.6 publicada no GitHub (Identificar fonte na barra de baixo, cores de conflito/erro, novos Ajustes,
  exportar/imprimir coleção, Copiar CSS, template na tela inicial do Studio, interruptor sem Tailwind). Antes: 0.2.0-alpha.5
  (Lixeira sempre pergunta, letras coladas na busca por imagem). Antes: 0.2.0-alpha.4 (Fases 10–13). Antes: 0.2.0-alpha.3 (correções da aba MCP). Antes: 0.2.0-alpha.2 (com o letra-mcp.exe). Antes: 0.2.0-alpha.1 (acima da 0.1.0 já publicada, para o atualizador não "voltar") (instalador assinado em release/, fora do git).
- Fase 9 — feita (ícone, apresentação, estados vazios, teclado e contraste, atualização automática,
  benchmark de 10 mil fontes; ver docs/validacao/VALIDACAO_FASE9.md). Pendente: medir abertura, memória e
  60 fps no PC da agência, publicar a release no GitHub.

- Redesign da interface (protótipo aprovado: https://claude.ai/artifact/7US39dDm9yJ1iFX7qH3mxV):
  etapa 0 (primeira abertura em tela cheia) e etapa 1 (lateral preta em sanfona, prévia editável,
  filtros na busca, painel com abas, barra de seleção) feitas. Etapas 2 (menu de contexto completo,
  "Também online" na busca), 3 (Saúde virou Avisos + selos na lista) e 4 (Studio em tela própria com
  Voltar, Conversor como folha) e 5 (molas em src/styles/motion.css, dicas pontuais em
  src/lib/hints.ts) feitas. Falta testar 2–5 no app real.
- Proposta v2 (aprovada no protótipo, telas 11–14): etapas A (tokens, JetBrains Mono local, logo "Letra.")
  e B (abas Gerenciador | Conversor | Saúde | Studio com Ctrl+1–4, busca na linha das abas, lateral enxuta)
  feitas. C (lista com fios, título da vista, menu com atalhos e submenu de coleções, interruptor verde),
  D (Conversor com presets Para o site / Para o cliente / Personalizado e tela de fim), E (Saúde um aviso por vez
  com fila) e F (páginas sem cartões) também feitas. Falta testar tudo no app real.

- Pós-v2 (feito, falta testar no app real): tags e coleções automáticas na 1ª leitura (uma vez só, chave
  auto_collections_done; só pastas numeradas viram coleção), "Mover para a Lixeira" no menu da fonte, na Saúde
  (por aviso e "todas as cópias duplicadas") e filtro "Com acentos e ç" com botão Ç ao lado da busca.

- Font Info (feito): "+ Info" no menu da fonte (I), tela Font Info editável que salva cópia em
  Documentos\Letra – Editadas (sidecar font-info / font-info-save), Remover metadados (créditos ficam).
- Aba MCP, fase M1 (feito, falta testar com Claude/Codex/Gemini de verdade): letra-mcp.exe só lê (busca, Font Info,
  caracteres, contornos, suporte a texto, saúde), interruptor desligado por padrão (setting mcp_enabled), botões
  que conectam Claude Desktop/Claude Code/Codex/Gemini CLI e registro (tabela mcp_log). letra-mcp.exe vai no instalador
  (externalBin; antes do build rode scripts/build-mcp.ps1 e sidecar/build.ps1).
- MCP fase M2 (feito, falta testar com IA real): nível "Ver e propor fontes" (setting mcp_level=propose),
  ferramentas propose_font_copy / convert_font / proposal_status, tabela mcp_proposals, cartões com antes e depois
  na aba MCP e contador na aba. Aprovar gera a cópia em Documentos\Letra – Editadas (sidecar font-info-save com
  glyph_edits).
- MCP fase M3 (feito; testado em 06/12/2026 chamando o letra-mcp instalado e aprovando no app: Advent MCP com ã e AV −80, coleção "Teste MCP". Falta só o Claude Desktop abrir o servidor): kerning_pairs (leitura via sidecar font-spacing), kerning/spacing/composites
  em propose_font_copy (até 500 pares; kerning novo vai num lookup próprio, o existente fica), missing_glyphs (acentos do
  pt que dá para compor), nível "Ver, propor fontes e organizar" (mcp_level=organize) com propose_organize (coleções,
  tags, favoritos; aplicado numa transação; nunca ativa nem mexe em arquivo). Cartões com antes/depois do kerning.

- Fase 10 — Ativar por documento (feita; testada no app com PSD real, Ativar todas conferido no Windows):
  src-tauri/src/docfonts.rs lê PDF/AI/EPS (nomes soltos e streams compactados), PSD (FontSet do texto),
  IDML (Resources/Fonts.xml) e INDD (nome PostScript só conta se o nome completo também está no arquivo);
  comando document_fonts; folha src/features/activation/DocumentFonts.tsx (soltar o arquivo na janela ou
  Ctrl+K "Abrir documento…"), com Ativar todas e "Baixar do Google Fonts" para as que faltam.
  Falta: testar soltar o arquivo arrastando do Explorer.
- Fase 11 — Kerning no Studio (feita; testada no app em 06/12/2026: Roboto Black, AV −77 → −150 arrastando e
  digitando, fonte gerada lida com AV −150, original intacto): aba Kerning no editor do projeto
  (src/features/studio/KerningPanel.tsx + kerning.ts), tabela kern_edits, comandos studio_kerning /
  get_kern_edits / set_kern_edit; "Gerar fonte" manda o kerning ao sidecar (apply_kerning).
  Atenção: o dev usa src-tauri/target/debug/letra-tools.exe; depois de sidecar/build.ps1 copie o exe novo para lá.
- Fase 12 — Sync pelo Google Drive (feita; testada no app em 06/12/2026 simulando o 2º PC com um arquivo na pasta:
  coleção recebida com a fonte certa pelo hash, apagada quando o outro apagou, tag criada aqui enviada):
  src-tauri/src/sync.rs (um arquivo <pc>.letra-sync.json por PC, gravação atômica; itens com presente/apagado
  + hora, vence a mais recente; fonte por hash, reserva família+estilo; fonte que falta fica pendente; tags
  automáticas não viajam), tabelas sync_state/sync_meta e gatilhos que marcam mudança, laço de 3 s,
  comandos sync_status/sync_configure/sync_now, Ajustes → "Sincronizar entre PCs" (desligado por padrão).
  Textos de prévia salvos ficam fora (estão no localStorage). Falta: testar com dois PCs de verdade.
- Fase 13 — Fonte por imagem (feita; testada em 06/12/2026 numa cópia do banco com 37.640 fontes reais e prints
  gerados no navegador: Roboto Black, Lora e ADVIK (OTF) em 1º no modo letras, Pacifico (script) entre as 3 no
  modo palavra; busca 0,2–0,35 s; guardar os desenhos 58 s, ~52 MB): src-tauri/src/shapes.rs (skrifa 0.50 como
  skrifa_outlines, porque a 0.6 não lê CFF; desenho 16×16 de 1 bit + caixa + avanço de A–Z a–z 0–9, comprimido,
  tabela font_shapes), src/lib/imageLetters.ts (preto e branco com inversão, letras, acentos, palavra inteira),
  folha src/features/finder/FontFinder.tsx (Ctrl+V de imagem, soltar .png/.jpg, Ctrl+K "Achar fonte por imagem…").
  Limite: letras coladas usam a palavra inteira, que acerta menos. Falta: testar a folha no app (tela bloqueada no teste).
- Template de desenho no Studio (plus, feito; testado só por script: ida e volta SVG e PNG, sidecar empacotado):
  botão "Template" no editor do projeto (src/features/studio/TemplateSheet.tsx), sidecar template-make (SVG com grupos
  LetraTemplate/Letras + PNG 2x, 148 caracteres, fonte base clarinha) e template-read (vetor: contorno pela célula;
  imagem: tinta escura vetorizada com potracer). Caractere que a fonte base não tem vira glifo novo (apply_glyph_edits).
  Falta: testar no app com Illustrator e Photoshop de verdade.

Relatórios atuais: docs/validacao/. Relatos antigos: docs/historico/.

## Como testar manualmente (Fases 1 e 2)
1. `npm run tauri dev` — abre o app
2. Biblioteca → "Adicionar pasta" com .ttf/.otf; aguarde a indexação
3. Ative uma fonte (toggle) e confira no Photoshop/Illustrator/InDesign
   (Photoshop e InDesign precisam ser reabertos)
4. Desative e confira se some
5. Fixe (pin), feche o app, reabra — deve voltar ativa

## Segredos
Chave do atualizador (*.key, *.senha) e chave da API do Google ficam na pasta Chaves/, fora do git.
Nunca commitar.
