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

def convert_fonts(args):
    """Converte fontes entre formatos."""
    input_data = json.loads(args.input)
    job_id = input_data["id"]
    input_files = [Path(f) for f in input_data["input_files"]]
    output_dir = Path(input_data["output_dir"])
    formats = input_data["formats"]
    subset = input_data.get("subset")
    custom_chars = input_data.get("custom_chars")
    web_kit = input_data.get("web_kit", False)

    output_dir.mkdir(parents=True, exist_ok=True)
    results = []
    errors = []

    for input_path in input_files:
        try:
            for fmt in formats:
                # Cada formato parte do original, sem herdar flavor ou subset anterior.
                with TTFont(input_path) as font:
                    if subset or custom_chars:
                        apply_subset(font, subset, custom_chars)
                    convert_one(font, input_path, output_dir, fmt, subset, custom_chars, results)

        except Exception as e:
            errors.append(f"{input_path}: {str(e)}")
            results.append({"input": str(input_path), "output": "", "format": "",
                            "size_before": 0, "size_after": 0, "success": False, "error": str(e)})

    if web_kit and results:
        generate_web_kit([r for r in results if r["success"]], output_dir)
    print(json.dumps({"job_id": job_id, "results": results, "errors": errors}))


def convert_one(font, input_path, output_dir, fmt, subset, custom_chars, results):
    output_name = input_path.stem
    if subset or custom_chars:
        output_name += f"-{subset or 'custom'}"

    if fmt == "woff2":
        output_path = output_dir / f"{output_name}.woff2"
        font.flavor = "woff2"
        save_font_atomic(font, output_path)
        font.flavor = None
    elif fmt == "woff":
        output_path = output_dir / f"{output_name}.woff"
        font.flavor = "woff"
        save_font_atomic(font, output_path)
        font.flavor = None
    elif fmt == "otf":
        output_path = output_dir / f"{output_name}.otf"
        # Converter para CFF (OTF)
        convert_to_cff(font)
        save_font_atomic(font, output_path)
    elif fmt == "ttf":
        output_path = output_dir / f"{output_name}.ttf"
        # Garantir que é TTF (TrueType)
        convert_to_truetype(font)
        save_font_atomic(font, output_path)
    elif fmt == "svg":
        # Exportar pasta de SVGs
        svg_dir = output_dir / f"{output_name}_svg"
        svg_dir.mkdir(exist_ok=False)
        export_svg_font(font, svg_dir)
        output_path = svg_dir
    else:
        raise ValueError(f"Formato desconhecido: {fmt}")

    size_before = input_path.stat().st_size
    size_after = output_path.stat().st_size if output_path.is_file() else sum(f.stat().st_size for f in output_path.rglob("*") if f.is_file())

    results.append({
        "input": str(input_path),
        "output": str(output_path),
        "format": fmt,
        "size_before": size_before,
        "size_after": size_after,
        "success": True,
        "error": None
    })

def apply_subset(font: TTFont, subset: Optional[str], custom_chars: Optional[str]) -> TTFont:
    """Aplica subset na fonte."""
    options = Options()
    options.desubroutinize = True
    options.hinting = True
    options.layout_features = ["*"]
    options.notdef_glyph = True
    options.notdef_outline = True

    subsetter = Subsetter(options=options)
    if custom_chars:
        subsetter.populate(text=custom_chars)
    elif subset == "latin":
        subsetter.populate(unicodes=list(range(0x0020, 0x007F)) + list(range(0x00A0, 0x0100)))
    elif subset == "latin-ext":
        subsetter.populate(unicodes=list(range(0x0020, 0x0250)))
    elif subset:
        raise ValueError(f"Subset desconhecido: {subset}")
    else:
        return font

    subsetter.subset(font)
    return font

def convert_to_cff(font: TTFont):
    """Converte glifos TrueType para CFF (OTF)."""
    if "CFF " not in font and "CFF2" not in font:
        raise NotImplementedError("Conversão de contornos TrueType para CFF ainda não implementada")
    font.flavor = None


def convert_to_truetype(font: TTFont):
    """Aceita contornos TrueType; não mascara CFF como arquivo TTF."""
    if "glyf" not in font:
        raise NotImplementedError("Conversão de contornos CFF para TrueType ainda não implementada")
    font.flavor = None


def export_svg_font(font: TTFont, output_dir: Path):
    """Exporta cada glifo como SVG individual."""
    glyph_set = font.getGlyphSet()
    cmap = font.getBestCmap()
    
    for glyph_name in glyph_set.keys():
        if glyph_name == ".notdef":
            continue
            
        glyph = glyph_set[glyph_name]
        pen = SVGPathPen(glyph_set)
        glyph.draw(pen)
        
        # Obter unicode se houver
        unicode_val = None
        for k, v in cmap.items():
            if v == glyph_name:
                unicode_val = k
                break
        
        # SVG simples
        svg_content = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {font["head"].unitsPerEm} {font["head"].unitsPerEm}">
  <path d="{pen.getCommands()}" fill="black"/>
</svg>'''
        
        safe_name = glyph_name.replace("/", "_").replace("\\", "_")
        output_file = output_dir / f"{safe_name}.svg"
        write_text_atomic(output_file, svg_content)

def generate_web_kit(results: List[Dict], output_dir: Path):
    """Gera kit web com CSS @font-face."""
    css_lines = ["/* Letra Web Kit - Gerado automaticamente */", ""]
    
    for r in results:
        if not r["success"]:
            continue
        fmt = r["format"]
        if fmt == "svg":
            continue
        css_format = {"ttf": "truetype", "otf": "opentype"}.get(fmt, fmt)
        output_path = Path(r["output"])
        family = output_path.stem.replace("-woff2", "").replace("-woff", "").replace("-subset", "")
        
        css_lines.append(f"@font-face {{")
        css_lines.append(f'  font-family: "{family}";')
        css_lines.append(f'  src: url("{output_path.name}") format("{css_format}");')
        css_lines.append(f'  font-weight: normal;')
        css_lines.append(f'  font-style: normal;')
        css_lines.append(f'  font-display: swap;')
        css_lines.append(f"}}")
        css_lines.append("")
    
    write_text_atomic(output_dir / "fonts.css", "\n".join(css_lines))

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
        for name in font.getGlyphOrder():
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


def build_font(args):
    """Gera uma fonte NOVA com os glifos editados. O arquivo original nunca é tocado."""
    data = json.loads(args.input)
    source = Path(data["source_font_path"])
    font = open_face(source, data.get("index", 0))
    if "fvar" in font:
        raise ValueError("Fontes variáveis ficam somente leitura no Studio nesta versão")
    is_cff = "CFF " in font
    if not is_cff and "glyf" not in font:
        raise ValueError("Formato de contorno não suportado (só TrueType e CFF)")

    order = set(font.getGlyphOrder())
    cmap = font.getBestCmap()
    for edit in data["glyph_edits"]:
        name = edit["glyph_id"] if edit["glyph_id"] in order else cmap.get(int(edit.get("unicode") or -1))
        if not name:
            continue
        advance = int(round(edit["advance_width"]))
        if is_cff:
            set_cff_outline(font, name, edit["path_data"], advance)
            lsb = cff_xmin(font, name)
        else:
            lsb = set_glyf_outline(font, name, edit["path_data"])
        font["hmtx"].metrics[name] = (advance, lsb)

    update_font_names(font, data["new_family_name"])
    if "hhea" in font:
        font["hhea"].advanceWidthMax = max(a for a, _ in font["hmtx"].metrics.values())

    ext = ".otf" if is_cff else ".ttf"
    output_path = Path(data["output_path"]).with_suffix(ext)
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
    """Gera kit web para fontes."""
    input_data = json.loads(args.input)
    fonts = [Path(f) for f in input_data["fonts"]]
    output_dir = Path(input_data["output_dir"])
    subset = input_data.get("subset")
    
    output_dir.mkdir(parents=True, exist_ok=True)
    
    results = []
    for font_path in fonts:
        font = TTFont(font_path)
        if subset:
            font = apply_subset(font, subset, None)
        
        for fmt in ["woff2", "woff"]:
            out_name = font_path.stem
            if subset:
                out_name += f"-{subset}"
            
            if fmt == "woff2":
                out_path = output_dir / f"{out_name}.woff2"
                font.flavor = "woff2"
            else:
                out_path = output_dir / f"{out_name}.woff"
                font.flavor = "woff"
            
            save_font_atomic(font, out_path)
            font.flavor = None
            results.append({"format": fmt, "output": str(out_path), "success": True})
    
    # Gerar CSS
    generate_web_kit(results, output_dir)
    print(json.dumps({"success": True}))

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
