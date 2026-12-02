// Streams a remote PDF back to the browser so pages on hosts without CORS headers still load.
export const config = { runtime: 'edge' };

export default async function handler(req) {
  const target = new URL(req.url).searchParams.get('url');
  let u;
  try {
    u = new URL(target);
    if (!['http:', 'https:'].includes(u.protocol)) throw 0;
  } catch {
    return new Response('Invalid url', { status: 400 });
  }
  const upstream = await fetch(u, { redirect: 'follow', headers: { 'User-Agent': 'pdf2ppt/1.0' } });
  if (!upstream.ok) return new Response(`Upstream returned ${upstream.status}`, { status: 502 });
  const headers = new Headers({
    'Content-Type': 'application/pdf',
    'Cache-Control': 'public, max-age=3600',
    'Access-Control-Allow-Origin': '*',
  });
  const len = upstream.headers.get('content-length');
  if (len) headers.set('Content-Length', len);
  return new Response(upstream.body, { status: 200, headers });
}
