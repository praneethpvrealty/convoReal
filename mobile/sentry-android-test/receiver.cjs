const fs = require('fs');
const http = require('http');
const zlib = require('zlib');

const dir = process.argv[2];
const out = `${dir}/capture.jsonl`;
const seen = `${dir}/api.log`;
fs.writeFileSync(out, '');
fs.writeFileSync(seen, '');

function parse(buffer) {
  let at = 0;
  const line = () => {
    let end = buffer.indexOf(10, at);
    if (end < 0) end = buffer.length;
    const text = buffer.subarray(at, end).toString();
    at = end + 1;
    return text;
  };
  const header = JSON.parse(line() || '{}');
  const items = [];
  while (at < buffer.length) {
    const text = line();
    if (!text) continue;
    const h = JSON.parse(text);
    let body;
    if (h.length != null) {
      body = buffer.subarray(at, at + h.length).toString();
      at += h.length + 1;
    } else body = line();
    try {
      items.push({ h, body: JSON.parse(body) });
    } catch {
      items.push({ h, body });
    }
  }
  return { header, items };
}

http
  .createServer((q, r) => {
    const chunks = [];
    q.on('data', (c) => chunks.push(c));
    q.on('end', () => {
      let b = Buffer.concat(chunks);
      const phase = fs.existsSync(`${dir}/phase`)
        ? fs.readFileSync(`${dir}/phase`, 'utf8')
        : '';
      try {
        if (q.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b);
        fs.appendFileSync(
          out,
          JSON.stringify({ phase, url: q.url, ...parse(b) }) + '\n'
        );
      } catch (error) {
        fs.appendFileSync(out, JSON.stringify({ phase, bad: error.message }) + '\n');
      }
      r.setHeader('content-type', 'application/json');
      r.end('{}');
    });
  })
  .listen(9999, '127.0.0.1');

http
  .createServer((q, r) => {
    fs.appendFileSync(seen, `${q.method} ${q.url.split('?')[0]}\n`);
    q.resume();
    if (q.url.startsWith('/generate_204')) return r.writeHead(204).end();
    r.setHeader('content-type', 'application/json');
    r.end('[]');
  })
  .listen(9998, '127.0.0.1');
