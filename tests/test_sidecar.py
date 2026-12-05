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
        self.assertEqual(len(result['results']), 3)
        for item in result['results']:
            with TTFont(item['output']) as font:
                self.assertEqual(set(font.getBestCmap()), {65, 199})
        self.assertTrue((self.root/'saída/fonts.css').exists())
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.digest)

    def test_original_and_existing_output_are_protected(self):
        result = self.convert(output_dir=str(self.root), formats=['ttf'])
        self.assertTrue(result['errors'])
        self.assertEqual(hashlib.sha256(self.source.read_bytes()).hexdigest(), self.digest)
        first = self.convert(formats=['woff2'])
        output = Path(first['results'][0]['output'])
        before = output.read_bytes()
        self.assertTrue(self.convert(formats=['woff2'])['errors'])
        self.assertEqual(output.read_bytes(), before)
        self.assertFalse(list(self.root.rglob('*.tmp')))

    def test_invalid_json_and_corrupt_font(self):
        invalid = subprocess.run(COMMAND+['convert', '--input', '{'], capture_output=True, timeout=45)
        self.assertNotEqual(invalid.returncode, 0)
        self.source.write_bytes(b'not a font')
        result = self.convert()
        self.assertTrue(result['errors'])
        self.assertFalse(result['results'][0]['success'])

    def test_unimplemented_conversion_reports_error(self):
        result = self.convert(formats=['otf'])
        self.assertTrue(result['errors'])
        self.assertFalse(list(self.root.rglob('*.otf')))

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
