# PDF → PPT

Paste a PDF link (or pick a file). Every page is rendered to an image in your browser and placed, in order,
on its own slide. Download the `.pptx`, or click **Open in Google Slides** to upload it to your Drive as a
Google Slides deck and open it.

- `public/` static app (pdf.js + PptxGenJS vendored locally, no CDN)
- `api/fetch.js` Edge proxy for PDFs whose host blocks CORS (streams, stores nothing)
- `api/config.js` exposes `GOOGLE_CLIENT_ID`

## Deploy
    npm i -g vercel
    vercel --prod

## Enable "Open in Google Slides"
1. console.cloud.google.com → create/select a project → APIs & Services → Library → enable **Google Drive API**.
2. OAuth consent screen → External → add scope `.../auth/drive.file` → Publish app (or add yourself as a test user).
3. Credentials → Create OAuth client ID → **Web application** → Authorized JavaScript origins:
   `https://<your-app>.vercel.app` (and `http://localhost:8000` for local testing).
4. Vercel → Project → Settings → Environment Variables → `GOOGLE_CLIENT_ID` = the client ID → redeploy (`vercel --prod`).

## Local
    node dev-server.mjs   # http://localhost:8000
