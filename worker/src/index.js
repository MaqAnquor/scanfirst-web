/**
 * ScanFirst web backend — one Worker, two jobs, first-party & privacy-first:
 *   POST /subscribe  { email, consent }  → waitlist signup (requires consent)
 *   POST /hit        { path, referrer }   → analytics ping (no PII, no cookies)
 *   GET  /stats?key=…                     → simple counts (protected by STATS_KEY)
 *
 * Data lives in D1 (binding: DB). Country comes from Cloudflare's edge header;
 * we never store IP addresses. CORS is locked to the site origin(s) below.
 */

const ALLOWED_ORIGINS = [
  'https://maqanquor.github.io',
  // add the custom domain here when it exists, e.g. 'https://scanfirst.app'
];

function cors(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}
const json = (obj, status, origin) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors(origin) },
  });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });

    // --- Waitlist signup ---
    if (request.method === 'POST' && url.pathname === '/subscribe') {
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_json' }, 400, origin); }
      const email = (body.email || '').toString().trim().toLowerCase();
      const consent = body.consent === true || body.consent === 'true';
      if (!EMAIL_RE.test(email) || email.length > 254) return json({ ok: false, error: 'invalid_email' }, 400, origin);
      if (!consent) return json({ ok: false, error: 'consent_required' }, 400, origin);
      const country = request.headers.get('CF-IPCountry') || null;
      const source = (body.source || 'website').toString().slice(0, 40);
      const unsub = crypto.randomUUID();
      try {
        await env.DB.prepare(
          'INSERT INTO subscribers (email, consent, source, country, unsub_token) VALUES (?, 1, ?, ?, ?) ' +
          'ON CONFLICT(email) DO NOTHING'
        ).bind(email, source, country, unsub).run();
        return json({ ok: true }, 200, origin);
      } catch (e) {
        return json({ ok: false, error: 'store_failed' }, 500, origin);
      }
    }

    // --- Analytics ping (no PII) ---
    if (request.method === 'POST' && url.pathname === '/hit') {
      let body = {};
      try { body = await request.json(); } catch {}
      const path = (body.path || '/').toString().slice(0, 200);
      const referrer = (body.referrer || '').toString().slice(0, 200);
      const country = request.headers.get('CF-IPCountry') || null;
      try {
        await env.DB.prepare('INSERT INTO hits (path, referrer, country) VALUES (?, ?, ?)')
          .bind(path, referrer, country).run();
      } catch {}
      return new Response(null, { status: 204, headers: cors(origin) }); // fire-and-forget
    }

    // --- Simple stats (protected) ---
    if (request.method === 'GET' && url.pathname === '/stats') {
      if (!env.STATS_KEY || url.searchParams.get('key') !== env.STATS_KEY)
        return json({ ok: false, error: 'unauthorized' }, 401, origin);
      const subs = await env.DB.prepare('SELECT COUNT(*) AS n FROM subscribers').first();
      const views = await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE created_at > datetime('now','-30 days')").first();
      const byPath = await env.DB.prepare(
        "SELECT path, COUNT(*) AS n FROM hits WHERE created_at > datetime('now','-30 days') GROUP BY path ORDER BY n DESC LIMIT 20"
      ).all();
      const byCountry = await env.DB.prepare(
        "SELECT country, COUNT(*) AS n FROM hits WHERE created_at > datetime('now','-30 days') GROUP BY country ORDER BY n DESC LIMIT 20"
      ).all();
      return json({ ok: true, subscribers: subs.n, views_30d: views.n, top_paths: byPath.results, top_countries: byCountry.results }, 200, origin);
    }

    return json({ ok: false, error: 'not_found' }, 404, origin);
  },
};
