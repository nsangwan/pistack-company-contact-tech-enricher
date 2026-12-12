import { Actor, log } from 'apify';
import { DOMAIN_EVENT, runEnrichment } from './crawler.js';
import { readInput } from './types.js';
import type { ActorInput } from './types.js';

await Actor.main(async () => {
  const input = readInput(await Actor.getInput<Partial<ActorInput>>());
  const charging = Actor.getChargingManager();
  const summary = await runEnrichment(input, {
    remaining: () => {
      return charging.getPricingInfo().isPayPerEvent
        ? charging.calculateMaxEventChargeCountWithinLimit(DOMAIN_EVENT)
        : Infinity;
    },
    push: (records, event) => Actor.pushData(records, event),
    summary: async (value) => { await Actor.setValue('SUMMARY', value); },
  });
  log.info('Company enrichment complete', {
    recordsWritten: summary.recordsWritten,
    homepagesFailed: summary.homepagesFailed,
    unprocessed: summary.unprocessedDomains.length,
    eventChargeLimitReached: summary.eventChargeLimitReached,
  });
});
