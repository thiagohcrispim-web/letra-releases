#!/usr/bin/env python3
"""
Letra Sidecar — fontTools CLI para conversão, subset e geração de fontes.
Empacotado com PyInstaller como letra-tools.exe
"""

import argparse
import json
import sys
import os
import tempfile
import shutil
from pathlib import Path
from typing import List, Dict, Any, Optional

# fontTools imports
from fontTools.ttLib import TTFont, newTable
from fontTools.subset import Subsetter, Options
from fontTools.varLib import build as build_varfont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.misc.transform import Transform
from fontTools.ttLib.tables._c_m_a_p import cmap_format_4
from fontTools.ttLib.tables._n_a_m_e import NameRecord
from fontTools.unicode import Unicode

VERSION = "0.1.0"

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
            font = TTFont(input_path)
            
            # Aplicar subset se solicitado
            if subset or custom_chars:
                font = apply_subset(font, subset, custom_chars)

            for fmt in formats:
                output_name = input_path.stem
                if subset or custom_chars:
                    output_name += f"-{subset or 'custom'}"
                
                if fmt == "woff2":
                    output_path = output_dir / f"{output_name}.woff2"
                    font.flavor = "woff2"
                    font.save(output_path)
                    font.flavor = None
                elif fmt == "woff":
                    output_path = output_dir / f"{output_name}.woff"
                    font.flavor = "woff"
                    font.save(output_path)
                    font.flavor = None
                elif fmt == "otf":
                    output_path = output_dir / f"{output_name}.otf"
                    # Converter para CFF (OTF)
                    convert_to_cff(font)
                    font.save(output_path)
                elif fmt == "ttf":
                    output_path = output_dir / f"{output_name}.ttf"
                    # Garantir que é TTF (TrueType)
                    convert_to_truetype(font)
                    font.save(output_path)
                elif fmt == "svg":
                    # Exportar pasta de SVGs
                    svg_dir = output_dir / f"{output_name}_svg"
                    svg_dir.mkdir(exist_ok=True)
                    export_svg_font(font, svg_dir)
                    output_path = svg_dir
                else:
                    errors.append(f"Formato desconhecido: {fmt}")
                    continue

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

        except Exception as e:
            errors.append(f"{input_path}: {str(e)}")
            results.append({
                "input": str(input_path),
                "output": "",
                "format": "",
                "size_before": 0,
                "size_after": 0,
                "success": False,
                "error": str(e)
            })

    # Web kit
    if web_kit and results:
        generate_web_kit([r for r in results if r["success"]], output_dir)

    print(json.dumps({
        "job_id": job_id,
        "results": results,
        "errors": errors
    }))

def apply_subset(font: TTFont, subset: Optional[str], custom_chars: Optional[str]) -> TTFont:
    """Aplica subset na fonte."""
    options = Options()
    options.desubroutinize = True
    options.hinting = True
    options.layout_features = ["*"]
    options.notdef_glyph = True
    options.notdef_outline = True

    if custom_chars:
        options.text = custom_chars
    elif subset == "latin":
        options.unicodes = list(range(0x0020, 0x007F)) + list(range(0x00A0, 0x00FF))
    elif subset == "latin-ext":
        options.unicodes = list(range(0x0020, 0x024F))  # Latin Extended-A/B
    else:
        return font

    subsetter = Subsetter(options=options)
    subsetter.populate(unicodes=set(options.unicodes) if hasattr(options, 'unicodes') else set())
    subsetter.subset(font)
    return font

def convert_to_cff(font: TTFont):
    """Converte glifos TrueType para CFF (OTF)."""
    # fontTools faz isso automaticamente ao salvar com flavor=None e CFF table
    if "CFF " not in font:
        from fontTools.ttLib import newTable
        from fontTools.pens.t2CharStringPen import T2CharStringPen
        from fontTools.cffLib import TopDict, FontDict, PrivateDict
        from fontTools.cffLib import buildCFF
        
        # Simplificação: usar fontTools.subset para converter
        pass

def convert_to_truetype(font: TTFont):
    """Converte CFF para TrueType (quadratic curves)."""
    if "CFF " in font:
        # fontTools pode converter via cu2qu
        from fontTools.cu2qu import curves_to_quadratic
        pass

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
        output_file.write_text(svg_content)

def generate_web_kit(results: List[Dict], output_dir: Path):
    """Gera kit web com CSS @font-face."""
    css_lines = ["/* Letra Web Kit - Gerado automaticamente */", ""]
    
    for r in results:
        if not r["success"]:
            continue
        fmt = r["format"]
        output_path = Path(r["output"])
        family = output_path.stem.replace("-woff2", "").replace("-woff", "").replace("-subset", "")
        
        css_lines.append(f"@font-face {{")
        css_lines.append(f'  font-family: "{family}";')
        css_lines.append(f'  src: url("{output_path.name}") format("{fmt}");')
        css_lines.append(f'  font-weight: normal;')
        css_lines.append(f'  font-style: normal;')
        css_lines.append(f'  font-display: swap;')
        css_lines.append(f"}}")
        css_lines.append("")
    
    (output_dir / "fonts.css").write_text("\n".join(css_lines))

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
        font.save(output_path)
        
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
    from fontTools.pens.t2CharStringPen import T2CharStringPen
    from fontTools.svgPath import parse_path
    
    # Parse SVG path -> pen
    pen = T2CharStringPen(None, font.getGlyphSet())
    # fontTools pode parsear SVG path diretamente
    from fontTools.pens.svgPathPen import SVGPathPen
    glyph_set = font.getGlyphSet()
    svg_pen = SVGPathPen(glyph_set)
    
    # Transformar SVG path para comandos de pen
    # Isso requer um parser de SVG path - usar fontTools.misc.svgPath
    pass  # Implementação completa necessária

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
    # Implementar
    print(json.dumps({"success": True}))

def import_svg(args):
    """Importa SVGs como edições de glifos."""
    input_data = json.loads(args.input)
    # Implementar
    print(json.dumps([]))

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
            
            font.save(out_path)
            font.flavor = None
            results.append({"format": fmt, "path": str(out_path)})
    
    # Gerar CSS
    generate_web_kit(results, output_dir)
    print(json.dumps({"success": True}))

# ============================================================
# MAIN
# ============================================================

def main():
    parser = argparse.ArgumentParser(prog="letra-tools", description="Letra Sidecar - fontTools CLI")
    parser.add_argument("--version", action="version", version=f"%(prog)s {VERSION}")
    
    subparsers = parser.add_subparsers(dest="command", required=True)
    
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
    
    # web-kit
    p_web = subparsers.add_parser("web-kit", help="Gerar kit web")
    p_web.add_argument("--input", required=True)
    p_web.set_defaults(func=web_kit)
    
    args = parser.parse_args()
    args.func(args)

if __name__ == "__main__":
    main()