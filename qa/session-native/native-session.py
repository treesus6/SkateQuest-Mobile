import base64, json, re, secrets, subprocess, sys, time, os, urllib.parse
from pathlib import Path
import xml.etree.ElementTree as ET

PACKAGE='com.treesus6.skatequest'
EVIDENCE=Path('/tmp/skq-session-native-evidence')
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
        if kind in ('email','password','spot-name') and n.get('package')==PACKAGE and n.get('class')=='android.widget.EditText' and n.get('enabled')=='true':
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
            if True:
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


SPOT='11111111-1111-4111-8111-111111111111'
data=json.loads(Path(os.environ['QA_USER_FILE']).read_text())
user=data['userId']
assert re.fullmatch('[0-9a-f-]{36}',user)
dburl=os.environ['DB_URL']
parsed=urllib.parse.urlparse(dburl)
assert parsed.hostname in ('127.0.0.1','localhost') and parsed.port==54322, 'refusing nonlocal DB'

def sql(statement):
    return subprocess.check_output(['psql',dburl,'-X','-t','-A','-q','-v','ON_ERROR_STOP=1','-c',statement], text=True,timeout=20).strip()

def session_row(status):
    result=sql(f"select row_to_json(s) from (select id,user_id,spot_id,spot_name,started_timezone,duration_minutes,trick_count,xp_awarded,status,paused_at,paused_total_seconds from skate_activity_sessions where user_id='{user}' and status='{status}' order by started_at desc limit 1) s")
    return json.loads(result) if result else None

def poll(test,label,attempts=15):
    for _ in range(attempts):
        value=test()
        if value: return value
        time.sleep(1)
    raise AssertionError('Backend condition not met: '+label)

def snap(name):
    (EVIDENCE/(name+'.png')).write_bytes(adb('exec-out','screencap','-p',binary=True))
    evidence_xml(name+'.xml',ui())

def login():
    try: tap('Dismiss beta notice',kind='action',attempts=2)
    except AssertionError: pass
    wait('Email',kind='email',scroll=True)
    enter('Email',data['email'],'email',scroll=True)
    enter('Password',data['password'],'password',scroll=True)
    dismiss_keyboard_if_visible('auth')
    tap('Sign In',kind='action',scroll=True)
    wait('HOME',kind='action',attempts=20)
    snap('signed-in-home')

def open_spot(restoring=False):
    launch_foreground('spot-detail?spotId='+SPOT)
    wait('Synthetic QA Skate Spot',attempts=20)
    tap('LOG A SKATE HERE',scroll=True,attempts=15)
    # During recovery Android exposes only the modal tree, not the screen below.
    if restoring:
        wait('Resume your session?',attempts=20)
        snap('resume-session-dialog')
        tap('Resume',kind='dialog',attempts=5)
        wait('SERVER LINKED',attempts=20)
        try: tap('Dismiss beta notice',kind='action',attempts=2)
        except AssertionError: pass
    wait('Active Session',attempts=20)
    snap('spot-session-entry-restored' if restoring else 'spot-session-entry')

def restart_to_spot():
    adb('shell','am','force-stop',PACKAGE)
    open_spot(restoring=True)

def main():
    assert_boot_ready()
    adb('shell','wm','size','1080x2400'); adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('install','-r','/tmp/skq-session-native.apk')
    assert adb('shell','pm','clear',PACKAGE).strip()=='Success'
    # Only the throwaway emulator is cleared.
    launch_foreground(None)
    login()
    open_spot()
    tap('Start session',scroll=True)
    wait('SERVER LINKED',attempts=20)
    started=poll(lambda:session_row('active'),'server session started')
    assert started['spot_id']==SPOT and started['user_id']==user
    sid=started['id']
    tap('Landed one?',scroll=True)
    poll(lambda:(session_row('active') or {}).get('trick_count')==1,'trick saved')
    tap('Pause',scroll=True)
    poll(lambda:(session_row('active') or {}).get('paused_at'),'pause persisted')
    tap('Resume',scroll=True)
    poll(lambda:(session_row('active') or {}).get('paused_at') is None,'resume persisted')
    restart_to_spot()
    resumed=session_row('active')
    assert resumed['id']==sid and resumed['trick_count']==1
    snap('resumed-after-restart')
    # ONLY disposable local fixture clock manipulation, not real user data or app behavior.
    sql(f"update skate_activity_sessions set started_at=now()-interval '4 hours 1 minute 10 seconds',paused_at=null,paused_total_seconds=0 where id='{sid}' and user_id='{user}'")
    restart_to_spot()
    tap('Pause',scroll=True)
    poll(lambda:(session_row('active') or {}).get('paused_at'),'simulated long session paused')
    tap('End',scroll=True)
    wait('End this session?')
    tap('Save & end',attempts=12)
    wait('Session complete',attempts=20)
    completed=poll(lambda:session_row('completed'),'completed history persisted')
    assert completed['id']==sid and 240<=completed['duration_minutes']<=243
    assert completed['xp_awarded']==120 and completed['trick_count']==1 and completed['paused_at'] is None
    assert completed['started_timezone'], 'Native start did not capture local timezone'
    badges=json.loads(sql(f"select coalesce(json_agg(a.name order by a.name),'[]') from user_achievements ua join achievements a on a.id=ua.achievement_id where ua.user_id='{user}'"))
    names={'First Session','Marathon Skater','Rookie'}
    assert names==set(badges),badges  # One real day must not unlock seven-day On Fire.
    xp=sql(f"select xp from profiles where id='{user}'")
    assert int(xp)==420
    assert sql(f"select count(*) from xp_reward_ledger where user_id='{user}' and applied_at is not null")=='4'
    snap('session-complete-real-db')
    tap('Done',attempts=10)
    launch_foreground('achievements')
    wait('60%',attempts=15)
    snap('earned-achievements-ui')
    adb('shell','am','force-stop',PACKAGE)
    launch_foreground('achievements')
    wait('60%',attempts=15)
    snap('earned-achievements-restart')
    # Fresh app state, same synthetic account; proves fresh-login persistence, not second physical device.
    adb('shell','am','force-stop',PACKAGE)
    assert adb('shell','pm','clear',PACKAGE).strip()=='Success'
    launch_foreground(None)
    login()
    launch_foreground('achievements')
    wait('60%',attempts=15)
    snap('earned-achievements-fresh-login')
    print('PASS native UI login, spot Log a Skate Here, real start/trick/pause/resume, restart recovery, four-hour session finish, badges on trophy wall, persisted fresh-login',flush=True)

try:
    main()
except BaseException:
    try:
        focus_snapshot()
        snap('failure')
    except BaseException: pass
    raise
