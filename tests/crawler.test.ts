import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, expect, it, vi } from 'vitest';
import { createEnricher, runEnrichment } from '../src/crawler.js';
import type { RunStorage } from '../src/crawler.js';
import { readInput } from '../src/types.js';
import type { DomainRecord } from '../src/types.js';

const schema = JSON.parse(readFileSync(new URL('../.actor/dataset_schema.json', import.meta.url), 'utf8'));
const validate = new Ajv({ strict: false }).compile(schema.fields);
const dns = { hasMx: true, mxProvider: 'Google Workspace' as const, hasSpf: true, hasDmarc: false };

function fixtureServices() {
  return {
    checkDomainDns: vi.fn().mockResolvedValue(dns),
    checkEmailMx: vi.fn().mockResolvedValue(false),
    fetchHtml: vi.fn(async (url: URL) => {
      if (url.pathname === '/about') throw new Error('HTTP 403');
      const html = url.pathname === '/'
        ? '<p>sales@acme.com</p><a href="/about">About</a><a href="/contact">Contact</a>' +
          '<a href="/pricing">Pricing</a><a href="https://jobs.ashbyhq.com/acme">Careers</a>'
        : '<a href="mailto:SALES@acme.com">Email</a><p>Mary@external.com Pat@external.com</p>' +
          '<a href="tel:+12025550123">Call</a><a href="https://x.com/acme">X</a><link href="/_next/static/a.css">';
      return { url: url.href, html, headers: new Headers() };
    }),
  };
}

describe('domain pipeline', () => {
  it('merges signals across pages, keeps first email source, caches MX, and tolerates subpage failure', async () => {
    const services = fixtureServices();
    const enrich = createEnricher(readInput({ maxPagesPerDomain: 2 }), services);
    const record = await enrich(new URL('https://acme.com/'));
    expect(record).toMatchObject({
      domain: 'acme.com', status: 'ok', hasMx: true, hasDmarc: false,
      pricingUrl: 'https://acme.com/pricing', careersUrl: 'https://jobs.ashbyhq.com/acme',
      emails: ['sales@acme.com', 'mary@external.com', 'pat@external.com'],
      socials: { twitter: ['https://x.com/acme'] },
      phones: [{ raw: '+12025550123', e164: '+12025550123' }],
      pagesScanned: ['https://acme.com/', 'https://acme.com/contact'],
      techStack: [{ name: 'Ashby', category: 'ATS' }, { name: 'Next.js', category: 'Frameworks' }],
    });
    expect(record.emailDetails?.slice(0, 2)).toEqual([
      { email: 'sales@acme.com', type: 'role', sourceUrl: 'https://acme.com/', hasMx: true },
      { email: 'mary@external.com', type: 'personal', sourceUrl: 'https://acme.com/contact', hasMx: false },
    ]);
    expect(services.checkEmailMx.mock.calls).toEqual([['external.com', 3000, undefined]]);
    expect(services.fetchHtml).toHaveBeenCalledTimes(3);
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
  });

  it('supports disabled DNS and optional email detail without losing addresses', async () => {
    const services = fixtureServices();
    const enrich = createEnricher(readInput({ maxPagesPerDomain: 1, checkDns: false, includeRawContacts: false }), services);
    const record = await enrich(new URL('https://acme.com/'));
    expect(record.hasMx).toBeNull();
    expect(record.emails).toContain('sales@acme.com');
    expect(record).not.toHaveProperty('emailDetails');
    expect(services.checkDomainDns).not.toHaveBeenCalled();
    expect(services.checkEmailMx).not.toHaveBeenCalled();
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
  });

  it('returns a status record and still captures DNS when the homepage is unavailable', async () => {
    const services = fixtureServices();
    services.fetchHtml.mockRejectedValue(new Error('HTTP 503'));
    const record = await createEnricher(readInput(null), services)(new URL('https://acme.com/'));
    expect(record).toMatchObject({
      status: 'homepage_failed', error: 'HTTP 503', hasMx: true, emails: [], pagesScanned: [],
    });
    expect(validate(record), JSON.stringify(validate.errors)).toBe(true);
  });
});

function memoryStorage() {
  return {
    remaining: vi.fn(() => Infinity),
    push: vi.fn<RunStorage['push']>().mockResolvedValue({ eventChargeLimitReached: false, chargedCount: 1 }),
    summary: vi.fn<RunStorage['summary']>().mockResolvedValue(undefined),
  };
}

describe('PPE run', () => {
  it('deduplicates normalized domains and charges once per written row, including failures', async () => {
    const storage = memoryStorage();
    const services = fixtureServices();
    services.fetchHtml.mockRejectedValueOnce(new Error('HTTP 404'));
    const input = readInput({ domains: ['acme.com', 'http://www.acme.com/team', 'bad input', 'acme.org'], concurrency: 1 });
    const result = await runEnrichment(input, storage, createEnricher(input, services));
    expect(storage.push).toHaveBeenCalledTimes(2);
    expect(storage.push.mock.calls.map(([rows, event]) => [rows[0].domain, event])).toEqual([
      ['acme.com', 'domain-enriched'], ['acme.org', 'domain-enriched'],
    ]);
    expect(storage.summary).toHaveBeenCalledWith(result);
    expect(result).toEqual({
      recordsWritten: 2, homepagesFailed: 1, uniqueDomains: 2, inputCount: 4, duplicateInputs: 1,
      invalidInputs: ['bad input'], unprocessedDomains: [], eventChargeLimitReached: false,
    });
  });

  it('stops before making network requests when there is zero remaining budget', async () => {
    const storage = memoryStorage();
    storage.remaining.mockReturnValue(0);
    const input = readInput({ domains: ['acme.com'] });
    const enrich = vi.fn();
    const summary = await runEnrichment(input, storage, enrich);
    expect(summary).toMatchObject({ recordsWritten: 0, unprocessedDomains: ['acme.com'], eventChargeLimitReached: true });
    expect(enrich).not.toHaveBeenCalled();
    expect(storage.push).not.toHaveBeenCalled();
  });

  it('serializes writes, aborts in-flight work and schedules no replacement after the last charge', async () => {
    const storage = memoryStorage();
    storage.push.mockResolvedValue({ eventChargeLimitReached: true, chargedCount: 1 });
    const input = readInput({ domains: ['one.com', 'two.com', 'three.com', 'four.com'], concurrency: 3 });
    const pendingSignal = vi.fn();
    const enrich = vi.fn(async (url: URL, signal?: AbortSignal) => {
      if (url.hostname === 'three.com') {
        await new Promise((_, reject) => signal?.addEventListener('abort', () => {
          pendingSignal();
          reject(signal.reason);
        }, { once: true }));
      }
      return { domain: url.hostname, status: 'ok' } as DomainRecord;
    });
    const summary = await runEnrichment(input, storage, enrich);
    expect(enrich).toHaveBeenCalledTimes(3);
    expect(storage.push).toHaveBeenCalledOnce();
    expect(pendingSignal).toHaveBeenCalledOnce();
    expect(summary).toMatchObject({
      recordsWritten: 1, unprocessedDomains: ['two.com', 'three.com', 'four.com'], eventChargeLimitReached: true,
    });
  });

  it('does not count a refused row as written and saves SUMMARY', async () => {
    const storage = memoryStorage();
    storage.push.mockResolvedValue({ eventChargeLimitReached: true, chargedCount: 0 });
    const result = await runEnrichment(readInput({ domains: ['acme.com'] }), storage,
      async () => ({ domain: 'acme.com', status: 'ok' }) as DomainRecord);
    expect(result).toMatchObject({ recordsWritten: 0, unprocessedDomains: ['acme.com'], eventChargeLimitReached: true });
    expect(storage.summary).toHaveBeenCalledWith(result);
  });

  it('propagates dataset write failure and records the unfinished domain', async () => {
    const storage = memoryStorage();
    storage.push.mockRejectedValue(new Error('dataset unavailable'));
    await expect(runEnrichment(readInput({ domains: ['acme.com'] }), storage,
      async () => ({ domain: 'acme.com', status: 'ok' }) as DomainRecord))
      .rejects.toThrow('dataset unavailable');
    expect(storage.summary).toHaveBeenCalledWith(expect.objectContaining({ unprocessedDomains: ['acme.com'] }));
  });
});

it('rejects inputs outside schema limits', () => {
  expect(() => readInput({ maxPagesPerDomain: 16 })).toThrow('maxPagesPerDomain');
  expect(() => readInput({ requestTimeoutMs: 2999 })).toThrow('requestTimeoutMs');
  expect(() => readInput({ concurrency: 2.5 })).toThrow('concurrency');
  expect(() => readInput({ domains: [] })).toThrow('domains');
});
