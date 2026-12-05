# Homologação Adobe — 28/11/2026

Fonte sintética: LetraProbe9F32C1, selecionada pela tela Ativação do build release do Letra.

| Aplicativo | Versão testada | Fonte ativa reconhecida | Após desativar | Observação |
|---|---|---|---|---|
| Photoshop **Beta** | 28.2.0 | Sim | Ausente após reiniciar | Mantém catálogo em cache; foi necessário reabrir. Photoshop estável não foi testado. |
| Illustrator | 31.0.0 | Sim | Ausente | Reconheceu ativação e remoção sem reiniciar. |
| InDesign | 22.0.0.104 | Sim | Não disponível | Foi necessário reabrir para reconhecer a ativação. |

Consultas pelos motores de scripting dos aplicativos, não por fontes já instaladas. No InDesign foi conferido FontStatus.INSTALLED: isValid sozinho também pode representar uma fonte indisponível. Referência: https://developer.adobe.com/indesign/uxp/dom/api/f/font-status/

Evidências: tests/adobe-antes.json, tests/adobe-ativa.json, tests/adobe-depois.json e snapshots com data/hora. Harness: tests/test_adobe_fonts.ps1. Photoshop usa nome completo; Illustrator usa nome PostScript; InDesign usa família + TAB + estilo.

O fluxo real de importação, ativação, pin, fechamento e reabertura foi executado na interface. Outro processo Windows confirmou ausência da fonte após fechar o Letra e presença após restaurar o pin ao reabrir. Ao terminar, o pin foi retirado e a fonte desativada; os três catálogos confirmaram a ausência, com reinicialização do Photoshop.

Critério da Fase 1 cumprido neste ambiente e nestas versões. Não equivale a homologação de todas as versões Adobe, nem ao teste de distribuição em máquina limpa.
