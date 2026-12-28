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
        raw=ui()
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
    evidence_xml(f'{label}.xml',ui())
    snap(label)

def readback(stage):
    # Only seed-more creates disposable notifications; observations use fresh API login.
    subprocess.run(['node',str(HERE/'fixture.mjs'),stage],check=True,timeout=90)

def login():
    launch_foreground(None)
    try: tap('Dismiss beta notice',kind='action',attempts=3)
    except AssertionError: pass
    wait('Email',kind='email',scroll=True)
    checkpoint('login-ready')
    enter('Email',STATE['email'],'email',scroll=True)
    enter('Password',STATE['password'],'password',scroll=True)
    dismiss_keyboard_if_visible('auth')
    tap('Sign In',kind='action',scroll=True)
    wait('HOME',kind='action',attempts=24)
    wait('Yo, @sq_native_qa',attempts=24)
    checkpoint('signed-in-home')

def resume_home(label):
    adb('shell','am','force-stop',PACKAGE)
    launch_foreground(None)
    try: tap('Dismiss beta notice',kind='action',attempts=3)
    except AssertionError: pass
    wait('HOME',kind='action',attempts=18)
    # Home state is required, not merely app process or deep linked route.
    tap('HOME',kind='action',attempts=3)
    wait('Yo, @sq_native_qa',attempts=15)
    checkpoint(label)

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
                if not (exact or bounty_card or challenge_card):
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


def wait_no_action(label):
    for _ in range(25):
        nodes=list(ET.fromstring(ui()).iter('node'))
        if not any(n.get('package')==PACKAGE and any(x.casefold()==label.casefold() for x in labels(n)) for n in nodes):
            return
        time.sleep(1)
    raise AssertionError('Read action remains visible')

def inbox():
    launch_foreground('notifications')
    wait('ACTIVITY INBOX',attempts=20)
    wait('Notifications',attempts=20)

def main():
    assert_boot_ready()
    adb('shell','wm','size','1080x2400')
    adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('install','-r',APK)
    if adb('shell','pm','clear',PACKAGE).strip()!='Success':
        raise AssertionError('Could not clear QA-only app at start')
    readback('before')
    login()
    inbox()
    wait('Native QA first',attempts=20)
    wait('1 new',attempts=20)
    checkpoint('inbox-first-null')
    tap_visible_action('Read')
    wait('Native QA first',attempts=15)
    wait_no_action('Read')
    readback('after-read')
    # With unchanged live ACL, Delete must visibly fail and preserve the row.
    tap_visible_action('Delete')
    wait('Could not delete notification. Try again.',attempts=20)
    checkpoint('delete-denied')
    readback('denied-delete')
    # Apply exact review-only proposal ONLY to isolated local DB. No app API writes.
    dir=Path(os.environ['FIXTURE_STATE']).parent
    db=os.environ['DB_URL']
    from urllib.parse import urlparse
    parsed=urlparse(db)
    assert parsed.hostname=='127.0.0.1' and parsed.port==54322
    subprocess.run(['psql',db,'-X','--set=ON_ERROR_STOP=1','-f',str(HERE/'delete-grant-proposal.sql')],check=True,timeout=30)
    tap_visible_action('Delete')
    wait('All quiet',attempts=20)
    checkpoint('delete-success')
    readback('after-delete')
    readback('seed-more')
    resume_home('restart-before-all-home')
    inbox()
    wait('Native QA second',attempts=20)
    wait('Native QA third',attempts=20)
    wait('2 new',attempts=20)
    checkpoint('inbox-two-unread')
    readback('before-all')
    tap_visible_action('Mark all read')
    wait_no_action('Read')
    readback('after-all')
    # Real app logout via disposable package reset; verify fresh actual login and persisted read state.
    adb('shell','am','force-stop',PACKAGE)
    if adb('shell','pm','clear',PACKAGE).strip()!='Success':
        raise AssertionError('Could not force genuine second login')
    login()
    inbox()
    wait('Native QA second',attempts=20)
    wait('Native QA third',attempts=20)
    readback('restart-all')
    checkpoint('restart-inbox')
    print('PASS native Android notification UI: null and false unread, single mark, denied Delete preserved, approved disposable fixture Delete, bulk read and persistence after fresh app login.')

try:
    main()
finally:
    try:
        snap('terminal')
        focus_snapshot()
        try:
            evidence_xml('terminal-ui.xml',ui())
        except Exception as err:
            print('Terminal fresh hierarchy unavailable:',type(err).__name__,file=sys.stderr)
        logs=adb('logcat','-d','-s','ReactNativeJS','AndroidRuntime')
        for k in ('email','password'): logs=logs.replace(STATE[k],'[synthetic redacted]')
        (EVIDENCE/'logcat.txt').write_text(logs)
    except Exception as e:
        print('Unable to collect one or more final QA artifacts:',type(e).__name__,file=sys.stderr)
