import base64, json, os, re, secrets, subprocess, sys, time
from pathlib import Path
import xml.etree.ElementTree as ET

PACKAGE='com.treesus6.skatequest'
EVIDENCE=Path(os.environ.get('EVIDENCE_DIR','/tmp/skq-proof-android-evidence'))
EVIDENCE.mkdir(exist_ok=True)

def adb(*args, binary=False):
    return subprocess.check_output(['adb',*args],timeout=35,text=not binary)

_use_idle_free_probe = False
PROBE_COMPONENT = 'com.skatequest.qa.hierarchy/.Dump'

def probe_ui():
    # New nonce for every request: an earlier hierarchy can never satisfy this call.
    nonce = secrets.token_hex(16)
    result = subprocess.run(
        ['adb','shell','am','instrument','-w','-r','-e','nonce',nonce,PROBE_COMPONENT],
        check=True,timeout=40,capture_output=True,text=True,
    )
    output = result.stdout
    if 'INSTRUMENTATION_CODE: -1' not in output or f'INSTRUMENTATION_RESULT: nonce={nonce}' not in output.splitlines():
        raise subprocess.SubprocessError('Idle-free probe did not return a successful fresh snapshot')
    encoded = [line.split('=',1)[1] for line in output.splitlines()
               if line.startswith('INSTRUMENTATION_RESULT: tree64=')]
    if len(encoded) != 1:
        raise subprocess.SubprocessError('Idle-free probe hierarchy missing or ambiguous')
    try:
        raw = base64.b64decode(encoded[0],validate=True).decode('utf-8')
        root = ET.fromstring(raw)
        if root.tag != 'hierarchy' or root.find('node') is None:
            raise ValueError('Empty native hierarchy')
    except (ValueError,ET.ParseError) as exc:
        raise subprocess.SubprocessError('Idle-free probe hierarchy invalid') from exc
    return raw

def ui():
    global _use_idle_free_probe
    if _use_idle_free_probe:
        return probe_ui()
    # Android CLI can return status 0 on ERROR. Remove any prior file first;
    # validate the fresh dump and only then permit host-side XML actions.
    adb('shell','rm','-f','/sdcard/skq-ui.xml')
    result = subprocess.run(
        ['adb','shell','uiautomator','dump','/sdcard/skq-ui.xml'],
        timeout=35,capture_output=True,text=True,
    )
    message = (result.stdout + result.stderr).casefold()
    if 'could not get idle state' in message:
        print('QA accessibility stream busy; switch to read-only idle-free probe',flush=True)
        _use_idle_free_probe = True
        return probe_ui()
    if result.returncode or 'error:' in message or 'dumped to:' not in message:
        raise subprocess.SubprocessError('Android CLI hierarchy dump did not succeed')
    raw = adb('shell','cat','/sdcard/skq-ui.xml')
    root = ET.fromstring(raw)
    if root.tag != 'hierarchy' or root.find('node') is None:
        raise subprocess.SubprocessError('Fresh Android CLI hierarchy is empty')
    return raw

def fresh_ui(attempts=6):
    # Route transitions can briefly have no active accessibility root.
    # Every retry obtains a new validated snapshot; never reuse old XML.
    for attempt in range(attempts):
        try:
            return ui()
        except (ET.ParseError, subprocess.SubprocessError):
            if attempt == attempts - 1:
                raise
            time.sleep(1)

def select_node(nodes,label,kind):
    expected=label.strip().casefold()
    for n in nodes:
        labels=[(n.get(a) or '').strip().casefold() for a in ('text','content-desc','hint')]
        if kind in ('email','password') and n.get('package')==PACKAGE and n.get('class')=='android.widget.EditText' and n.get('enabled')=='true':
            if kind=='password' and n.get('password')=='true':
                return n
            if kind!='password' and n.get('password')!='true' and expected in labels:
                return n
        if kind=='action' and n.get('package')==PACKAGE and n.get('clickable')=='true' and n.get('enabled')=='true' and expected in labels:
            return n
        if kind=='dialog' and n.get('package') in ('android',PACKAGE) and n.get('clickable')=='true' and n.get('enabled')=='true' and expected in labels:
            return n
        if kind=='visible' and expected in labels:
            return n
    return None

def evidence_xml(name,raw):
    # Never echo input values into Actions logs or stored XML diagnostics.
    root=ET.fromstring(raw)
    for n in root.iter('node'):
        if n.get('class')=='android.widget.EditText':
            n.set('text','[redacted]')
    (EVIDENCE/name).write_text(ET.tostring(root,encoding='unicode'))

def wait(label, attempts=12, scroll=False, dialog_action=False, kind='visible'):
    for _ in range(attempts):
        try:
            raw=ui()
            evidence_xml('latest-ui.xml',raw)
            nodes=list(ET.fromstring(raw).iter('node'))
            if not dialog_action or any((n.get('text') or '').casefold()=='spot added' for n in nodes):
                el=select_node(nodes,label,'dialog' if dialog_action else kind)
                if el is not None:
                    bounds=list(map(int,re.findall(r'\d+',el.get('bounds',''))))
                    if len(bounds)==4 and bounds[0]<bounds[2] and bounds[1]<bounds[3]:
                        return ((bounds[0]+bounds[2])//2,(bounds[1]+bounds[3])//2)
        except (ValueError,ET.ParseError,subprocess.SubprocessError):
            pass
        if scroll: adb('shell','input','swipe','450','1770','450','850','420')
        time.sleep(1)
    raise AssertionError('Missing visible element: '+label)

def tap(label, **kwargs):
    x,y=wait(label,**kwargs)
    adb('shell','input','tap',str(x),str(y))

def focused_input(kind):
    nodes=[n for n in ET.fromstring(ui()).iter('node') if n.get('package')==PACKAGE and n.get('class')=='android.widget.EditText' and n.get('focused')=='true']
    if len(nodes)!=1 or (nodes[0].get('password')=='true')!=(kind=='password'):
        raise AssertionError('Expected input did not receive focus: '+kind)
    return nodes[0]

def enter(label,value,kind,**kwargs):
    tap(label,kind=kind,**kwargs)
    before=focused_input(kind).get('text') or ''
    if before and before.strip().casefold()!=label.casefold():
        raise AssertionError('Expected an empty fixture input: '+kind)
    adb('shell','input','text',value)
    after=focused_input(kind).get('text') or ''
    expected=value.replace('%s',' ')
    if kind=='password':
        if len(after)!=len(expected) or after==before:
            raise AssertionError('Password input did not accept the expected fixture length')
    elif after!=expected:
        raise AssertionError('Fixture input value did not match: '+kind)

def ime_shown(stage,attempts=3):
    # A transient read-only ADB failure is not a hidden keyboard. Require an
    # explicit, unambiguous state; never send BACK on failed/unknown diagnostics.
    for attempt in range(attempts):
        try:
            ime=adb('shell','dumpsys','input_method')
            states=set(re.findall(r'\bmInputShown\s*=\s*(true|false)\b',ime))
            if len(states)!=1:
                raise subprocess.SubprocessError('IME state absent or ambiguous')
            return states=={'true'}
        except subprocess.SubprocessError as exc:
            print(f'QA {stage}: IME diagnostic attempt {attempt+1}/{attempts} failed ({type(exc).__name__})',flush=True)
            if attempt==attempts-1:
                raise AssertionError(f'{stage}: IME diagnostic unavailable; no further keyboard action attempted') from exc
            time.sleep(1)

def require_form_foreground(stage):
    raw=fresh_ui()
    evidence_xml(f'{stage}.xml',raw)
    focus,resumed=focus_snapshot()
    if not any(PACKAGE+'/.MainActivity' in line for line in resumed) or not any(n.get('package')==PACKAGE for n in ET.fromstring(raw).iter('node')):
        raise AssertionError(f'{stage}: SkateQuest not foreground')
    return raw

def dismiss_keyboard_if_visible(stage):
    # A bare BACK exits a cold-start deep link when no IME is showing.
    shown=ime_shown(stage)
    print(f'QA {stage}: IME shown={shown}',flush=True)
    if shown:
        require_form_foreground(f'{stage}-before-ime-back')
        # State may change while we obtain the foreground snapshot. Recheck
        # immediately before input, and never retry the input itself.
        if ime_shown(stage+'-pre-back'):
            adb('shell','input','keyevent','4')
            time.sleep(0.5)
            if ime_shown(stage+'-after-back'):
                raise AssertionError(f'{stage}: keyboard still visible after one dismissal')
    require_form_foreground(f'{stage}-before-submit')

def maybe_allow():
    for label in ('While using the app','Allow only while using the app','OK','Got it'):
        try: tap(label,attempts=1); return
        except AssertionError: pass

def deep(route):
    adb('shell','am','start','-W','-a','android.intent.action.VIEW','-d',f'{PACKAGE}:///{route}','-p',PACKAGE)

def assert_boot_ready():
    for attempt in range(15):
        if adb('shell','getprop','sys.boot_completed').strip() == '1' and 'package:' in adb('shell','pm','path','android'):
            return
        time.sleep(2)
    raise AssertionError('Android package manager never became boot-ready')

def focus_snapshot():
    windows=adb('shell','dumpsys','window','windows')
    activities=adb('shell','dumpsys','activity','activities')
    focus=[s.strip() for s in windows.splitlines() if 'mCurrentFocus=' in s or 'mFocusedWindow=' in s]
    resumed=[s.strip() for s in activities.splitlines() if 'topResumedActivity=' in s or 'mResumedActivity:' in s]
    (EVIDENCE/'foreground.txt').write_text('\n'.join(focus+resumed)+'\n')
    return (focus,resumed)

def recover_system_launcher(raw):
    nodes=list(ET.fromstring(raw).iter('node'))
    known_launcher_alert=any(n.get('package')=='android' and n.get('resource-id')=='android:id/alertTitle' and (n.get('text') or '').casefold() in ("quickstep isn't responding","quickstep isn’t responding") for n in nodes)
    if not known_launcher_alert:
        return False
    for n in nodes:
        if n.get('package')=='android' and n.get('resource-id')=='android:id/aerr_close':
            bounds=list(map(int,re.findall(r'\d+',n.get('bounds',''))))
            if len(bounds)==4 and bounds[0]<bounds[2] and bounds[1]<bounds[3]:
                print('QA infrastructure recovery: closing exact Android Quickstep launcher ANR',flush=True)
                adb('shell','input','tap',str((bounds[0]+bounds[2])//2),str((bounds[1]+bounds[3])//2))
                return True
    return False

def dismiss_location_off_warning(raw,focus,resumed):
    # Google APIs AVD may place its own location-off warning over SkateQuest.
    # Dismiss only the exact OS warning, and keep the tested service OFF.
    gms='com.google.android.gms'
    if not any(gms+'/.location.settings.LocationOffWarningActivity' in line
               for line in focus+resumed):
        return False
    nodes=list(ET.fromstring(raw).iter('node'))
    if not any(n.get('package')==gms and n.get('resource-id')==gms+':id/alertTitle'
               and n.get('text')=='No location access' for n in nodes):
        return False
    buttons=[n for n in nodes if n.get('package')==gms
             and n.get('resource-id')=='android:id/button2' and n.get('text')=='Close'
             and n.get('clickable')=='true' and n.get('enabled')=='true']
    if len(buttons)!=1:
        return False
    if adb('shell','cmd','location','is-location-enabled','--user','0').strip()!='false':
        raise AssertionError('Unexpected location state during OS warning')
    coords=list(map(int,re.findall(r'\d+',buttons[0].get('bounds',''))))
    if len(coords)!=4 or coords[0]>=coords[2] or coords[1]>=coords[3]:
        return False
    evidence_xml('system-location-off-warning.xml',raw)
    adb('shell','input','tap',str((coords[0]+coords[2])//2),str((coords[1]+coords[3])//2))
    time.sleep(2)
    if adb('shell','cmd','location','is-location-enabled','--user','0').strip()!='false':
        raise AssertionError('Closing system warning unexpectedly changed location state')
    print('QA closed exact Google location-off warning; location remains disabled',flush=True)
    return True

def launch(route):
    if route is not None:
        deep(route)
        return
    result=adb('shell','cmd','package','resolve-activity','--brief','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER',PACKAGE)
    component=result.strip().splitlines()[-1]
    if not component.startswith(PACKAGE+'/'):
        raise AssertionError('Could not resolve SkateQuest launcher')
    adb('shell','am','start','-W','-n',component)

def launch_foreground(route):
    launch(route)
    recovered=False
    location_warning_dismissed=False
    for attempt in range(8):
        raw=fresh_ui()
        evidence_xml('latest-ui.xml',raw)
        nodes=list(ET.fromstring(raw).iter('node'))
        if any(n.get('package')=='android' and n.get('resource-id')=='android:id/aerr_close' for n in nodes):
            if recovered or not recover_system_launcher(raw):
                raise AssertionError('Android system ANR dialog is blocking the app; see latest UI evidence')
            recovered=True
            time.sleep(2)
            launch(route)
            continue
        focus,resumed=focus_snapshot()
        if route=='weather-spots' and not location_warning_dismissed and dismiss_location_off_warning(raw,focus,resumed):
            location_warning_dismissed=True
            continue
        app_pid=subprocess.run(['adb','shell','pidof',PACKAGE],check=False,timeout=15,capture_output=True,text=True).stdout.strip()
        app_ui=any(n.get('package')==PACKAGE for n in nodes)
        if app_pid and app_ui and any(PACKAGE+'/' in line for line in focus+resumed) and not any('Application Error' in line for line in focus):
            print('QA app foreground established: '+(route or 'launcher'),flush=True)
            return
        time.sleep(2)
    raise AssertionError('SkateQuest did not become foreground; see window and UI evidence')


HERE=Path(__file__).resolve().parent
STATE=json.loads(Path(os.environ['FIXTURE_STATE']).read_text())
SOURCE=Path(os.environ['FIXTURE_VIDEO'])
VIDEO_NAME='SQNativeProofQA.mp4'
VIDEO_PATH='/sdcard/Movies/'+VIDEO_NAME
APK=os.environ.get('QA_APK','/tmp/skq-proof-android.apk')

def snap(name):
    (EVIDENCE/f'{name}.png').write_bytes(adb('exec-out','screencap','-p',binary=True))

def checkpoint(label):
    evidence_xml(f'{label}.xml',fresh_ui())
    snap(label)

def readback(stage):
    # Actual report/review writes originate only in Android UI.
    subprocess.run(['node',str(HERE/'fixture.mjs'),stage],check=True,timeout=90)

def login(account):
    launch_foreground(None)
    try: tap('Dismiss beta notice',kind='action',attempts=3)
    except AssertionError: pass
    wait('Email',kind='email',scroll=True)
    checkpoint('login-ready')
    enter('Email',account['email'],'email',scroll=True)
    enter('Password',account['password'],'password',scroll=True)
    dismiss_keyboard_if_visible('auth')
    tap('Sign In',kind='action',scroll=True)
    wait('HOME',kind='action',attempts=24)
    wait('Yo, @'+account['username'],attempts=24)
    checkpoint('signed-in-home')

def labels(n):
    return [(n.get(attr) or '').strip() for attr in ('text','content-desc','hint')]

def bounds(n):
    p=list(map(int,re.findall(r'\d+',n.get('bounds',''))))
    if len(p)==4 and p[0]<p[2] and p[1]<p[3] and p[0]>=0 and p[1]>=0:
        return tuple(p)
    return None

def tap_node(n):
    p=bounds(n)
    assert p, 'Selected node has invalid bounds'
    adb('shell','input','tap',str((p[0]+p[2])//2),str((p[1]+p[3])//2))

def tap_visible_action(label, scroll=False, attempts=15):
    # React Native Pressable/TouchableOpacity may expose text on a child rather
    # than label on the clickable parent. Derive the nearest matching clickable
    # ancestor from the current semantic tree, never guess coordinates.
    wanted=label.casefold()
    for _ in range(attempts):
        try:
            root=ET.fromstring(ui())
            par={ch:p for p in root.iter() for ch in p}
            choices={}
            for n in root.iter('node'):
                if n.get('package')!=PACKAGE:
                    continue
                exact=any(x.casefold()==wanted for x in labels(n))
                # Some RN card accessibility descriptions merge all descendants.
                # For this fixture's seeded targets, accept only a matching card
                # label and its own upload cue; never select an arbitrary partial match.
                whole=' '.join(labels(n)).casefold()
                bounty_card=(wanted=='ollie' and 'ollie' in whole and 'land it + film it' in whole and 'upload real proof' in whole)
                challenge_card=(wanted=='native qa ollie challenge' and wanted in whole and 'real proof required' in whole and 'submit' in whole)
                moderation_card=(wanted=='moderation' and 'moderation' in whole and 'review user reports' in whole)
                changelog_card=(wanted=='qa winter release' and wanted in whole and 'vqa-2' in whole)
                if not (exact or bounty_card or challenge_card or moderation_card or changelog_card):
                    continue
                cur=n
                while cur is not None and cur.get('package')==PACKAGE:
                    if cur.get('clickable')=='true' and cur.get('enabled')=='true' and bounds(cur):
                        choices[bounds(cur)]=cur
                        break
                    cur=par.get(cur)
            if len(choices)==1:
                tap_node(next(iter(choices.values())))
                return
            if len(choices)>1: raise AssertionError('Ambiguous action: '+label)
        except (ET.ParseError,subprocess.SubprocessError):
            pass
        if scroll: adb('shell','input','swipe','450','1770','450','850','420')
        time.sleep(0.7)
    raise AssertionError('No tappable visible action: '+label)



def reset_login(account):
    adb('shell','am','force-stop',PACKAGE)
    if adb('shell','pm','clear',PACKAGE).strip()!='Success':
        raise AssertionError('Could not clear disposable app state')
    login(account)

def geo(enabled=True):
    adb('shell','pm','grant',PACKAGE,'android.permission.ACCESS_COARSE_LOCATION')
    adb('shell','pm','grant',PACKAGE,'android.permission.ACCESS_FINE_LOCATION')
    adb('shell','cmd','location','set-location-enabled',str(enabled).lower(),'--user','0')
    actual=adb('shell','cmd','location','is-location-enabled','--user','0').strip()
    assert actual==str(enabled).lower(), 'Location state not established'
    if enabled: adb('emu','geo','fix','-122.67','45.63')

def capture_location_state(label):
    # Only the disposable AVD/synthetic account. Capture provider/permission
    # evidence at app request time, not just the pre-install helper's state.
    enabled=adb('shell','cmd','location','is-location-enabled','--user','0').strip()
    providers=adb('shell','dumpsys','location')
    package=adb('shell','dumpsys','package',PACKAGE)
    permissions='\n'.join(line for line in package.splitlines()
                          if 'ACCESS_FINE_LOCATION' in line or 'ACCESS_COARSE_LOCATION' in line)
    (EVIDENCE/f'{label}-location-state.txt').write_text(
        'enabled='+enabled+'\n'+permissions+'\n'+providers)
    return enabled

def open_settings_and_enable():
    tap_visible_action('Open Location Settings')
    for _ in range(15):
        focus=adb('shell','dumpsys','activity','activities')
        if any('com.android.settings/' in line for line in focus.splitlines() if 'topResumedActivity' in line or 'mResumedActivity' in line):
            (EVIDENCE/'settings-foreground.txt').write_text('\n'.join(line for line in focus.splitlines() if 'topResumedActivity' in line or 'mResumedActivity' in line))
            break
        time.sleep(1)
    else: raise AssertionError('Location Settings did not become foreground')
    geo(True)
    assert capture_location_state('settings-enabled')=='true'
    adb('shell','input','keyevent','4')
    wait('Try Again',attempts=15)
    for _ in range(15):
        focus,resumed=focus_snapshot()
        if any(PACKAGE+'/' in line for line in focus+resumed):
            break
        time.sleep(1)
    else: raise AssertionError('SkateQuest did not return from Location Settings')
    assert capture_location_state('before-retry')=='true'
    tap_visible_action('Try Again')

def weather_outcome(nodes):
    texts={n.get('text') for n in nodes if n.get('package')==PACKAGE}
    if 'Weather unavailable' in texts:
        if 'Retry weather' in texts and 'Nearby Skate Spots' in texts:
            return 'unavailable'
        return None
    if any(re.fullmatch(r'-?\d+°F',x or '') for x in texts) and texts.intersection(('Sunny','Cloudy','Rainy')):
        return 'forecast'
    return None

def weather_visible(phase):
    # Distinct stage evidence for recovery, fresh login and relaunch.
    # Allow the screen's bounded sequential request deadlines to settle.
    last_stage=None
    dismissed=False
    for _ in range(50):
        adb('emu','geo','fix','-122.67','45.63')
        try:
            raw=ui()
            nodes=list(ET.fromstring(raw).iter('node'))
            evidence_xml(phase+'-weather-progress.xml',raw)
        except (ET.ParseError,subprocess.SubprocessError):
            time.sleep(2)
            continue
        if any(n.get('package')==PACKAGE and 'Dismiss beta notice' in labels(n) for n in nodes):
            if not dismissed:
                tap_visible_action('Dismiss beta notice')
                dismissed=True
                print('QA dismissed visible beta notice: '+phase,flush=True)
            time.sleep(2)
            continue
        stages=('Checking your location...','Checking the weather...','Loading nearby skate spots...')
        stage=next((n.get('text') for n in nodes if n.get('package')==PACKAGE and n.get('text') in stages),None)
        if stage and stage!=last_stage:
            print('QA '+phase+' stage: '+stage,flush=True)
            last_stage=stage
        if any((n.get('text') or '')=="Couldn't load data" for n in nodes):
            capture_location_state(phase+'-weather-error')
            checkpoint(phase+'-weather-error')
            raise AssertionError('Actual weather or geography input failed: '+phase+'; inspect UI evidence')
        outcome=weather_outcome(nodes)
        if outcome:
            capture_location_state(phase+'-weather-'+outcome)
            checkpoint(phase+'-weather-'+outcome)
            print('QA '+phase+' weather outcome: '+outcome,flush=True)
            return outcome
        time.sleep(2)
    capture_location_state(phase+'-weather-timeout')
    raise AssertionError('Weather API data was not visible: '+phase+'; last stage: '+str(last_stage))

def verify_forecast_retry(phase,outcome,expected_spot):
    if outcome!='unavailable':
        return
    # Nearest/empty text and the Retry button are above the fold in this
    # fixture. Do not swipe down at the top: RefreshControl can fetch again
    # and remove the button before an explicit Retry tap.
    wait(expected_spot,attempts=20)
    checkpoint(phase+'-nearby-during-forecast-outage')
    try:
        tap_visible_action('Retry weather',attempts=1)
    except AssertionError as exc:
        if str(exc)!='No tappable visible action: Retry weather':
            raise
        # A real forecast may have recovered between snapshots. Preserve
        # that evidence but do not claim the explicit action was tested.
        raw=ui()
        if weather_outcome(list(ET.fromstring(raw).iter('node')))!='forecast':
            raise
        evidence_xml(phase+'-forecast-before-retry.xml',raw)
        wait(expected_spot,attempts=20)
        checkpoint(phase+'-forecast-before-retry')
        print('QA '+phase+': actual forecast recovered before Retry tap; explicit Retry not verified',flush=True)
        return
    retry=weather_visible(phase+'-retry')
    wait(expected_spot,attempts=20)
    checkpoint(phase+'-retry-nearby')
    if retry!='forecast':
        raise AssertionError('Actual nearby spots recovered; real forecast still unavailable after Retry: '+phase)
    print('PASS actual Retry weather tap and real forecast: '+phase,flush=True)

def main():
    assert_boot_ready()
    adb('shell','wm','size','1080x2400')
    adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('install','-r',APK)
    readback('before')
    reset_login(STATE['owner'])
    geo(False)
    launch_foreground('weather-spots')
    wait('Location services are off. Turn them on in device settings, then try again.',attempts=20)
    wait('Open Location Settings')
    checkpoint('location-off')
    open_settings_and_enable()
    outcome=weather_visible('recovery')
    wait('No spots found nearby',attempts=20,scroll=True)
    checkpoint('actual-empty')
    verify_forecast_retry('recovery',outcome,'No spots found nearby')
    readback('publish')
    reset_login(STATE['owner'])
    geo()
    launch_foreground('weather-spots')
    outcome=weather_visible('populated')
    wait('QA Nearest Spot',attempts=20)
    verify_forecast_retry('populated',outcome,'QA Nearest Spot')
    wait('QA Second Spot',attempts=12,scroll=True)
    checkpoint('nearest-and-second')
    wait('Shelter unknown',attempts=12)
    wait('QA Third Spot',attempts=12,scroll=True)
    wait('No rating',attempts=12,scroll=True)
    checkpoint('third-no-rating')
    # Distinct cold restart with the same authenticated disposable account.
    adb('shell','am','force-stop',PACKAGE)
    geo()
    launch_foreground('weather-spots')
    outcome=weather_visible('cold-relaunch')
    wait('QA Nearest Spot',attempts=20)
    checkpoint('cold-relaunch-nearest')
    verify_forecast_retry('cold-relaunch',outcome,'QA Nearest Spot')
    readback('relaunch')
    (EVIDENCE/'emulator-location.txt').write_text('Synthetic emulator GPS supplied: lat=45.63 lng=-122.67\n')
    print('PASS actual Android location-off settings action and Retry; enabled GPS/Weather endpoint and disposable PostGIS nearest spots, unknown shelter, null rating and fresh login.')

try:
    main()
except Exception:
    try: readback('diagnostic')
    except Exception as err: print('Diagnostic readback unavailable:',type(err).__name__,file=sys.stderr)
    raise
finally:
    try:
        snap('terminal')
        focus_snapshot()
        try:
            evidence_xml('terminal-ui.xml',fresh_ui())
        except Exception as err:
            print('Terminal fresh hierarchy unavailable:',type(err).__name__,file=sys.stderr)
        logs=adb('logcat','-d','-s','ReactNativeJS','AndroidRuntime')
        for account in STATE.values():
            for k in ('email','password'): logs=logs.replace(account[k],'[synthetic redacted]')
        (EVIDENCE/'logcat.txt').write_text(logs)
    except Exception as e:
        print('Unable to collect one or more final QA artifacts:',type(e).__name__,file=sys.stderr)
