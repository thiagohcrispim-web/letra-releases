# Letra — Plano Mestre

> Gerenciador, editor e conversor de fontes para Windows, feito por um designer para designers.
> Um produto CrispyPixel.

---

## 1. Visão

**Letra** é o lugar onde todas as suas fontes vivem. Você abre, encontra a fonte certa em segundos, ativa sem instalar, testa com o seu texto, edita uma letra no Illustrator com Ctrl+C / Ctrl+V e exporta em qualquer formato.

**A frase do produto:** *"Suas fontes, na mão."*

### O que torna o Letra diferente

1. **É leve de verdade.** Abre em menos de 1 segundo, usa pouca memória e aguenta 50 mil fontes sem travar.
2. **Ativa sem instalar.** Nada vai para `C:\Windows\Fonts`, e o sistema continua limpo.
3. **Conversa com o Illustrator.** Copiar um glifo, editar e colar de volta, sem plugin.
4. **Converte tudo.** TTF, OTF, WOFF, WOFF2 e SVG, com kit web pronto.
5. **É bonito e simples.** Feito com olho de diretor de arte: zero poluição e foco na tipografia.

---

## 2. Princípios (as regras que nunca se quebram)

| # | Princípio | Na prática |
|---|---|---|
| 1 | **Rápido primeiro** | Toda ação responde em menos de 100 ms. Trabalho pesado roda em segundo plano, nunca na interface. |
| 2 | **Nunca destruir** | O Letra jamais altera, move ou apaga um arquivo original. Edição e conversão sempre geram arquivos novos. |
| 3 | **O sistema fica limpo** | Ativação só por sessão. Desinstalar o Letra não deixa rastro. |
| 4 | **Teclado e mouse** | Tudo pode ser feito com atalhos, e tudo também é descobrível clicando. |
| 5 | **A fonte é a estrela** | A interface é neutra e discreta; quem aparece é a tipografia. |
| 6 | **Funciona offline** | Só o Google Fonts precisa de internet. |
| 7 | **Falhar com elegância** | Fonte corrompida não derruba o app: ela é marcada, explicada e ignorada. |

---

## 3. Stack técnica

### Decisão principal: Tauri 2 em vez de Electron

Para ficar **leve e rápido**, o Letra usa **Tauri 2**:

| | Electron | **Tauri 2 (escolhido)** |
|---|---|---|
| Tamanho do instalador | ~90–150 MB | **~8–15 MB** (+ sidecar de conversão) |
| Memória em repouso | 150–300 MB | **30–80 MB** |
| Núcleo | Node.js | **Rust** (rápido, seguro, sem garbage collector) |
| Interface | Chromium embutido | WebView2 do próprio Windows |
| API do Windows | via FFI (koffi) | **nativa em Rust** (`windows` crate) |

### Camadas

```
┌─────────────────────────────────────────────────────────┐
│  INTERFACE  ·  React + TypeScript + Vite                │
│  Zustand (estado) · TanStack Virtual (listas)           │
│  paper.js (editor de glifos) · CSS Modules + tokens     │
├─────────────────────────────────────────────────────────┤
│  NÚCLEO  ·  Rust (Tauri 2 commands + eventos)           │
│  skrifa / read-fonts → leitura de fontes                │
│  rusqlite (SQLite + FTS5) → índice e busca              │
│  notify → observar pastas                               │
│  windows crate → AddFontResourceExW / WM_FONTCHANGE     │
│  rayon → indexação paralela                             │
├─────────────────────────────────────────────────────────┤
│  SIDECAR  ·  Python + fontTools (PyInstaller, .exe)     │
│  conversão TTF↔OTF, WOFF, WOFF2, subset, SVG font       │
│  geração de .otf a partir de glifos editados            │
└─────────────────────────────────────────────────────────┘
```

**Por que cada peça:**
- **skrifa / read-fonts** (do Google Fonts, em Rust): lê metadados e contornos de glifos muito rápido.
- **SQLite + FTS5**: busca instantânea por nome, designer ou tag em dezenas de milhares de fontes.
- **TanStack Virtual**: só desenha as linhas visíveis na tela, então a lista com 50 mil fontes rola liso.
- **fontTools**: o padrão da indústria em conversão de fontes. Ele roda isolado; se travar, o app continua de pé.
- **paper.js**: edição vetorial com Bézier no canvas.

---

## 4. Metas de performance (orçamento)

O Letra é testado contra estes números. Se uma fase piora algum deles, ela não está pronta.

| Métrica | Meta |
|---|---|
| Abrir o app (biblioteca já indexada) | **< 1 s** |
| Memória em repouso | **< 80 MB** |
| Indexar 10 000 fontes (primeira vez) | **< 30 s**, sem travar a interface |
| Reabrir com 10 000 fontes indexadas | **< 1 s** (índice em cache) |
| Busca enquanto digita | **< 50 ms** |
| Ativar/desativar uma fonte | **< 150 ms** |
| Ativar coleção com 200 fontes | **< 2 s** |
| Rolagem da lista | **60 fps** constantes |
| Instalador | **< 40 MB** com o sidecar |

### Como chegar lá

- **Indexação incremental:** só relê arquivos cujo tamanho ou data mudou.
- **Prévias preguiçosas:** a fonte só é carregada na WebView quando a linha aparece na tela, e descarregada quando sai (cache LRU de ~200 fontes).
- **Trabalho fora da interface:** indexação, hash e conversão rodam em threads Rust ou no sidecar, e a interface recebe eventos de progresso.
- **Sidecar sob demanda:** o fontTools só inicia quando alguém converte ou exporta, e fecha sozinho depois de 2 minutos parado.
- **Sem dependências gordas:** nada de bibliotecas de componentes pesadas. Componentes próprios e enxutos.

---

## 5. Arquitetura de dados

### Banco (SQLite, em `%APPDATA%\Letra\letra.db`)

```sql
-- Pastas que o usuário adicionou
folders      (id, path, added_at, watch BOOLEAN)

-- Cada arquivo de fonte encontrado
files        (id, folder_id, path, size, mtime, hash, format, status, error)
             -- status: ok | corrupt | duplicate | missing

-- Cada face (um .ttc pode ter várias)
faces        (id, file_id, face_index, family, subfamily, full_name,
              postscript_name, weight, width, italic BOOLEAN,
              classification, is_variable BOOLEAN, glyph_count,
              designer, foundry, version, license, embedding_flags,
              scripts, axes_json, features_json)

-- Busca rápida
faces_fts    (FTS5: family, full_name, designer, foundry, tags)

-- Organização
collections  (id, name, color, icon, sort_order, created_at)
collection_faces (collection_id, face_id)
tags         (id, name)
face_tags    (face_id, tag_id)
favorites    (face_id)

-- Estado de ativação (para reativar ao abrir)
activations  (face_id, activated_at, pinned BOOLEAN)

-- Projetos de edição de glifos
glyph_projects (id, source_face_id, new_family_name, created_at, updated_at)
glyph_edits    (project_id, glyph_id, unicode, path_data, advance_width,
                lsb, edited_at)
```

### Regras

- O **hash** (xxHash, rápido) detecta duplicadas mesmo com nomes diferentes.
- Fonte com erro de leitura vira `status = corrupt`, com a mensagem salva, e nunca derruba a indexação.
- `activations` permite restaurar exatamente as fontes que estavam ativas ao abrir o app.

---

## 6. Funcionalidades por módulo

### 6.1 Biblioteca

- Adicionar pastas (arrastar e soltar ou botão). Indexa com barra de progresso discreta.
- Observa as pastas: fonte nova aparece sozinha, fonte apagada some.
- Lista agrupada por **família**, que expande para mostrar os estilos.
- Cada linha mostra o nome, a prévia no próprio desenho da fonte, a quantidade de estilos, um selo de formato (OTF/TTF/VAR) e o interruptor de ativação.
- **Três modos de visualização:** Lista, Grade (cards com "Aa") e Pôster (prévia grande).
- Seleção múltipla com Shift e Ctrl, e ações em lote.

### 6.2 Busca e filtros

- Barra de busca sempre visível (`Ctrl+F` ou só começar a digitar).
- Busca por nome, designer, foundry e tag, tolerando pequenos erros.
- **Filtros em chips:** Serif · Sans · Script · Display · Mono · Variável · Ativas · Favoritas · Com acentos PT-BR · Peso (slider) · Largura · Itálico.
- Filtro "**Suporta meu texto**": só mostra fontes que têm todos os caracteres do texto de prévia (ótimo para testar "ÇÃÕ" e afins).

### 6.3 Ativação

- Interruptor por face, por família ou por coleção.
- Ativação por sessão via `AddFontResourceExW(FR_PRIVATE = false)` + `WM_FONTCHANGE`.
- **Fixar** (pin): a fonte volta ativa sempre que o Letra abre.
- Opção "Iniciar com o Windows" (minimizado na bandeja) para manter as fontes fixadas disponíveis.
- Indicador "fontes ativas: N" na barra inferior, com o botão **Desativar tudo**.
- Aviso inteligente: se o Photoshop, Illustrator ou InDesign estiverem abertos, mostra uma dica discreta: *"Alguns apps da Adobe só enxergam fontes novas depois de reabrir."*

### 6.4 Prévia e teste

- Texto de prévia global editável, com predefinições: alfabeto, pangramas em PT-BR, números, "Aa", parágrafo, texto do cliente.
- Slider de tamanho (8–300 pt), entrelinha e tracking.
- **Comparar:** fixar até 6 fontes lado a lado com o mesmo texto.
- **Modo Pôster:** o texto em tela cheia numa fonte, para julgar o impacto.
- Fundo claro/escuro e cor do texto customizáveis.
- **Mapa de glifos:** todos os caracteres; clicar copia o caractere.
- **OpenType:** liga/desliga ligaduras, alternates, small caps e números old-style, com efeito ao vivo.
- **Variáveis:** sliders para cada eixo (peso, largura, slant…), com instâncias nomeadas.
- **Ficha da fonte:** designer, versão, licença, formato, caminho do arquivo, idiomas suportados.

### 6.5 Coleções e organização

- Coleções com nome, cor e ícone (por cliente, projeto ou estilo).
- Arrastar fontes para a coleção na barra lateral.
- Ativar ou desativar a coleção inteira com um clique.
- **Coleções inteligentes:** regras salvas ("Sans + Variável + Favoritas").
- Tags livres e favoritos (`F`).
- **Exportar coleção** como pacote (.zip com as fontes + manifesto) para entregar a um colega ou ao cliente, com aviso de licença.

### 6.6 Saúde da biblioteca

- **Duplicadas:** lista agrupada por hash ou nome PostScript, mostrando qual versão é mais nova.
- **Conflitos:** mesmo nome PostScript com arquivos diferentes (a causa clássica de "a fonte mudou sozinha" no InDesign).
- **Corrompidas:** lista com o motivo do erro.
- **Faltando:** fontes de coleções cujo arquivo sumiu.
- O Letra só **mostra** e sugere. Nunca apaga nada sozinho.

### 6.7 Fontes online — Google Fonts, Fontsource e DaFont

**Google Fonts e Fontsource (automático):**
- Navegar pelos catálogos inteiros dentro do Letra, com os mesmos filtros e prévias da biblioteca.
- Ativar direto: baixa para `%APPDATA%\Letra\Baixadas\Google\` (ou `\Fontsource\`) e ativa.
- Usa apenas as APIs oficiais. Todas as fontes têm licença aberta (OFL/Apache), com selo **"Livre comercial"**.
- Atualização dos catálogos em segundo plano, uma vez por semana.

**DaFont (navegador integrado, sem scraping):**
- O DaFont não tem API oficial, e a maioria das fontes de lá é grátis só para uso pessoal. Por isso o Letra **não faz busca nem download automático** nesse site.
- Uma aba **DaFont** abre o site numa webview dentro do app. O usuário procura e clica em Download normalmente.
- O Letra intercepta o .zip baixado pelo usuário, extrai em `%APPDATA%\Letra\Baixadas\DaFont\<nome-da-fonte>\` e indexa na hora.
- Lê o `readme`/arquivo de licença do zip e a categoria de licença indicada na página, e marca a fonte com um selo:
  - 🟢 **Livre comercial** · 🟡 **Uso pessoal** · ⚪ **Verificar licença** (quando não dá para saber)
- Fontes com selo 🟡 ou ⚪ mostram um aviso discreto ao serem ativadas dentro de uma coleção de cliente.
- O selo de licença também vira filtro na biblioteca ("só fontes livres para uso comercial").

**Busca unificada:**
- Digitar na busca com o escopo "Em todo lugar" (`Ctrl+Shift+F`) mostra resultados em abas: **Biblioteca · Google · Fontsource**, mais um botão "Procurar no DaFont" que abre a mesma busca na aba DaFont.
- Fontes que você já tem aparecem marcadas como "Na biblioteca", para não baixar em dobro.

### 6.8 Editor de glifos — "Letra Studio"

**Fluxo Illustrator (prioridade):**
- **Ctrl+C** num glifo: coloca no clipboard código SVG com camada "Guias" bloqueada (baseline, altura-x, altura de maiúscula, ascendente, descendente, largura de avanço) e camada "Glifo". Escala fixa: 1 unidade da fonte = 1 pt.
- **Ctrl+V** no Letra: lê o clipboard (tentando texto com `<svg`, depois `image/svg+xml`, depois arquivo arrastado), inverte o eixo Y, reaplica a escala, alinha pela baseline, ignora as guias e converte strokes e formas em contornos. Mostra uma prévia **antes/depois** e pede confirmação.
- **Exportar fonte em SVG:** pasta com um SVG por glifo (`A_U+0041.svg`), ou um SVG único em grade com todos os glifos.
- **Importar fonte em SVG:** lê a pasta ou a grade, mapeia por nome ou posição e mostra uma tabela dos glifos alterados.

**Editor interno (segunda etapa):**
- Canvas com paper.js: mover pontos e alças, adicionar e remover nós, alternar entre curva e canto.
- Guias métricas, zoom, pan (espaço + arrastar) e grade.
- Editar a largura de avanço e os side bearings arrastando.
- Linha de teste ao vivo embaixo: digite uma palavra e veja o glifo editado no contexto.
- Desfazer e refazer ilimitados.

**Salvar:**
- Tudo fica num **Projeto de Edição** (salvo no banco). Você pode fechar e voltar depois.
- "Gerar fonte" cria um .otf novo com um nome de família diferente ("Fonte X Letra"). O original nunca é tocado.
- Botão **Ativar para testar**: a fonte editada fica ativa na hora para conferir no Photoshop.
- Aviso de licença: se o campo de licença ou os flags de embedding proibirem modificação, o Letra mostra o aviso antes de abrir o editor.
- Nesta versão, fontes variáveis ficam somente leitura no editor.

### 6.9 Conversor

- **Formatos:** TTF · OTF · WOFF · WOFF2 · SVG (pasta de glifos) · SVG Font (legado, opção secundária).
- TTF↔OTF com conversão real de curvas (cu2qu / qu2cu do fontTools).
- **Clique direito → Converter para…**, ou arrastar fontes para a área "Converter".
- **Lote:** uma seleção ou uma coleção inteira, com progresso e relatório.
- **Kit Web:** WOFF2 + WOFF + `fonts.css` com `@font-face` prontos, e opção de subset (Latim básico + acentos PT-BR, ou só os caracteres digitados).
- Relatório final: arquivos gerados, tamanho antes/depois e erros.
- Saída ao lado do original com sufixo, ou numa pasta escolhida. Nunca sobrescreve.

---

## 7. Experiência e design

### Layout

```
┌──────────────────────────────────────────────────────────────────┐
│ ◧ Letra    [ 🔍 Buscar fontes…            ]   Aa ▾  48pt ━━●━  ☾ │
├────────────┬─────────────────────────────────────────────────────┤
│ BIBLIOTECA │  Serif  Sans  Script  Display  Mono  Var  ★  ●Ativas │
│  Todas     │─────────────────────────────────────────────────────│
│  Ativas  12│  ● Inter              A rápida raposa marrom…    18 │
│  Favoritas │  ○ Playfair Display   A rápida raposa marrom…     6 │
│ ONLINE     │
│  Google    │
│  Fontsource│
│  DaFont    │  ● Space Grotesk      A rápida raposa marrom…     5 │
│            │  ○ Fraunces  VAR      A rápida raposa marrom…     1 │
│ COLEÇÕES   │                                                     │
│  ● Sika    │                                                     │
│  ● Schmersal                                                     │
│  ● CrispyPixel                                                   │
│  + Nova    │                                                     │
│            │                                                     │
│ FERRAMENTAS│                                                     │
│  Studio    │                                                     │
│  Converter │                                                     │
│  Saúde     │                                                     │
├────────────┴─────────────────────────────────────────────────────┤
│ 12 ativas · 8.412 fontes · indexado            [Desativar tudo]  │
└──────────────────────────────────────────────────────────────────┘
```

Ao clicar numa família, abre um **painel lateral** à direita com os estilos, os glifos, o OpenType, a ficha e as ações. A lista não sai do lugar.

### Linguagem visual

- **Neutra e editorial:** fundos em cinza bem quente, uma única cor de destaque (laranja "crispy") só em estados ativos.
- **Tipografia da interface:** uma sans discreta (Inter ou Geist), pequena e com bom espaçamento. A atenção fica nas prévias.
- **Tema claro e escuro** seguindo o Windows, com troca manual.
- **Movimento contido:** transições de 120–180 ms, sem animações decorativas.
- **Estados vazios que ensinam:** "Arraste uma pasta de fontes aqui para começar."

### Atalhos

| Ação | Atalho |
|---|---|
| Buscar | `Ctrl+F` ou digitar |
| Buscar em todo lugar (biblioteca + online) | `Ctrl+Shift+F` |
| Ativar/desativar selecionadas | `Espaço` |
| Favoritar | `F` |
| Comparar | `C` |
| Modo pôster | `P` |
| Abrir no Studio | `E` |
| Copiar glifo como SVG | `Ctrl+C` (no mapa de glifos / Studio) |
| Colar SVG no glifo | `Ctrl+V` (no Studio) |
| Converter | `Ctrl+Shift+E` |
| Paleta de comandos | `Ctrl+K` |
| Alternar tema | `Ctrl+Shift+L` |

**Paleta de comandos (`Ctrl+K`):** digite "ativar sika", "converter woff2" ou "duplicadas" e vá direto para a ação.

### Primeira abertura (onboarding em 3 passos)

1. "Onde estão suas fontes?" — sugere pastas comuns e aceita arrastar.
2. Indexação com progresso. Dá para usar o app enquanto acontece.
3. Um tour de 3 cards: ativar, coleção e Ctrl+K. Pode pular.

---

## 8. Segurança e robustez

- **Leitura de fontes em sandbox:** o parser Rust trata qualquer arquivo como não confiável. Erro vira `corrupt`, nunca crash.
- **Sidecar isolado:** se o fontTools travar ou demorar mais de 60 s, é encerrado e o erro é reportado; o app continua.
- **Tauri com permissões mínimas:** a interface só acessa os comandos Rust necessários, sem acesso livre ao disco.
- **Escrita atômica:** arquivos gerados são salvos como `.tmp` e renomeados só no fim, para nunca deixar fonte pela metade.
- **Backup do banco:** cópia automática diária de `letra.db` (mantém as últimas 7).
- **Logs** em `%APPDATA%\Letra\logs`, com um botão "Copiar diagnóstico" para reportar bugs.
- **Atualização automática** via updater do Tauri (assinado).

---

## 9. Estrutura do projeto

```
letra/
├── CLAUDE.md                 ← regras do projeto para o Claude Code
├── src/                      ← interface (React + TS)
│   ├── app/                  ← shell, rotas, layout
│   ├── features/
│   │   ├── library/          ← lista, grade, filtros, busca
│   │   ├── preview/          ← prévia, comparar, pôster, glifos, OpenType
│   │   ├── collections/
│   │   ├── activation/
│   │   ├── health/           ← duplicadas, conflitos, corrompidas
│   │   ├── online/           ← Google Fonts, Fontsource, aba DaFont, busca unificada
│   │   ├── studio/           ← editor de glifos + clipboard SVG
│   │   └── converter/
│   ├── components/           ← botões, chips, slider, toggle (próprios)
│   ├── styles/tokens.css     ← cores, espaços, tipografia
│   └── lib/                  ← chamadas tauri, font loader, LRU
├── src-tauri/                ← núcleo Rust
│   ├── src/
│   │   ├── indexer/          ← varredura, parse, hash, watcher
│   │   ├── db/               ← schema, migrações, queries
│   │   ├── activation/       ← API do Windows
│   │   ├── glyphs/           ← extração de contornos, SVG <-> path
│   │   ├── sidecar/          ← ponte com o fontTools
│   │   └── commands.rs       ← comandos expostos à interface
│   └── tauri.conf.json
├── sidecar/                  ← Python + fontTools
│   ├── letra_tools.py        ← CLI: convert, subset, build_otf, svgfont
│   └── build.ps1             ← gera letra-tools.exe via PyInstaller
└── tests/
    ├── fonts/                ← fontes de teste (OFL), incluindo corrompidas
    └── perf/                 ← biblioteca sintética de 10k fontes
```

---

## 10. Roadmap por fases

Cada fase tem um **critério de pronto**. Só se avança quando ele é cumprido.

### Fase 0 — Fundação
Projeto Tauri 2 + React + TS, tokens de design, CLAUDE.md, CI de build, instalador vazio.
**Pronto quando:** o instalador abre uma janela vazia em menos de 1 s, com tema claro/escuro.

### Fase 1 — Prova de ativação ⚠️ crítica
Escolher um .ttf/.otf, ativar e desativar via Rust, ver o log de erros.
**Pronto quando:** a fonte aparece no Photoshop, Illustrator e InDesign (anotar se precisam reabrir).

### Fase 2 — Indexação
Adicionar pastas, varredura paralela, parse com skrifa, SQLite + FTS5, watcher, incremental, tolerância a fontes corrompidas.
**Pronto quando:** 10 000 fontes indexadas em menos de 30 s, e reabrir leva menos de 1 s.

### Fase 3 — Biblioteca e prévia
Lista virtualizada por família, prévia com texto e tamanho, busca, filtros, painel lateral, três modos de visualização.
**Pronto quando:** rolagem a 60 fps com 10 000 fontes, e a busca responde em menos de 50 ms.

### Fase 4 — Ativação completa e coleções
Ativar família e coleção, fixar, restaurar ao abrir, bandeja, iniciar com o Windows, coleções, tags, favoritos, coleções inteligentes.
**Pronto quando:** reiniciar o PC mantém as fontes fixadas ativas, e uma coleção de 200 fontes ativa em menos de 2 s.

### Fase 5 — Ferramentas de designer
Comparar, pôster, mapa de glifos, OpenType ao vivo, eixos variáveis, ficha da fonte, filtro "suporta meu texto", Ctrl+K.
**Pronto quando:** todos os recursos funcionam com fontes estáticas e variáveis de teste.

### Fase 6 — Saúde e fontes online
6a. Duplicadas, conflitos, corrompidas, faltando.
6b. Google Fonts e Fontsource via API oficial, com ativação direta.
6c. Aba DaFont (webview), interceptação do download, extração, indexação e selo de licença.
6d. Busca unificada e filtro por licença.
**Pronto quando:** a biblioteca de teste com duplicadas e corrompidas plantadas é diagnosticada corretamente; uma fonte baixada pelo DaFont aparece na biblioteca em menos de 3 s com o selo de licença certo; uma fonte do Google ativa com um clique.

### Fase 7 — Letra Studio (editor de glifos)
7a. Teste de clipboard (log de formatos que o Illustrator entrega).
7b. Ctrl+C / Ctrl+V com template de guias, e exportar/importar SVG.
7c. Projeto de edição, gerar .otf novo, ativar para testar, aviso de licença.
7d. Editor interno com paper.js.
**Pronto quando:** editar o "a" de uma fonte OFL no Illustrator, colar de volta, gerar a fonte e vê-la funcionando no Photoshop, sem desalinhar a baseline.

### Fase 8 — Conversor
Sidecar fontTools, todas as conversões, lote, kit web, subset, relatório.
**Pronto quando:** converter uma coleção de 50 fontes para WOFF2 + kit CSS funciona, e as fontes abrem num navegador.

### Fase 9 — Polimento e lançamento
Onboarding, estados vazios, acessibilidade (teclado, contraste), atualização automática, ícone e identidade Letra, testes de performance finais.
**Pronto quando:** todas as metas da seção 4 passam no PC da agência.

---

## 11. Como pedir para o Claude Code

### 11.1 Arquivo `CLAUDE.md` (cole na raiz do projeto antes de tudo)

```markdown
# Letra — regras do projeto

Letra é um gerenciador, editor e conversor de fontes para Windows.
O plano completo está em docs/Letra.md. Leia antes de qualquer fase.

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
```

### 11.2 Prompt de abertura (primeira mensagem no Claude Code)

```
Vamos construir o Letra. O plano completo está em docs/Letra.md e as regras em
CLAUDE.md. Leia os dois inteiros.

Depois, comece pela FASE 0 e pela FASE 1 (prova de ativação), nessa ordem.
Antes de escrever código, me mostre:
1. a estrutura de pastas que você vai criar
2. as dependências (crates e npm) com a versão
3. como vai testar a ativação no Photoshop/Illustrator/InDesign

Espere minha aprovação.
```

### 11.3 Prompt para cada fase seguinte

```
Fase [N] agora, seguindo docs/Letra.md seção 10 e as regras do CLAUDE.md.
Mostre o plano e os arquivos antes de codar. No fim, me diga como testar
e confira o critério de pronto.
```

### 11.4 Prompts de manutenção úteis

- **Performance:** `Rode os testes de performance de tests/perf e compare com a seção 4 do plano. Liste o que está fora da meta e proponha correções antes de mexer.`
- **Bug:** `[descreva o bug]. Antes de corrigir, encontre a causa e me explique. Depois corrija e adicione um teste que pegaria esse bug.`
- **Revisão:** `Revise a fase [N] contra as regras invioláveis do CLAUDE.md e me aponte qualquer violação.`

---

## 12. Testes

- **Unitários em Rust:** parse de fontes, hash, SVG ↔ path (com a inversão do eixo Y), queries.
- **Biblioteca de teste:** fontes OFL estáticas, variáveis, .ttc, mais arquivos corrompidos e duplicados plantados.
- **Performance:** gerador de biblioteca sintética com 10 000 fontes, medindo indexação, busca e memória.
- **Ida e volta de glifo:** exportar um glifo em SVG, reimportar e comparar se os pontos batem com tolerância de 1 unidade.
- **Conversão:** converter TTF→OTF→TTF e WOFF2→TTF, e validar com fontTools que as fontes abrem e têm os mesmos glifos.
- **Teste manual na Adobe:** checklist por fase, rodado no PC da agência.

---

## 13. Riscos e como lidar

| Risco | Impacto | Plano |
|---|---|---|
| Apps da Adobe não enxergam fontes ativadas por sessão sem reabrir | Médio | Testar na Fase 1; mostrar dica quando detectar app aberto |
| Illustrator não entrega SVG puro no clipboard | Médio | Teste da Fase 7a; fallback para arrastar .svg e opção de preferência no Illustrator |
| Fonte do DaFont "uso pessoal" usada em job de cliente | Alto (legal) | Selo de licença sempre visível, filtro por licença e aviso ao ativar em coleção de cliente |
| Mudança no site do DaFont quebrar a interceptação | Baixo | Depende só do evento de download da webview, não do layout do site |
| Licenças proibindo edição ou webfont | Alto (legal) | Ler licença e flags de embedding e avisar sempre; nunca bloquear em silêncio |
| Conversão TTF↔OTF alterar levemente as curvas | Baixo | Usar cu2qu/qu2cu com tolerância padrão; mostrar prévia comparativa |
| Sidecar Python aumentar o instalador | Baixo | Sidecar enxuto (só fontTools + brotli), ~20 MB, carregado só sob demanda |
| WebView2 ausente em Windows antigo | Baixo | Instalador do Tauri inclui o bootstrapper do WebView2 |
| Biblioteca enorme (50k+) | Médio | Virtualização, FTS5, LRU de prévias, testes com biblioteca sintética |

---

## 14. Futuro (depois da v1)

- **Ativação automática por documento:** ler um .indd/.ai/.psd e ativar as fontes usadas.
- **Kerning no Studio:** editar pares de kerning visualmente.
- **Reconhecer fonte por imagem:** arrastar um print e encontrar fontes parecidas na biblioteca.
- **Sync de coleções** via pasta no Google Drive entre o PC de casa e o da agência.
- **Versão macOS:** o Tauri facilita, trocando só o módulo de ativação.
- **Plugin para Illustrator/Photoshop (UXP):** painel do Letra dentro dos apps da Adobe.

---

## 15. Glossário rápido

- **Glifo:** o desenho de um caractere numa fonte.
- **Família / face:** a família é "Inter"; a face é "Inter Bold Italic".
- **Ativar sem instalar:** registrar a fonte só na sessão do Windows, sem copiar para a pasta do sistema.
- **TTF / OTF:** formatos de fonte para desktop; TTF usa curvas quadráticas, OTF (CFF) usa cúbicas.
- **WOFF / WOFF2:** formatos comprimidos para web; o WOFF2 é menor.
- **Subset:** uma fonte cortada com só os caracteres necessários.
- **Avanço / side bearing:** a largura total que a letra ocupa e o espaço em branco de cada lado dela.
- **Sidecar:** um programa auxiliar que o app carrega junto para uma tarefa específica.

---

*Letra · CrispyPixel · plano v1 — novembro de 2026*
