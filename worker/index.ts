// Lightweight Cloudflare Worker for hosting FrameNote screenshots on R2 (used by Notion Sync)
// Deploy with: cd worker && npx wrangler deploy

export interface Env {
  IMAGES: R2Bucket;
  PUBLIC_BASE_URL: string; // e.g. https://cdn.yourdomain.com
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }

    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    try {
      const { dataUrl } = (await request.json()) as { dataUrl?: string };
      if (!dataUrl || !dataUrl.startsWith('data:image/')) {
        return new Response(JSON.stringify({ error: 'Invalid image dataUrl' }), { status: 400 });
      }

      const base64 = dataUrl.split(',')[1];
      const binary = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const key = `frames/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.jpg`;

      await env.IMAGES.put(key, binary, {
        httpMetadata: { contentType: 'image/jpeg' },
      });

      const url = `${env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/${key}`;
      return new Response(JSON.stringify({ url }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: (err as Error).message }), {
        status: 500,
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    }
  },
};
