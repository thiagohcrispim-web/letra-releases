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

def build_font(args):
    """Gera .otf a partir de glifos editados."""
    input_data = json.loads(args.input)
    project_id = input_data["project_id"]
    source_font_path = Path(input_data["source_font_path"])
    glyph_edits = input_data["glyph_edits"]
    new_family_name = input_data["new_family_name"]
    output_path = Path(input_data["output_path"])

    try:
        font = TTFont(source_font_path)
        glyph_set = font.getGlyphSet()
        
        # Aplicar edições
        for edit in glyph_edits:
            glyph_id = edit["glyph_id"]
            path_data = edit["path_data"]
            advance = edit["advance_width"]
            lsb = edit["lsb"]
            
            # Encontrar nome do glifo
            glyph_name = find_glyph_name(font, glyph_id)
            if not glyph_name:
                continue
            
            # Atualizar contorno
            update_glyph_outline(font, glyph_name, path_data)
            
            # Atualizar métricas
            if "hmtx" in font:
                font["hmtx"].metrics[glyph_name] = (advance, lsb)

        # Atualizar nome da família
        update_font_names(font, new_family_name)

        output_path.parent.mkdir(parents=True, exist_ok=True)
        save_font_atomic(font, output_path)
        
        print(json.dumps({"output_path": str(output_path)}))
        
    except Exception as e:
        error(f"Falha ao gerar fonte: {e}")

def find_glyph_name(font: TTFont, glyph_id: str) -> Optional[str]:
    """Encontra nome do glifo por ID ou unicode."""
    cmap = font.getBestCmap()
    if glyph_id.startswith("gid"):
        gid = int(glyph_id[3:])
        return font.getGlyphOrder()[gid] if gid < len(font.getGlyphOrder()) else None
    else:
        # Tentar por unicode
        try:
            unicode_val = int(glyph_id)
            return cmap.get(unicode_val)
        except ValueError:
            return glyph_id if glyph_id in font.getGlyphOrder() else None

def update_glyph_outline(font: TTFont, glyph_name: str, path_data: str):
    """Atualiza contorno do glifo a partir de SVG path data."""
    if "glyf" not in font:
        raise NotImplementedError("Edição de contornos SVG é suportada somente em fontes TrueType (glyf)")
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.svgLib.path import parse_path
    pen = TTGlyphPen(font.getGlyphSet())
    parse_path(path_data, pen)
    font["glyf"][glyph_name] = pen.glyph()
    # Recalcular limites garante que a fonte gerada não reutilize bounds do original.
    font["glyf"][glyph_name].recalcBounds(font["glyf"])

def update_font_names(font: TTFont, new_family: str):
    """Atualiza tabelas name para nova família."""
    name_table = font["name"]
    for record in name_table.names:
        if record.nameID in (1, 4, 6, 16, 21):  # Family, Full, PostScript, Preferred Family, WWS Family
            record.string = new_family.encode('utf-16-be') if record.isUnicode() else new_family.encode('mac-roman')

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
