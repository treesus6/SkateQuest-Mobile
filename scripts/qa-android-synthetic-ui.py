import json, re, subprocess, sys, time, urllib.request
from pathlib import Path
import xml.etree.ElementTree as ET

PACKAGE='com.treesus6.skatequest'
EVIDENCE=Path('/tmp/skq-synthetic-evidence')
EVIDENCE.mkdir(exist_ok=True)

def adb(*args, binary=False):
    return subprocess.check_output(['adb',*args],timeout=35,text=not binary)

def ui():
    adb('shell','uiautomator','dump','/sdcard/skq-ui.xml')
    return adb('shell','cat','/sdcard/skq-ui.xml')

def select_node(nodes,label,kind):
    expected=label.strip().casefold()
    for n in nodes:
        labels=[(n.get(a) or '').strip().casefold() for a in ('text','content-desc','hint')]
        if kind in ('email','password','spot-name') and n.get('package')==PACKAGE and n.get('class')=='android.widget.EditText' and n.get('enabled')=='true':
            if kind=='password' and n.get('password')=='true':
                return n
            if kind!='password' and n.get('password')!='true' and expected in labels:
                return n
        if kind=='action' and n.get('package')==PACKAGE and n.get('clickable')=='true' and n.get('enabled')=='true' and expected in labels:
            return n
        if kind=='dialog' and n.get('package') in ('android',PACKAGE) and n.get('clickable')=='true' and n.get('enabled')=='true' and (expected in labels or n.get('resource-id')=='android:id/button1'):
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

def dismiss_keyboard_if_visible(stage):
    # A bare BACK exits a cold-start deep link when no IME is showing.
    ime=adb('shell','dumpsys','input_method')
    shown=bool(re.search(r'\bmInputShown\s*=\s*true\b',ime))
    print(f'QA {stage}: IME shown={shown}',flush=True)
    if shown:
        raw=ui()
        evidence_xml(f'{stage}-before-ime-back.xml',raw)
        if not any(n.get('package')==PACKAGE for n in ET.fromstring(raw).iter('node')):
            raise AssertionError(f'{stage}: SkateQuest lost foreground before keyboard dismissal')
        adb('shell','input','keyevent','4')
        time.sleep(0.5)
    raw=ui()
    evidence_xml(f'{stage}-before-submit.xml',raw)
    if not any(n.get('package')==PACKAGE for n in ET.fromstring(raw).iter('node')):
        raise AssertionError(f'{stage}: SkateQuest lost foreground before form submit')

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

def launch_foreground(route):
    deep(route)
    recovered=False
    for attempt in range(8):
        raw=ui()
        evidence_xml('latest-ui.xml',raw)
        nodes=list(ET.fromstring(raw).iter('node'))
        if any(n.get('package')=='android' and n.get('resource-id')=='android:id/aerr_close' for n in nodes):
            if recovered or not recover_system_launcher(raw):
                raise AssertionError('Android system ANR dialog is blocking the app; see latest UI evidence')
            recovered=True
            time.sleep(2)
            deep(route)
            continue
        focus,resumed=focus_snapshot()
        app_pid=subprocess.run(['adb','shell','pidof',PACKAGE],check=False,timeout=15,capture_output=True,text=True).stdout.strip()
        app_ui=any(n.get('package')==PACKAGE for n in nodes)
        if app_pid and app_ui and any(PACKAGE+'/' in line for line in focus+resumed) and not any('Application Error' in line for line in focus):
            print('QA app foreground established: '+route,flush=True)
            return
        time.sleep(2)
    raise AssertionError('SkateQuest did not become foreground; see window and UI evidence')

def upstream():
    with urllib.request.urlopen('http://127.0.0.1:54321/fixture/status', timeout=4) as r:
        return json.load(r)

def assert_event(*events):
    s=upstream()
    for event in events:
        assert s[event]>0,(event,s)

def snap(name):
    (EVIDENCE/f'{name}.png').write_bytes(adb('exec-out','screencap','-p',binary=True))

def main():
    assert_boot_ready()
    adb('shell','wm','size','1080x2400')
    adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('emu','geo','fix','-122.6716','45.6387')
    adb('install','-r','/tmp/skq-synthetic.apk')
    for permission in ['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION']:
        adb('shell','pm','grant',PACKAGE,'android.permission.'+permission)
    launch_foreground('sessions')
    try: tap('Dismiss beta notice',attempts=2)
    except AssertionError: pass
    enter('Email','synthetic@example.test','email',scroll=True)
    enter('Password','Synthetic-qa-42','password',scroll=True)
    dismiss_keyboard_if_visible('auth')
    tap('Sign In',kind='action',scroll=True)
    wait('Synthetic ledge session')
    assert_event('logins','authenticatedReads')
    snap('01-signed-in-sessions')
    tap("I'm In",kind='action')
    wait("I'm Going")
    assert_event('rsvpWrites')
    adb('shell','am','force-stop',PACKAGE)
    launch_foreground('sessions')
    try: tap('Dismiss beta notice',attempts=2)
    except AssertionError: pass
    wait('Synthetic ledge session')
    wait("I'm Going")
    assert_event('rsvpReadbacks')
    snap('02-rsvp-survives-relaunch')
    deep('map')
    tap('Add a skate spot',kind='action')
    try: tap('Use current location',kind='action',attempts=3)
    except AssertionError: pass
    maybe_allow()
    enter('Downtown ledges','Synthetic%sQA%sSpot','spot-name',scroll=True)
    dismiss_keyboard_if_visible('add-spot')
    tap('SAVE REAL SPOT',kind='action',scroll=True)
    wait('Spot added')
    assert_event('spotWrites','detailReads')
    snap('03-spot-read-back')
    print('PASS: authenticated spot write and detail readback', upstream(), flush=True)
    tap('Done',dialog_action=True)
    wait('Open Synthetic QA Spot')
    assert_event('mapReadsAfterWrite')
    snap('04-spot-on-map')
    print('PASS: password sign-in, RSVP persisted after relaunch, spot saved/read back/visible on map against synthetic backend.')
try:
    main()
finally:
    try:
        (EVIDENCE/'fixture-events.json').write_text(json.dumps(upstream(),indent=2)+'\n')
        snap('terminal')
        focus_snapshot()
        (EVIDENCE/'logcat.txt').write_text(adb('logcat','-d','-s','ReactNativeJS','AndroidRuntime'))
    except Exception as error:
        print('Could not collect one or more QA artifacts:',error,file=sys.stderr)
