# AGENTS.md — PiStack Company Contact, Social & Tech Stack Enricher

- Runtime: Node 22 (`PATH="/usr/local/bin:$PATH"`), TypeScript strict ESM.
- Pure HTTP (`fetch`) + Node `dns/promises` only: ZERO Playwright/Puppeteer/Chromium, ZERO CAPTCHA bypass, ZERO paid third-party APIs.
- Modular `src/`: `types.ts`, `http.ts`, `dns.ts`, `extractors.ts` (emails, phones, socials, JSON-LD, key links), `techStack.ts` (40+ deterministic signatures), `crawler.ts`, `main.ts`.
- Run `npm test`, `npm run build`, and `npm run smoke` before finishing.
- Do not commit `node_modules/`, `dist/`, or `storage/`.
