# Analytics Scout

A public OSINT web app. Enter a domain and it finds the Google tracking identifiers the site uses (Universal Analytics `UA-`, GA4 `G-`, Google tag `GT-`, Tag Manager `GTM-`, Google Ads `AW-`, Floodlight `DC-`, AdSense `ca-pub-`), then looks up other domains that use the same identifiers.

Live site: https://analytics-scout.vercel.app

See [GLOSSARY.md](GLOSSARY.md) for the project's vocabulary and [docs/adr](docs/adr) for architectural decisions.

## How a Scan works

1. **Extraction.** The server fetches the homepage over https (falling back to http), following redirects, then up to five internal pages on the same site, preferring paths such as `/about`, `/contact` and `/checkout`. Each Tag Manager Container found is fetched from `googletagmanager.com` so that the Tracking IDs configured inside it are found too. Extraction has a 15-second budget, and reports at most 25 Tracking IDs and reads at most five Containers.
2. **Lookup.** Each Tracking ID is sent to the Lookup Providers:
   - **HackerTarget** (free) runs on the server for everyone. It supports `UA-`, `G-`, `GTM-` and `ca-pub-` IDs only. Results are cached for 24 hours. When the server's daily quota is used up, the visitor's browser queries HackerTarget directly, and those results are not cached.
   - **DNSlytics, Netlas and Shodan** run only when the visitor supplies their own API key and asks for the lookup, which is a separate request (`/api/lookup`) made after the Scan. Each lookup uses up to one query per Tracking ID on each provider account. Keys are kept in the visitor's browser for the session, or longer if they choose, and passed through the server for that request only. Results from them are never cached.
3. Results stream to the browser as newline-delimited JSON and are listed by Related Domain, those sharing the most Tracking IDs first.

## Safety

- **Fetching:** only public domain names are scanned. Every connection is checked at DNS-resolution time, and connections to private, loopback, link-local or other non-public addresses are refused, including after redirects. Only ports 80 and 443 are allowed. Responses are size-limited and time-limited.
- **Abuse protection:** scans and lookups with the visitor's own keys are rate-limited per IP address and protected by Cloudflare Turnstile. The two are counted separately, each up to `SCANS_PER_HOUR` (default 10). Turnstile tokens are single-use, so a lookup after a Scan needs its own check. In production, both are refused with a 503 until both Turnstile keys and Upstash Redis are configured.
- **Browser:** a Content Security Policy limits which hosts page scripts can load from and connect to, and the site cannot be framed.

## Development

```bash
npm install
cp .env.example .env.local   # all variables are optional locally
npm run dev
npm test
```

Without the Upstash variables, caching is disabled and rate limiting falls back to an in-memory counter that is not shared between serverless instances. Without the Turnstile variables, the challenge is skipped. Neither fallback applies to Vercel production deployments, which refuse scans and lookups instead.

## Deployment (Vercel)

1. Import the repository into Vercel.
2. Add Upstash Redis from the Vercel Marketplace and connect it to the project. This sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
3. Create a Cloudflare Turnstile widget for your domain and set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. Set them for the Production environment only, unless the widget's hostname list also covers your preview URLs.
4. Redeploy. The site key is built into the page, so changing it needs a new build.

## Known limitations

- HackerTarget's free tier allows 50 lookups a day per IP address. Each Tracking ID costs one lookup, and sites often have more than ten, so the shared quota runs out quickly. Caching and the browser fallback reduce the impact.
- Google Ads (`AW-`), Floodlight (`DC-`) and Google tag (`GT-`) IDs can be looked up only with the visitor's own API keys.
- Some provider plans may not include the searches this app uses. The result next to the lookup button says when a provider refuses a key.
- Free coverage for GA4 (`G-`) IDs is sparse. An empty result does not mean the ID is unique to the site.
- Tags that load only after cookie consent or through JavaScript are not found, because pages are not rendered in a browser.

## License

MIT
