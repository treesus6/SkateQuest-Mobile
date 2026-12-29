"""Host-only regression of the hierarchy switch and stale-file rejection."""
import ast
import base64
import secrets
import re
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
    if isinstance(n, ast.FunctionDef) and n.name in ('probe_ui','ui','fresh_ui','dismiss_location_off_warning','weather_outcome','verify_forecast_retry','ime_shown','require_form_foreground','dismiss_keyboard_if_visible'):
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
        self.env={'subprocess':self.gateway,'secrets':SimpleNamespace(token_hex=lambda n: NONCE),'base64':base64,'ET':ET,'adb':self.adb,'time':SimpleNamespace(sleep=Mock()),'re':re,'evidence_xml':Mock(),'PACKAGE':'com.treesus6.skatequest'}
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

    def test_route_transition_retries_empty_fresh_probe(self):
        self.env['_use_idle_free_probe']=True
        self.gateway.run.side_effect=[self.successful_probe(raw='<hierarchy/>'),self.successful_probe()]
        self.assertEqual(self.env['fresh_ui'](),FRESH)
        self.assertEqual(self.gateway.run.call_count,2)
        self.env['time'].sleep.assert_called_once_with(1)
    def test_route_transition_exhaustion_rejects_empty_snapshot(self):
        self.env['_use_idle_free_probe']=True
        self.gateway.run.return_value=self.successful_probe(raw='<hierarchy/>')
        with self.assertRaises(subprocess.SubprocessError):
            self.env['fresh_ui'](attempts=3)
        self.assertEqual(self.gateway.run.call_count,3)
        self.assertEqual(self.env['time'].sleep.call_count,2)
    def test_route_transition_never_accepts_stale_nonce(self):
        self.env['_use_idle_free_probe']=True
        self.gateway.run.return_value=self.successful_probe(nonce='2'*32)
        with self.assertRaises(subprocess.SubprocessError):
            self.env['fresh_ui'](attempts=2)
        self.assertEqual(self.gateway.run.call_count,2)

    def warning(self):
        return ('<hierarchy><node package="com.google.android.gms" resource-id="com.google.android.gms:id/alertTitle" text="No location access"/>'
                '<node package="com.google.android.gms" resource-id="android:id/button2" text="Close" clickable="true" enabled="true" bounds="[500,1306][620,1396]"/>'
                '<node package="com.google.android.gms" resource-id="android:id/button1" text="Turn on location" clickable="true" enabled="true" bounds="[635,1306][881,1396]"/></hierarchy>')

    def test_exact_system_warning_closes_only_negative_button_and_leaves_location_off(self):
        self.adb.side_effect=['false','', 'false']
        focus=['topResumedActivity=com.google.android.gms/.location.settings.LocationOffWarningActivity']
        self.assertTrue(self.env['dismiss_location_off_warning'](self.warning(),[],focus))
        self.assertEqual(self.adb.call_args_list[1].args,('shell','input','tap','560','1351'))
        self.assertEqual(self.adb.call_count,3)

    def test_other_activity_or_unmatched_dialog_is_never_dismissed(self):
        self.assertFalse(self.env['dismiss_location_off_warning'](self.warning(),[],['com.treesus6.skatequest/.MainActivity']))
        focus=['com.google.android.gms/.location.settings.LocationOffWarningActivity']
        self.assertFalse(self.env['dismiss_location_off_warning'](self.warning().replace('No location access','Different warning'),[],focus))
        self.assertFalse(self.env['dismiss_location_off_warning'](self.warning().replace('text="Close"','text="Turn on location"'),[],focus))
        self.adb.assert_not_called()

    def test_system_warning_does_not_change_enabled_location(self):
        self.adb.return_value='true'
        with self.assertRaises(AssertionError):
            self.env['dismiss_location_off_warning'](self.warning(),[],['com.google.android.gms/.location.settings.LocationOffWarningActivity'])
        self.adb.assert_called_once_with('shell','cmd','location','is-location-enabled','--user','0')

    def test_weather_unavailable_never_counts_as_forecast(self):
        nodes=[ET.Element('node',package='com.treesus6.skatequest',text=x) for x in ('Weather unavailable','Retry weather','Nearby Skate Spots','43°F','Cloudy')]
        self.assertEqual(self.env['weather_outcome'](nodes),'unavailable')
        self.assertIsNone(self.env['weather_outcome'](nodes[:1]))
        self.assertEqual(self.env['weather_outcome'](nodes[3:]),'forecast')
        nodes=[ET.Element('node',package='android',text=x) for x in ('43°F','Cloudy')]
        self.assertIsNone(self.env['weather_outcome'](nodes))

    def test_retry_weather_no_swipe_and_nearby_preserved(self):
        self.env.update(wait=Mock(),checkpoint=Mock(),tap_visible_action=Mock(),weather_visible=Mock(return_value='forecast'))
        self.env['verify_forecast_retry']('populated','unavailable','QA Nearest Spot')
        self.env['tap_visible_action'].assert_called_once_with('Retry weather',attempts=1)
        self.env['weather_visible'].assert_called_once_with('populated-retry')
        self.adb.assert_not_called()

    def test_forecast_recovered_before_tap_is_not_explicit_retry(self):
        raw='<hierarchy><node package="com.treesus6.skatequest" text="43°F"/><node package="com.treesus6.skatequest" text="Cloudy"/></hierarchy>'
        self.env.update(wait=Mock(),checkpoint=Mock(),tap_visible_action=Mock(side_effect=AssertionError('No tappable visible action: Retry weather')),weather_visible=Mock(),ui=Mock(return_value=raw))
        self.env['verify_forecast_retry']('populated','unavailable','QA Nearest Spot')
        self.env['weather_visible'].assert_not_called()
        self.env['evidence_xml'].assert_called_once_with('populated-forecast-before-retry.xml',raw)
        self.adb.assert_not_called()

    def test_missing_retry_with_no_forecast_fails_closed(self):
        self.env.update(wait=Mock(),checkpoint=Mock(),tap_visible_action=Mock(side_effect=AssertionError('No tappable visible action: Retry weather')),weather_visible=Mock(),ui=Mock(return_value=FRESH))
        with self.assertRaisesRegex(AssertionError,'No tappable visible action'):
            self.env['verify_forecast_retry']('populated','unavailable','QA Nearest Spot')
        self.env['weather_visible'].assert_not_called()
        self.adb.assert_not_called()

    def test_still_unavailable_after_tap_remains_failure(self):
        self.env.update(wait=Mock(),checkpoint=Mock(),tap_visible_action=Mock(),weather_visible=Mock(return_value='unavailable'))
        with self.assertRaisesRegex(AssertionError,'real forecast still unavailable'):
            self.env['verify_forecast_retry']('populated','unavailable','QA Nearest Spot')
        self.adb.assert_not_called()


    def ime_fixture(self, states, foreground=True):
        self.env.update(fresh_ui=Mock(return_value=FRESH),focus_snapshot=Mock(return_value=([],['topResumedActivity=com.treesus6.skatequest/.MainActivity'] if foreground else ['topResumedActivity=android/.Other'])))
        self.adb.side_effect=states

    def test_ime_transient_adb_failure_then_hidden_never_back(self):
        self.ime_fixture([subprocess.CalledProcessError(255,['adb']), 'mInputShown=false'])
        self.env['dismiss_keyboard_if_visible']('auth')
        self.assertEqual(self.adb.call_count,2)
        self.env['time'].sleep.assert_called_once_with(1)

    def test_ime_exhausted_or_ambiguous_never_back(self):
        self.ime_fixture([subprocess.CalledProcessError(255,['adb']), 'missing', 'mInputShown=true mInputShown=false'])
        with self.assertRaisesRegex(AssertionError,'IME diagnostic unavailable'):
            self.env['dismiss_keyboard_if_visible']('auth')
        self.assertEqual(self.adb.call_count,3)
        self.env['fresh_ui'].assert_not_called()

    def test_ime_visible_one_back_and_verified_hidden(self):
        self.ime_fixture(['mInputShown=true','mInputShown=true','','mInputShown=false'])
        self.env['dismiss_keyboard_if_visible']('auth')
        self.assertEqual(self.adb.call_args_list[2].args,('shell','input','keyevent','4'))
        self.assertEqual(self.adb.call_count,4)
        self.assertEqual(self.env['focus_snapshot'].call_count,2)

    def test_ime_disappears_during_foreground_check_no_back(self):
        self.ime_fixture(['mInputShown=true','mInputShown=false'])
        self.env['dismiss_keyboard_if_visible']('auth')
        self.assertEqual(self.adb.call_count,2)

    def test_ime_wrong_activity_no_back(self):
        self.ime_fixture(['mInputShown=true'],foreground=False)
        with self.assertRaisesRegex(AssertionError,'not foreground'):
            self.env['dismiss_keyboard_if_visible']('auth')
        self.assertEqual(self.adb.call_count,1)

    def test_ime_still_visible_fails_without_repeating_back(self):
        self.ime_fixture(['mInputShown=true','mInputShown=true','','mInputShown=true'])
        with self.assertRaisesRegex(AssertionError,'still visible'):
            self.env['dismiss_keyboard_if_visible']('auth')
        self.assertEqual(self.adb.call_count,4)

if __name__=='__main__': unittest.main()
