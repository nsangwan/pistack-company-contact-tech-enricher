import assert from 'node:assert/strict';
import { runEnrichment } from '../src/crawler.js';
import { readInput } from '../src/types.js';
import type { DomainRecord } from '../src/types.js';

const domains = ['linear.app', 'apify.com', 'stripe.com'];
const records = new Map<string, DomainRecord>();
const summary = await runEnrichment(readInput({ domains }), {
  remaining: () => Infinity,
  async push([record], event) {
    assert.equal(event, 'domain-enriched');
    assert(!records.has(record.domain), 'Duplicate domain record');
    records.set(record.domain, record);
    return { chargedCount: 1, eventChargeLimitReached: false };
  },
  async summary(value) {
    assert.equal(value.recordsWritten, domains.length);
    assert.deepEqual(value.unprocessedDomains, []);
  },
});

for (const domain of domains) {
  const result = records.get(domain);
  assert(result, 'Missing result for ' + domain);
  assert.equal(result.status, 'ok', domain + ' homepage failed: ' + result.error);
  assert.equal(result.websiteUrl, result.pagesScanned[0]);
  assert.equal(result.hasMx, true, domain + ' should have working MX records');
  assert(result.mxProvider);
  assert(result.pricingUrl, domain + ' should have a pricing link');
  assert(result.techStack.length > 0, domain + ' should have a detectable technology');
  assert(Object.values(result.socials).some((urls) => urls.length > 0), domain + ' should have a profile link');

  console.log(JSON.stringify({
    domain,
    pagesScanned: result.pagesScanned.length,
    emails: result.emails.length,
    phones: result.phones.length,
    profiles: Object.values(result.socials).flat().length,
    pricingUrl: result.pricingUrl,
    mxProvider: result.mxProvider,
    techStack: result.techStack.map(({ name }) => name),
  }));
}
assert.equal(summary.homepagesFailed, 0);
console.log('Live smoke passed for all three domains.');
