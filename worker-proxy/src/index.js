const ORIGIN = 'https://korakey-backend.vercel.app';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const target = new URL(url.pathname + url.search, ORIGIN);

    const upstream = await fetch(new Request(target.toString(), request));

    const headers = new Headers(upstream.headers);
    headers.set('x-korakey-proxy', 'cloudflare-worker');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  },
};
