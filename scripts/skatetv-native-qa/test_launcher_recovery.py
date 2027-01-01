"""Offline contract tests for the real native QA launcher recovery function."""
import ast
import contextlib
import io
import re
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

def load_recovery(source):
    tree = ast.parse(source)
    fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef)
              and n.name == 'recover_system_launcher')
    calls, evidence = [], []
    env = {'ET': ET, 're': re, 'adb': lambda *args: calls.append(args),
           'evidence_xml': lambda *args: evidence.append(args)}
    exec(compile(ast.Module(body=[fn], type_ignores=[]), '<qa-recovery>', 'exec'), env)
    return env['recover_system_launcher'], calls, evidence

def dialog(title, *, enabled='true', close='Close app', duplicate=False, pkg='android'):
    root=ET.Element('hierarchy')
    ET.SubElement(root, 'node', {'package':'android','resource-id':'android:id/alertTitle','text':title})
    attrs={'package':pkg,'resource-id':'android:id/aerr_close','text':close,
           'enabled':enabled,'clickable':'true','bounds':'[69,1179][1011,1305]'}
    ET.SubElement(root,'node',attrs)
    if duplicate:
        ET.SubElement(root,'node',attrs)
    return ET.tostring(root,encoding='unicode')

class Recovery(unittest.TestCase):
    def setup_case(self):
        return load_recovery(Path(__file__).with_name('ui.py').read_text())

    def test_exact_launchers(self):
        for title in ("Pixel Launcher isn't responding", "Quickstep isn't responding",
                      "Pixel Launcher isn’t responding"):
            recover, calls, evidence = self.setup_case()
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertTrue(recover(dialog(title)))
            self.assertEqual(calls,[('shell','input','tap','540','1242')])
            self.assertEqual(len(evidence),1)

    def test_app_and_unknown_anrs_untouched(self):
        for title in ("SkateQuest isn't responding", "Other app isn't responding",
                      "Pixel Launcher isn't responding right now"):
            recover, calls, evidence = self.setup_case()
            self.assertFalse(recover(dialog(title)))
            self.assertEqual(calls+evidence,[])

    def test_close_must_be_unique_clickable_system_button(self):
        for kwargs in ({'enabled':'false'},{'close':'Wait'},{'duplicate':True},
                       {'pkg':'com.treesus6.skatequest'}):
            recover, calls, evidence = self.setup_case()
            self.assertFalse(recover(dialog("Pixel Launcher isn't responding",**kwargs)))
            self.assertEqual(calls+evidence,[])

if __name__=='__main__':
    unittest.main()
