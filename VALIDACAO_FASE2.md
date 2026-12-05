# Validação — Fase 2: biblioteca e indexação

Data: 29/11/2026.

- A biblioteca persiste pastas, indexa TTF/OTF/TTC/WOFF/WOFF2 em segundo plano e expõe progresso por evento.
- Arquivos são comparados por tamanho e mtime; revarreduras não reprocessam fontes inalteradas. Arquivos removidos passam a `missing`, e erros de leitura passam a `corrupt` sem encerrar a indexação.
- O banco usa FTS5 para busca, mantém o identificador da face ao atualizar e permite o mesmo PostScript name em arquivos distintos.
- Monitoramento recursivo com debounce solicita uma nova varredura após alterações na pasta.
- Fontes WOFF/WOFF2 são normalizadas somente em arquivo temporário pelo sidecar; o original não é alterado.

## Evidências executadas

- `python tests/test_sidecar.py`: 6 testes aprovados.
- `cargo test --manifest-path src-tauri/Cargo.toml`: 5 testes aprovados.
- `npx tsc --noEmit`: aprovado.
- `npm run tauri -- build --no-bundle`: executável release gerado.
- Teste visual do release: a biblioteca exibiu a família `LetraProbe9F32C1`, 1 estilo e rodapé `1 fontes indexadas`, usando a pasta já registrada.

O benchmark de 10 mil arquivos e os testes extensivos de watcher/migração continuam pendentes para uma etapa de endurecimento de desempenho; não foram marcados como validados nesta fase.
