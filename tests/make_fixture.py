"""Fonte sintética própria; não depende de fontes instaladas ou downloads."""
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

FAMILY = "LetraProbe9F32C1"

def create_font(path):
    builder = FontBuilder(1000, isTTF=True)
    order = ['.notdef', 'A', 'B', 'Ccedilla', 'ydieresis']
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap({65: 'A', 66: 'B', 199: 'Ccedilla', 255: 'ydieresis'})
    glyphs = {}
    for name in order:
        pen = TTGlyphPen(None)
        pen.moveTo((50, 0)); pen.lineTo((300, 700)); pen.lineTo((550, 0)); pen.closePath()
        glyphs[name] = pen.glyph()
    builder.setupGlyf(glyphs)
    builder.setupHorizontalMetrics({name: (600, 50) for name in order})
    builder.setupHorizontalHeader(ascent=800, descent=-200)
    builder.setupNameTable(dict(familyName=FAMILY, styleName='Regular',
        uniqueFontIdentifier=FAMILY, fullName=FAMILY, psName=FAMILY+'-Regular'))
    builder.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    builder.setupPost()
    builder.setupMaxp()
    builder.save(str(path))

if __name__ == '__main__':
    create_font(Path(__file__).parent / 'fonts' / 'LetraProbe.ttf')
