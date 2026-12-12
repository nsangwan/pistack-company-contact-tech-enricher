import { lookup } from 'node:dns/promises';
import { setTimeout } from 'node:timers/promises';
import ipaddr from 'ipaddr.js';
import { getDomain } from 'tldts';
import { Agent } from 'undici';
import type { Page } from './types.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = 'PiStackCompanyEnricher/1.0 (public company website enrichment)';

export function websiteUrl(value: string, base?: string): URL | null {
  try {
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (!getDomain(url.hostname, { allowPrivateDomains: true, detectIp: true })) return null;
    url.hostname = url.hostname.replace(/\.$/, '');
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

export function siteDomain(url: URL): string {
  return getDomain(url.hostname, { allowPrivateDomains: true }) ?? url.hostname;
}

export function normalizeDomain(value: string): URL | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('/') || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed) && /^[a-z][a-z\d+.-]*:/i.test(trimmed)
    && !/^[^/:]+:\d+(?:[/?#]|$)/.test(trimmed)) return null;
  const url = websiteUrl(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  return url ? new URL(url.origin) : null;
}

const dispatcher = new Agent({
  connections: 2,
  connect: {
    lookup(hostname, options, callback) {
      // Resolve inside the socket lookup so the address checked is the one fetch connects to.
      void lookup(hostname, { all: true, family: options.family, hints: options.hints }).then((addresses) => {
        const publicAddresses = addresses.filter(({ address }) => ipaddr.process(address).range() === 'unicast');
        const first = publicAddresses[0];
        if (!first) {
          callback(Object.assign(new Error('No public address for host'), { code: 'ENOTFOUND' }), '', 0);
        } else if (options.all) {
          callback(null, publicAddresses);
        } else {
          callback(null, first.address, first.family);
        }
      }, (error: NodeJS.ErrnoException) => callback(error, '', 0));
    },
  },
});

class HttpStatusError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super(`HTTP ${status}`);
  }
}

function retryDelay(error: HttpStatusError, attempt: number): number {
  if (!error.retryAfter) return 250 * 2 ** attempt;
  const seconds = Number(error.retryAfter);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(error.retryAfter) - Date.now();
  return Math.max(250 * 2 ** attempt, delay || 0);
}

async function readHtml(response: Response): Promise<string> {
  if (Number(response.headers.get('content-length')) > MAX_BODY_BYTES) {
    await response.body?.cancel();
    throw new Error('Response exceeds 2 MiB');
  }
  if (!response.body) throw new Error('Empty HTML response');

  const charset = response.headers.get('content-type')?.match(/charset=["']?([^;"'\s]+)/i)?.[1];
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder();
  }
  const reader = response.body.getReader();
  let size = 0;
  let html = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return html + decoder.decode();
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new Error('Response exceeds 2 MiB');
      }
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function fetchHtml(
  startUrl: URL,
  timeoutMs: number,
  stop?: AbortSignal,
  allowedSite?: string,
): Promise<Page> {
  const signal = stop ? AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  const deadline = Date.now() + timeoutMs;
  let current = startUrl;
  let redirects = 0;
  let retries = 0;

  for (;;) {
    const response = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: { 'user-agent': USER_AGENT, accept: 'text/html, application/xhtml+xml' },
      ...{ dispatcher },
    });
    if (REDIRECTS.has(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      const next = location ? websiteUrl(location, current.href) : null;
      if (!next || (allowedSite && siteDomain(next) !== allowedSite) || ++redirects > 5) {
        throw new Error('Invalid, external, or excessive redirect');
      }
      current = next;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      const error = new HttpStatusError(response.status, response.headers.get('retry-after'));
      const delay = retryDelay(error, retries);
      if (retries >= 2 || (error.status !== 429 && error.status < 500) || Date.now() + delay >= deadline) throw error;
      retries++;
      await setTimeout(delay, undefined, { signal });
      continue;
    }

    const contentType = response.headers.get('content-type');
    if (contentType && !/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
      await response.body?.cancel();
      throw new Error('Response is not HTML');
    }

    return { url: current.href, html: await readHtml(response), headers: response.headers };
  }
}
