import json, re, subprocess, sys, time, urllib.request
from pathlib import Path
import xml.etree.ElementTree as ET

PACKAGE='com.treesus6.skatequest'
EVIDENCE=Path('/tmp/skq-synthetic-evidence')
EVIDENCE.mkdir(exist_ok=True)

def adb(*args, binary=False):
    return subprocess.check_output(['adb',*args],timeout=35,text=not binary)

def ui():
    # A failed dump leaves the previous XML on disk. Never read that as fresh UI.
    destination='/sdcard/skq-ui.xml'
    adb('shell','rm','-f',destination)
    result=adb('shell','uiautomator','dump',destination)
    if 'dumped to:' not in result.lower():
        raise ValueError('UI Automator did not return a fresh hierarchy')
    return adb('shell','cat',destination)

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
    for attempt in range(8):
        try:
            raw=ui()
            evidence_xml('latest-ui.xml',raw)
            nodes=list(ET.fromstring(raw).iter('node'))
        except (ValueError,ET.ParseError,subprocess.SubprocessError):
            time.sleep(1)
            continue
        if any(n.get('package')=='android' and n.get('resource-id')=='android:id/aerr_close' for n in nodes):
            if recovered or not recover_system_launcher(raw):
                raise AssertionError('Android system ANR dialog is blocking the app; see latest UI evidence')
            recovered=True
            time.sleep(2)
            launch(route)
            continue
        focus,resumed=focus_snapshot()
        app_pid=subprocess.run(['adb','shell','pidof',PACKAGE],check=False,timeout=15,capture_output=True,text=True).stdout.strip()
        app_ui=any(n.get('package')==PACKAGE for n in nodes)
        if app_pid and app_ui and any(PACKAGE+'/' in line for line in focus+resumed) and not any('Application Error' in line for line in focus):
            print('QA app foreground established: '+(route or 'launcher'),flush=True)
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

def await_post_done_map():
    # No touches or deep links here: only navigation caused by the app's Done action may pass.
    started=time.monotonic()
    snap('03b-immediately-after-done')
    last='no usable hierarchy'
    for attempt in range(8):
        try:
            raw=ui()
            evidence_xml(f'post-done-{attempt+1:02}.xml',raw)
            nodes=list(ET.fromstring(raw).iter('node'))
            state=upstream()
            home=select_node(nodes,'HOME','action')
            map_tab=select_node(nodes,'MAP','action')
            spot=select_node(nodes,'Open Synthetic QA Spot','visible')
            map_add=select_node(nodes,'Add a skate spot','action')
            last=f"home-selected={home is not None and home.get('selected')=='true'} map-selected={map_tab is not None and map_tab.get('selected')=='true'} map-add={map_add is not None} spot={spot is not None} map-read-after-write={state['mapReadsAfterWrite']}"
            print(f'QA after Done +{time.monotonic()-started:.1f}s: {last}',flush=True)
            if attempt in (0,2,5) or (spot is not None and map_add is not None):
                snap(f'post-done-{attempt+1:02}')
            if spot is not None and map_add is not None and state['mapReadsAfterWrite']>0:
                return
        except (ValueError,ET.ParseError,subprocess.SubprocessError) as err:
            print(f'QA after Done hierarchy attempt {attempt+1} unavailable: {type(err).__name__}',flush=True)
        time.sleep(2)
    raise AssertionError('Done did not automatically return to a refreshed map: '+last)

def main():
    assert_boot_ready()
    adb('shell','wm','size','1080x2400')
    adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('emu','geo','fix','-122.6716','45.6387')
    adb('install','-r','/tmp/skq-synthetic.apk')
    if adb('shell','pm','clear',PACKAGE).strip()!='Success':
        raise AssertionError('Could not clear QA APK state before ordinary launch')
    for permission in ['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION']:
        adb('shell','pm','grant',PACKAGE,'android.permission.'+permission)
    # Fresh ordinary launcher, before any deep link can restore a route.
    launch_foreground(None)
    try: tap('Dismiss beta notice',kind='action',attempts=2)
    except AssertionError: pass
    wait('Email',kind='email',scroll=True)
    evidence_xml('01-launcher-sign-in.xml',ui())
    snap('01-launcher-sign-in')
    enter('Email','synthetic@example.test','email',scroll=True)
    enter('Password','Synthetic-qa-42','password',scroll=True)
    dismiss_keyboard_if_visible('auth')
    tap('Sign In',kind='action',scroll=True)
    # The previous run checked the counter immediately after the UI tap.
    # Wait for asynchronous auth before treating a zero count as a failure.
    deadline=time.monotonic()+30
    while time.monotonic()<deadline:
        state=upstream()
        if state['logins'] or state['authRejected']:
            break
        time.sleep(0.5)
    state=upstream()
    if not state['logins']:
        evidence_xml('02-sign-in-not-confirmed.xml',ui())
        snap('02-sign-in-not-confirmed')
        raise AssertionError(f"Fixture sign-in did not complete: attempts={state['authAttempts']}, rejected={state['authRejected']}")
    # The prior run's screenshot proved signed-in Home was visible, but the
    # animated Home hierarchy never idled. This test is specifically for
    # Referrals; open that route and require the signed backend read there.
    snap('02-after-auth-response')
    print('Fixture accepted login; checking authenticated Referrals route',flush=True)
    launch_foreground('referral')
    wait('Referrals')
    wait('No referral codes yet')
    assert_event('referralReads')
    snap('03-empty-referrals')
    tap('Create first code')
    wait('Create Referral')
    enter('e.g. SHRED25','REFQA42','spot-name')
    dismiss_keyboard_if_visible('referral')
    x,y=wait('Create Code',kind='action')
    # The fixed 1080x2400 emulator's three-button system bar starts at y=2310.
    # Refuse to send a click there, even if stale or clipped layout exposes it.
    if y>=2310:
        snap('04-submit-overlaps-system-navigation')
        raise AssertionError(f'Create Code overlaps Android navigation: y={y}')
    adb('shell','input','tap',str(x),str(y))
    deadline=time.monotonic()+20
    while time.monotonic()<deadline and not upstream()['referralWrites']:
        time.sleep(0.5)
    assert_event('referralWrites')
    try:
        wait('Referral code created!',attempts=2)
    except AssertionError:
        pass
    else:
        tap('OK',kind='dialog')
    wait('REFQA42')
    assert_event('referralReadbacks')
    prior_reads=upstream()['referralReadbacks']
    snap('04-code-created')
    adb('shell','am','force-stop',PACKAGE)
    launch_foreground('referral')
    try: tap('Dismiss beta notice',attempts=2)
    except AssertionError: pass
    wait('REFQA42')
    nodes=list(ET.fromstring(ui()).iter('node'))
    assert select_node(nodes,'No referral codes yet','visible') is None
    assert select_node(nodes,'Could not load referrals','visible') is None
    events=upstream()
    assert events['referralWrites']==1 and events['referralReadbacks']>prior_reads and events['legacyReferralReads']==0,events
    snap('05-referral-after-restart')
    print('PASS: signed-in referral created and reloaded from isolated backend after restart',flush=True)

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
