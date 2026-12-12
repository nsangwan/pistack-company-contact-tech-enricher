import { Resolver } from 'node:dns/promises';
import type { DnsInfo, MxProvider } from './types.js';

export const UNKNOWN_DNS: DnsInfo = { hasMx: null, mxProvider: null, hasSpf: null, hasDmarc: null };

const PROVIDERS: [MxProvider, string[]][] = [
  ['Google Workspace', ['google.com', 'googlemail.com']],
  ['Microsoft 365', ['mail.protection.outlook.com', 'mx.microsoft']],
  ['Cloudflare', ['mx.cloudflare.net']],
  ['Proton', ['protonmail.ch', 'protonmail.com']],
  ['Zoho', ['zoho.com', 'zoho.eu', 'zoho.in', 'zoho.jp', 'zoho.com.au', 'zohocloud.ca', 'zoho.sa']],
  ['Fastmail', ['messagingengine.com', 'fastmail.com']],
];

export function classifyMx(records: { exchange: string; priority: number }[]): MxProvider | null {
  const exchanges = records
    .map(({ exchange, priority }) => ({ exchange: exchange.toLowerCase().replace(/\.$/, ''), priority }))
    .filter(({ exchange }) => exchange)
    .sort((a, b) => a.priority - b.priority);
  const primary = exchanges[0]?.exchange;
  if (!primary) return null;
  return PROVIDERS.find(([, domains]) => domains.some((domain) => primary === domain || primary.endsWith(`.${domain}`)))?.[0]
    ?? 'Other';
}

export function hasTxtPolicy(records: string[][], policy: 'spf' | 'dmarc'): boolean {
  const prefix = policy === 'spf' ? /^v=spf1(?:\s|$)/i : /^v=DMARC1(?:\s*;|\s*$)/i;
  return records.some((parts) => prefix.test(parts.join('').trim()));
}

function createResolver(timeoutMs: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const resolver = new Resolver({ timeout: timeoutMs, tries: 1 });
  const timer = setTimeout(() => resolver.cancel(), timeoutMs);
  const abort = () => resolver.cancel();
  signal?.addEventListener('abort', abort, { once: true });
  return {
    resolver,
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    },
  };
}

async function query<T>(request: Promise<T>, empty: T): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENODATA' || code === 'ENOTFOUND' ? empty : null;
  }
}

export async function checkDomainDns(domain: string, timeoutMs: number, signal?: AbortSignal): Promise<DnsInfo> {
  const { resolver, dispose } = createResolver(timeoutMs, signal);
  try {
    const [mx, spf, dmarc] = await Promise.all([
      query(resolver.resolveMx(domain), []),
      query(resolver.resolveTxt(domain), []),
      query(resolver.resolveTxt(`_dmarc.${domain}`), []),
    ]);
    const mxProvider = mx && classifyMx(mx);
    return {
      hasMx: mx && mxProvider !== null,
      mxProvider,
      hasSpf: spf && hasTxtPolicy(spf, 'spf'),
      hasDmarc: dmarc && hasTxtPolicy(dmarc, 'dmarc'),
    };
  } finally {
    dispose();
  }
}

export async function checkEmailMx(domain: string, timeoutMs: number, signal?: AbortSignal): Promise<boolean | null> {
  const { resolver, dispose } = createResolver(timeoutMs, signal);
  try {
    const records = await query(resolver.resolveMx(domain), []);
    return records && classifyMx(records) !== null;
  } finally {
    dispose();
  }
}
