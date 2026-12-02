// Exposes the public Google OAuth client ID (set GOOGLE_CLIENT_ID in Vercel env vars).
export const config = { runtime: 'edge' };

export default function handler() {
  return Response.json(
    { googleClientId: process.env.GOOGLE_CLIENT_ID || '' },
    { headers: { 'Cache-Control': 'public, max-age=300' } }
  );
}
