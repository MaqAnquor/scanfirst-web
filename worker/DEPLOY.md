# scanfirst-web Worker — deploy runbook

Backend for the ScanFirst site: waitlist signups + first-party analytics, on
Cloudflare Workers + D1. D1 database already exists (`scanfirst-web`,
id `7422eb88-eab8-486b-8f22-ab91771ed197`, region APAC) with tables
`subscribers` and `hits`.

## Deploy (needs a Cloudflare API token with Workers Scripts: Edit + D1: Edit)
```bash
export CLOUDFLARE_API_TOKEN="$(cat ~/.cloudflare/token)"
cd worker
npx wrangler deploy                 # deploys to scanfirst-web.<subdomain>.workers.dev
npx wrangler secret put STATS_KEY   # set a random string to protect /stats
```

## Endpoints
- `POST /subscribe` `{email, consent}` — stores email (consent required)
- `POST /hit` `{path, referrer}` — anonymous analytics ping (no PII, no cookies)
- `GET /stats?key=STATS_KEY` — counts: subscribers, 30-day views, top paths/countries

## After deploy — wire the front-end (one push)
1. Set `const API = 'https://scanfirst-web.<subdomain>.workers.dev'` in the pages.
2. Add the analytics beacon to every page (fires one `/hit` on load):
   ```html
   <script>fetch('API/hit',{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({path:location.pathname,referrer:document.referrer})}).catch(()=>{});</script>
   ```
3. Add the waitlist form (index.html) with an UNCHECKED consent checkbox that
   links to privacy.html; POST `{email, consent}` to `API/subscribe`.
4. Link privacy.html from the nav/footer.

## Read stats later
```bash
curl -s "https://scanfirst-web.<subdomain>.workers.dev/stats?key=STATS_KEY" | python3 -m json.tool
```
Or query D1 directly (subscribers export):
`SELECT email, country, created_at FROM subscribers ORDER BY created_at DESC;`
