const { execFileSync } = require('child_process');
const fs = require('fs');

const dir = process.argv[2];
const PKG = 'com.convoreal.app';
const sleep = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function adb(command, quiet = false) {
  try {
    return execFileSync('adb', ['shell', command], {
      encoding: 'utf8',
      timeout: 40000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    if (!quiet) console.log(`  adb failed: ${command.slice(0, 80)}`);
    return `${error.stdout ?? ''}`.trim();
  }
}

const phase = (name) => {
  fs.writeFileSync(`${dir}/phase`, name);
  console.log(`- ${name}`);
};
const alive = () => adb(`pidof ${PKG}`, true);

function nodes() {
  adb('uiautomator dump /sdcard/w.xml >/dev/null 2>&1', true);
  const xml = adb('cat /sdcard/w.xml', true);
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => ({
    id: /resource-id="([^"]*)"/.exec(n)?.[1] ?? '',
    text: /\btext="([^"]*)"/.exec(n)?.[1] ?? '',
    label: /content-desc="([^"]*)"/.exec(n)?.[1] ?? '',
    box: (/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n) ?? [])
      .slice(1)
      .map(Number),
  }));
}

function find(match, tries = 12) {
  for (let i = 0; i < tries; i += 1) {
    const list = nodes();
    const hit = list.find(match);
    if (hit) return hit;
    const wait = list.find((n) => /^(Wait|Close app)$/.test(n.text));
    if (wait) tapBox(wait.box);
    sleep(1500);
  }
  return null;
}

function tapBox([a, b, c, d]) {
  adb(`input tap ${Math.round((a + c) / 2)} ${Math.round((b + d) / 2)}`);
}

let layout = null;
function readLayout() {
  if (layout) return;
  if (!find((n) => n.id === 'case-seed')) throw new Error('test screen missing');
  layout = nodes();
}

function tap(match, wait = 1200) {
  readLayout();
  const hit = layout.find(match);
  if (!hit) throw new Error('button missing');
  tapBox(hit.box);
  sleep(wait);
}
const press = (name, wait) => tap((n) => n.id === `case-${name}`, wait);

function launch(url) {
  adb(`am force-stop ${PKG}`);
  sleep(500);
  adb(
    url
      ? `am start -W -a android.intent.action.VIEW -d '${url}' ${PKG}`
      : `am start -W -n ${PKG}/.MainActivity`
  );
  if (!find((n) => n.id === 'case-seed')) throw new Error('app did not open');
  sleep(2500);
}

function silence(uri) {
  const removed = [];
  for (let i = 0; i < 8; i += 1) {
    const list = adb(
      `cmd package query-activities --brief -a android.intent.action.VIEW -d '${uri}'`,
      true
    );
    const next = [...list.matchAll(/([\w.]+)\/[\w.$]+/g)]
      .map((m) => m[1])
      .find((p) => p !== PKG && !removed.includes(p));
    if (!next) break;
    adb(`pm disable-user --user 0 ${next}`, true);
    removed.push(next);
  }
  return removed;
}

function online() {
  adb('settings put global captive_portal_mode 0');
  adb('cmd connectivity airplane-mode enable', true);
  sleep(2000);
  adb('cmd connectivity airplane-mode disable', true);
  for (let i = 0; i < 30; i += 1) {
    if (/INTERNET[^\n]*VALIDATED/.test(adb('dumpsys connectivity', true)))
      return true;
    sleep(1500);
  }
  return false;
}

console.log('android', adb('getprop ro.build.version.release'), adb('getprop ro.build.fingerprint'));
adb('settings put global hide_error_dialogs 1');
console.log('network marked usable:', online());
console.log('outside reachable:', /1 received/.test(adb('ping -c1 -W2 1.1.1.1', true)));
for (const uri of ['geo:0,0', 'tel:+910000000000', 'https://wa.me/910000000000'])
  console.log('apps turned off for', uri.split(':')[0], silence(uri).join(' ') || 'none');

phase('1 open and seed');
launch();
press('seed', 3000);
tap((n) => n.id === 'case-call');
tap((n) => [n.text, n.label].includes('SYNTHPLACE plain'));
tap((n) => n.id === 'blank');
press('capture');

phase('2a taps with the internal field supplied');
press('supply');
tap((n) => n.id === 'case-call');
tap((n) => [n.text, n.label].includes('SYNTHPLACE plain'));
press('shaped');
press('capture');

phase('2 links nothing can open');
for (const name of ['geo', 'tel', 'wa', 'caught']) press(name, 1500);

phase('3 app errors');
press('message', 1500);
press('reject', 4000);
press('render', 2500);

phase('4 opened by a link, network and screen changes');
launch(
  'convoreal://property/1?search=SYNTHSEARCH\\&near_lat=0.1234567\\&near_lng=0.7654321'
);
adb('cmd connectivity airplane-mode enable', true);
sleep(2000);
adb('cmd connectivity airplane-mode disable', true);
adb('input keyevent 26');
sleep(1500);
adb('input keyevent 224; wm dismiss-keyguard; input keyevent 82', true);
sleep(4000);
press('seed', 3000);
press('capture', 2500);

phase('5 app traces');
launch();
press('traces', 1000);
find((n) => n.text === 'done-traces', 30);
sleep(3000);

phase('6 fatal app error');
press('seed', 3000);
press('throw', 4000);
console.log('  app closed:', !alive());
launch();
sleep(3000);

const LINK =
  'convoreal://property/1?search=SYNTHSEARCH\\&near_lat=0.1234567\\&near_lng=0.7654321';
const crash = (name, run, url) => {
  phase(name);
  if (url) launch(url);
  press('seed', 3000);
  press('shaped');
  press('supply');
  tap((n) => n.id === 'case-call');
  run();
  sleep(5000);
  console.log('  app closed:', !alive());
  launch();
  sleep(5000);
};
crash('7 native crash from the app', () => press('native', 1000));
crash('8 crash forced by Android', () => adb(`am crash ${PKG}`), LINK);
execFileSync('adb', ['root'], { stdio: 'ignore' });
sleep(3000);
execFileSync('adb', ['wait-for-device']);
crash(
  '9 C++ crash',
  () => adb(`kill -SEGV ${alive().split(' ')[0]}`),
  LINK
);

phase('10 flush');
sleep(8000);
console.log(
  'envelopes still waiting on the device:',
  adb(`find /data/data/${PKG}/cache/sentry -name '*.envelope' 2>/dev/null | wc -l`)
);
