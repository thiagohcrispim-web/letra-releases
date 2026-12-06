#!/usr/bin/env python3
"""
Letra Sidecar — fontTools CLI para conversão, subset e geração de fontes.
Empacotado com PyInstaller como letra-tools.exe
"""

import argparse
import zipfile
import json
import sys
import os
import re
import hashlib
import tempfile
from pathlib import Path
from typing import List, Dict, Any, Optional

# fontTools imports
from fontTools.ttLib import TTFont, newTable
from fontTools.subset import Subsetter, Options
from fontTools.pens.svgPathPen import SVGPathPen

VERSION = "0.1.0"

# O protocolo JSON usa UTF-8 também no executável congelado do Windows.
for stream in (sys.stdin, sys.stdout, sys.stderr):
    if stream is not None and hasattr(stream, "reconfigure"):
        stream.reconfigure(encoding="utf-8")


def save_font_atomic(font, output_path):
    """Publica um arquivo novo, sem sobrescrever fontes ou saídas existentes."""
    output_path = Path(output_path)
    if output_path.exists():
        raise FileExistsError(f"O destino já existe: {output_path}")
    fd, tmp = tempfile.mkstemp(prefix=".letra-", suffix=".tmp", dir=output_path.parent)
    os.close(fd)
    try:
        font.save(tmp)
        # No Windows rename falha se o destino existir, inclusive em uma corrida.
        os.rename(tmp, output_path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def write_text_atomic(path, content):
    path = Path(path)
    if path.exists():
        raise FileExistsError(f"O destino já existe: {path}")
    fd, tmp = tempfile.mkstemp(prefix=".letra-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(content)
        os.rename(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def log(msg: str):
    print(f"[letra-tools] {msg}", file=sys.stderr)

def error(msg: str):
    print(f"[letra-tools ERROR] {msg}", file=sys.stderr)
    sys.exit(1)

# ============================================================
# CONVERSÃO
# ============================================================

def unique_path(path) -> Path:
    """Nunca sobrescreve: se o destino existe, usa nome-1, nome-2…"""
    path = Path(path)
    if not path.exists():
        return path
    stem, suffix = (path.name, "") if path.is_dir() else (path.stem, path.suffix)
    n = 1
    while True:
        candidate = path.with_name(f"{stem}-{n}{suffix}")
        if not candidate.exists():
            return candidate
        n += 1


def progress(done: int, total: int, current: str):
    """Linha de progresso no stderr; o núcleo repassa para a interface."""
    print("PROGRESS " + json.dumps({"done": done, "total": total, "file": current}, ensure_ascii=False), file=sys.stderr, flush=True)


SUBSETS = {
    # Latim básico + Latin-1 (todos os acentos do português) + aspas, travessões e €.
    "latin-pt": list(range(0x20, 0x7F)) + list(range(0xA0, 0x100)) + [0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC],
    "latin": list(range(0x20, 0x7F)) + list(range(0xA0, 0x100)),
    "latin-ext": list(range(0x20, 0x250)) + list(range(0x1E00, 0x1F00)) + list(range(0x2000, 0x2070)) + [0x20AC],
}


def convert_fonts(args):
    """Converte em lote. Entrada: items [{path, index}], formatos, subset, kit web, saída."""
    data = json.loads(args.input)
    items = data.get("items") or [{"path": p, "index": 0} for p in data.get("input_files", [])]
    formats = list(dict.fromkeys(data["formats"]))
    subset = data.get("subset") or None
    custom_chars = data.get("custom_chars") or None
    web_kit = bool(data.get("web_kit"))
    if web_kit:
        formats = list(dict.fromkeys(formats + ["woff2", "woff"]))
    fixed_dir = Path(data["output_dir"]) if data.get("output_dir") else None

    results, errors, kit_dirs = [], [], {}
    total = len(items) * len(formats)
    done = 0
    for item in items:
        src = Path(item["path"])
        index = int(item.get("index") or 0)
        out_dir = fixed_dir or (src.parent / "Letra Convertidas")
        out_dir.mkdir(parents=True, exist_ok=True)
        stem = src.stem + (f"-{index}" if index else "")
        if subset or custom_chars:
            stem += f"-{subset or 'subset'}"
        for fmt in formats:
            progress(done, total, f"{src.name} → {fmt.upper()}")
            try:
                with open_face(src, index) as font:
                    if subset or custom_chars:
                        apply_subset(font, subset, custom_chars)
                    out = convert_one(font, out_dir, stem, fmt)
                size_after = out.stat().st_size if out.is_file() else sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
                results.append({"input": str(src), "output": str(out), "format": fmt, "size_before": src.stat().st_size,
                                "size_after": size_after, "success": True, "error": None})
                if web_kit and fmt in ("woff2", "woff"):
                    kit_dirs.setdefault(str(out_dir), []).append({"output": out, "format": fmt, "source": src, "index": index})
            except Exception as e:
                msg = f"{src.name} → {fmt.upper()}: {e}"
                errors.append(msg)
                results.append({"input": str(src), "output": "", "format": fmt, "size_before": 0, "size_after": 0, "success": False, "error": str(e)})
            done += 1
    progress(done, total, "")

    kits = []
    for out_dir, entries in kit_dirs.items():
        try:
            kits.append(str(generate_web_kit(entries, Path(out_dir))))
        except Exception as e:
            errors.append(f"Kit web: {e}")
    print(json.dumps({"job_id": data.get("id", ""), "results": results, "errors": errors, "kits": kits}))


def convert_one(font: TTFont, out_dir: Path, stem: str, fmt: str) -> Path:
    if fmt in ("woff", "woff2"):
        font.flavor = fmt
        out = unique_path(out_dir / f"{stem}.{fmt}")
        save_font_atomic(font, out)
        return out
    font.flavor = None
    if fmt == "ttf":
        if "glyf" not in font:
            cff_to_truetype(font)
        out = unique_path(out_dir / f"{stem}.ttf")
        save_font_atomic(font, out)
        return out
    if fmt == "otf":
        if "CFF " not in font and "CFF2" not in font:
            truetype_to_cff(font)
        out = unique_path(out_dir / f"{stem}.otf")
        save_font_atomic(font, out)
        return out
    if fmt == "svg":
        out = unique_path(out_dir / f"{stem} SVG")
        out.mkdir(parents=True)
        export_svg_font(font, out)
        return out
    if fmt == "svgfont":
        out = unique_path(out_dir / f"{stem}.svg")
        write_text_atomic(out, svg_font_legacy(font))
        return out
    raise ValueError(f"Formato desconhecido: {fmt}")


def apply_subset(font: TTFont, subset: Optional[str], custom_chars: Optional[str]) -> TTFont:
    options = Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.notdef_outline = True
    options.glyph_names = True
    subsetter = Subsetter(options=options)
    if custom_chars:
        subsetter.populate(text=custom_chars)
    elif subset in SUBSETS:
        subsetter.populate(unicodes=SUBSETS[subset])
    elif subset:
        raise ValueError(f"Subset desconhecido: {subset}")
    else:
        return font
    subsetter.subset(font)
    return font


def cff_to_truetype(font: TTFont, max_err: float = 1.0):
    """OTF (CFF) → TTF: curvas cúbicas viram quadráticas (cu2qu)."""
    from fontTools.pens.cu2quPen import Cu2QuPen
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.ttLib.tables._g_l_y_f import table__g_l_y_f
    from fontTools.ttLib.tables._l_o_c_a import table__l_o_c_a
    from fontTools.ttLib.tables._m_a_x_p import table__m_a_x_p
    if "CFF2" in font:
        raise ValueError("CFF2 (variável) não é suportado na conversão para TTF")
    glyph_set = font.getGlyphSet()
    glyf = table__g_l_y_f()
    glyf.glyphOrder = font.getGlyphOrder()
    glyf.glyphs = {}
    for name in glyf.glyphOrder:
        pen = TTGlyphPen(glyph_set)
        # O TrueType gira os contornos no sentido oposto ao PostScript.
        glyph_set[name].draw(Cu2QuPen(pen, max_err, reverse_direction=True))
        glyf.glyphs[name] = pen.glyph()
    del font["CFF "]
    if "VORG" in font:
        del font["VORG"]
    font["glyf"] = glyf
    font["loca"] = table__l_o_c_a()
    maxp = font["maxp"]
    maxp.tableVersion = 0x00010000
    for attr in ("maxZones", "maxTwilightPoints", "maxStorage", "maxFunctionDefs", "maxInstructionDefs",
                 "maxStackElements", "maxSizeOfInstructions", "maxComponentElements"):
        setattr(maxp, attr, 0)
    maxp.maxZones = 1
    font["head"].glyphDataFormat = 0
    post = font["post"]
    post.formatType = 2.0
    post.extraNames = []
    post.mapping = {}
    post.glyphOrder = glyf.glyphOrder
    font.sfntVersion = "\x00\x01\x00\x00"
    font["glyf"].compile(font)  # valida cedo, antes de salvar


def truetype_to_cff(font: TTFont):
    """TTF → OTF (CFF): curvas quadráticas viram cúbicas."""
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.t2CharStringPen import T2CharStringPen
    from fontTools.pens.qu2cuPen import Qu2CuPen
    if "fvar" in font:
        raise ValueError("Fontes variáveis TrueType não são convertidas para CFF nesta versão")
    glyph_set = font.getGlyphSet()
    hmtx = font["hmtx"].metrics
    char_strings = {}
    for name in font.getGlyphOrder():
        pen = T2CharStringPen(hmtx[name][0], glyph_set)
        try:
            glyph_set[name].draw(Qu2CuPen(pen, max_err=1.0, all_cubic=True, reverse_direction=True))
        except Exception:
            glyph_set[name].draw(pen)  # fallback: o próprio pen converte quadráticas
        char_strings[name] = pen.getCharString()
    names = font["name"]
    ps_name = names.getDebugName(6) or "LetraFont"
    top = {"FullName": names.getDebugName(4) or ps_name, "FamilyName": names.getDebugName(1) or ps_name,
           "Weight": names.getDebugName(2) or "Regular"}
    for tag in ("glyf", "loca", "fpgm", "prep", "cvt ", "gasp", "hdmx", "LTSH", "VDMX"):
        if tag in font:
            del font[tag]
    fb = FontBuilder(font=font)
    fb.isTTF = False
    fb.setupCFF(ps_name, top, char_strings, {})
    font["maxp"].tableVersion = 0x00005000
    font["post"].formatType = 3.0
    font.sfntVersion = "OTTO"


def svg_font_legacy(font: TTFont) -> str:
    """SVG Font (legado, SVG 1.1)."""
    from xml.sax.saxutils import quoteattr
    glyph_set = font.getGlyphSet()
    upm = font["head"].unitsPerEm
    hhea = font["hhea"]
    family = font["name"].getDebugName(1) or "Letra"
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<svg xmlns="http://www.w3.org/2000/svg"><defs>',
           f'<font id={quoteattr(family)} horiz-adv-x="{upm // 2}">',
           f'<font-face font-family={quoteattr(family)} units-per-em="{upm}" ascent="{hhea.ascent}" descent="{hhea.descent}"/>']
    hmtx = font["hmtx"].metrics
    for code, name in sorted(font.getBestCmap().items()):
        if code < 0x20:
            continue
        pen = SVGPathPen(glyph_set)
        glyph_set[name].draw(pen)
        out.append(f'<glyph unicode={quoteattr(chr(code))} glyph-name={quoteattr(name)} horiz-adv-x="{hmtx[name][0]}" d="{pen.getCommands()}"/>')
    out.append("</font></defs></svg>")
    return "\n".join(out)


def export_svg_font(font: TTFont, output_dir: Path):
    """Pasta com um SVG por glifo (A_U+0041.svg), 1 unidade = 1 pt, baseline como no Studio."""
    glyph_set = font.getGlyphSet()
    reverse = {}
    for code, name in sorted(font.getBestCmap().items()):
        reverse.setdefault(name, code)
    m = font_metrics(font)
    asc, desc = m["ascender"], m["descender"]
    for name in font.getGlyphOrder():
        if name == ".notdef":
            continue
        pen = SVGPathPen(glyph_set)
        glyph_set[name].draw(pen)
        adv = max(1, font["hmtx"].metrics[name][0])
        code = reverse.get(name)
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{adv}" height="{asc - desc}" viewBox="0 0 {adv} {asc - desc}">'
               f'<path d="{pen.getCommands()}" transform="matrix(1 0 0 -1 0 {asc})"/></svg>')
        safe = re.sub(r'[\\/:*?"<>|]', "_", name)
        write_text_atomic(unique_path(output_dir / (f"{safe}_U+{code:04X}.svg" if code is not None else f"{safe}.svg")), svg)


def font_style(path: Path, index: int):
    """(família, peso, estilo) para o @font-face."""
    with open_face(path, index) as f:
        names = f["name"]
        family = names.getDebugName(16) or names.getDebugName(1) or path.stem
        os2 = f["OS/2"] if "OS/2" in f else None
        weight = getattr(os2, "usWeightClass", 400) or 400
        italic = bool(os2 and os2.fsSelection & 1) or bool(f["head"].macStyle & 2)
    return family, weight, "italic" if italic else "normal"


def generate_web_kit(entries: List[Dict], output_dir: Path) -> Path:
    """fonts.css com @font-face por estilo (WOFF2 + WOFF) e uma página de teste."""
    from html import escape
    by_face: Dict[str, Dict[str, Any]] = {}
    for e in entries:
        key = f'{e["source"]}#{e["index"]}'
        face = by_face.setdefault(key, {"source": e["source"], "index": e["index"], "files": {}})
        face["files"][e["format"]] = Path(e["output"]).name
    css = ["/* Kit web gerado pelo Letra */", ""]
    families = {}
    for face in by_face.values():
        family, weight, style = font_style(face["source"], face["index"])
        families.setdefault(family, []).append((weight, style))
        src = []
        if "woff2" in face["files"]:
            src.append(f'url("{face["files"]["woff2"]}") format("woff2")')
        if "woff" in face["files"]:
            src.append(f'url("{face["files"]["woff"]}") format("woff")')
        css += ["@font-face {", f'  font-family: "{family}";', f"  src: {', '.join(src)};",
                f"  font-weight: {weight};", f"  font-style: {style};", "  font-display: swap;", "}", ""]
    css_path = unique_path(output_dir / "fonts.css")
    write_text_atomic(css_path, "\n".join(css))
    rows = []
    for family, styles in sorted(families.items()):
        for weight, style in sorted(set(styles)):
            rows.append(f'<p style="font-family:&quot;{escape(family)}&quot;;font-weight:{weight};font-style:{style}">'
                        f'<small>{escape(family)} {weight} {style}</small><br>Ação, coração e pão — Zebra Quixote 0123456789</p>')
    html = ('<!doctype html><meta charset="utf-8"><title>Kit web — Letra</title>'
            f'<link rel="stylesheet" href="{css_path.name}">'
            '<style>body{font:16px system-ui;margin:2rem}p{font-size:32px;margin:0 0 1.2rem}small{font:12px system-ui;color:#888}</style>'
            + "".join(rows))
    write_text_atomic(unique_path(output_dir / "index.html"), html)
    return css_path


# ============================================================
# BUILD FONT (Studio)
# ============================================================

def open_face(path, index=0) -> TTFont:
    """Abre a face `index` (coleções .ttc têm várias)."""
    path = str(path)
    if path.lower().endswith((".ttc", ".otc")):
        return TTFont(path, fontNumber=int(index or 0))
    return TTFont(path)


def font_metrics(font: TTFont) -> Dict[str, Any]:
    os2 = font["OS/2"] if "OS/2" in font else None
    hhea = font["hhea"]
    upm = font["head"].unitsPerEm
    license_text = ""
    if "name" in font:
        rec = font["name"].getDebugName(13)
        license_text = rec or ""
    return {
        "unitsPerEm": upm,
        "ascender": getattr(os2, "sTypoAscender", None) or hhea.ascent,
        "descender": getattr(os2, "sTypoDescender", None) or hhea.descent,
        "xHeight": getattr(os2, "sxHeight", 0) or round(upm * 0.5),
        "capHeight": getattr(os2, "sCapHeight", 0) or round(upm * 0.7),
        "fsType": getattr(os2, "fsType", 0) if os2 else 0,
        "isVariable": "fvar" in font,
        "isCff": "CFF " in font or "CFF2" in font,
        "license": license_text,
    }


def dump_glyphs(args):
    """Contornos de todos os glifos em unidades da fonte (y para cima), para o Studio."""
    data = json.loads(args.input)
    with open_face(data["source_font"], data.get("index", 0)) as font:
        glyph_set = font.getGlyphSet()
        reverse = {}
        for code, name in sorted(font.getBestCmap().items()):
            reverse.setdefault(name, code)
        hmtx = font["hmtx"].metrics
        glyphs = []
        # Filtro opcional (MCP): só os glifos pedidos por caractere ou por nome.
        wanted = None
        if data.get("unicodes") or data.get("names"):
            cmap = font.getBestCmap()
            wanted = {cmap[c] for c in data.get("unicodes") or [] if c in cmap} | set(data.get("names") or [])
        for name in font.getGlyphOrder():
            if wanted is not None and name not in wanted:
                continue
            pen = SVGPathPen(glyph_set)
            try:
                glyph_set[name].draw(pen)
                path = pen.getCommands()
            except Exception:
                path = ""
            advance, lsb = hmtx.get(name, (0, 0))
            glyphs.append({"name": name, "unicode": reverse.get(name), "advance": advance, "lsb": lsb, "path": path})
        out = font_metrics(font)
        out["glyphs"] = glyphs
    print(json.dumps(out))


def apply_glyph_edits(font, edits):
    """Troca o desenho de glifos (SVG path em unidades da fonte, y para cima). Devolve quantos mudaram."""
    if not edits:
        return 0
    if "fvar" in font:
        raise ValueError("Fontes variáveis não podem ter glifos editados nesta versão")
    is_cff = "CFF " in font
    if not is_cff and "glyf" not in font:
        raise ValueError("Formato de contorno não suportado (só TrueType e CFF)")
    order = set(font.getGlyphOrder())
    cmap = font.getBestCmap()
    done = 0
    for edit in edits:
        gid = edit.get("glyph_id") or ""
        name = gid if gid in order else cmap.get(int(edit.get("unicode") or -1))
        if not name and int(edit.get("unicode") or 0) > 0 and gid and not ("fvar" in font):
            # Caractere que a fonte base não tem (template): cria o glifo.
            if "CFF " in font and getattr(font["CFF "].cff.topDictIndex[0], "FDArray", None):
                continue
            _add_glyph(font, gid, int(edit["unicode"]))
            order.add(gid)
            name = gid
        if not name:
            continue
        advance = int(round(edit["advance_width"]))
        if is_cff:
            set_cff_outline(font, name, edit["path_data"], advance)
            lsb = cff_xmin(font, name)
        else:
            lsb = set_glyf_outline(font, name, edit["path_data"])
        font["hmtx"].metrics[name] = (advance, lsb)
        done += 1
    if "hhea" in font:
        font["hhea"].advanceWidthMax = max(a for a, _ in font["hmtx"].metrics.values())
    return done


def build_font(args):
    """Gera uma fonte NOVA com os glifos editados. O arquivo original nunca é tocado."""
    data = json.loads(args.input)
    source = Path(data["source_font_path"])
    font = open_face(source, data.get("index", 0))
    if "fvar" in font:
        raise ValueError("Fontes variáveis ficam somente leitura no Studio nesta versão")
    is_cff = "CFF " in font
    apply_glyph_edits(font, data["glyph_edits"])
    # Kerning do Studio: valor final do par; o kerning existente continua.
    apply_kerning(font, data.get("kerning") or [])

    update_font_names(font, data["new_family_name"])
    if "hhea" in font:
        font["hhea"].advanceWidthMax = max(a for a, _ in font["hmtx"].metrics.values())

    ext = ".otf" if is_cff else ".ttf"
    # Gerar de novo não sobrescreve: a versão anterior pode estar ativa (arquivo travado pelo Windows).
    output_path = unique_path(Path(data["output_path"]).with_suffix(ext))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    save_font_atomic(font, output_path)
    print(json.dumps({"output_path": str(output_path)}))


def set_glyf_outline(font: TTFont, name: str, path_data: str) -> int:
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.pens.cu2quPen import Cu2QuPen
    from fontTools.svgLib.path import parse_path
    pen = TTGlyphPen(font.getGlyphSet())
    # Curvas cúbicas (Illustrator) viram quadráticas para o TrueType.
    parse_path(path_data, Cu2QuPen(pen, max_err=1.0))
    glyph = pen.glyph()
    glyph.recalcBounds(font["glyf"])
    font["glyf"][name] = glyph
    return int(getattr(glyph, "xMin", 0) or 0)


def set_cff_outline(font: TTFont, name: str, path_data: str, advance: int):
    from fontTools.pens.t2CharStringPen import T2CharStringPen
    from fontTools.svgLib.path import parse_path
    cff = font["CFF "].cff
    top = cff.topDictIndex[0]
    pen = T2CharStringPen(advance, font.getGlyphSet())
    parse_path(path_data, pen)
    if getattr(top, "FDArray", None):  # CFF com CID: cada glifo aponta para um FD
        _, fd = top.CharStrings.getItemAndSelector(name)
        private = top.FDArray[fd or 0].Private
    else:
        private = top.Private
    cs = pen.getCharString(private=private, globalSubrs=cff.GlobalSubrs)
    top.CharStrings[name] = cs


def cff_xmin(font: TTFont, name: str) -> int:
    from fontTools.pens.boundsPen import BoundsPen
    pen = BoundsPen(font.getGlyphSet())
    font.getGlyphSet()[name].draw(pen)
    return int(pen.bounds[0]) if pen.bounds else 0


def update_font_names(font: TTFont, new_family: str):
    """Nova família ("Fonte X Letra"): nome, nome completo, PostScript e ID único mudam."""
    name_table = font["name"]
    sub = name_table.getDebugName(17) or name_table.getDebugName(2) or "Regular"
    full = f"{new_family} {sub}".strip()
    ps = re.sub(r"[^A-Za-z0-9-]", "", f"{new_family}-{sub}".replace(" ", ""))[:63] or "LetraFont-Regular"
    values = {1: new_family, 4: full, 6: ps, 16: new_family, 3: f"Letra:{ps}", 21: new_family}
    for record in name_table.names:
        if record.nameID in values:
            record.string = values[record.nameID]
    if "CFF " in font:
        cff = font["CFF "].cff
        cff.fontNames = [ps]
        top = cff.topDictIndex[0]
        for attr, val in (("FamilyName", new_family), ("FullName", full)):
            if hasattr(top, attr):
                setattr(top, attr, val)


# ============================================================
# SVG FONT IMPORT/EXPORT
# ============================================================

def export_svg(args):
    """Exporta fonte como SVGs."""
    input_data = json.loads(args.input)
    source_font = Path(input_data["source_font"])
    output_dir = Path(input_data["output_dir"])
    output_dir.mkdir(parents=True, exist_ok=True)
    with TTFont(source_font) as font:
        export_svg_font(font, output_dir)
    print(json.dumps({"output_dir": str(output_dir)}))

def import_svg(args):
    """Importa SVGs como edições de glifos."""
    input_data = json.loads(args.input)
    source_font = Path(input_data["source_font"])
    input_dir = Path(input_data["input_dir"])
    edits = []
    with TTFont(source_font) as font:
        cmap = font.getBestCmap()
        reverse_cmap = {name: code for code, name in cmap.items()}
        for svg in input_dir.glob("*.svg"):
            glyph_name = svg.stem
            if glyph_name not in font.getGlyphOrder():
                continue
            match = re.search(r'<path[^>]*\sd="([^"]*)"', svg.read_text(encoding="utf-8", errors="replace"))
            if not match:
                continue
            advance, lsb = font["hmtx"].metrics.get(glyph_name, (0, 0))
            edits.append({"glyph_id": glyph_name, "unicode": reverse_cmap.get(glyph_name, 0), "path_data": match.group(1), "advance_width": advance, "lsb": lsb})
    print(json.dumps(edits))

def import_dafont(args):
    data = json.loads(args.input)
    source, output = Path(data["zip_path"]), Path(data["output_dir"])
    output.mkdir(parents=True, exist_ok=True)
    imported, ignored, failed, license_text = [], [], [], None
    with zipfile.ZipFile(source) as archive:
        for member in archive.infolist():
            base = Path(member.filename).name.lower()
            if base in ("license", "license.txt", "readme", "readme.txt", "copying") and member.file_size <= 256 * 1024:
                license_text = archive.read(member).decode("utf-8", errors="replace")[:4096]
        for member in archive.infolist():
            name = Path(member.filename).name
            if Path(name).suffix.lower() not in (".ttf", ".otf", ".ttc", ".woff", ".woff2") or not name:
                continue
            if member.file_size > 128 * 1024 * 1024:
                ignored.append({"file": member.filename, "reason": "Arquivo excede 128 MB"})
                continue
            try:
                data_bytes = archive.read(member)
                digest = hashlib.sha256(data_bytes).hexdigest()
                destination = output / name
                if destination.exists():
                    if hashlib.sha256(destination.read_bytes()).hexdigest() == digest:
                        ignored.append({"file": member.filename, "reason": "Conteúdo já importado"})
                        continue
                    stem, suffix, index = destination.stem, destination.suffix, 2
                    while destination.exists():
                        destination = output / f"{stem}-{index}{suffix}"
                        index += 1
                temp = destination.with_suffix(destination.suffix + ".tmp")
                temp.write_bytes(data_bytes)
                temp.replace(destination)
                imported.append(str(destination))
            except Exception as exc:
                failed.append({"file": member.filename, "reason": str(exc)})
    print(json.dumps({"imported": imported, "ignored": ignored, "failed": failed, "license": license_text}))

# ============================================================
# WEB KIT
# ============================================================

def web_kit(args):
    """Kit web = conversão com web_kit ligado (WOFF2 + WOFF + fonts.css + index.html)."""
    data = json.loads(args.input)
    data.setdefault("items", [{"path": p, "index": 0} for p in data.pop("fonts", [])])
    data["formats"] = ["woff2", "woff"]
    data["web_kit"] = True
    args.input = json.dumps(data)
    convert_fonts(args)

# ============================================================
# MAIN
# ============================================================

def normalize_font(args):
    data = json.loads(args.input)
    with TTFont(data["input"]) as font:
        total = sum(getattr(record, "origLength", getattr(record, "length", 0)) for record in font.reader.tables.values())
        if total > 128 * 1024 * 1024:
            raise ValueError("Fonte descomprimida excede 128 MB")
        font.flavor = None
        save_font_atomic(font, data["output"])
    print(json.dumps({"output": data["output"]}))


# ============================================================
# FONT INFO (ler e salvar CÓPIA com nomes e métricas novos)
# ============================================================

# Campo da interface -> nameID da tabela name.
NAME_IDS = {
    "copyright": 0, "family": 1, "style": 2, "uniqueId": 3, "fullName": 4, "version": 5, "postscript": 6,
    "trademark": 7, "manufacturer": 8, "designer": 9, "description": 10, "manufacturerUrl": 11,
    "designerUrl": 12, "license": 13, "licenseUrl": 14,
}


def _name(font, name_id):
    rec = font["name"].getName(name_id, 3, 1, 0x409) or font["name"].getName(name_id, 1, 0, 0)
    if rec is None:
        rec = next((r for r in font["name"].names if r.nameID == name_id), None)
    try:
        return rec.toUnicode().strip() if rec else ""
    except Exception:
        return ""


def read_font_info_data(font):
    os2 = font["OS/2"] if "OS/2" in font else None
    hhea, post, head = font["hhea"], font["post"], font["head"]
    names = {k: _name(font, i) for k, i in NAME_IDS.items()}
    # Nomes tipográficos (16/17) valem mais que 1/2 quando existem.
    names["family"] = _name(font, 16) or names["family"]
    names["style"] = _name(font, 17) or names["style"]
    return {
        "names": names,
        "panose": [getattr(os2.panose, f) for f in ("bFamilyType", "bSerifStyle", "bWeight", "bProportion", "bContrast",
                   "bStrokeVariation", "bArmStyle", "bLetterForm", "bMidline", "bXHeight")] if os2 else [0] * 10,
        "metrics": {
            "upm": head.unitsPerEm,
            "ascent": os2.sTypoAscender if os2 else hhea.ascent,
            "descent": os2.sTypoDescender if os2 else hhea.descent,
            "capHeight": getattr(os2, "sCapHeight", 0) if os2 else 0,
            "xHeight": getattr(os2, "sxHeight", 0) if os2 else 0,
            "lineGap": os2.sTypoLineGap if os2 else hhea.lineGap,
            "weight": os2.usWeightClass if os2 else 400,
            "width": os2.usWidthClass if os2 else 5,
            "italicAngle": float(post.italicAngle),
            "underlinePosition": post.underlinePosition,
            "underlineThickness": post.underlineThickness,
            "strikeoutPosition": os2.yStrikeoutPosition if os2 else 0,
            "strikeoutSize": os2.yStrikeoutSize if os2 else 0,
        },
        "embedding": os2.fsType if os2 else None,
        "isCff": "CFF " in font or "CFF2" in font,
        "isVariable": "fvar" in font,
    }


def font_info_read(args):
    data = json.loads(args.input)
    font = open_face(data["source_font"], data.get("index", 0))
    print(json.dumps(read_font_info_data(font), ensure_ascii=False))


def _set_name(font, name_id, value):
    table = font["name"]
    value = (value or "").strip()
    if not value:
        table.removeNames(nameID=name_id)
        return
    platforms = {(r.platformID, r.platEncID, r.langID) for r in table.names if r.nameID == name_id} or {(3, 1, 0x409)}
    for plat in platforms:
        if plat[0] == 1:
            try:
                value.encode("mac_roman")
            except UnicodeEncodeError:
                continue
        table.setName(value, name_id, *plat)
    if not any(r.nameID == name_id and r.platformID == 3 for r in table.names):
        table.setName(value, name_id, 3, 1, 0x409)


def apply_font_info(font, changes):
    """Aplica só os campos mudados. Unidades por em mudam escalando a fonte inteira."""
    metrics = dict(changes.get("metrics") or {})
    if "upm" in metrics:
        new_upm = int(metrics.pop("upm"))
        if not 16 <= new_upm <= 16384:
            raise ValueError("Unidades por em devem ficar entre 16 e 16384")
        if new_upm != font["head"].unitsPerEm:
            from fontTools.ttLib.scaleUpem import scale_upem
            scale_upem(font, new_upm)

    names = changes.get("names") or {}
    for key, value in names.items():
        if key not in NAME_IDS:
            continue
        nid = NAME_IDS[key]
        if key == "postscript":
            value = re.sub(r"[^A-Za-z0-9-]", "", value or "")[:63]
        if key in ("family", "style"):
            typo = 16 if key == "family" else 17
            if _name(font, typo):
                _set_name(font, typo, value)
            if key == "style" and _name(font, typo):
                continue  # 2 fica "Regular/Bold/Italic" quando há nome tipográfico
        _set_name(font, nid, value)

    os2 = font["OS/2"] if "OS/2" in font else None
    hhea, post = font["hhea"], font["post"]
    m = {k: v for k, v in metrics.items() if v is not None}
    if "ascent" in m:
        hhea.ascent = int(m["ascent"])
        if os2:
            os2.sTypoAscender = int(m["ascent"]); os2.usWinAscent = max(0, int(m["ascent"]))
    if "descent" in m:
        d = -abs(int(m["descent"]))
        hhea.descent = d
        if os2:
            os2.sTypoDescender = d; os2.usWinDescent = abs(d)
    if "lineGap" in m:
        hhea.lineGap = max(0, int(m["lineGap"]))
        if os2:
            os2.sTypoLineGap = max(0, int(m["lineGap"]))
    if "italicAngle" in m:
        post.italicAngle = float(m["italicAngle"])
    if "underlinePosition" in m: post.underlinePosition = int(m["underlinePosition"])
    if "underlineThickness" in m: post.underlineThickness = max(0, int(m["underlineThickness"]))
    if os2:
        if "capHeight" in m:
            if os2.version < 2: os2.version = 2; os2.sxHeight = getattr(os2, "sxHeight", 0); os2.usDefaultChar = 0; os2.usBreakChar = 32; os2.usMaxContext = 0
            os2.sCapHeight = int(m["capHeight"])
        if "xHeight" in m:
            if os2.version < 2: os2.version = 2; os2.sCapHeight = getattr(os2, "sCapHeight", 0); os2.usDefaultChar = 0; os2.usBreakChar = 32; os2.usMaxContext = 0
            os2.sxHeight = int(m["xHeight"])
        if "weight" in m: os2.usWeightClass = min(1000, max(1, int(m["weight"])))
        if "width" in m: os2.usWidthClass = min(9, max(1, int(m["width"])))
        if "strikeoutPosition" in m: os2.yStrikeoutPosition = int(m["strikeoutPosition"])
        if "strikeoutSize" in m: os2.yStrikeoutSize = max(0, int(m["strikeoutSize"]))
        if changes.get("panose"):
            vals = [int(v) for v in changes["panose"]][:10]
            for f, v in zip(("bFamilyType", "bSerifStyle", "bWeight", "bProportion", "bContrast",
                             "bStrokeVariation", "bArmStyle", "bLetterForm", "bMidline", "bXHeight"), vals):
                setattr(os2.panose, f, max(0, min(255, v)))
        if changes.get("embedding") is not None:
            os2.fsType = int(changes["embedding"]) & 0x030E
    return font


def font_info_save(args):
    """Salva uma CÓPIA nova com a Font Info mudada. O original nunca é tocado."""
    data = json.loads(args.input)
    source = Path(data["source_font"])
    font = open_face(source, data.get("index", 0))
    # Desenho, espaçamento, glifos novos e kerning antes das métricas: tudo vem nas unidades originais
    # e escala junto se o UPM mudar.
    apply_glyph_edits(font, data.get("glyph_edits") or [])
    apply_composites(font, data.get("composites") or [])
    apply_spacing(font, data.get("spacing") or [])
    apply_kerning(font, data.get("kerning") or [])
    apply_font_info(font, data.get("changes") or {})
    fmt = (data.get("format") or "original").lower()
    if fmt in ("woff", "woff2"):
        font.flavor = fmt
        ext = fmt
    else:
        font.flavor = None
        ext = "otf" if ("CFF " in font or "CFF2" in font) else "ttf"
    out_dir = Path(data["output_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    base = re.sub(r'[<>:"/\\|?*]+', "_", f"{_name(font, 16) or _name(font, 1)}-{_name(font, 17) or _name(font, 2)}").strip(" .") or "Fonte"
    target = unique_path(out_dir / f"{base}.{ext}")
    if target.resolve() == source.resolve():
        raise ValueError("O destino não pode ser o arquivo original")
    save_font_atomic(font, target)
    print(json.dumps({"output": str(target)}, ensure_ascii=False))


# ============================================================
# ESPAÇAMENTO, KERNING E GLIFOS COMPOSTOS (MCP fase M3)
# ============================================================

def _glyph_name(font, ref):
    """Aceita caractere ("A"), código ("U+0041") ou nome de glifo ("A.alt")."""
    if ref is None:
        return None
    ref = str(ref)
    order = set(font.getGlyphOrder())
    if ref in order:
        return ref
    cmap = font.getBestCmap() or {}
    if ref.upper().startswith("U+"):
        return cmap.get(int(ref[2:], 16))
    if len(ref) == 1:
        return cmap.get(ord(ref))
    return None


def _bounds(font, name):
    from fontTools.pens.boundsPen import BoundsPen
    gs = font.getGlyphSet()
    pen = BoundsPen(gs)
    gs[name].draw(pen)
    return pen.bounds  # (xMin, yMin, xMax, yMax) ou None


def _pair_value(subtable, left, right):
    """Valor de kerning (XAdvance do 1º glifo) num subtable PairPos, ou None."""
    if subtable.Format == 1:
        cov = subtable.Coverage.glyphs
        if left not in cov:
            return None
        ps = subtable.PairSet[cov.index(left)]
        for rec in ps.PairValueRecord:
            if rec.SecondGlyph == right:
                return getattr(rec.Value1, "XAdvance", 0) or 0
        return None
    if subtable.Format == 2:
        if left not in subtable.Coverage.glyphs:
            return None
        c1 = subtable.ClassDef1.classDefs.get(left, 0) if subtable.ClassDef1 else 0
        c2 = subtable.ClassDef2.classDefs.get(right, 0) if subtable.ClassDef2 else 0
        v = subtable.Class1Record[c1].Class2Record[c2].Value1
        x = getattr(v, "XAdvance", 0) or 0 if v is not None else 0
        return x if x else None
    return None


def _kern_subtables(font):
    """Subtables PairPos usados pelo recurso kern (seguindo extensões)."""
    if "GPOS" not in font or not getattr(font["GPOS"].table, "LookupList", None):
        return []
    gpos = font["GPOS"].table
    idx = set()
    for fr in gpos.FeatureList.FeatureRecord if gpos.FeatureList else []:
        if fr.FeatureTag == "kern":
            idx.update(fr.Feature.LookupListIndex)
    out = []
    for i in sorted(idx):
        lk = gpos.LookupList.Lookup[i]
        for st in lk.SubTable:
            if lk.LookupType == 9:
                st = st.ExtSubTable
            if getattr(st, "LookupType", 2) == 2 or st.__class__.__name__ == "PairPos":
                out.append(st)
    return out


def kern_value(font, left, right):
    total, found = 0, False
    for st in _kern_subtables(font):
        v = _pair_value(st, left, right)
        if v is not None:
            total += v; found = True
    if not found and "kern" in font:
        for t in font["kern"].kernTables:
            if hasattr(t, "kernTable") and (left, right) in t.kernTable:
                return t.kernTable[(left, right)]
    return total


def list_kerning(font, limit=2000, only=None):
    """Pares de kerning (só pares explícitos e classes expandidas até o limite)."""
    pairs = {}
    for st in _kern_subtables(font):
        if st.Format == 1:
            for left, ps in zip(st.Coverage.glyphs, st.PairSet):
                for rec in ps.PairValueRecord:
                    x = getattr(rec.Value1, "XAdvance", 0) or 0
                    if x:
                        pairs[(left, rec.SecondGlyph)] = pairs.get((left, rec.SecondGlyph), 0) + x
        elif st.Format == 2:
            c1d = st.ClassDef1.classDefs if st.ClassDef1 else {}
            c2d = st.ClassDef2.classDefs if st.ClassDef2 else {}
            by2 = {}
            for g in font.getGlyphOrder():
                by2.setdefault(c2d.get(g, 0), []).append(g)
            for left in st.Coverage.glyphs:
                row = st.Class1Record[c1d.get(left, 0)]
                for c2, rec in enumerate(row.Class2Record):
                    x = getattr(rec.Value1, "XAdvance", 0) or 0 if rec.Value1 is not None else 0
                    if not x or c2 == 0:
                        continue
                    for right in by2.get(c2, []):
                        pairs[(left, right)] = pairs.get((left, right), 0) + x
                        if len(pairs) > limit * 4:
                            break
    if not pairs and "kern" in font:
        for t in font["kern"].kernTables:
            for k, v in getattr(t, "kernTable", {}).items():
                pairs[k] = v
    items = [(l, r, v) for (l, r), v in pairs.items() if not only or l in only or r in only]
    items.sort(key=lambda x: abs(x[2]), reverse=True)
    return items[:limit]


def font_spacing(args):
    """Espaçamento lateral e kerning de uma fonte (leitura)."""
    data = json.loads(args.input)
    font = open_face(data["source_font"], data.get("index", 0))
    cmap = font.getBestCmap() or {}
    rev = {}
    for c, n in cmap.items():
        rev.setdefault(n, c)
    chars = data.get("characters") or ""
    names = [n for n in (_glyph_name(font, ch) for ch in chars) if n]
    only = set(names) or None
    hmtx = font["hmtx"].metrics
    side = []
    for n in (names or [cmap[c] for c in sorted(cmap) if 0x20 < c < 0x7F]):
        b = _bounds(font, n)
        adv = hmtx[n][0]
        side.append({"glyph": n, "char": chr(rev[n]) if n in rev else None, "advance": adv,
                     "lsb": int(b[0]) if b else 0, "rsb": int(adv - b[2]) if b else adv})
    label = lambda n: chr(rev[n]) if n in rev else n
    kern = [{"left": label(l), "right": label(r), "value": v} for l, r, v in list_kerning(font, int(data.get("limit", 300)), only)]
    print(json.dumps({"unitsPerEm": font["head"].unitsPerEm, "sidebearings": side, "kerning": kern,
                      "has_gpos_kern": bool(_kern_subtables(font)), "has_kern_table": "kern" in font}, ensure_ascii=False))


def _sort_features(gpos):
    """FeatureRecords em ordem alfabética (exigido pela especificação), remapeando os índices das LangSys."""
    recs = gpos.FeatureList.FeatureRecord
    order = sorted(range(len(recs)), key=lambda i: recs[i].FeatureTag)
    remap = {old: new for new, old in enumerate(order)}
    gpos.FeatureList.FeatureRecord = [recs[i] for i in order]
    for sr in gpos.ScriptList.ScriptRecord:
        langs = [sr.Script.DefaultLangSys] + [l.LangSys for l in sr.Script.LangSysRecord]
        for ls in langs:
            if ls is not None:
                ls.FeatureIndex = sorted(remap[i] for i in ls.FeatureIndex)


def apply_kerning(font, pairs):
    """Define o kerning final de cada par. Soma a diferença numa lookup nova; o kerning existente continua."""
    if not pairs:
        return 0
    from fontTools.otlLib.builder import buildPairPosGlyphsSubtable, buildValue, buildLookup
    deltas = {}
    for p in pairs:
        l, r = _glyph_name(font, p.get("left")), _glyph_name(font, p.get("right"))
        if not l or not r:
            raise ValueError(f"Par inválido: {p.get('left')!r} {p.get('right')!r} (glifo não existe)")
        d = int(round(p["value"])) - kern_value(font, l, r)
        if d:
            deltas[(l, r)] = (buildValue({"XAdvance": d}), None)
    if not deltas:
        return 0
    if "kern" in font:  # tabela antiga: alguns programas só leem esta
        for t in font["kern"].kernTables:
            if hasattr(t, "kernTable"):
                for p in pairs:
                    l, r = _glyph_name(font, p["left"]), _glyph_name(font, p["right"])
                    t.kernTable[(l, r)] = int(round(p["value"]))
    glyph_map = font.getReverseGlyphMap()
    st = buildPairPosGlyphsSubtable(deltas, glyph_map)
    lookup = buildLookup([st])
    if "GPOS" not in font:
        from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
        addOpenTypeFeaturesFromString(font, "languagesystem DFLT dflt;\nlanguagesystem latn dflt;\n", tables=["GPOS"])
        if "GPOS" not in font:
            from fontTools.ttLib.tables import otTables as ot
            t = newTable("GPOS"); t.table = ot.GPOS(); t.table.Version = 0x00010000
            font["GPOS"] = t
    gpos = font["GPOS"].table
    from fontTools.ttLib.tables import otTables as ot
    if getattr(gpos, "LookupList", None) is None:
        gpos.LookupList = ot.LookupList(); gpos.LookupList.Lookup = []
    if getattr(gpos, "FeatureList", None) is None:
        gpos.FeatureList = ot.FeatureList(); gpos.FeatureList.FeatureRecord = []
    if getattr(gpos, "ScriptList", None) is None or not gpos.ScriptList.ScriptRecord:
        gpos.ScriptList = ot.ScriptList(); gpos.ScriptList.ScriptRecord = []
        for tag in ("DFLT", "latn"):
            sr = ot.ScriptRecord(); sr.ScriptTag = tag; sr.Script = ot.Script()
            ls = ot.LangSys(); ls.ReqFeatureIndex = 0xFFFF; ls.FeatureIndex = []; ls.LookupOrder = None
            sr.Script.DefaultLangSys = ls; sr.Script.LangSysRecord = []
            gpos.ScriptList.ScriptRecord.append(sr)
    gpos.LookupList.Lookup.append(lookup)
    new_index = len(gpos.LookupList.Lookup) - 1
    kern_recs = [fr for fr in gpos.FeatureList.FeatureRecord if fr.FeatureTag == "kern"]
    if kern_recs:
        for fr in kern_recs:
            fr.Feature.LookupListIndex.append(new_index)
    else:
        fr = ot.FeatureRecord(); fr.FeatureTag = "kern"; fr.Feature = ot.Feature()
        fr.Feature.FeatureParams = None; fr.Feature.LookupListIndex = [new_index]
        gpos.FeatureList.FeatureRecord.append(fr)
        fi = len(gpos.FeatureList.FeatureRecord) - 1
        for sr in gpos.ScriptList.ScriptRecord:
            for ls in [sr.Script.DefaultLangSys] + [l.LangSys for l in sr.Script.LangSysRecord]:
                if ls is not None:
                    ls.FeatureIndex.append(fi)
        _sort_features(gpos)
    return len(deltas)


def _glyph_svg(font, name, dx=0, dy=0):
    from fontTools.pens.svgPathPen import SVGPathPen
    from fontTools.pens.transformPen import TransformPen
    gs = font.getGlyphSet()
    pen = SVGPathPen(gs)
    gs[name].draw(TransformPen(pen, (1, 0, 0, 1, dx, dy)))
    return pen.getCommands()


def _set_outline(font, name, path, advance):
    if "CFF " in font:
        set_cff_outline(font, name, path, advance)
        lsb = cff_xmin(font, name)
    else:
        lsb = set_glyf_outline(font, name, path)
    font["hmtx"].metrics[name] = (int(advance), lsb)


def apply_spacing(font, items):
    """Muda margens laterais: lsb move o desenho; rsb muda a largura. Nada mais no glifo muda."""
    if not items:
        return 0
    if "fvar" in font:
        raise ValueError("Fontes variáveis não podem ter o espaçamento editado nesta versão")
    done = 0
    for it in items:
        name = _glyph_name(font, it.get("glyph"))
        if not name:
            raise ValueError(f"Glifo não existe: {it.get('glyph')!r}")
        b = _bounds(font, name)
        adv = font["hmtx"].metrics[name][0]
        if not b:  # espaço: só a largura
            if it.get("advance") is not None:
                font["hmtx"].metrics[name] = (int(it["advance"]), 0); done += 1
            continue
        lsb = int(b[0]) if it.get("lsb") is None else int(it["lsb"])
        rsb = int(adv - b[2]) if it.get("rsb") is None else int(it["rsb"])
        dx = lsb - int(b[0])
        width = int(round(b[2] - b[0]))
        new_adv = lsb + width + rsb
        if new_adv <= 0:
            raise ValueError(f"Largura ficaria negativa em {name}")
        _set_outline(font, name, _glyph_svg(font, name, dx, 0), new_adv)
        done += 1
    return done


# Acentos: caractere combinante -> versões "soltas" que costumam existir nas fontes.
MARK_ALIASES = {
    0x0301: [0x00B4, 0x02CA], 0x0300: [0x0060, 0x02CB], 0x0302: [0x02C6, 0x005E], 0x0303: [0x02DC, 0x007E],
    0x0308: [0x00A8], 0x0327: [0x00B8], 0x030A: [0x02DA], 0x030C: [0x02C7], 0x0304: [0x00AF, 0x02C9],
}


def _add_glyph(font, name, unicode_value):
    """Cria um glifo vazio e liga ao caractere (TrueType e CFF)."""
    order = list(font.getGlyphOrder())
    if name in order:
        raise ValueError(f"O glifo {name} já existe")
    if "CFF " in font:
        from fontTools.misc.psCharStrings import T2CharString
        cff = font["CFF "].cff
        top = cff.topDictIndex[0]
        cs = top.CharStrings
        if hasattr(top, "FDArray") and top.FDArray:
            raise ValueError("Fontes CFF com CID não aceitam glifos novos nesta versão")
        empty = T2CharString(program=[0, "endchar"], private=top.Private, globalSubrs=cff.GlobalSubrs)
        if cs.charStringsAreIndexed:
            cs.charStringsIndex.append(empty)
            cs.charStrings[name] = len(cs.charStringsIndex) - 1
        else:
            cs.charStrings[name] = empty
        top.charset.append(name)
    else:
        from fontTools.ttLib.tables._g_l_y_f import Glyph
        font["glyf"].glyphs[name] = Glyph()
    order.append(name)
    font.setGlyphOrder(order)
    if "glyf" in font:
        font["glyf"].glyphOrder = order
    font["hmtx"].metrics[name] = (0, 0)
    if "vmtx" in font:
        font["vmtx"].metrics[name] = (font["head"].unitsPerEm, 0)
    for t in font["cmap"].tables:
        if t.isUnicode() and (unicode_value <= 0xFFFF or t.format in (12, 13)):
            t.cmap[unicode_value] = name
    if "post" in font and font["post"].formatType == 2.0:
        font["post"].extraNames = getattr(font["post"], "extraNames", [])


def apply_composites(font, items):
    """Monta glifos que faltam: base + acento, centralizado (ou com dx/dy dados). Usa desenho decomposto."""
    if not items:
        return []
    if "fvar" in font:
        raise ValueError("Fontes variáveis não aceitam glifos novos nesta versão")
    from fontTools.agl import UV2AGL
    cmap = font.getBestCmap() or {}
    os2 = font["OS/2"] if "OS/2" in font else None
    xh = getattr(os2, "sxHeight", 0) or 0
    caph = getattr(os2, "sCapHeight", 0) or 0
    made = []
    for it in items:
        target = it["character"]
        cp = ord(target) if len(target) == 1 else int(str(target)[2:], 16)
        if cp in cmap:
            raise ValueError(f"A fonte já tem {chr(cp)}")
        if it.get("path"):  # desenho próprio
            name = UV2AGL.get(cp, f"uni{cp:04X}")
            _add_glyph(font, name, cp)
            _set_outline(font, name, it["path"], int(it.get("advance", 500)))
            made.append(name); continue
        base = _glyph_name(font, it.get("base"))
        if not base:
            raise ValueError(f"Base não existe na fonte: {it.get('base')!r}")
        mark = _glyph_name(font, it.get("mark"))
        if not mark and it.get("mark") and len(it["mark"]) == 1:
            for alt in MARK_ALIASES.get(ord(it["mark"]), []):
                if alt in cmap:
                    mark = cmap[alt]; break
        if not mark:
            raise ValueError(f"Acento não existe na fonte: {it.get('mark')!r}")
        bb, mb = _bounds(font, base), _bounds(font, mark)
        if not bb or not mb:
            raise ValueError("Base ou acento sem desenho")
        dx = it.get("dx")
        if dx is None:
            dx = (bb[0] + bb[2]) / 2 - (mb[0] + mb[2]) / 2
        dy = it.get("dy")
        if dy is None:
            below = mb[3] <= 0  # cedilha e afins ficam embaixo
            upper = chr(cp).isupper()
            dy = (caph - xh) if (upper and not below and caph and xh) else 0
        name = UV2AGL.get(cp, f"uni{cp:04X}")
        path = _glyph_svg(font, base) + " " + _glyph_svg(font, mark, dx, dy)
        _add_glyph(font, name, cp)
        _set_outline(font, name, path, font["hmtx"].metrics[base][0])
        made.append(name)
    return made



# ============================================================
# TEMPLATE DE DESENHO (Studio → Criar a partir de template)
# ============================================================
# A página é uma grade fixa: a posição de cada desenho diz qual caractere ele é.
# O template fica no grupo "LetraTemplate" (não editar); o usuário desenha no grupo "Letras".

TEMPLATE_CHARS = (
    [chr(c) for c in range(0x21, 0x7F)]
    + list("ÀÁÂÃÇÉÊÍÑÒÓÔÕØÚàáâãçéêíñòóôõøú")
    + list("←↑→↓↔↕↨√■□▪▫▬▲►▼◄◊○◌●◘◙◦")
)
TPL_COLS, TPL_CELL_W, TPL_CELL_H, TPL_LABEL, TPL_PAD = 12, 150, 190, 26, 8
TPL_MARGIN, TPL_HEADER = 60, 120
TPL_LINE, TPL_GUIDE, TPL_GHOST = "#8ECFF5", "#5FB8EE", "#E6F3FC"  # azul que não "conta" como tinta


def _tpl_size(n):
    rows = (n + TPL_COLS - 1) // TPL_COLS
    return TPL_MARGIN * 2 + TPL_COLS * TPL_CELL_W, TPL_HEADER + rows * TPL_CELL_H + TPL_MARGIN


def _tpl_cell(i):
    return TPL_MARGIN + (i % TPL_COLS) * TPL_CELL_W, TPL_HEADER + (i // TPL_COLS) * TPL_CELL_H


def _tpl_scale(m):
    """Unidades da fonte por unidade do template, e a linha de base dentro da célula."""
    asc, desc = m["ascender"], m["descender"]
    s = (asc - desc) / (TPL_CELL_H - TPL_LABEL - 2 * TPL_PAD)
    return s, TPL_LABEL + TPL_PAD + asc / s


def _xml(t):
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def template_make(args):
    """Gera o template em SVG (Illustrator) e PNG (Photoshop) com o fantasma da fonte base."""
    data = json.loads(args.input)
    chars = data.get("chars") or TEMPLATE_CHARS
    out_dir = Path(data["output_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)
    name = re.sub(r'[<>:"/\\|?*]', "", data.get("name") or "Letra") or "Letra"
    font = open_face(data["source_font"], data.get("index", 0))
    m = font_metrics(font)
    s, base = _tpl_scale(m)
    cmap, gs, hmtx = font.getBestCmap(), font.getGlyphSet(), font["hmtx"].metrics
    W, H = _tpl_size(len(chars))
    ghosts = []
    for i, ch in enumerate(chars):
        gname = cmap.get(ord(ch))
        path, ox = "", 0.0
        if gname:
            pen = SVGPathPen(gs)
            try:
                gs[gname].draw(pen)
                path = pen.getCommands()
            except Exception:
                path = ""
            ox = (TPL_CELL_W - hmtx.get(gname, (0, 0))[0] / s) / 2
        ghosts.append((path, ox))
    font.close()
    guides = [("versal", m["capHeight"]), ("x", m["xHeight"]), ("base", 0), ("desc", m["descender"])]
    # --- SVG ---
    o = [f'<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">']
    o.append('<g id="LetraTemplate">')
    o.append(f'<rect x="0" y="0" width="{W}" height="{H}" fill="#FFFFFF"/>')
    o.append(f'<text x="{TPL_MARGIN}" y="58" font-family="Arial" font-size="26" fill="{TPL_GUIDE}">Letra — template · {_xml(name)}</text>')
    o.append(f'<text x="{TPL_MARGIN}" y="88" font-family="Arial" font-size="14" fill="{TPL_GUIDE}">Desenhe na camada Letras, dentro de cada quadro. No Illustrator, expanda os traços (Objeto › Expandir) e salve como SVG. No Photoshop, exporte um PNG do mesmo tamanho.</text>')
    for i, ch in enumerate(chars):
        x, y = _tpl_cell(i)
        o.append(f'<rect x="{x}" y="{y}" width="{TPL_CELL_W}" height="{TPL_CELL_H}" fill="none" stroke="{TPL_LINE}" stroke-width="1"/>')
        o.append(f'<text x="{x + 6}" y="{y + 18}" font-family="Arial" font-size="14" fill="{TPL_GUIDE}">{_xml(ch)}</text>')
        path, ox = ghosts[i]
        if path:
            o.append(f'<path d="{path}" fill="{TPL_GHOST}" transform="matrix({1/s:.6f} 0 0 {-1/s:.6f} {x + ox:.2f} {y + base:.2f})"/>')
        for label, v in guides:
            gy = y + base - v / s
            dash = '' if label == "base" else ' stroke-dasharray="3 3"'
            o.append(f'<line x1="{x}" y1="{gy:.2f}" x2="{x + TPL_CELL_W}" y2="{gy:.2f}" stroke="{TPL_LINE}" stroke-width="{1.2 if label == "base" else 0.6}"{dash}/>')
    o.append('</g>\n<g id="Letras"></g>\n</svg>\n')
    svg_path = unique_path(out_dir / f"{name} - Template.svg")
    write_text_atomic(svg_path, "\n".join(o))
    # --- PNG (2x) ---
    png_path = unique_path(out_dir / f"{name} - Template.png")
    _template_png(png_path, chars, ghosts, guides, s, base, name, W, H)
    print(json.dumps({"svg": str(svg_path), "png": str(png_path), "count": len(chars)}))


def _tpl_font(size, ch="A"):
    from PIL import ImageFont
    for f in (["seguisym.ttf", "segoeui.ttf"] if ord(ch) > 0x2000 else ["arial.ttf", "segoeui.ttf"]):
        try:
            return ImageFont.truetype(f, size)
        except Exception:
            continue
    return ImageFont.load_default()


def _template_png(path, chars, ghosts, guides, s, base, name, W, H):
    from PIL import Image, ImageDraw, ImageChops
    from fontTools.pens.recordingPen import RecordingPen
    from fontTools.svgLib.path import parse_path
    from fontTools.pens.basePen import BasePen
    k = 2
    img = Image.new("RGB", (W * k, H * k), "white")
    d = ImageDraw.Draw(img)
    d.text((TPL_MARGIN * k, 34 * k), f"Letra — template · {name}", fill=TPL_GUIDE, font=_tpl_font(26 * k))
    d.text((TPL_MARGIN * k, 74 * k), "Desenhe numa camada acima, dentro de cada quadro, e exporte um PNG do mesmo tamanho.", fill=TPL_GUIDE, font=_tpl_font(14 * k))

    class Flat(BasePen):  # achata curvas em polígonos
        def __init__(self):
            super().__init__(None); self.polys, self.cur = [], []
        def _moveTo(self, p): self.cur = [p]
        def _lineTo(self, p): self.cur.append(p)
        def _curveToOne(self, a, b, c):
            p0 = self.cur[-1]
            for t in (i / 8 for i in range(1, 9)):
                mt = 1 - t
                self.cur.append((mt**3*p0[0] + 3*mt*mt*t*a[0] + 3*mt*t*t*b[0] + t**3*c[0], mt**3*p0[1] + 3*mt*mt*t*a[1] + 3*mt*t*t*b[1] + t**3*c[1]))
        def _qCurveToOne(self, a, b):
            p0 = self.cur[-1]
            for t in (i / 6 for i in range(1, 7)):
                mt = 1 - t
                self.cur.append((mt*mt*p0[0] + 2*mt*t*a[0] + t*t*b[0], mt*mt*p0[1] + 2*mt*t*a[1] + t*t*b[1]))
        def _closePath(self):
            if len(self.cur) > 2: self.polys.append(self.cur)
            self.cur = []
        _endPath = _closePath

    for i, ch in enumerate(chars):
        x, y = _tpl_cell(i)
        ghost, ox = ghosts[i]
        if ghost:
            pen = Flat()
            try:
                parse_path(ghost, pen)
            except Exception:
                pen.polys = []
            size = (TPL_CELL_W * k, TPL_CELL_H * k)
            mask = Image.new("1", size, 0)
            for poly in pen.polys:  # par-ímpar: furos ficam vazados
                one = Image.new("1", size, 0)
                ImageDraw.Draw(one).polygon([((ox + px / s) * k, (base - py / s) * k) for px, py in poly], fill=1)
                mask = ImageChops.logical_xor(mask, one)
            img.paste(TPL_GHOST, (x * k, y * k), mask=mask)
        d.rectangle([x * k, y * k, (x + TPL_CELL_W) * k, (y + TPL_CELL_H) * k], outline=TPL_LINE, width=2)
        d.text(((x + 6) * k, (y + 3) * k), ch, fill=TPL_GUIDE, font=_tpl_font(14 * k, ch))
        for label, v in guides:
            gy = (y + base - v / s) * k
            if label == "base":
                d.line([x * k, gy, (x + TPL_CELL_W) * k, gy], fill=TPL_LINE, width=2)
            else:
                for dx in range(0, TPL_CELL_W * k, 12):
                    d.line([x * k + dx, gy, x * k + dx + 6, gy], fill=TPL_LINE, width=1)
    tmp = Path(str(path) + ".tmp")
    img.save(tmp, "PNG")
    os.replace(tmp, path)


def _contours(rec):
    """Separa um RecordingPen em contornos fechados."""
    out, cur = [], []
    for op, pts in rec.value:
        if op == "moveTo":
            cur = [(op, pts)]
        elif op in ("closePath", "endPath"):
            if cur and op == "closePath" and len(cur) > 2:
                out.append(cur + [(op, pts)])
            cur = []
        elif cur:
            cur.append((op, pts))
    return out


def _cell_of(pts, n):
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    w, h = max(xs) - min(xs), max(ys) - min(ys)
    if w >= TPL_CELL_W * 0.97 and h >= TPL_CELL_H * 0.9:
        return None  # moldura da célula ou fundo
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    col, row = int((cx - TPL_MARGIN) // TPL_CELL_W), int((cy - TPL_HEADER) // TPL_CELL_H)
    if col < 0 or col >= TPL_COLS or row < 0:
        return None
    i = row * TPL_COLS + col
    return i if i < n else None


def _finish_glyph(contours, i, s, base, upm):
    """Leva os contornos da célula i para unidades da fonte e ajusta os espaços laterais."""
    from fontTools.pens.recordingPen import RecordingPen
    from fontTools.pens.transformPen import TransformPen
    from fontTools.pens.boundsPen import BoundsPen
    x, y = _tpl_cell(i)
    rec = RecordingPen()
    tp = TransformPen(rec, (s, 0, 0, -s, -x * s, (y + base) * s))
    for c in contours:
        for op, pts in c:
            getattr(tp, op)(*pts)
    bp = BoundsPen(None)
    rec.replay(bp)
    if not bp.bounds:
        return None
    x0, _, x1, _ = bp.bounds
    sb = round(upm * 0.05)
    pen = SVGPathPen(None)
    rec.replay(TransformPen(pen, (1, 0, 0, 1, sb - x0, 0)))
    return {"path": pen.getCommands(), "advance": int(round(x1 - x0 + 2 * sb))}


def _read_vector(file, n):
    import xml.etree.ElementTree as ET
    from fontTools.svgLib.path import SVGPath
    from fontTools.pens.recordingPen import RecordingPen
    tree = ET.parse(file)
    root = tree.getroot()
    # Tira o template (o Illustrator pode exportar o id como LetraTemplate_1_ etc.).
    def strip(node):
        for child in list(node):
            if (child.get("id") or "").startswith("LetraTemplate") or child.tag.split("}")[-1] in ("text", "metadata"):
                node.remove(child)
            else:
                strip(child)
    strip(root)
    W, _ = _tpl_size(n)
    vb = (root.get("viewBox") or "").replace(",", " ").split()
    k = W / float(vb[2]) if len(vb) == 4 and float(vb[2]) > 0 else 1.0
    ox, oy = (float(vb[0]), float(vb[1])) if len(vb) == 4 else (0.0, 0.0)
    rec = RecordingPen()
    from fontTools.pens.transformPen import TransformPen
    SVGPath.fromstring(ET.tostring(root)).draw(TransformPen(rec, (k, 0, 0, k, -ox * k, -oy * k)))
    cells = {}
    for c in _contours(rec):
        pts = [p for _, ps in c for p in ps]
        i = _cell_of(pts, n)
        if i is not None:
            cells.setdefault(i, []).append(c)
    return cells


def _read_image(file, n):
    import numpy as np
    from PIL import Image
    import potrace
    W, H = _tpl_size(n)
    img = Image.open(file)
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGBA", img.size, "white")
        img = Image.alpha_composite(bg, img)
    a = np.asarray(img.convert("L"), dtype=np.float32)
    k = img.width / W  # pixels por unidade do template
    ink = a < 110      # o azul do template e o fantasma ficam acima disso
    cells = {}
    for i in range(n):
        progress(i + 1, n, "")
        x, y = _tpl_cell(i)
        x0, y0 = int((x + 3) * k), int((y + TPL_LABEL) * k)
        x1, y1 = int((x + TPL_CELL_W - 3) * k), int((y + TPL_CELL_H - 3) * k)
        crop = ink[y0:y1, x0:x1]
        if crop.sum() < 12:
            continue
        step = max(1, int(round(crop.shape[0] / 220)))  # limita o tamanho para o potrace
        small = crop[::step, ::step] if step > 1 else crop
        contours = []
        for curve in potrace.Bitmap(~small).trace(turdsize=4, alphamax=1.0):
            def tp(p):
                return (x0 / k + p.x * step / k, y0 / k + p.y * step / k)
            c = [("moveTo", (tp(curve.start_point),))]
            for seg in curve.segments:
                if seg.is_corner:
                    c.append(("lineTo", (tp(seg.c),)))
                    c.append(("lineTo", (tp(seg.end_point),)))
                else:
                    c.append(("curveTo", (tp(seg.c1), tp(seg.c2), tp(seg.end_point))))
            c.append(("closePath", ()))
            contours.append(c)
        if contours:
            cells[i] = contours
    return cells


def template_read(args):
    """Lê o template preenchido (SVG ou imagem) e devolve um desenho por caractere, em unidades da fonte."""
    data = json.loads(args.input)
    chars = data.get("chars") or TEMPLATE_CHARS
    file = Path(data["file"])
    with open_face(data["source_font"], data.get("index", 0)) as font:
        m = font_metrics(font)
        cmap = font.getBestCmap()
    s, base = _tpl_scale(m)
    kind = "vector" if file.suffix.lower() == ".svg" else "image"
    cells = _read_vector(file, len(chars)) if kind == "vector" else _read_image(file, len(chars))
    glyphs = []
    for i, ch in enumerate(chars):
        g = _finish_glyph(cells[i], i, s, base, m["unitsPerEm"]) if i in cells else None
        name = cmap.get(ord(ch)) or f"uni{ord(ch):04X}"
        glyphs.append({"char": ch, "unicode": ord(ch), "glyph_id": name, **(g or {"path": "", "advance": 0}), "status": "ok" if g else "empty"})
    print(json.dumps({"kind": kind, "glyphs": glyphs}))


def main():
    parser = argparse.ArgumentParser(prog="letra-tools", description="Letra Sidecar - fontTools CLI")
    parser.add_argument("--version", action="version", version=f"%(prog)s {VERSION}")
    
    subparsers = parser.add_subparsers(dest="command", required=True)
    
    p_normalize = subparsers.add_parser("normalize", help="Descomprimir WOFF/WOFF2 para leitura")
    p_normalize.add_argument("--input", required=True)
    p_normalize.set_defaults(func=normalize_font)

    # convert
    p_convert = subparsers.add_parser("convert", help="Converter fontes")
    p_convert.add_argument("--input", required=True, help="JSON com parâmetros")
    p_convert.set_defaults(func=convert_fonts)
    
    # build-font
    p_build = subparsers.add_parser("build-font", help="Gerar fonte editada")
    p_build.add_argument("--input", required=True, help="JSON com parâmetros")
    p_build.set_defaults(func=build_font)
    
    # glyphs (Studio)
    p_glyphs = subparsers.add_parser("glyphs", help="Contornos para o Studio")
    p_glyphs.add_argument("--input", required=True)
    p_glyphs.set_defaults(func=dump_glyphs)

    # export-svg
    p_export = subparsers.add_parser("export-svg", help="Exportar SVGs")
    p_export.add_argument("--input", required=True)
    p_export.set_defaults(func=export_svg)
    
    # import-svg
    p_import = subparsers.add_parser("import-svg", help="Importar SVGs")
    p_import.add_argument("--input", required=True)
    p_import.set_defaults(func=import_svg)

    p_dafont = subparsers.add_parser("import-dafont", help="Importar ZIP do DaFont")
    p_dafont.add_argument("--input", required=True)
    p_dafont.set_defaults(func=import_dafont)
    
    p_fi_read = subparsers.add_parser("font-info", help="Ler a Font Info")
    p_fi_read.add_argument("--input", required=True)
    p_fi_read.set_defaults(func=font_info_read)

    p_sp = subparsers.add_parser("font-spacing", help="Ler espaçamento e kerning")
    p_sp.add_argument("--input", required=True)
    p_sp.set_defaults(func=font_spacing)

    p_fi_save = subparsers.add_parser("font-info-save", help="Salvar cópia com Font Info nova")
    p_fi_save.add_argument("--input", required=True)
    p_fi_save.set_defaults(func=font_info_save)

    p_tm = subparsers.add_parser("template-make", help="Gerar template de desenho")
    p_tm.add_argument("--input", required=True)
    p_tm.set_defaults(func=template_make)

    p_tr = subparsers.add_parser("template-read", help="Ler template preenchido")
    p_tr.add_argument("--input", required=True)
    p_tr.set_defaults(func=template_read)

    # web-kit
    p_web = subparsers.add_parser("web-kit", help="Gerar kit web")
    p_web.add_argument("--input", required=True)
    p_web.set_defaults(func=web_kit)
    
    args = parser.parse_args()
    try:
        if args.input == "-":
            args.input = sys.stdin.read()
        args.func(args)
    except Exception as exc:
        error(str(exc))

if __name__ == "__main__":
    main()
