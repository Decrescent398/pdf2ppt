// Local-only server that mimics Vercel: static files from public/, /api/* via the real handlers.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' };
const port = +process.env.PORT || 8000;
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname.startsWith('/api/')) {
    const mod = await import(`./api/${url.pathname.slice(5)}.js`);
    const r = await mod.default(new Request(url));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return r.body ? Readable.fromWeb(r.body).pipe(res) : res.end();
  }
  const p = url.pathname === '/' ? '/index.html' : url.pathname;
  try {
    const buf = await readFile(join('public', p));
    res.writeHead(200, { 'Content-Type': types[extname(p)] || 'application/octet-stream' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(port, '0.0.0.0');
