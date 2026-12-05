> Atualização: a homologação Adobe e o ciclo real de pin foram concluídos. Consulte VALIDACAO_ADOBE.md (nesta pasta). As pendências Adobe descritas abaixo são o registro histórico anterior à homologação. Distribuição em máquina limpa continua pendente.

# Validação da Fase 1 — 28/11/2026

A revisão confirmou e corrigiu falhas no núcleo de ativação, integrou o fluxo mínimo da tela Ativação e corrigiu o sidecar. **A Fase 1 permanece sem homologação no Photoshop, Illustrator e InDesign.** Este relatório substitui, como evidência atual, as afirmações de conclusão em docs/historico/RESUMO_FASE1.md e TEST_SUMMARY.md.

## Correções realizadas

- Ativação usa flags zero em AddFontResourceExW e RemoveFontResourceExW: fonte enumerável e disponível para outros processos da sessão. Não copia fontes para Windows/Fonts nem cria registro persistente no Windows.
- Ativação repetida é idempotente. Faces que compartilham um arquivo compartilham o registro; remover uma delas não descarrega o arquivo ainda utilizado por outra.
- Desativação utiliza o caminho que foi efetivamente registrado, e falhas são retornadas ao chamador. Operações de ativação, pin e restauração são serializadas.
- Restaurar pins preserva pinned=true. Fixar é uma preferência no banco; não significa registro atual. Um arquivo ausente pode continuar fixado sem estar ativo.
- Encerramento normal do Tauri remove os registros desta instância, mantendo os pins para a próxima abertura. O broadcast WM_FONTCHANGE sai da thread de interface. Encerramento forçado/crash não tem limpeza garantida: registros públicos podem permanecer até o fim da sessão Windows. Isso ainda exige uma estratégia adicional caso seja requisito suportar encerramento forçado.
- Sidecar usa processo Tokio assíncrono, janela de console oculta pelo chamador, JSON UTF-8 por stdin/stdout e timeout de 120 segundos com kill_on_drop. O CLI continua aceitando --input com JSON ou --input - para stdin.
- Build usa o mesmo Python selecionado para PyInstaller, modo console que preserva os fluxos, sem apagar recursivamente o destino. O artefato é copiado para src-tauri/binaries/letra-tools-<target>.exe, conforme externalBin.
- Subset personalizado usa os caracteres solicitados; latin inclui U+00FF. Cada formato parte novamente da fonte de entrada, sem herdar flavor de outro resultado.
- Fontes, SVGs e CSS são gravados em temporário e publicados por rename no Windows. Destinos existentes são recusados; originais não são sobrescritos.
- Kit web passou a produzir o formato de resultado esperado pelo gerador CSS. Conversões de contornos TTF↔CFF e operações SVG/Studio ainda não implementadas retornam erro explícito em vez de sucesso fictício.

Referência das flags: [AddFontResourceExW](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/nf-wingdi-addfontresourceexw) e [RemoveFontResourceExW](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/nf-wingdi-removefontresourceexw). A API não fornece informação estendida via GetLastError nessas chamadas.

## Resultados reproduzíveis

| Verificação | Resultado |
|---|---|
| cargo test --manifest-path src-tauri/Cargo.toml -- --nocapture | 5 testes passaram, incluindo importação direta e ponte Rust → executável empacotado |
| python tests/test_sidecar.py | 6 testes passaram contra o script |
| LETRA_SIDECAR apontando para sidecar/dist/letra-tools.exe, seguido do mesmo teste Python | 6 testes passaram contra o executável |
| npm run build | Frontend compilou |
| npx tsc --noEmit | Passou |
| cargo build --manifest-path src-tauri/Cargo.toml | Build debug passou; há warnings preexistentes de stubs e código não utilizado |
| npm test | 6 testes passaram: ativação/pin e dois testes de renderização inicial do Toggle e do shell com a biblioteca |
| npm run lint | Falha preexistente: ESLint 9 sem eslint.config.js/mjs/cjs |

Logs (hoje movidos para a pasta logs/, fora do git): validation-frontend-tests.log, validation-typescript.log, src-tauri/validation-tests.log, src-tauri/validation-build.log, src-tauri/validation-release.log, sidecar/validation-script.log, sidecar/validation-packaged.log, sidecar/build-validation.log e validation-lint.log.

O teste de ativação usa uma fonte sintética própria, LetraProbe9F32C1, e inicia outro processo Windows para executar EnumFontFamiliesExW. Confere ausência inicial, visibilidade durante a ativação, referência compartilhada, ausência após desativação, restauração do pin em duas instâncias sucessivas, limpeza no encerramento e falha de fonte inválida. Também confere rollback se o banco rejeitar a ativação. Não utiliza Arial, Verdana ou fontes previamente instaladas.

Os testes do sidecar verificam WOFF, WOFF2, TTF, conteúdo do cmap após subset, original intacto, recusa de saída existente, entrada JSON inválida, fonte corrompida, caminhos com espaços/acentos, kit CSS e payload superior ao limite da linha de comando Windows. A ponte Rust também foi exercitada com esse payload.

O teste SQLite confirma **SQLite 3.46.0 com FTS5 e tokenize='porter unicode61' funcionando**. A consulta do aplicativo continua usando LIKE, sem equivalência a busca full-text e sem benchmark de 50 mil fontes. A causa da falha histórica não pode ser reconstruída apenas pelo resumo.

Ambiente: Windows x86_64; rustc/cargo 1.100.0; Node 26.13.1; npm 11.20.0; Python 3.15.2; fontTools 4.69.1; PyInstaller 6.22.3. O sidecar final tem 14.607.771 bytes. Compilar localmente ou ter determinado tamanho não prova que um executável é seguro.

O comando `npm run tauri -- build --no-bundle` também passou, gerando `src-tauri/target/release/letra.exe` (23.136.256 bytes) com o frontend atualizado. A tentativa de conferência visual desse executável, usando um perfil separado em `validation-profile`, ficou bloqueada: a ferramenta de controle do Windows não respondeu e consultas posteriores ao ambiente também deixaram de responder. Não há evidência de teste visual concluído nem de encerramento da janela de teste. O encerramento normal e a restauração foram verificados no teste automatizado do gerenciador, sem substituir uma prova visual do ciclo Tauri completo.

## Limites encontrados no código existente

- O indexador lê arquivos mas ainda não grava files/faces no fluxo de process_font_file. A biblioteca não fica pronta apenas ao adicionar uma pasta.
- A tela Ativação agora oferece importação direta de TTF/OTF, lista o estado confirmado pelo backend e chama os comandos reais para ativar, remover e fixar. Os toggles do store também passaram a chamar o backend e só indicam sucesso após a resposta. A restauração dos pins ocorre antes de abrir a janela. Esse fluxo mínimo não depende do indexador incompleto.
- Os comandos de conversão, status e Studio em commands.rs são stubs; a validação do sidecar não significa que a tela Converter esteja funcional.
- Alguns contratos frontend/backend divergem: list_families retorna nomes, enquanto a interface espera grupos e metadados. Isso precisa ser integrado na fase correspondente.
- Estrutura real: activation.rs, db.rs, indexer.rs, glyphs.rs e sidecar.rs são arquivos em src-tauri/src, não as pastas desenhadas no plano mestre.
- CI existente não foi executado nesta revisão. O workflow chama Cargo da raiz sem manifesto, não prepara o sidecar e depende de lint/format/clippy que ainda precisam de correções. Não há evidência de CI verde.
- Não foi gerado nem validado um novo MSI/NSIS. A configuração WiX referencia template a conferir; não presumir que instalar WiX v4 resolva o bundler.
- O novo build não atualiza automaticamente cópias antigas em portable_letra. Elas não devem ser usadas como prova das correções desta revisão.

O fluxo mínimo de escolha e ativação da Fase 1 foi implementado. A indexação de pastas, a integração completa da biblioteca e o conversor pertencem às fases posteriores do plano e não foram declarados prontos.

## Homologação ainda necessária

1. Na tela Ativação, clicar em Escolher fonte e selecionar um TTF/OTF. A importação registra apenas metadados no banco; clicar Ativar é o passo que registra a fonte na sessão Windows.
2. Usar tests/fonts/LetraProbe.ttf (fonte sintética de teste) ou outra fonte com nome exclusivo e confirmar que ela não aparece antes da ativação.
3. Testar separadamente Photoshop, Illustrator e InDesign: ausência inicial; presença durante ativação; comportamento com o app já aberto e após reabrir; ausência após desativação e reabertura. Registrar versões dos programas e resultados, pois caches de cada app podem diferir.
4. Fixar, fechar normalmente o Letra e confirmar remoção do registro; reabrir e confirmar restauração. Repetir uma segunda vez para detectar perda do pin.
5. Testar distribuição em Windows limpo, sem Python ou ferramentas de desenvolvimento, cobrindo runtime WebView2 presente e ausente. WebView2Loader.dll é apenas o carregador, não o runtime. O executável empacotado foi testado aqui, mas esta máquina tem Python instalado.
6. Medir os orçamentos de performance do plano. Não foram medidos nesta revisão.

**Critério de pronto:** não cumprido integralmente. Há evidência automatizada de ativação entre processos Windows e sidecar funcional para as operações testadas; faltam homologação Adobe e máquina limpa. Não avançar de fase com base apenas no build.

## Correção da janela vazia

A captura enviada pelo usuário revelou uma falha que os testes do store e do núcleo não detectavam. O frontend compilado reproduziu `Minified React error #137`, também confirmado por dois novos testes de renderização: `input is a self-closing tag and must neither have children nor use dangerouslySetInnerHTML`.

O Toggle usado pelo botão de tema repassava children (um ícone) ao input. O componente agora extrai children e o renderiza ao lado do controle. Também usa useId e mantém apenas o input como switch acessível, sem duplicar esse papel no contêiner. Os dois testes falhavam antes da correção e passaram depois; o frontend compilado voltou a mostrar a navegação e a biblioteca no navegador de validação. Logs: validation-startup-before.log e validation-frontend-tests.log.

O log da tentativa anterior também registrou reentrada no event loop nativo durante o encerramento. A remoção de fontes foi movida de um block_on no evento Exit para uma tarefa assíncrona iniciada em ExitRequested, com a saída impedida até a conclusão da limpeza. Assim o event loop continua livre para processar mensagens do Windows.

A conferência do executável confirmou a renderização do shell e da biblioteca, mas revelou CSS ausente para classes essenciais como flex-col, h-screen, larguras dos painéis, posicionamento e espaçamentos. Foi acrescentado src/styles/utilities.css com definições locais baseadas nos tokens existentes, sem trocar a stack nem instalar uma biblioteca de UI. O conteúdo das rotas ganhou um contêiner flexível próprio no Layout. O frontend foi conferido visualmente após esse ajuste.

Após recompilar com `npm run tauri -- build --no-bundle`, o executável da pasta `src-tauri/target/release` foi aberto e sua árvore de acessibilidade e captura de janela confirmaram navegação, pesquisa, biblioteca vazia e painéis organizados, sem o crash de renderização. Não confundir esse build com a cópia antiga instalada em `%LOCALAPPDATA%/Letra`, que também existe nesta máquina. A confirmação visual da janela inicial está concluída; a homologação Adobe e a máquina limpa continuam pendentes. A tentativa anterior de perfil separado permanece apenas como registro histórico, não como evidência de isolamento de dados.
