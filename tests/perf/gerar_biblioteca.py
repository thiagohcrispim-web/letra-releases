"""Gera uma biblioteca sintética para o benchmark da Fase 9.

Cria N fontes (padrão 10 000) a partir das fontes OFL de tests/fonts, cada uma com
nome de família único, em subpastas de 500 arquivos. Só escreve na pasta de destino.

Uso: python tests/perf/gerar_biblioteca.py <pasta_destino> [quantidade]
"""
import sys
from pathlib import Path
from fontTools.ttLib import TTFont

PALAVRAS = ["Aurora", "Basalto", "Cobalto", "Duna", "Eco", "Fresta", "Grafite", "Horizonte",
            "Índigo", "Jade", "Kilo", "Lume", "Mirante", "Nácar", "Ocre", "Prisma"]
ESTILOS = ["Regular", "Bold", "Italic", "Light", "Medium", "Black"]


def main() -> None:
    destino = Path(sys.argv[1])
    total = int(sys.argv[2]) if len(sys.argv) > 2 else 10_000
    base = Path(__file__).resolve().parents[1] / "fonts"
    modelos = [TTFont(p) for p in sorted(base.glob("*.ttf"))]
    if not modelos:
        sys.exit("Nenhuma fonte de teste em tests/fonts")
    for i in range(total):
        fonte = modelos[i % len(modelos)]
        familia = f"Letra Perf {PALAVRAS[i % len(PALAVRAS)]} {i // len(ESTILOS):04d}"
        estilo = ESTILOS[i % len(ESTILOS)]
        nome = fonte["name"]
        for rec in list(nome.names):
            if rec.nameID in (1, 16):
                nome.setName(familia, rec.nameID, rec.platformID, rec.platEncID, rec.langID)
            elif rec.nameID in (2, 17):
                nome.setName(estilo, rec.nameID, rec.platformID, rec.platEncID, rec.langID)
            elif rec.nameID in (4, 6):
                valor = f"{familia} {estilo}" if rec.nameID == 4 else f"{familia}-{estilo}".replace(" ", "")
                nome.setName(valor, rec.nameID, rec.platformID, rec.platEncID, rec.langID)
        pasta = destino / f"lote{i // 500:02d}"
        pasta.mkdir(parents=True, exist_ok=True)
        fonte.save(pasta / f"perf{i:05d}.ttf")
        if i % 1000 == 999:
            print(f"{i + 1}/{total}", flush=True)
    print(f"Pronto: {total} fontes em {destino}")


if __name__ == "__main__":
    main()
