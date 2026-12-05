# Validação — Fase 9 (polimento e lançamento)

Data: 05/12/2026 · Máquina: PC de desenvolvimento (Windows 11 Pro 26300). **A validação oficial
precisa ser repetida no PC da agência** (critério de pronto da fase).

## Metas da seção 4

| Métrica | Meta | Medido | Como | Resultado |
|---|---|---|---|---|
| Indexar 10 000 fontes (1ª vez) | < 30 s | 2,9 s | benchmark | OK |
| Reabrir com 10 000 indexadas (banco + lista) | < 1 s | 47 ms | benchmark | OK |
| Busca enquanto digita | < 50 ms | 0,7 ms (pior de 5) | benchmark | OK |
| Ativar/desativar uma fonte | < 150 ms | 0,5 ms | benchmark | OK |
| Ativar coleção com 200 fontes | < 2 s | 10–12 ms | benchmark | OK |
| Instalador | < 40 MB | 20,9 MB (NSIS, com o sidecar) | `npx tauri build --bundles nsis` | OK |
| Memória em repouso (processo do Letra) | < 80 MB | 41 MB (WebView2 à parte: ~180 MB) | Gerenciador de Tarefas | OK |
| Abrir o app (biblioteca indexada) | < 1 s | não medido | manual | Pendente |
| Rolagem da lista | 60 fps | não medido | manual | Pendente |

### Benchmark automático

```powershell
python tests/perf/gerar_biblioteca.py C:\LetraPerf 10000
$env:LETRA_PERF_DIR = "C:\LetraPerf"
cargo test --release --manifest-path src-tauri/Cargo.toml perf_ -- --ignored --nocapture
```

Ele usa um banco temporário e não mexe no banco do app. As fontes sintéticas são cópias renomeadas das
fontes de teste (OFL).

### Medições manuais (no PC da agência)

1. **Abrir:** com a biblioteca já indexada, feche o Letra pela bandeja e abra de novo. Cronometre até a
   lista aparecer.
2. **Memória:** deixe parado 1 minuto e anote, no Gerenciador de Tarefas (aba Detalhes), letra.exe e os
   processos msedgewebview2 filhos dele.
3. **60 fps:** em `npm run tauri dev`, abra o DevTools → Desempenho → grave enquanto rola a lista de
   10 mil fontes. Não deve haver quadros longos (> 16 ms) seguidos.

## O que mudou na ativação (achado do benchmark)

A primeira medição de "Ativar 200 fontes" foi de **40 s**. O WM_FONTCHANGE era enviado com
SendMessageTimeoutW, que espera cada janela aberta reler a lista de fontes. Além disso, cada clique
gerava um aviso, e os outros programas relendo as fontes deixavam o registro seguinte lento.

- O aviso agora sai com SendNotifyMessageW (entrega a todas as janelas, mas não espera) e é agrupado:
  sai um único aviso 300 ms depois da última mudança. No encerramento, o aviso sai na hora.
- `activate_many` registra os arquivos em paralelo e grava o banco numa única transação.
- Efeito: um programa aberto passa a enxergar a fonte cerca de 0,3 s depois do clique. O Photoshop e o
  InDesign continuam precisando ser reabertos, como antes.

## Memória: decisão (05/12/2026)

O letra.exe usa 41 MB. O WebView2 (o motor do Edge que desenha a interface) soma mais de 180 MB
privados, divididos em 6 processos. Isso é do WebView2 e não muda muito com otimização do app. Decisão: a meta de 80 MB vale para o processo letra.exe. O WebView2 é acompanhado à parte, só para
identificar regressões grandes.

## Também nesta fase

- Ícone e identidade: `assets/letra-icon.svg` → `npx tauri icon` (todos os tamanhos em src-tauri/icons).
- Apresentação na primeira abertura (3 passos). Pode ser revista em Ajustes → "Ver a apresentação de novo".
- Estados vazios padronizados (`EmptyState`) na Biblioteca, nas Coleções, na Ativação, na Saúde e no Studio.
- Acessibilidade:
  - Biblioteca: setas, Home/End e PageUp/PageDown movem a seleção, Shift estende, Enter abre a prévia,
    Espaço ativa, F favorita e Shift+F10 ou a tecla Menu abrem o menu de contexto.
  - Menu de contexto: setas percorrem os itens, Esc fecha e o foco fica preso dentro dele.
  - Link "Pular para o conteúdo"; animações desligadas com "reduzir movimento"; rótulo no botão Voltar
    do Studio.
- Contraste (WCAG AA, 4,5:1) no tema claro:
  - texto secundário #78736d;
  - laranja para texto #a65400 (novo token `--color-accent-text`);
  - texto escuro sobre botões laranja (6,2:1; antes branco, 2,9:1);
  - verde #257533 e âmbar #8f5a00.
  - Os temas claro e escuro forçados agora definem todas as cores (antes herdavam algumas do tema do
    sistema).
- Atualização automática: o app verifica em silêncio 10 s depois de abrir e mostra um aviso com
  "Atualizar e reiniciar". Ajustes tem "Procurar atualizações" e mostra a versão.
- Instalador: o idioma do NSIS foi corrigido para `PortugueseBR`. O `licenseFile` foi removido porque o
  arquivo LICENSE não existe (falta escolher a licença).

## Como publicar uma versão (não feito)

1. Suba a versão em `package.json`, `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`.
2. Defina `TAURI_SIGNING_PRIVATE_KEY` (arquivo .key da pasta Chaves/) e
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (arquivo .senha).
3. Ponha `"createUpdaterArtifacts": true` em `bundle` no tauri.conf.json (fica desligado porque, sem a
   chave, o build falha) e rode `npx tauri build --bundles nsis`. Sai o instalador e o `.sig`.
4. Crie o `latest.json` (version, notes, pub_date, platforms.windows-x86_64 {signature, url}) e envie o
   instalador e o `latest.json` para uma release do `letra-releases`.
