const fs = require('fs');

const [, , file, variant] = process.argv;
const MARKS = [
  ['token', /SYNTH_[A-Z]+_TOKEN/],
  ['phone', /9100000000|\+91[ -]?0000/],
  ['location', /(?<!\d)0\.(?:12345|76543)/],
  ['search', /SYNTHSEARCH/],
  ['place', /SYNTHPLACE/],
  ['text', /SYNTHTEXT/],
];

function decode(text) {
  let now = text;
  for (let i = 0; i < 3; i += 1) {
    try {
      const next = decodeURIComponent(now.replace(/%(?![\da-f]{2})/gi, '%25'));
      if (next === now) break;
      now = next;
    } catch {
      break;
    }
  }
  return now;
}

const records = fs
  .readFileSync(file, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const hits = {};
const canaries = {};
const kinds = {};
const errors = [];
const crumbs = {};
const taps = new Set();
let emptyTap = 0;
let goodIds = 0;
let links = 0;
const tapsByPhase = {};
const dropped = {};
const diag = new Set();
let transactions = 0;
let spans = 0;

function walk(value, path, where) {
  if (typeof value === 'string' || typeof value === 'number') {
    const text = decode(String(value));
    for (const [name, re] of MARKS)
      if (re.test(text)) {
        const key = `${where} ${path} <${name}>`;
        hits[key] = (hits[key] ?? 0) + 1;
      }
    for (const c of text.match(/CANARY_\w+/g) ?? [])
      (canaries[where] ??= new Set()).add(c);
  } else if (value && typeof value === 'object')
    for (const [k, child] of Object.entries(value)) {
      if (MARKS.some(([, re]) => re.test(decode(k))))
        hits[`${where} ${path} {name of a field}`] = 1;
      walk(child, Array.isArray(value) ? `${path}[]` : `${path}.${k}`, where);
    }
}

for (const record of records) {
  if (record.bad) {
    kinds[`unreadable: ${record.bad}`] = 1;
    continue;
  }
  walk(record.header, '', 'envelope-header');
  for (const { h, body } of record.items) {
    let where = h.type;
    if (h.type === 'event') {
      const first = body.exception?.values?.at(-1);
      where = `event(${body.platform})`;
      errors.push(
        `${record.phase.split(' ')[0]} | ${body.platform} | ${first?.type ?? 'message'} | ${first?.mechanism?.type ?? '-'} | ${body.breadcrumbs?.length ?? 0} breadcrumbs`
      );
      const id = body.contexts?.trace?.trace_id;
      const span = body.contexts?.trace?.span_id;
      if (/^[\da-f]{32}$/.test(id ?? '') && /^[\da-f]{16}$/.test(span ?? ''))
        goodIds += 1;
      if (/IllegalArgument|ActivityNotFound/.test(first?.type ?? '')) links += 1;
      const text = body.message?.message ?? body.message;
      if (/^DIAG/.test(text ?? '')) diag.add(text);
      if (id && !/^[\da-f]{32}$/.test(id)) kinds['errors with a damaged trace id'] = (kinds['errors with a damaged trace id'] ?? 0) + 1;
    }
    if (h.type === 'transaction') {
      transactions += 1;
      spans += body.spans?.length ?? 0;
    }
    kinds[where] = (kinds[where] ?? 0) + 1;
    if (h.type === 'client_report')
      for (const d of body.discarded_events ?? []) {
        const key = `${d.category} ${d.reason}`;
        dropped[key] = (dropped[key] ?? 0) + d.quantity;
      }
    for (const b of body?.breadcrumbs ?? []) {
      const key = `${where} ${b.category ?? b.type ?? '-'}`;
      (crumbs[key] ??= { n: 0, fields: new Set() }).n += 1;
      Object.keys(b.data ?? {}).forEach((k) => crumbs[key].fields.add(k));
      if (b.category === 'touch') {
        const path = b.data?.path;
        const source = path?.[0]?.name === 'ShapedTap' ? 'shaped' : 'real';
        const tapKey = `phase ${record.phase.split(' ')[0]} ${body.platform} ${source}`;
        tapsByPhase[tapKey] = (tapsByPhase[tapKey] ?? 0) + 1;
        if (!Array.isArray(path)) taps.add(`path is ${typeof path}`);
        else {
          emptyTap += path.filter((p) => p === null || typeof p !== 'object').length;
          taps.add(
            `${path.length} entries, fields: ${[...new Set(path.flatMap((p) => Object.keys(p ?? {})))].sort().join(',')}`
          );
        }
      }
    }
    walk(body, '', where);
  }
}

const need = {
  'event(javascript)':
    'CAPTURE CONSOLE CONSOLE_ERROR EXTRA MESSAGE NAV REJECT RENDER THROW',
  'event(java)': 'CONSOLE CONSOLE_ERROR NAV',
  'event(native)': 'CONSOLE CONSOLE_ERROR NAV',
  transaction: 'TRACE',
};
const missing = Object.entries(need).flatMap(([where, names]) =>
  names
    .split(' ')
    .filter((n) => !canaries[where]?.has(`CANARY_${n}`))
    .map((n) => `${where} ${n}`)
);
if (links < 4) missing.push(`link errors ${links}/4`);
if (!Object.keys(tapsByPhase).length) missing.push('taps');

const total = Object.values(hits).reduce((a, b) => a + b, 0);
console.log(`\n## ${variant}: ${records.length} envelopes`);
console.log('received:', JSON.stringify(kinds));
console.log(`traces: ${transactions}, spans: ${spans}`);
console.log('errors (phase | platform | type | how caught | history):');
errors.forEach((e) => console.log('  ', e));
console.log('control words:');
for (const [where, set] of Object.entries(canaries))
  console.log('  ', where, [...set].sort().join(' '));
console.log('history entries by kind:');
for (const [key, { n, fields }] of Object.entries(crumbs).sort())
  console.log('  ', n, key, `[${[...fields].sort().join(',')}]`);
console.log('dropped by the SDK:', JSON.stringify(dropped));
console.log(`errors with intact trace and span ids: ${goodIds}/${errors.length}`);
console.log([...diag].join('\n') || 'DIAG missing');
console.log('taps in history:', JSON.stringify(tapsByPhase));
console.log('taps:', [...taps].join(' ; ') || 'none', '| empty entries:', emptyTap);
console.log('NOT EXERCISED:', missing.join(', ') || 'nothing');
console.log(`RAW VALUES FOUND: ${total} in ${Object.keys(hits).length} places`);
for (const [key, n] of Object.entries(hits).sort((a, b) => b[1] - a[1]).slice(0, 60))
  console.log('  ', n, key);
