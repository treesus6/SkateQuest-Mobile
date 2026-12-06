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

def wait(label, attempts=12, scroll=False, dialog_action=False):
    for _ in range(attempts):
        try:
            raw=ui()
            (EVIDENCE/'latest-ui.xml').write_text(raw)
            nodes=list(ET.fromstring(raw).iter('node'))
            if dialog_action and not any((n.get('text') or '').casefold() == 'spot added' for n in nodes):
                continue
            for el in nodes:
                labels=[(el.get(attr) or '').strip().casefold() for attr in ('text','content-desc')]
                if label.strip().casefold() in labels or (dialog_action and el.get('resource-id') == 'android:id/button1'):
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

def enter(label,value,**kwargs):
    tap(label,**kwargs)
    adb('shell','input','text',value)

def maybe_allow():
    for label in ('While using the app','Allow only while using the app','OK','Got it'):
        try: tap(label,attempts=1); return
        except AssertionError: pass

def deep(route):
    adb('shell','am','start','-W','-a','android.intent.action.VIEW','-d',f'{PACKAGE}:///{route}','-p',PACKAGE)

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
    adb('shell','wm','size','1080x2400')
    adb('shell','wm','density','300')
    adb('shell','input','keyevent','82')
    adb('emu','geo','fix','-122.6716','45.6387')
    adb('install','-r','/tmp/skq-synthetic.apk')
    for permission in ['ACCESS_COARSE_LOCATION','ACCESS_FINE_LOCATION']:
        adb('shell','pm','grant',PACKAGE,'android.permission.'+permission)
    deep('sessions')
    try: tap('Dismiss beta notice',attempts=2)
    except AssertionError: pass
    enter('Email','synthetic@example.test',scroll=True)
    enter('Password','Synthetic-qa-42',scroll=True)
    adb('shell','input','keyevent','4')
    tap('Sign In',scroll=True)
    wait('Synthetic ledge session')
    assert_event('logins','authenticatedReads')
    snap('01-signed-in-sessions')
    tap("I'm In")
    wait("I'm Going")
    assert_event('rsvpWrites')
    adb('shell','am','force-stop',PACKAGE)
    deep('sessions')
    try: tap('Dismiss beta notice',attempts=2)
    except AssertionError: pass
    wait('Synthetic ledge session')
    wait("I'm Going")
    assert_event('rsvpReadbacks')
    snap('02-rsvp-survives-relaunch')
    deep('map')
    tap('Add a skate spot')
    try: tap('Use current location',attempts=3)
    except AssertionError: pass
    maybe_allow()
    enter('Downtown ledges','Synthetic%sQA%sSpot',scroll=True)
    adb('shell','input','keyevent','4')
    tap('SAVE REAL SPOT',scroll=True)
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
        (EVIDENCE/'logcat.txt').write_text(adb('logcat','-d','-s','ReactNativeJS','AndroidRuntime'))
    except Exception as error:
        print('Could not collect one or more QA artifacts:',error,file=sys.stderr)
