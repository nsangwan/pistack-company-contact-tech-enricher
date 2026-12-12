# PiStack Company Contact, Social & Tech Stack Enricher — Specification

## 1. Product Goal & Wedge
A fast, pure-HTTP, zero-browser Apify Pay-Per-Event (PPE) Actor that takes company domains/URLs and enriches each with:
- Verified-syntax & MX-checked **email addresses** (classified as `role` vs `personal`, plus source page URL)
- **Phone numbers** (normalized E.164 / raw, deduplicated)
- **Social profiles** (LinkedIn company/person, X/Twitter, GitHub, YouTube, Instagram, Facebook, TikTok)
- **Detected tech stack** (40+ deterministic signatures across E-commerce, Payments, CRM/Marketing, Support, Analytics, Cloud/CDN, Frameworks, and ATS platforms — Shopify, WooCommerce, Stripe, Paddle, HubSpot, Salesforce, Intercom, Zendesk, Crisp, Segment, PostHog, GA4, Meta Pixel, Cloudflare, Vercel, Next.js, Webflow, WordPress, Greenhouse, Lever, Ashby, etc.)
- **Key business pages** (`pricingUrl`, `careersUrl`, `docsUrl`, `blogUrl`, `contactUrl`, `privacyUrl`) + JSON-LD organization metadata (`companyName`, `description`, `logoUrl`)
- **DNS Email Infrastructure** (`hasMx`, `mxProvider` — Google Workspace / Microsoft 365 / Cloudflare / Proton / Zoho / Fastmail / Other, `hasSpf`, `hasDmarc`)

**Pricing:** `$1.20 / 1,000 domains` (`$0.0012` per `domain-enriched` PPE event, `$0.001` `actor-start`) — beating `vdrmota/contact-info-scraper` (3,663 u30 @ `$2/1k`) and `clearpath/email-finder-api` (418 u30 @ `$5/1k`, 3.84★) while returning richer B2B tech-stack + DNS + pricing/ATS signals!

## 2. Architecture (100% Pure HTTP + Node DNS, Zero Browser/Proxy Burn)
- For each input domain/URL:
  1. Normalize domain (`https://example.com`).
  2. Run parallel DNS checks (`dns.promises.resolveMx`, `dns.promises.resolveTxt` for SPF/DMARC) with strict timeout.
  3. Fetch homepage HTML (with timeout, polite UA, max body 2 MB, following redirects).
  4. Discover up to `maxPagesPerDomain` (default `5`, max `15`) high-signal internal pages (`/contact`, `/contact-us`, `/about`, `/about-us`, `/team`, `/pricing`, `/careers`, `/imprint`, `/legal`) from `<a href>` links on the homepage (prioritizing contact/about/team/pricing/careers paths).
  5. Fetch those discovered pages concurrently (polite per-host concurrency, exponential backoff on 429/5xx).
  6. Deterministically extract emails (filtering false positives like `.png`/`.svg`/`.webp`/`sentry`/`wixpress`/`example.com`), phones, social links, JSON-LD org metadata, and tech-stack fingerprints (from HTML, script/link URLs, meta generators, and HTTP response headers like `server`, `x-powered-by`, `cf-ray`, `x-shopify-stage`, `x-vercel-id`).
  7. Push one clean normalized record per domain via `Actor.pushData([record], 'domain-enriched')`, immediately respecting `eventChargeLimitReached`.

## 3. Input Schema (`.actor/input_schema.json`)
- `domains` (`string[]`, required, default `["stripe.com", "linear.app", "apify.com"]`): Domains or URLs to enrich.
- `maxPagesPerDomain` (`integer`, default `5`, min `1`, max `15`).
- `checkDns` (`boolean`, default `true`): Lookup MX provider, SPF, and DMARC records.
- `includeRawContacts` (`boolean`, default `true`): Include per-email classification (`role`/`personal`) & source URL.
- `concurrency` (`integer`, default `8`, min `1`, max `25`).
- `requestTimeoutMs` (`integer`, default `10000`, min `3000`, max `30000`).

## 4. Verification & Deliverables
- TypeScript strict ESM, Node 22, `Dockerfile` (`FROM apify/actor-node:22`).
- `.actor/{actor.json,input_schema.json,output_schema.json,dataset_schema.json,pay_per_event.json}`
- Vitest unit tests covering email extraction/dedup/false-positive filtering, phone extraction, social URL normalization, 40+ tech stack signatures, DNS MX provider classification, internal link prioritization, and PPE charge-limit enforcement.
- `npm run smoke` testing live against 3 real public sites (`linear.app`, `apify.com`, `stripe.com`).
- Conversion-focused `README.md` with comparison table, schema docs, and MCP usage example.
