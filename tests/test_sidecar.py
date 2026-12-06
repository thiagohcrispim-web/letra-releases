"""Executa o mesmo contrato contra o script ou o executável empacotado."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
COMMAND = [os.environ['LETRA_SIDECAR']] if 'LETRA_SIDECAR' in os.environ else [sys.executable, str(ROOT/'sidecar/letra_tools.py')]


def make_font(path, cff=False):
    """Fonte mínima com A, V, a, til e ç para testar kerning, espaçamento e composição."""
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.pens.t2CharStringPen import T2CharStringPen
    names = ['.notdef', 'space', 'A', 'V', 'a', 'tilde', 'c', 'cedilla']
    boxes = {'A': (50, 0, 550, 700), 'V': (50, 0, 550, 700), 'a': (50, 0, 450, 500), 'c': (50, 0, 420, 500),
             'tilde': (60, 560, 260, 640), 'cedilla': (100, -200, 250, -20), '.notdef': (50, 0, 450, 700)}
    fb = FontBuilder(1000, isTTF=not cff)
    fb.setupGlyphOrder(names)
    fb.setupCharacterMap({0x20: 'space', 0x41: 'A', 0x56: 'V', 0x61: 'a', 0x2DC: 'tilde', 0x63: 'c', 0xB8: 'cedilla'})
    def draw(pen, box):
        x0, y0, x1, y1 = box
        pen.moveTo((x0, y0)); pen.lineTo((x1, y0)); pen.lineTo((x1, y1)); pen.lineTo((x0, y1)); pen.closePath()
    adv = {n: 600 for n in names}; adv['space'] = 250; adv['a'] = 500; adv['c'] = 480; adv['tilde'] = 320; adv['cedilla'] = 350
    if cff:
        cs = {}
        for n in names:
            pen = T2CharStringPen(adv[n], None)
            if n in boxes: draw(pen, boxes[n])
            cs[n] = pen.getCharString()
        fb.setupCFF('ProbeCFF', {'FullName': 'Probe CFF'}, cs, {})
    else:
        glyphs = {}
        for n in names:
            pen = TTGlyphPen(None)
            if n in boxes: draw(pen, boxes[n])
            glyphs[n] = pen.glyph()
        fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({n: (adv[n], boxes.get(n, (0,))[0]) for n in names})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'Probe', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, sxHeight=500, sCapHeight=700)
    fb.setupPost()
    fb.save(str(path))

class SidecarTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='Letra teste ação ')
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.source = self.root/'fonte própria.ttf'
        self.source.write_bytes((ROOT/'tests/fonts/LetraProbe.ttf').read_bytes())
        self.digest = hashlib.sha256(self.source.read_bytes()).hexdigest()

    def run_command(self, command, payload):
        result = subprocess.run(COMMAND+[command, '--input', json.dumps(payload)], capture_output=True, encoding='utf-8', timeout=45)
        return result

    def convert(self, **changes):
        payload = dict(id='teste', input_files=[str(self.source)], output_dir=str(self.root/'saída'), formats=['woff', 'woff2', 'ttf'])
        payload.update(changes)
        if payload.get('output_dir') is None:
            payload.pop('output_dir')
        result = self.run_command('convert', payload)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_stdin_protocol_exceeds_windows_command_line(self):
        payload = dict(id='teste', input_files=[str(self.source)], output_dir=str(self.root/'saída'), formats=['woff2'], custom_chars='AÇ' * 20000)
        result = subprocess.run(COMMAND+['convert', '--input', '-'], input=json.dumps(payload), capture_output=True, encoding='utf-8', timeout=45)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['errors'], [])

    def test_roundtrip_subset_and_original(self):
        result = self.convert(custom_chars='AÇ', web_kit=True)
        self.assertEqual(result['errors'], [])
        # woff, woff2, ttf + nada a mais (woff/woff2 do kit já estão na lista)
        self.assertEqual(len(result['results']), 3)
        for item in result['results']:
            with TTFont(item['output']) as font:
                self.assertEqual(set(font.getBestCmap()), {65, 199})
        self.assertTrue((self.root/'saída/fonts.css').exists())
        self.assertTrue((self.root/'saída/index.html').exists())
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.digest)

    def test_font_info_salva_copia_e_nao_toca_no_original(self):
        r = self.run_command('font-info', {'source_font': str(self.source)})
        self.assertEqual(r.returncode, 0, r.stderr)
        info = json.loads(r.stdout)
        self.assertIn('family', info['names'])
        upm = info['metrics']['upm']
        changes = {'names': {'family': 'Probe Editada', 'description': '', 'designer': 'Fulana'},
                   'metrics': {'upm': upm * 2, 'lineGap': 100, 'weight': 700}, 'embedding': 4}
        r = self.run_command('font-info-save', {'source_font': str(self.source), 'output_dir': str(self.root/'Editadas'), 'changes': changes})
        self.assertEqual(r.returncode, 0, r.stderr)
        out = Path(json.loads(r.stdout)['output'])
        self.assertTrue(out.exists())
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.digest)
        font = TTFont(out)
        self.assertEqual(font['head'].unitsPerEm, upm * 2)
        self.assertEqual(font['OS/2'].usWeightClass, 700)
        self.assertEqual(font['OS/2'].fsType, 4)
        self.assertEqual(font['hhea'].lineGap, 100)
        self.assertEqual(font['name'].getDebugName(9), 'Fulana')
        self.assertIsNone(font['name'].getDebugName(10))
        self.assertIn('Probe Editada', font['name'].getDebugName(1) or font['name'].getDebugName(16))
        # Salvar de novo não sobrescreve.
        r2 = self.run_command('font-info-save', {'source_font': str(self.source), 'output_dir': str(self.root/'Editadas'), 'changes': changes})
        self.assertNotEqual(json.loads(r2.stdout)['output'], str(out))

    def test_font_info_save_com_glifo_editado(self):
        payload = {'source_font': str(self.source), 'output_dir': str(self.root/'Editadas'),
                   'changes': {'names': {'family': 'Probe IA'}},
                   'glyph_edits': [{'unicode': ord('A'), 'path_data': 'M0 0L500 0L500 700L0 700Z', 'advance_width': 600}]}
        r = self.run_command('font-info-save', payload)
        self.assertEqual(r.returncode, 0, r.stderr)
        out = TTFont(json.loads(r.stdout)['output'])
        name = out.getBestCmap()[ord('A')]
        self.assertEqual(out['hmtx'].metrics[name][0], 600)
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.digest)

    def test_kerning_espacamento_e_composicao(self):
        for cff in (False, True):
            with self.subTest(cff=cff):
                src = self.root/('probe.otf' if cff else 'probe.ttf')
                make_font(src, cff)
                before = hashlib.sha256(src.read_bytes()).hexdigest()
                payload = {'source_font': str(src), 'output_dir': str(self.root/('E-cff' if cff else 'E-ttf')),
                           'changes': {'names': {'family': 'Probe M3'}},
                           'kerning': [{'left': 'A', 'right': 'V', 'value': -80}],
                           'spacing': [{'glyph': 'a', 'lsb': 30, 'rsb': 40}],
                           'composites': [{'character': 'ã', 'base': 'a', 'mark': '̃'}, {'character': 'ç', 'base': 'c', 'mark': '̧'}]}
                r = self.run_command('font-info-save', payload)
                self.assertEqual(r.returncode, 0, r.stderr)
                out_path = json.loads(r.stdout)['output']
                self.assertEqual(hashlib.sha256(src.read_bytes()).hexdigest(), before)
                out = TTFont(out_path)
                cmap = out.getBestCmap()
                self.assertIn(ord('ã'), cmap); self.assertIn(ord('ç'), cmap)
                self.assertEqual(out['hmtx'].metrics['a'][0], 30 + 400 + 40)
                # Leitura devolve o par novo.
                r = self.run_command('font-spacing', {'source_font': out_path, 'characters': 'AV'})
                self.assertEqual(r.returncode, 0, r.stderr)
                kern = json.loads(r.stdout)['kerning']
                self.assertIn({'left': 'A', 'right': 'V', 'value': -80}, kern)
                # Pedir o mesmo valor de novo não duplica o kerning.
                r = self.run_command('font-info-save', {'source_font': out_path, 'output_dir': str(self.root/'E2'), 'kerning': [{'left': 'A', 'right': 'V', 'value': -80}]})
                again = json.loads(self.run_command('font-spacing', {'source_font': json.loads(r.stdout)['output'], 'characters': 'AV'}).stdout)['kerning']
                self.assertIn({'left': 'A', 'right': 'V', 'value': -80}, again)

    def test_studio_gera_com_kerning(self):
        """Studio: build-font com glifo editado e kerning; o original não muda."""
        for cff in (False, True):
            with self.subTest(cff=cff):
                src = self.root/('studio.otf' if cff else 'studio.ttf')
                make_font(src, cff)
                before = hashlib.sha256(src.read_bytes()).hexdigest()
                payload = {'project_id': 1, 'source_font_path': str(src), 'index': 0, 'new_family_name': 'Probe Kern',
                           'output_path': str(self.root/'Studio'/('k-cff' if cff else 'k-ttf')),
                           'glyph_edits': [], 'kerning': [{'left': 'A', 'right': 'V', 'value': -120}, {'left': 'V', 'right': 'a', 'value': -40}]}
                r = self.run_command('build-font', payload)
                self.assertEqual(r.returncode, 0, r.stderr)
                out = json.loads(r.stdout)['output_path']
                kern = json.loads(self.run_command('font-spacing', {'source_font': out, 'characters': 'AVa'}).stdout)['kerning']
                self.assertIn({'left': 'A', 'right': 'V', 'value': -120}, kern)
                self.assertIn({'left': 'V', 'right': 'a', 'value': -40}, kern)
                self.assertEqual(hashlib.sha256(src.read_bytes()).hexdigest(), before)

    def test_template_ida_e_volta_vetor_e_imagem(self):
        """Template: gera, "desenha" em A (SVG) e ■ (PNG), lê de volta e gera a fonte com ■ novo."""
        sys.path.insert(0, str(ROOT/'sidecar'))
        import letra_tools as L
        out = self.root/'tpl'
        r = self.run_command('template-make', {'source_font': str(self.source), 'output_dir': str(out), 'name': 'Teste'})
        self.assertEqual(r.returncode, 0, r.stderr)
        made = json.loads(r.stdout)
        self.assertEqual(made['count'], 148)
        x, y = L._tpl_cell(L.TEMPLATE_CHARS.index('A'))
        svg = Path(made['svg']).read_text(encoding='utf-8').replace('<g id="Letras"></g>',
            f'<g id="Letras"><path d="M{x+40} {y+60}h60v100h-60zM{x+60} {y+90}v40h20v-40z"/></g>')
        (out/'feito.svg').write_text(svg, encoding='utf-8')
        from PIL import Image, ImageDraw
        im = Image.open(made['png']).convert('RGB')
        x, y = L._tpl_cell(L.TEMPLATE_CHARS.index('■'))
        ImageDraw.Draw(im).rectangle([(x+40)*2, (y+60)*2, (x+110)*2, (y+150)*2], fill='black')
        im.save(out/'feito.png')
        edits = []
        for f, ch, kind in (('feito.svg', 'A', 'vector'), ('feito.png', '■', 'image')):
            r = self.run_command('template-read', {'source_font': str(self.source), 'file': str(out/f)})
            self.assertEqual(r.returncode, 0, r.stderr)
            res = json.loads(r.stdout)
            self.assertEqual(res['kind'], kind)
            ok = [g for g in res['glyphs'] if g['status'] == 'ok']
            self.assertEqual([g['char'] for g in ok], [ch])
            edits += [{'glyph_id': g['glyph_id'], 'unicode': g['unicode'], 'path_data': g['path'], 'advance_width': g['advance'], 'lsb': 0} for g in ok]
        r = self.run_command('build-font', {'source_font_path': str(self.source), 'glyph_edits': edits, 'new_family_name': 'Teste Tpl', 'output_path': str(self.root/'tpl.ttf'), 'index': 0})
        self.assertEqual(r.returncode, 0, r.stderr)
        font = TTFont(json.loads(r.stdout)['output_path'])
        self.assertIn(0x25A0, font.getBestCmap())
        self.assertGreater(font['hmtx'][font.getBestCmap()[0x25A0]][0], 0)

    def test_never_overwrites(self):
        # Saída ao lado do original: vai para "Letra Convertidas", o original fica intacto.
        beside = self.convert(output_dir=None, formats=['ttf'])
        self.assertEqual(beside['errors'], [])
        self.assertEqual(Path(beside['results'][0]['output']).parent.name, 'Letra Convertidas')
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.digest)
        first = Path(self.convert(formats=['woff2'])['results'][0]['output'])
        before = first.read_bytes()
        second = Path(self.convert(formats=['woff2'])['results'][0]['output'])
        self.assertNotEqual(first, second)
        self.assertTrue(second.name.endswith('-1.woff2'))
        self.assertEqual(first.read_bytes(), before)
        self.assertFalse(list(self.root.rglob('*.tmp')))

    def test_ttf_otf_roundtrip_converts_outlines(self):
        otf = Path(self.convert(formats=['otf'])['results'][0]['output'])
        with TTFont(otf) as font:
            self.assertIn('CFF ', font)
            self.assertNotIn('glyf', font)
        result = self.run_command('convert', dict(id='t', items=[dict(path=str(otf))], output_dir=str(self.root/'volta'), formats=['ttf']))
        self.assertEqual(result.returncode, 0, result.stderr)
        ttf = Path(json.loads(result.stdout)['results'][0]['output'])
        with TTFont(ttf) as font, TTFont(self.source) as original:
            self.assertIn('glyf', font)
            name = font.getBestCmap()[65]
            from fontTools.pens.boundsPen import BoundsPen
            a, b = BoundsPen(font.getGlyphSet()), BoundsPen(original.getGlyphSet())
            font.getGlyphSet()[name].draw(a); original.getGlyphSet()[original.getBestCmap()[65]].draw(b)
            self.assertEqual(a.bounds, b.bounds)

    def test_progress_lines(self):
        payload = dict(id='p', items=[dict(path=str(self.source))], output_dir=str(self.root/'saída'), formats=['woff2', 'woff'])
        result = self.run_command('convert', payload)
        lines = [l for l in result.stderr.splitlines() if l.startswith('PROGRESS ')]
        self.assertEqual(json.loads(lines[-1][9:])['done'], 2)

    def test_invalid_json_and_corrupt_font(self):
        invalid = subprocess.run(COMMAND+['convert', '--input', '{'], capture_output=True, timeout=45)
        self.assertNotEqual(invalid.returncode, 0)
        self.source.write_bytes(b'not a font')
        result = self.convert()
        self.assertTrue(result['errors'])
        self.assertFalse(result['results'][0]['success'])

    def test_latin_includes_u00ff_and_webkit(self):
        result = self.convert(formats=['woff2'], subset='latin')
        with TTFont(result['results'][0]['output']) as font:
            self.assertIn(255, font.getBestCmap())
        output = self.root/'kit'
        result = self.run_command('web-kit', dict(fonts=[str(self.source)], output_dir=str(output)))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('@font-face', (output/'fonts.css').read_text())
        self.assertIn('fonte própria.woff2', (output/'fonts.css').read_text())

if __name__ == '__main__':
    unittest.main()
