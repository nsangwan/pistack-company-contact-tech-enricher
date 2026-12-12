import { checkDomainDns, checkEmailMx, UNKNOWN_DNS } from './dns.js';
import {
  discoverPages, emptySocials, extractBusinessLinks, extractEmails, extractOrganization,
  extractPhones, extractSocials, parsePage, phoneKey, readLinks, visibleText,
} from './extractors.js';
import type { SiteLink } from './extractors.js';
import { fetchHtml, normalizeDomain, siteDomain } from './http.js';
import { detectTechStack } from './techStack.js';
import type { ActorInput, DomainRecord, EmailContact, Page, PhoneContact, RunSummary, Technology } from './types.js';

export const DOMAIN_EVENT = 'domain-enriched' as const;

const defaultServices = { fetchHtml, checkDomainDns, checkEmailMx };
type CrawlerServices = typeof defaultServices;

function domainName(url: URL): string {
  return url.hostname.replace(/^www\./, '');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createEnricher(input: ActorInput, services: CrawlerServices = defaultServices) {
  const dnsTimeout = Math.min(input.requestTimeoutMs, 3000);
  const mxCache = new Map<string, Promise<boolean | null>>();

  function emailMx(domain: string, signal?: AbortSignal): Promise<boolean | null> {
    if (!input.checkDns) return Promise.resolve(null);
    const cached = mxCache.get(domain);
    if (cached) return cached;
    const lookup = services.checkEmailMx(domain, dnsTimeout, signal);
    mxCache.set(domain, lookup);
    return lookup;
  }

  return async function enrich(start: URL, signal?: AbortSignal): Promise<DomainRecord> {
    const domain = domainName(start);
    const [home, dns] = await Promise.all([
      services.fetchHtml(start, input.requestTimeoutMs, signal).then(
        (page) => ({ page, error: null }),
        (error: unknown) => ({ page: null, error: errorMessage(error) }),
      ),
      input.checkDns ? services.checkDomainDns(domain, dnsTimeout, signal) : UNKNOWN_DNS,
    ]);
    signal?.throwIfAborted();

    const record: DomainRecord = {
      domain,
      websiteUrl: home.page?.url ?? start.href,
      status: home.page ? 'ok' : 'homepage_failed',
      error: home.error,
      ...dns,
      ...extractBusinessLinks([], start),
      companyName: null,
      description: null,
      logoUrl: null,
      emails: [],
      ...(input.includeRawContacts ? { emailDetails: [] } : {}),
      phones: [],
      socials: emptySocials(),
      techStack: [],
      pagesScanned: [],
    };
    if (!home.page) return record;

    const homepage = new URL(home.page.url);
    const homeDocument = parsePage(home.page.html);
    const links = readLinks(homeDocument, homepage);
    const pages = discoverPages(links, homepage, input.maxPagesPerDomain);
    const emails = new Map<string, EmailContact>();
    const phones = new Map<string, PhoneContact>();
    const technologies = new Map<string, Technology>();
    const socialLinks = new Set<string>();
    const businessLinks: SiteLink[] = [];
    const scanned = new Set<string>();
    const allowedSite = siteDomain(homepage);

    function collect(page: Page, $ = parsePage(page.html), url = new URL(page.url), foundLinks = readLinks($, url)) {
      if (scanned.has(page.url)) return;
      scanned.add(page.url);
      const organization = extractOrganization($, url);
      record.companyName ??= organization.companyName;
      record.description ??= organization.description;
      record.logoUrl ??= organization.logoUrl;
      businessLinks.push(...foundLinks);
      for (const { url: href } of foundLinks) socialLinks.add(href.href);
      for (const href of organization.sameAs) {
        try {
          socialLinks.add(new URL(href, url).href);
        } catch {
          // Ignore malformed JSON-LD profile URLs.
        }
      }

      const text = visibleText($);
      for (const email of extractEmails($, page.url, text)) {
        if (!emails.has(email.email)) emails.set(email.email, email);
      }
      for (const phone of extractPhones($, url, text)) {
        const key = phoneKey(phone);
        if (!phones.has(key)) phones.set(key, phone);
      }
      for (const tech of detectTechStack(page, $)) technologies.set(tech.name, tech);
    }

    collect(home.page, homeDocument, homepage, links);
    // Process two pages at a time so queued pages get their own full request timeout.
    for (let offset = 0; offset < pages.length; offset += 2) {
      signal?.throwIfAborted();
      const results = await Promise.allSettled(pages.slice(offset, offset + 2)
        .map((url) => services.fetchHtml(url, input.requestTimeoutMs, signal, allowedSite)));
      for (const result of results) if (result.status === 'fulfilled') collect(result.value);
    }

    const details = [...emails.values()];
    for (let offset = 0; offset < details.length; offset += 4) {
      signal?.throwIfAborted();
      await Promise.all(details.slice(offset, offset + 4).map(async (email) => {
        const host = email.email.split('@')[1]!;
        email.hasMx = host === domain ? dns.hasMx : await emailMx(host, signal);
      }));
    }
    signal?.throwIfAborted();

    Object.assign(record, extractBusinessLinks(businessLinks, homepage));
    record.emails = details.map(({ email }) => email);
    if (input.includeRawContacts) record.emailDetails = details;
    record.phones = [...phones.values()];
    record.socials = extractSocials(socialLinks, homepage.href);
    record.techStack = [...technologies.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
    record.pagesScanned = [...scanned];
    return record;
  };
}

export interface RunStorage {
  remaining(): number;
  push(records: [DomainRecord], event: typeof DOMAIN_EVENT): Promise<{ eventChargeLimitReached: boolean; chargedCount: number }>;
  summary(value: RunSummary): Promise<void>;
}

export async function runEnrichment(
  input: ActorInput,
  storage: RunStorage,
  enrich = createEnricher(input),
): Promise<RunSummary> {
  const domains = new Map<string, URL>();
  const invalidInputs: string[] = [];
  let duplicateInputs = 0;
  for (const value of input.domains) {
    const url = normalizeDomain(value);
    if (!url) {
      invalidInputs.push(value);
    } else {
      const domain = domainName(url);
      if (domains.has(domain)) duplicateInputs++;
      else domains.set(domain, url);
    }
  }

  const summary: RunSummary = {
    inputCount: input.domains.length,
    uniqueDomains: domains.size,
    invalidInputs,
    duplicateInputs,
    recordsWritten: 0,
    homepagesFailed: 0,
    unprocessedDomains: [],
    eventChargeLimitReached: false,
  };
  const completed = new Set<string>();
  const stop = new AbortController();
  const queue = domains.values();
  let writeTail: Promise<void> = Promise.resolve();

  function limitReached() {
    summary.eventChargeLimitReached = true;
    stop.abort();
  }

  async function write(record: DomainRecord, domain: string) {
    if (stop.signal.aborted) return;
    if (storage.remaining() <= 0) {
      limitReached();
      return;
    }
    const result = await storage.push([record], DOMAIN_EVENT);
    if (!result.eventChargeLimitReached || result.chargedCount > 0) {
      completed.add(domain);
      summary.recordsWritten++;
      if (record.status === 'homepage_failed') summary.homepagesFailed++;
    }
    if (result.eventChargeLimitReached) limitReached();
  }

  async function worker() {
    try {
      while (!stop.signal.aborted) {
        const next = queue.next();
        if (next.done) return;
        const record = await enrich(next.value, stop.signal);
        // Serialize charging and dataset writes even while domain fetches run concurrently.
        const writeResult = writeTail.then(() => write(record, domainName(next.value)));
        writeTail = writeResult;
        await writeResult;
      }
    } catch (error) {
      if (stop.signal.aborted) return;
      stop.abort();
      throw error;
    }
  }

  if (domains.size && storage.remaining() <= 0) limitReached();
  const workers = await Promise.allSettled(Array.from({ length: Math.min(input.concurrency, domains.size) }, worker));
  summary.unprocessedDomains = [...domains.keys()].filter((domain) => !completed.has(domain));
  await storage.summary(summary);
  const failed = workers.find((worker): worker is PromiseRejectedResult => worker.status === 'rejected');
  if (failed) throw failed.reason;
  return summary;
}
