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
    subprocess.run(['node',str(HERE/'fixture.mjs'),stage],check=True,timeout=90)

def main():
    assert_boot_ready()
    adb('install','-r',APK)
    adb('shell','pm','clear',PACKAGE)
    launch_foreground('daily-quests')
    try:tap('Dismiss beta notice',kind='action',attempts=3)
    except AssertionError: pass
    wait('Email',kind='email',scroll=True)
    enter('Email',STATE['email'],'email',scroll=True)
    # The focused email keyboard clips the password below the visible viewport.
    dismiss_keyboard_if_visible('auth-email')
    enter('Password',STATE['password'],'password',scroll=True)
    dismiss_keyboard_if_visible('auth')
    tap('Sign In',kind='action',scroll=True)
    # AuthGuard restores the original requested route; no synthetic auth injection.
    wait('THE NEXT LEVEL.',attempts=30,scroll=False)
    checkpoint('mission-board')
    for i in range(3):
        tap('CLAIM XP',kind='action',attempts=24,scroll=True)
        time.sleep(2)
    readback('missions')
    checkpoint('bonus-after-claims')
    adb('shell','cmd','location','set-location-enabled','true','--user','0')
    adb('emu','geo','fix','-122.7604865','45.6031142')
    launch_foreground('spot-hunts')
    wait('Mystery skatepark',attempts=20)
    tap('FIND VIRTUAL MARKER',kind='action',scroll=True)
    maybe_allow()
    wait('SCAN · STARTER CHALLENGE',attempts=30,scroll=True)
    print('Virtual marker visible',flush=True)
    tap('SCAN · STARTER CHALLENGE',kind='action',scroll=True)
    wait('Pier Park Skate Park',attempts=24,scroll=False)
    checkpoint('park-discovered')
    readback('hunt')
    adb('shell','am','force-stop',PACKAGE)
    launch_foreground('skate-passport')
    wait('YOUR PRIVATE SKATE HISTORY',attempts=24,scroll=True)
    wait('THIS WEEK · SINCE MONDAY UTC',attempts=24,scroll=True)
    wait('180 active min · 3 sessions',attempts=24,scroll=True)
    wait('6 trick logs · 3 mapped spots',attempts=24,scroll=True)
    checkpoint('weekly-recap-after-restart')
    wait('HUNT STAMPS',attempts=24,scroll=True)
    checkpoint('passport-after-restart')
    readback('hunt')
    print('PASS: signed Android UI authenticated, claimed missions, unlocked bonus, obtained virtual QR, selected park challenge, private passport and exact weekly recap survived restart. Synthetic emulator location and sessions only.',flush=True)

if __name__=='__main__':main()
