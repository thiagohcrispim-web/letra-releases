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
    # Glifos antes das métricas: os contornos vêm nas unidades originais e escalam junto se o UPM mudar.
    apply_glyph_edits(font, data.get("glyph_edits") or [])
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

    p_fi_save = subparsers.add_parser("font-info-save", help="Salvar cópia com Font Info nova")
    p_fi_save.add_argument("--input", required=True)
    p_fi_save.set_defaults(func=font_info_save)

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
