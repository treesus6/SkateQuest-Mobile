"""Host-only regression of the hierarchy switch and stale-file rejection."""
import ast
import base64
import secrets
import subprocess
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
import xml.etree.ElementTree as ET

source=Path(__file__).with_name('ui.py').read_text()
tree=ast.parse(source)
needed=[]
for n in tree.body:
    if isinstance(n, ast.FunctionDef) and n.name in ('probe_ui','ui'):
        needed.append(n)
    if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id in ('_use_idle_free_probe','PROBE_COMPONENT') for t in n.targets):
        needed.append(n)
program=compile(ast.fix_missing_locations(ast.Module(body=needed,type_ignores=[])), '<hierarchy-functions>', 'exec')
FRESH='<hierarchy><node package="com.treesus6.skatequest" text="HOME"/></hierarchy>'
STALE='<hierarchy><node package="com.treesus6.skatequest" text="Sign In"/></hierarchy>'
NONCE='1'*32

class Hierarchy(unittest.TestCase):
    def setUp(self):
        self.gateway=Mock()
        self.gateway.SubprocessError=subprocess.SubprocessError
        self.adb=Mock(return_value=FRESH)
        self.env={'subprocess':self.gateway,'secrets':SimpleNamespace(token_hex=lambda n: NONCE),'base64':base64,'ET':ET,'adb':self.adb}
        exec(program,self.env)
    def response(self, text='', err='', returncode=0):
        return SimpleNamespace(stdout=text,stderr=err,returncode=returncode)
    def successful_probe(self, nonce=NONCE, raw=FRESH):
        return self.response('INSTRUMENTATION_RESULT: nonce='+nonce+'\nINSTRUMENTATION_RESULT: tree64='+base64.b64encode(raw.encode()).decode()+'\nINSTRUMENTATION_CODE: -1\n')
    def test_successful_cli_removes_prior_file_and_reads_fresh(self):
        self.gateway.run.return_value=self.response('UI hierchary dumped to: /sdcard/skq-ui.xml\n')
        self.assertEqual(self.env['ui'](),FRESH)
        self.assertEqual(self.adb.call_args_list[0].args,('shell','rm','-f','/sdcard/skq-ui.xml'))
        self.assertEqual(self.adb.call_args_list[1].args,('shell','cat','/sdcard/skq-ui.xml'))
    def test_idle_error_zero_status_never_reads_stale_file(self):
        self.adb.return_value=STALE
        self.gateway.run.side_effect=[self.response('', 'ERROR: could not get idle state.'), self.successful_probe(), self.successful_probe()]
        self.assertEqual(self.env['ui'](),FRESH)
        self.assertTrue(self.env['_use_idle_free_probe'])
        self.assertEqual(self.env['ui'](),FRESH)
        self.adb.assert_called_once_with('shell','rm','-f','/sdcard/skq-ui.xml')
        self.assertIn('instrument',self.gateway.run.call_args_list[1].args[0])
    def test_other_cli_errors_fail_closed(self):
        self.gateway.run.return_value=self.response('ERROR: no active root')
        with self.assertRaises(subprocess.SubprocessError):
            self.env['ui']()
        self.adb.assert_called_once_with('shell','rm','-f','/sdcard/skq-ui.xml')
    def test_stale_probe_nonce_fails_closed(self):
        self.gateway.run.return_value=self.successful_probe(nonce='2'*32)
        with self.assertRaises(subprocess.SubprocessError): self.env['probe_ui']()
    def test_empty_or_malformed_probe_failed(self):
        for raw in ('<hierarchy/>','not xml'):
            self.gateway.run.return_value=self.successful_probe(raw=raw)
            with self.assertRaises(subprocess.SubprocessError): self.env['probe_ui']()

if __name__=='__main__': unittest.main()
