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
    # This script is read-only after setup. All actual media/proof writes are Android UI.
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

def stage_video():
    # Fresh emulator; one and only one synthetic Movie file is created.
    # This is a real Android MediaStore object, not an app-injected file path.
    adb('shell','mkdir','-p','/sdcard/Movies')
    adb('push',str(SOURCE),VIDEO_PATH)
    adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+VIDEO_PATH)
    for _ in range(20):
        try:
            entries=adb('shell','content','query','--uri','content://media/external/video/media','--projection','_id:_display_name')
            if VIDEO_NAME in entries:
                rows=[l for l in entries.splitlines() if l.startswith('Row:')]
                assert len(rows)==1 and VIDEO_NAME in rows[0], 'MediaStore must contain only our one synthetic video'
                (EVIDENCE/'mediastore.txt').write_text(entries)
                return
        except subprocess.SubprocessError:
            pass
        time.sleep(1)
    raise AssertionError('Synthetic video not confirmed in emulator MediaStore')

def is_picker_package(pkg):
    # Android system Photo Picker and DocumentsUI variants across AOSP/Google APIs.
    return bool(pkg and (
        pkg in ('com.android.documentsui','com.google.android.documentsui','com.android.providers.media.module','com.google.android.providers.media.module','com.android.providers.media','com.google.android.providers.media','com.android.photopicker','com.google.android.photopicker')
        or 'photopicker' in pkg
    ))

def picker_video():
    for attempt in range(24):
        try:
            root=ET.fromstring(ui())
            nodes=list(root.iter('node'))
            par={ch:p for p in root.iter() for ch in p}
            candidates={}
            for n in nodes:
                if not is_picker_package(n.get('package')) or not bounds(n):
                    continue
                ls=' '.join(labels(n))
                name_match=VIDEO_NAME.casefold() in ls.casefold() or 'sqnativeproofqa' in ls.casefold()
                # Current picker accessibility commonly labels the actual media
                # grid item "Video, [date], 0:01". Do not tap generic Videos tabs.
                explicit_clip=bool(re.search(r'\bvideo\b.*\b(?:0:0?1|00:01|1 second)\b',ls,re.I))
                thumbnail=n.get('resource-id','').split('/')[-1] in ('icon_thumbnail','media_thumbnail','thumbnail')
                # Avoid selecting generic headings or tabs; a unique thumbnail
                # is valid evidence because MediaStore contains exactly one item.
                if not (name_match or explicit_clip or thumbnail): continue
                cur=n
                while cur is not None and is_picker_package(cur.get('package')):
                    if cur.get('clickable')=='true' and cur.get('enabled')=='true' and bounds(cur):
                        candidates[bounds(cur)]=cur
                        break
                    cur=par.get(cur)
            if len(candidates)==1:
                checkpoint('picker-one-video-'+str(attempt))
                tap_node(next(iter(candidates.values())))
                return
            if len(candidates)>1: raise AssertionError('Ambiguous picker (more than one candidate video)')
        except (ET.ParseError,subprocess.SubprocessError):
            pass
        time.sleep(0.8)
    raise AssertionError('Android picker did not expose the one MediaStore fixture clip semantically; inspect terminal evidence')

def wait_preview():
    # Some Android pickers return automatically; others present a confirm button.
    # Confirm only an explicitly visible action in a known picker package after selecting the file.
    for attempt in range(22):
        try:
            root=ET.fromstring(ui())
            nodes=list(root.iter('node'))
            if any(n.get('package')==PACKAGE and 'Preview' in labels(n) for n in nodes):
                return
            choices={}
            for n in nodes:
                if is_picker_package(n.get('package')) and n.get('enabled')=='true' and n.get('clickable')=='true' and bounds(n):
                    if any(re.fullmatch(r'(?:add|select|done|use video|continue|add\s*\(1\)|select\s*\(1\))',x,re.I) for x in labels(n)):
                        choices[bounds(n)]=n
            if len(choices)==1:
                tap_node(next(iter(choices.values())))
            if len(choices)>1: raise AssertionError('Ambiguous Android picker confirmation')
        except (ET.ParseError,subprocess.SubprocessError):
            pass
        time.sleep(0.8)
    raise AssertionError('Picker never returned to native upload Preview')

def upload(kind):
    assert kind in ('Bounty','Challenge')
    wait('Upload Media',attempts=15)
    wait('Choose Media Type')
    wait('This is proof for a real skate challenge, so a video clip is required.')
    checkpoint(kind.lower()+'-upload-screen')
    tap_visible_action('Video from Gallery')
    picker_video()
    wait_preview()
    wait('Ollie',attempts=10)
    checkpoint(kind.lower()+'-preview')
    tap_visible_action('Submit '+kind+' Proof',scroll=True)
    success=kind+' proof uploaded and sent to the Judge’s Booth. '+kind+' XP is awarded only after community approval.'
    # Error dialog or deprecation is not a success. Actual read-back is mandatory.
    wait(success,attempts=40)
    checkpoint(kind.lower()+'-success')
    readback('after-'+kind.lower())
    tap('OK',kind='dialog',attempts=5)

def main():
    assert_boot_ready()
    adb('shell','wm','size','1080x2400')
    adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('install','-r',APK)
    if adb('shell','pm','clear',PACKAGE).strip()!='Success':
        raise AssertionError('Could not clear QA APK at start')
    stage_video()
    readback('before')
    login()
    # First bounty navigation through actual ordinary Home screen; no deep link shortcut.
    tap_visible_action('OPEN BOARD',scroll=True,attempts=20)
    wait('LIVE TRICK BOUNTIES')
    tap_visible_action('Ollie',scroll=True)
    upload('Bounty')
    resume_home('restart-after-bounty-home')
    readback('restart-bounty')
    # The policy hides the fixture official bounty after its pending submission.
    # Re-enter the actual Bounty Board route after proving ordinary restart.
    launch_foreground('bounty-board')
    wait('THE WALL IS CLEAR',scroll=True)
    checkpoint('official-bounty-hidden')
    # Reset local app state to force a second real login while server data remains.
    # No user or device data: disposable emulator, local QA package only.
    adb('shell','am','force-stop',PACKAGE)
    if adb('shell','pm','clear',PACKAGE).strip()!='Success':
        raise AssertionError('Could not clear QA APK before genuine re-login')
    login()
    readback('restart-bounty')
    # Challenges has a registered public route; use route only after ordinary
    # launcher login, then choose its real card rather than shortcut UploadMedia.
    launch_foreground('challenges')
    wait('Native QA Ollie challenge',scroll=True)
    tap_visible_action('Native QA Ollie challenge',scroll=True)
    upload('Challenge')
    resume_home('restart-after-both-home')
    readback('restart-both')
    print('PASS native Android: ordinary sign-in, Home bounty card, system gallery picker, bounty and challenge proof with real Storage and database readback, second app login, restart persistence.')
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
        # Retain JS/Android logs, scrub temporary fixture password and email only.
        logs=adb('logcat','-d','-s','ReactNativeJS','AndroidRuntime')
        for k in ('email','password'): logs=logs.replace(STATE[k],'[synthetic redacted]')
        (EVIDENCE/'logcat.txt').write_text(logs)
    except Exception as e:
        print('Unable to collect one or more final QA artifacts:',type(e).__name__,file=sys.stderr)
