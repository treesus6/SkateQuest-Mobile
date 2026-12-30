const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

// Exercise the real shell script. Only the external Android device and
// twenty-second settling delay are replaced; file collection and gates are real.
function runSmoke(scenario) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'android-smoke-test-'));
  const bin = path.join(root, 'bin');
  const evidence = path.join(root, 'evidence');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'adb'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2).join(' ');
const stateFile = process.env.FAKE_ANDROID_STATE;
let state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile)) : { starts: 0, alive: false, launcherRecoveries: 0 };
const second = () => state.starts === 2;
if (args === 'wait-for-device') {}
else if (args === 'shell getprop sys.boot_completed') console.log('1');
else if (args === 'shell getprop ro.kernel.qemu') console.log(process.env.FAKE_ANDROID_SCENARIO === 'launcher3-physical' ? '0' : '1');
else if (args === 'shell pm list packages com.android.settings') console.log('package:com.android.settings');
else if (args.startsWith('install -r ')) console.log('Success');
else if (args === 'shell pm path com.treesus6.skatequest') console.log('package:/data/app/base.apk');
else if (args === 'logcat -c') {}
else if (args === 'shell am force-stop com.treesus6.skatequest') state.alive = false;
else if (args === 'shell am force-stop com.android.launcher3') state.launcherRecoveries++;
else if (args.startsWith('shell cmd package resolve-activity ')) console.log('com.treesus6.skatequest/.MainActivity');
else if (args === 'shell am start -W -n com.treesus6.skatequest/.MainActivity') {
  state.starts++;
  state.focusReads = 0;
  state.alive = true;
  console.log(second() && process.env.FAKE_ANDROID_SCENARIO === 'start-error' ? 'Status: error' : 'Status: ok');
  console.log('LaunchState: COLD');
  console.log('Activity: com.treesus6.skatequest/.MainActivity');
} else if (args === 'shell pidof com.treesus6.skatequest') {
  if (!state.alive) process.exitCode = 1;
  else console.log(2000 + state.starts);
} else if (args === 'shell dumpsys activity activities' || args === 'shell dumpsys window windows') {
  if (second() && process.env.FAKE_ANDROID_SCENARIO === 'window-error' && args === 'shell dumpsys window windows') process.exit(1);
  const app = second() && process.env.FAKE_ANDROID_SCENARIO === 'background' ? 'com.android.launcher' : 'com.treesus6.skatequest';
  const scenario = process.env.FAKE_ANDROID_SCENARIO;
  if (args === 'shell dumpsys window windows') state.focusReads = (state.focusReads || 0) + 1;
  const launcher3Overlay = ['launcher3-recover', 'launcher3-physical', 'launcher3-recovery-fatal', 'launcher3-before-fatal'].includes(scenario) && state.launcherRecoveries === 0 || scenario === 'launcher3-persistent';
  const appAnr = scenario === 'app-anr' || (scenario === 'focus-shift' && state.focusReads >= 2);
  const similarLauncher = scenario === 'similar-launcher';
  // The activity can be resumed while a system ANR dialog covers it.
  const transientOverlay = scenario === 'transient-dialog' && state.focusReads === 1;
  const overlay = transientOverlay || second() && (process.env.FAKE_ANDROID_SCENARIO === 'system-dialog' ||
    (process.env.FAKE_ANDROID_SCENARIO === 'activity-dialog' && args === 'shell dumpsys activity activities') ||
    (process.env.FAKE_ANDROID_SCENARIO === 'window-dialog' && args === 'shell dumpsys window windows'));
  if (!(second() && (['missing-focus', 'input-focus', 'input-dialog'].includes(process.env.FAKE_ANDROID_SCENARIO) ||
    (['activity-focus', 'activity-dialog'].includes(process.env.FAKE_ANDROID_SCENARIO) && args === 'shell dumpsys window windows')))) {
    console.log('mCurrentFocus=Window{ ' + (launcher3Overlay ? 'Application Not Responding: com.android.launcher3' : appAnr ? 'Application Not Responding: com.treesus6.skatequest/.MainActivity' : similarLauncher ? 'Application Not Responding: com.android.launcher3.fake' : overlay ? 'Application Not Responding: com.google.android.apps.nexuslauncher' : app + '/.MainActivity') + ' }');
  }
  console.log('mFocusedApp=ActivityRecord{ com.treesus6.skatequest/.MainActivity }');
  console.log('topResumedActivity=ActivityRecord{ ' + app + '/.MainActivity }');
} else if (args === 'shell dumpsys input') {
  if (second() && process.env.FAKE_ANDROID_SCENARIO === 'input-focus') console.log('FocusedWindow: name=com.treesus6.skatequest/.MainActivity');
  else if (second() && process.env.FAKE_ANDROID_SCENARIO === 'input-dialog') console.log('FocusedWindow: name=Application Not Responding: com.google.android.apps.nexuslauncher');
} else if (args === 'logcat -d -v time') {
  if (second() && process.env.FAKE_ANDROID_SCENARIO === 'logcat-error') { console.log('partial log before device disconnected'); process.exit(1); }
  if (!(second() && process.env.FAKE_ANDROID_SCENARIO === 'empty-logcat')) console.log('ActivityTaskManager: Displayed com.treesus6.skatequest/.MainActivity');
  if ((second() && process.env.FAKE_ANDROID_SCENARIO === 'fatal') || (process.env.FAKE_ANDROID_SCENARIO === 'launcher3-recovery-fatal' && state.launcherRecoveries > 0) || (process.env.FAKE_ANDROID_SCENARIO === 'launcher3-before-fatal' && state.launcherRecoveries === 0)) console.log('ReactNativeJS: TypeError: relaunch crashed');
} else if (args === 'exec-out screencap -p') process.stdout.write(Buffer.alloc(1200, (process.env.FAKE_ANDROID_SCENARIO === 'launcher3-recover' && !state.launcherRecoveries) || (process.env.FAKE_ANDROID_SCENARIO === 'transient-dialog' && (state.focusReads || 0) < 2) ? 2 : 1));
else throw new Error('Unexpected adb command: ' + args);
fs.writeFileSync(stateFile, JSON.stringify(state));
`, { mode: 0o755 });
  const result = spawnSync('bash', [path.join(__dirname, 'android-smoke.sh')], {
    encoding: 'utf8',
    timeout: 20000,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      SMOKE_EVIDENCE_DIR: evidence,
      FAKE_ANDROID_STATE: path.join(root, 'state.json'),
      FAKE_ANDROID_SCENARIO: scenario,
    },
  });
  return { result, root, evidence, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('requires two launches and retains separate cold and relaunch evidence', () => {
  const run = runSmoke('success');
  try {
    assert.equal(run.result.status, 0, run.result.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(run.root, 'state.json'))).starts, 2);
    for (const name of ['skatequest-cold-start.txt', 'skatequest-startup.png', 'skatequest-relaunch-evidence/skatequest-relaunch-start.txt', 'skatequest-relaunch-evidence/skatequest-startup.png']) {
      assert.ok(fs.statSync(path.join(run.evidence, name)).size > 0, name);
    }
  } finally { run.cleanup(); }
});

for (const scenario of ['start-error', 'background', 'fatal', 'system-dialog', 'window-dialog', 'missing-focus', 'input-dialog', 'activity-dialog', 'logcat-error', 'empty-logcat']) {
  test(`rejects relaunch ${scenario} even after a successful cold launch`, () => {
    const run = runSmoke(scenario);
    try {
      assert.equal(run.result.error, undefined);
      assert.notEqual(run.result.status, null, run.result.stderr);
      assert.notEqual(run.result.status, 0, run.result.stdout);
      assert.match(run.result.stdout + run.result.stderr, /FAIL:/);
      assert.ok(fs.statSync(path.join(run.evidence, 'skatequest-cold-start.txt')).size > 0);
      assert.ok(fs.statSync(path.join(run.evidence, 'skatequest-relaunch-evidence/skatequest-relaunch-start.txt')).size > 0);
    } finally { run.cleanup(); }
  });
}


test('accepts InputDispatcher focused window when WindowManager omits mCurrentFocus', () => {
  const run = runSmoke('input-focus');
  try {
    assert.equal(run.result.status, 0, run.result.stderr);
    assert.match(fs.readFileSync(path.join(run.evidence, 'skatequest-relaunch-evidence/input-focus.txt'), 'utf8'), /FocusedWindow:.*com\.treesus6\.skatequest/);
  } finally { run.cleanup(); }
});

test('accepts a real focused window reported only by activity diagnostics', () => {
  const run = runSmoke('activity-focus');
  try {
    assert.equal(run.result.status, 0, run.result.stderr);
    assert.match(fs.readFileSync(path.join(run.evidence, 'skatequest-relaunch-evidence/activities.txt'), 'utf8'), /mCurrentFocus=.*com\.treesus6\.skatequest/);
  } finally { run.cleanup(); }
});

test('accepts activity diagnostics if WindowManager dumpsys exits unsuccessfully', () => {
  const run = runSmoke('window-error');
  try {
    assert.equal(run.result.status, 0, run.result.stderr);
    assert.ok(fs.statSync(path.join(run.evidence, 'skatequest-relaunch-evidence/skatequest-startup.png')).size > 1000);
  } finally { run.cleanup(); }
});


test('recovers one explicitly identified AOSP launcher3 ANR in the emulator, then requires two verified app launches', () => {
  const run = runSmoke('launcher3-recover');
  try {
    assert.equal(run.result.status, 0, run.result.stderr);
    const state = JSON.parse(fs.readFileSync(path.join(run.root, 'state.json')));
    assert.equal(state.launcherRecoveries, 1);
    assert.equal(state.starts, 3);
    assert.equal(fs.readFileSync(path.join(run.evidence, 'skatequest-startup.png'))[0], 1);
    assert.match(fs.readFileSync(path.join(run.evidence, 'launcher3-anr-focus.txt'), 'utf8'), /Application Not Responding: com\.android\.launcher3/);
  } finally { run.cleanup(); }
});

for (const [scenario, recoveries] of [['launcher3-physical', 0], ['launcher3-persistent', 1], ['app-anr', 0], ['similar-launcher', 0], ['launcher3-recovery-fatal', 1], ['launcher3-before-fatal', 1], ['focus-shift', 0]]) {
  test('rejects ' + scenario + ' without ignoring focus/fatal gate', () => {
    const run = runSmoke(scenario);
    try {
      assert.notEqual(run.result.status, null, run.result.stderr);
      assert.notEqual(run.result.status, 0, run.result.stdout);
      assert.equal(JSON.parse(fs.readFileSync(path.join(run.root, 'state.json'))).launcherRecoveries, recoveries);
      assert.match(run.result.stdout + run.result.stderr, /FAIL:/);
    } finally { run.cleanup(); }
  });
}

test('records the app after a transient launcher dialog clears, not the earlier covered screen', () => {
  const run = runSmoke('transient-dialog');
  try {
    assert.equal(run.result.status, 0, run.result.stderr);
    for (const directory of [run.evidence, path.join(run.evidence, 'skatequest-relaunch-evidence')]) {
      assert.equal(fs.readFileSync(path.join(directory, 'skatequest-startup.png'))[0], 1);
    }
  } finally { run.cleanup(); }
});
