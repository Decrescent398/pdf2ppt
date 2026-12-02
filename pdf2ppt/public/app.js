import * as pdfjs from '/vendor/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';

const MAX_EDGE_PX = 2000; // long edge of each rendered page
const JPEG_QUALITY = 0.9;
const SLIDE_W_IN = 10;
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const $ = (id) => document.getElementById(id);
const urlInput = $('url'), fileInput = $('file'), btnGo = $('convert'), btnDl = $('download'), btnDrive = $('drive');
const statusEl = $('status'), progressEl = $('progress'), actionsEl = $('actions');

let cache = null; // { key, blob, name }
let pickedFile = null;

const params = new URLSearchParams(location.search);
if (params.get('url')) urlInput.value = params.get('url');

function setStatus(html, isErr = false) {
  statusEl.innerHTML = html;
  statusEl.classList.toggle('err', isErr);
}
function setProgress(f) { progressEl.style.width = `${Math.round(f * 100)}%`; }
function busy(on) { btnGo.disabled = btnDl.disabled = btnDrive.disabled = fileInput.disabled = on; }
function showActions(on) { actionsEl.hidden = !on; }
const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function sourceKey() {
  return pickedFile ? `file:${pickedFile.name}:${pickedFile.size}:${pickedFile.lastModified}` : `url:${urlInput.value.trim()}`;
}

function baseName() {
  let n = pickedFile?.name;
  if (!n) {
    try { n = decodeURIComponent(new URL(urlInput.value.trim()).pathname.split('/').pop()); } catch {}
  }
  n = (n || 'slides').replace(/\.pdf$/i, '').trim();
  return n || 'slides';
}

async function loadPdfBytes() {
  if (pickedFile) return new Uint8Array(await pickedFile.arrayBuffer());
  const raw = urlInput.value.trim();
  let u;
  try { u = new URL(raw); } catch { throw new Error('Enter a valid PDF link.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) links are supported.');
  setStatus('Downloading PDF…');
  // Try direct first (fast, works for CORS-enabled hosts like GitHub Pages), then go through the proxy.
  let res;
  try { res = await fetch(u.href, { mode: 'cors' }); } catch { res = null; }
  if (!res || !res.ok) res = await fetch(`/api/fetch?url=${encodeURIComponent(u.href)}`);
  if (!res.ok) throw new Error(`Could not download PDF: ${(await res.text().catch(() => '')) || res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') throw new Error('That link did not return a PDF.');
  return bytes;
}

async function convert() {
  const key = sourceKey();
  if (cache?.key === key) return cache;

  setProgress(0);
  const data = await loadPdfBytes();
  const pdf = await pdfjs.getDocument({ data }).promise;
  const n = pdf.numPages;

  const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
  const slideH = +(SLIDE_W_IN * first.height / first.width).toFixed(4);
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'PDF', width: SLIDE_W_IN, height: slideH });
  pptx.layout = 'PDF';

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });

  for (let i = 1; i <= n; i++) {
    setStatus(`Rendering page ${i} of ${n}…`);
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: MAX_EDGE_PX / Math.max(base.width, base.height) });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    page.cleanup();

    // Fit the page inside the slide (pages with a different aspect ratio get centered).
    const r = Math.min(SLIDE_W_IN / base.width, slideH / base.height);
    const w = base.width * r, h = base.height * r;
    pptx.addSlide().addImage({
      data: canvas.toDataURL('image/jpeg', JPEG_QUALITY),
      x: (SLIDE_W_IN - w) / 2, y: (slideH - h) / 2, w, h,
    });
    setProgress(i / n * 0.95);
  }
  await pdf.destroy();

  setStatus('Building .pptx…');
  const blob = await pptx.write({ outputType: 'blob' });
  setProgress(1);
  cache = { key, blob, name: baseName(), pages: n };
  return cache;
}

function saveBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

btnGo.addEventListener('click', async () => {
  busy(true);
  showActions(false);
  try {
    const r = await convert();
    setStatus(`Done: ${r.pages} slides (${(r.blob.size / 1048576).toFixed(1)} MB).`);
    showActions(true);
  } catch (e) {
    setStatus(esc(e.message || String(e)), true);
  } finally { busy(false); }
});

btnDl.addEventListener('click', () => {
  if (cache) saveBlob(cache.blob, `${cache.name}.pptx`);
});

// ---- Google Drive / Slides ----
let tokenClient = null, accessToken = null, tokenExpiry = 0, pendingToken = null;

async function initGoogle() {
  const { googleClientId } = await fetch('/api/config').then((r) => r.json()).catch(() => ({}));
  if (!googleClientId) {
    btnDrive.title = 'Google Drive is not configured (GOOGLE_CLIENT_ID missing)';
    return;
  }
  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: googleClientId,
    scope: 'https://www.googleapis.com/auth/drive.file',
    callback: (resp) => {
      const p = pendingToken; pendingToken = null;
      if (!p) return;
      if (resp.error) return p.reject(new Error(`Google sign-in failed: ${resp.error}`));
      accessToken = resp.access_token;
      tokenExpiry = Date.now() + (resp.expires_in - 60) * 1000;
      p.resolve(accessToken);
    },
    error_callback: (err) => {
      const p = pendingToken; pendingToken = null;
      p?.reject(new Error(err?.type === 'popup_closed' ? 'Google sign-in was closed.' : 'Google sign-in failed.'));
    },
  });
}
const googleReady = initGoogle().catch(() => {});

// Must be called synchronously from the click so the sign-in popup is not blocked.
function getToken() {
  if (accessToken && Date.now() < tokenExpiry) return Promise.resolve(accessToken);
  return new Promise((resolve, reject) => {
    pendingToken = { resolve, reject };
    tokenClient.requestAccessToken({ prompt: accessToken ? '' : undefined });
  });
}

async function uploadAsSlides(blob, name, token) {
  const init = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': PPTX_MIME,
      'X-Upload-Content-Length': String(blob.size),
    },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.presentation' }),
  });
  if (!init.ok) throw new Error(`Drive upload failed (${init.status}).`);
  // The deck lands in whichever account signed in, which may not be the browser's default Google account.
  const email = fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json()).then((j) => j.user?.emailAddress).catch(() => null);
  const put = await fetch(init.headers.get('Location'), {
    method: 'PUT',
    headers: { 'Content-Type': PPTX_MIME },
    body: blob,
  });
  if (!put.ok) throw new Error(`Drive upload failed (${put.status}).`);
  const { id } = await put.json();
  const who = await email;
  return `https://docs.google.com/presentation/d/${id}/edit` + (who ? `?authuser=${encodeURIComponent(who)}` : '');
}

btnDrive.addEventListener('click', async () => {
  if (!tokenClient) {
    await googleReady;
    if (!tokenClient) return setStatus('Google Drive is not configured on this deployment.', true);
  }
  if (!cache) return;
  busy(true);
  try {
    const token = await getToken();
    setStatus('Uploading to Google Drive…');
    const link = await uploadAsSlides(cache.blob, cache.name, token);
    window.open(link, '_blank');
    setStatus(`Saved to Google Slides. <a href="${esc(link)}" target="_blank" rel="noopener">Open in Slides →</a>`);
  } catch (e) {
    if (/401/.test(e.message)) accessToken = null;
    setStatus(esc(e.message || String(e)), true);
  } finally { busy(false); }
});

fileInput.addEventListener('change', () => {
  pickedFile = fileInput.files[0] || null;
  if (pickedFile) { urlInput.value = ''; btnGo.click(); }
});
urlInput.addEventListener('input', () => { pickedFile = null; fileInput.value = ''; showActions(false); setStatus(''); });
urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') btnGo.click(); });
