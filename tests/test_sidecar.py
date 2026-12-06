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
