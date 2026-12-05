# Fontes de teste

LetraProbe.ttf é uma fonte sintética criada por tests/make_fixture.py para testes de ativação. Família: LetraProbe9F32C1. Contém apenas desenhos geométricos simples para A, B, Ç e ÿ; não é uma fonte para produção e não deriva de fontes instaladas ou de terceiros.

Para regenerar: python tests/make_fixture.py (requer fontTools). O gerador define o nome usado pelo teste Rust de enumeração entre processos.
