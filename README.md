# PiStack Company Contact, Social & Tech Stack Enricher

Turn a list of company domains into B2B research records for **$1.20 per 1,000 domains**, plus **$0.001 per run**. Each row combines public email addresses, phone numbers, social profiles, pricing and careers links, website technology, and email DNS. Export results from the Apify dataset or read them through the API or Apify MCP.

- Find public contact routes and see which scanned page first published each email.
- Qualify accounts by payment provider, support tools, analytics, CMS, or applicant tracking system using 60+ deterministic signatures.
- Find pricing, careers, docs, blog, contact, and privacy pages alongside public organization metadata and email infrastructure.

## Run an enrichment

Paste domains or website URLs into the Actor input and start the run. For example, the following three records cost **$0.0046** including the start event.

~~~json
{
  "domains": ["stripe.com", "linear.app", "apify.com"],
  "maxPagesPerDomain": 5,
  "checkDns": true,
  "includeRawContacts": true,
  "concurrency": 8,
  "requestTimeoutMs": 10000
}
~~~

| Input | Default | What it controls |
| --- | --- | --- |
| domains | stripe.com, linear.app, apify.com | Required list of company domains or HTTP(S) URLs. URL paths, queries, and fragments are removed to start at the homepage. Duplicate hostnames, including their www variants, use the first occurrence. |
| maxPagesPerDomain | 5 | Fetch 1–15 additional pages linked from the homepage, prioritizing contact, about, team, pricing, and careers. |
| checkDns | true | Look up MX, SPF, and DMARC on the input domain and check MX for the domains used by discovered emails. |
| includeRawContacts | true | Include email classification, source URL, and MX status. Email strings remain available in every row. |
| concurrency | 8 | Enrich 1–25 domains concurrently. Fetch at most two secondary pages at a time per domain. |
| requestTimeoutMs | 10000 | Time limit per page, including retries, redirects, and response streaming. Accepts 3000–30000 ms. |

PiStack fetches public HTML directly and follows redirects. It reads up to 2 MiB per response, makes bounded retries for rate limits and server errors, and uses Node DNS for mail records. Coverage depends on the public HTML and response headers available to the Actor. MX indicates that a domain advertises a mail exchanger. It cannot verify an individual mailbox. Technology detections describe observed fingerprints, and role versus personal classification uses the published address.

## Pricing comparison

| Actor | Billing unit | Listed price |
| --- | --- | --- |
| **PiStack Company Enricher** | Company record, including linked pages and DNS | **$1.20 per 1,000 domains + $0.001 per start** |
| Contact Details Scraper | Scraped page | $2.00 per 1,000 pages on Free and Starter, down to $1.05 on Business, plus a start fee per GB. [Store pricing](https://apify.com/vdrmota/contact-info-scraper/pricing) |
| Email Finder & Verifier | Email address pattern tested and validated | $8.00 per 1,000 patterns + $0.005 per start. [Store pricing](https://apify.com/clearpath/email-finder-api/pricing) |

Comparison uses the public Store event tables. Each competitor bills a different unit. With PiStack, 1,000 domain records in one run cost **$1.201**. Each written domain record incurs the same charge, including a record with status `homepage_failed`. Invalid input strings and duplicate domains create no paid record. Set a maximum run charge in Apify Console or with the API run option `maxTotalChargeUsd`. When the budget runs out, `SUMMARY` lists the domains without a written result.

## Dataset output

The default dataset has one row per processed domain. Missing single values use `null`. Missing collections use empty arrays.

| Fields | Shape |
| --- | --- |
| domain, websiteUrl | Normalized input hostname and final homepage URL, or attempted homepage URL on failure. |
| status, error | Status `ok` or `homepage_failed`, and a nullable error message. |
| companyName, description, logoUrl | Nullable organization fields from JSON-LD. |
| emails, emailDetails | Unique normalized address strings and optional objects with `email`, `type` (`role` or `personal`), `sourceUrl`, and nullable `hasMx`. |
| phones | Objects with `raw`, nullable `e164`, and optional `extension`. |
| socials | Arrays by platform under `linkedinCompany`, `linkedinPerson`, `twitter` (X), `github`, `youtube`, `instagram`, `facebook`, and `tiktok`. |
| techStack | Objects with `name` and `category`. Categories cover e-commerce, payments, CRM and marketing, support, analytics, cloud and CDN, frameworks, and ATS. |
| pricingUrl, careersUrl, docsUrl, blogUrl, contactUrl, privacyUrl | Nullable links to business pages. Careers can point to a hosted job board. |
| hasMx, mxProvider, hasSpf, hasDmarc | Mail DNS results. `null` indicates a disabled or undetermined check, or an unavailable provider. MX providers include Google Workspace, Microsoft 365, Cloudflare, Proton, Zoho, Fastmail, and Other. |
| pagesScanned | Final URLs of successful HTML responses used in the row, starting with the homepage. |

The default key-value store holds the `SUMMARY` record. It includes `inputCount`, `uniqueDomains`, `invalidInputs`, `duplicateInputs`, `recordsWritten`, `homepagesFailed`, `unprocessedDomains`, and `eventChargeLimitReached`. The Actor output schema links to both the dataset records and `SUMMARY`.

## Use from an MCP client

After the Actor is deployed, connect your MCP client to `https://mcp.apify.com` and authorize it with Apify. Use the deployed Actor ID in `call-actor`. [Apify MCP setup](https://docs.apify.com/mcp)

~~~json
{
  "actor": "<your-apify-username>/pistack-company-contact-tech-enricher",
  "input": {
    "domains": ["linear.app", "apify.com", "stripe.com"],
    "maxPagesPerDomain": 3
  },
  "callOptions": { "maxTotalChargeUsd": 0.01 },
  "waitSecs": 30
}
~~~

If the run is still in progress, check it with `get-actor-run`. Pass its default dataset ID to `get-dataset-items` to read rows. To find any domains skipped by the budget limit, use `get-key-value-store-record` with the default key-value store ID and key `SUMMARY`.

## Local development and publisher setup

~~~sh
npm ci
npm test
npm run build
npm run smoke
npm start
~~~

Use Node 22. The smoke script makes live HTTP and DNS requests to Linear, Apify, and Stripe, and checks for a successful homepage, mail infrastructure, pricing URL, social profile, and technology signal on each domain. The compiled entry point uses Apify local storage by default.

For a hosted release, configure Pay-Per-Event monetization in Apify Console using [.actor/pay_per_event.json](.actor/pay_per_event.json). Set the synthetic Actor start event to $0.001 and the primary custom event `domain-enriched` to $0.0012. Remove the synthetic default dataset-item event so writing a row incurs a single event charge. The Actor caps run memory at 1 GiB so the platform charges one start event per run. Use limited permissions for MCP discovery and execution. [Apify PPE setup](https://docs.apify.com/actors/monetize/pay-per-event)
