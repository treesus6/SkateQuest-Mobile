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
    # Only the exact system-owned Quickstep/Pixel Launcher ANR may be dismissed.
    # Keep the real hierarchy and require fresh foreground afterward.
    nodes=list(ET.fromstring(raw).iter('node'))
    titles=[n for n in nodes if n.get('package')=='android'
            and n.get('resource-id')=='android:id/alertTitle']
    known=("quickstep isn't responding","quickstep isn’t responding",
           "pixel launcher isn't responding","pixel launcher isn’t responding")
    if len(titles)!=1 or (titles[0].get('text') or '').casefold() not in known:
        return False
    buttons=[n for n in nodes if n.get('package')=='android'
             and n.get('resource-id')=='android:id/aerr_close'
             and n.get('text')=='Close app'
             and n.get('clickable')=='true' and n.get('enabled')=='true']
    if len(buttons)!=1:
        return False
    bounds=list(map(int,re.findall(r'\d+',buttons[0].get('bounds',''))))
    if len(bounds)!=4 or bounds[0]>=bounds[2] or bounds[1]>=bounds[3]:
        return False
    evidence_xml('system-launcher-anr-before-recovery.xml',raw)
    print('QA infrastructure recovery: closing exact Android launcher ANR: '+titles[0].get('text'),flush=True)
    adb('shell','input','tap',str((bounds[0]+bounds[2])//2),str((bounds[1]+bounds[3])//2))
    return True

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
        if app_pid and app_ui and any(PACKAGE+'/' in line for line in (focus if focus else resumed)) and not any('Application Error' in line for line in focus):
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
                explicit_clip=bool(re.search(r'\bvideo\b.*\b(?:0:0?4|00:04|4 seconds)\b',ls,re.I))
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
            if any(n.get('package')==PACKAGE and 'VIDEO SELECTED' in labels(n) for n in nodes):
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
    raise AssertionError('Picker never returned to native SkateTV VIDEO SELECTED')

def sign_in(account):
    adb('shell','am','force-stop',PACKAGE)
    assert adb('shell','pm','clear',PACKAGE).strip()=='Success'
    launch_foreground('skate-tv')
    try:tap('Dismiss beta notice',kind='action',attempts=3)
    except AssertionError:pass
    enter('Email',account['email'],'email',scroll=True)
    dismiss_keyboard_if_visible('auth-email')
    enter('Password',account['password'],'password',scroll=True)
    dismiss_keyboard_if_visible('auth')
    tap_visible_action('Sign In',scroll=True)
    wait('POST CLIP',attempts=30)
    checkpoint('signed-in-'+account['username'])

def title_input(value):
    # Locate exact placeholder in the real accessible TextInput.
    enter('What happened in this clip?',value,'email',scroll=True)
    dismiss_keyboard_if_visible('clip-title')

def main():
    assert_boot_ready()
    adb('shell','wm','size','1080x2400')
    adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('install','-r',APK)
    stage_video()
    sign_in(STATE['owner'])
    tap_visible_action('POST CLIP')
    tap_visible_action('CHOOSE A REAL SKATE VIDEO')
    picker_video()
    wait_preview()
    checkpoint('native-video-selected')
    title_input('QA%sNative%sMP4')
    tap_visible_action('UPLOAD REAL CLIP',scroll=True)
    # The current app confirms storage/row save, not unconditional public visibility.
    wait('Clip saved',attempts=40)
    wait('Your upload was confirmed. Visibility depends on moderation.',attempts=10)
    checkpoint('native-post-success')
    readback('owner')
    tap('OK',kind='dialog',attempts=5)
    adb('shell','am','force-stop',PACKAGE)
    launch_foreground('skate-tv')
    wait('QA Native MP4',attempts=24,scroll=True)
    checkpoint('owner-after-cold-relaunch')
    readback('owner')
    sign_in(STATE['peer'])
    wait('QA Native MP4',attempts=24,scroll=True)
    checkpoint('peer-visible')
    tap_visible_action('WATCH IN APP',scroll=True)
    wait('CLOSE PLAYER',attempts=20,scroll=True)
    time.sleep(1)
    checkpoint('peer-player')
    (EVIDENCE/'media-codecs.txt').write_text(adb('shell','dumpsys','media.codec'))
    readback('peer')
    tap_visible_action('CLOSE PLAYER',scroll=True)
    tap_visible_action('Report clip',scroll=True)
    wait('Report this clip',scroll=True)
    tap_visible_action('Spam',scroll=True)
    enter('What happened?', 'QA%snative%sreport','email',scroll=True)
    dismiss_keyboard_if_visible('clip-report')
    tap_visible_action('Submit clip report',scroll=True)
    wait('Clip report confirmed. Moderators can review it.',attempts=20,scroll=True)
    checkpoint('peer-report-confirmed')
    readback('peer-report')
    tap_visible_action('Block skater',scroll=True)
    tap_visible_action('Confirm block',scroll=True)
    readback('peer-block')
    adb('shell','am','force-stop',PACKAGE)
    launch_foreground('skate-tv')
    wait('Blocked skaters (1)',attempts=24)
    checkpoint('peer-block-after-cold-relaunch')
    readback('peer-block')
    tap_visible_action('Blocked skaters (1)')
    tap_visible_action('Unblock skater',scroll=True)
    tap_visible_action('Confirm unblock',scroll=True)
    wait('Blocked skaters (0)',attempts=20)
    wait('QA Native MP4',attempts=24,scroll=True)
    checkpoint('peer-unblock-visible')
    readback('peer-unblock')
    print('PASS native signed APK real system picker, video post, owner bytes and fresh peer feed/view RPC after restart; playback codec evidence retained separately.',flush=True)

try:
    main()
finally:
    try:
        snap('terminal')
        focus_snapshot()
        evidence_xml('terminal-ui.xml',fresh_ui())
        logs=adb('logcat','-d','-s','ReactNativeJS','AndroidRuntime')
        for account in STATE.values():
            for k in ('email','password'): logs=logs.replace(account[k],'[synthetic redacted]')
        (EVIDENCE/'logcat.txt').write_text(logs)
        if re.search(r'FATAL EXCEPTION|Fatal signal|ANR in com\\.treesus6\\.skatequest',logs): raise AssertionError('Fatal native log marker')
    except AssertionError: raise
    except Exception as e:
        print('Unable to collect final QA diagnostics:',type(e).__name__,file=sys.stderr)

