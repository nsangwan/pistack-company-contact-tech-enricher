import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { findPhoneNumbersInText, isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js/max';
import type { CountryCode } from 'libphonenumber-js';
import { getPublicSuffix } from 'tldts';
import { siteDomain, websiteUrl } from './http.js';
import type { BusinessLinks, EmailContact, Organization, PhoneContact, SocialProfiles } from './types.js';

const EMAIL_PATTERN = /[a-z\d!#$%&'*+\/=?^_`{|}~.-]+@[a-z\d-]+(?:\.[a-z\d-]+)+/gi;
const ROLE = /^(?:abuse|accounts?|admin|billing|bizdev|bookings?|careers?|commercial|communications?|compliance|contact|customerservice|data-privacy|dpo|enquiries|events|feedback|finance|founders|general|hello|help(?:desk)?|hi|hr|info|inquiries|jobs|legal|marketing|media|office|operations|partnerships?|people|press|privacy|reception|recruiting|sales|security|service|support|team|webmaster)(?:[._+@-]|$)/i;
const PLACEHOLDER_DOMAINS = /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid|localhost|yourdomain\.com|domain\.com|email\.com|sentry\.io|wixpress\.com|wix\.com|wixsite\.com)$/i;
const ASSET_SUFFIX = /\.(?:avif|css|gif|ico|jpe?g|js|json|pdf|png|svg|ttf|webp|woff2?|xml)$/i;

export function visibleText($: CheerioAPI): string {
  const body = $('body').clone();
  body.find('script,style,noscript,template,svg,[hidden]').remove();
  body.find('address,article,aside,br,div,footer,h1,h2,h3,header,li,p,section,td').before(' ').after(' ');
  return body.text();
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function schemeLinks($: CheerioAPI, scheme: string): string[] {
  return $('a[href]').toArray().flatMap((element) => {
    const href = $(element).attr('href')?.trim() ?? '';
    return href.toLowerCase().startsWith(scheme) ? [decode(href.slice(scheme.length).split('?')[0] ?? '')] : [];
  });
}

export function extractEmails($: CheerioAPI, sourceUrl: string, text = visibleText($)): EmailContact[] {
  const seen = new Set<string>();
  const candidates = [...schemeLinks($, 'mailto:'), text.replace(/\s*\[at\]\s*/gi, '@').replace(/\s*\[dot\]\s*/gi, '.')];
  for (const candidate of candidates) {
    for (const match of candidate.matchAll(EMAIL_PATTERN)) {
      const email = match[0].toLowerCase().replace(/\.+$/, '');
      const [local, domain] = email.split('@');
      if (!local || !domain || local.length > 64 || email.length > 254) continue;
      if (/^\.|\.\.|\.$/.test(local) || !/^[a-z]{2,63}$/.test(domain.split('.').at(-1) ?? '')) continue;
      if (domain.split('.').some((label) => label.length > 63 || /^-|-$/u.test(label))) continue;
      if (PLACEHOLDER_DOMAINS.test(domain) || ASSET_SUFFIX.test(domain) || /^(?:no[._-]?reply|do[._-]?not[._-]?reply)(?:[._+-]|$)/.test(local)) continue;
      seen.add(email);
    }
  }
  return [...seen].map((email) => ({ email, type: ROLE.test(email) ? 'role' : 'personal', sourceUrl, hasMx: null }));
}

function phoneCountry($: CheerioAPI, url: URL): CountryCode | undefined {
  const suffix = getPublicSuffix(url.hostname)?.split('.').at(-1)?.toUpperCase();
  const region = $('html').attr('lang')?.match(/-(\w{2})(?:-|$)/)?.[1]?.toUpperCase();
  for (const hint of [suffix === 'UK' ? 'GB' : suffix, region]) {
    if (hint && isSupportedCountry(hint)) return hint;
  }
  return undefined;
}

function rawPhoneKey(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function phoneKey(phone: PhoneContact): string {
  return [phone.e164 ?? rawPhoneKey(phone.raw), phone.extension ?? ''].join(':');
}

export function extractPhones($: CheerioAPI, url: URL, text = visibleText($)): PhoneContact[] {
  const phones = new Map<string, PhoneContact>();
  const country = phoneCountry($, url);
  const candidates = [
    ...schemeLinks($, 'tel:'),
    ...findPhoneNumbersInText(text, country).map(({ startsAt, endsAt }) => text.slice(startsAt, endsAt)),
    // Keep formatted national numbers when the page supplies no country hint.
    ...Array.from(text.matchAll(/\b(?:tel(?:ephone)?|phone|call|fax)\s*:?\s*(\+?\d[\d ().-]{5,}\d|\(\d{2,5}\)[\d .-]{5,}\d)/gi))
      .map((match) => match[1] ?? ''),
  ];
  for (const value of candidates) {
    const raw = value.trim();
    const parsed = parsePhoneNumberFromString(raw.replace(/^00/, '+'), { defaultCountry: country, extract: false });
    const digits = rawPhoneKey(raw);
    if (!parsed?.isValid() && (!/^\+?[\d ().-]+$/.test(raw) || digits.length < 7 || digits.length > 15
      || /^\d{4}-\d{2}-\d{2}$/.test(raw) || /^(\d)\1+$/.test(digits))) continue;
    const phone: PhoneContact = { raw, e164: parsed?.isValid() ? parsed.number : null };
    if (phone.e164 && parsed?.ext) phone.extension = parsed.ext;
    const key = phoneKey(phone);
    if (!phones.has(key)) phones.set(key, phone);
  }
  return [...phones.values()];
}

export function emptySocials(): SocialProfiles {
  return { linkedinCompany: [], linkedinPerson: [], twitter: [], github: [], youtube: [], instagram: [], facebook: [], tiktok: [] };
}

const SOCIAL_NON_PROFILES = new Set([
  'about', 'accounts', 'apps', 'channel', 'developer', 'developers', 'embed', 'events', 'explore', 'features',
  'hashtag', 'help', 'home', 'i', 'intent', 'jobs', 'legal', 'login', 'marketplace', 'notifications', 'oauth',
  'orgs', 'p', 'pages', 'people', 'plugins', 'policies', 'privacy', 'reel', 'reels', 'search', 'settings',
  'share', 'sharer', 'sharer.php', 'signup', 'status', 'stories', 'topic', 'topics', 'trending', 'watch',
]);

export function normalizeSocial(href: string, base: string): [keyof SocialProfiles, string] | null {
  const url = websiteUrl(href, base);
  if (!url) return null;
  const host = url.hostname.replace(/^(?:www|m|mobile)\./, '');
  const [first, second, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!first) return null;
  const segment = first.toLowerCase();
  const profile = (value: string | undefined) => !!value && /^@?[a-z\d._-]+$/i.test(value);
  if (host === 'linkedin.com' || /^[a-z]{2}\.linkedin\.com$/.test(host)) {
    if (!profile(second) || !['company', 'in', 'school'].includes(segment)) return null;
    return [segment === 'in' ? 'linkedinPerson' : 'linkedinCompany', `https://www.linkedin.com/${segment}/${second?.toLowerCase()}`];
  }
  if (host === 'youtube.com') {
    if (/^@[a-z\d._-]+$/i.test(first)) return ['youtube', `https://www.youtube.com/${first.toLowerCase()}`];
    if (['channel', 'c', 'user'].includes(segment) && profile(second)) {
      return ['youtube', `https://www.youtube.com/${segment}/${second}`];
    }
    return null;
  }
  if (host === 'facebook.com' && segment === 'profile.php' && /^\d+$/.test(url.searchParams.get('id') ?? '')) {
    return ['facebook', `https://www.facebook.com/profile.php?id=${url.searchParams.get('id')}`];
  }
  if (!profile(first) || SOCIAL_NON_PROFILES.has(segment)) return null;
  if (host === 'github.com') return ['github', `https://github.com/${segment}`];
  if (host === 'tiktok.com' && segment.startsWith('@') && !second) return ['tiktok', `https://www.tiktok.com/${segment}`];
  if ((host === 'twitter.com' || host === 'x.com') && !second) return ['twitter', `https://x.com/${segment}`];
  if (host === 'instagram.com' && !second) return ['instagram', `https://www.instagram.com/${segment}`];
  if (host === 'facebook.com' && !rest.length && (!second || second === 'about')) {
    return ['facebook', `https://www.facebook.com/${segment}`];
  }
  return null;
}

export function extractSocials(hrefs: Iterable<string>, base: string): SocialProfiles {
  const socials = emptySocials();
  for (const href of hrefs) {
    const match = normalizeSocial(href, base);
    if (match && !socials[match[0]].includes(match[1])) socials[match[0]].push(match[1]);
  }
  return socials;
}

export interface SiteLink {
  url: URL;
  label: string;
}

export function readLinks($: CheerioAPI, pageUrl: URL): SiteLink[] {
  const baseHref = $('base[href]').first().attr('href');
  const base = (baseHref && websiteUrl(baseHref, pageUrl.href)) || pageUrl;
  return $('a[href]').toArray().flatMap((element) => {
    const anchor = $(element);
    const href = anchor.attr('href')?.trim();
    const url = href && !href.startsWith('#') && websiteUrl(href, base.href);
    return url ? [{ url, label: (anchor.attr('aria-label') || anchor.text()).trim() }] : [];
  });
}

const PAGE_PRIORITIES = [
  /^(?:contact(?:-us)?|get-in-touch)$/,
  /^(?:about(?:-us)?|company)$/,
  /^(?:our-)?team$/,
  /^(?:pricing|plans)$/,
  /^(?:careers?|jobs|work-with-us)$/,
  /^(?:imprint|impressum)$/,
  /^(?:legal|privacy(?:-policy)?)$/,
];

function pageSegments(url: URL): string[] {
  const segments = url.pathname.toLowerCase().split('/').filter(Boolean);
  if (segments[0] && /^(?:[a-z]{2}-[a-z]{2}|en|de|fr|es|it|pt|nl|ja|ko|zh)$/.test(segments[0])) {
    segments.shift();
  }
  return segments;
}

function canonicalPage(url: URL): string {
  return `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}`;
}

export function discoverPages(links: SiteLink[], homepage: URL, maxPages: number): URL[] {
  const site = siteDomain(homepage);
  const seen = new Set([canonicalPage(homepage)]);
  const ranked = links.flatMap(({ url }, index) => {
    if (siteDomain(url) !== site || ASSET_SUFFIX.test(url.pathname) || url.searchParams.has('download')) return [];
    const segments = pageSegments(url);
    if (segments.length > 3) return [];
    const path = segments.at(-1)?.replace(/\.html?$/, '') ?? '';
    const priority = PAGE_PRIORITIES.findIndex((pattern) => pattern.test(path));
    return priority < 0 ? [] : [{ url, index, priority, depth: segments.length }];
  }).sort((a, b) => a.priority - b.priority || a.depth - b.depth || a.index - b.index);

  const selected: URL[] = [];
  for (const { url } of ranked) {
    const key = canonicalPage(url);
    if (seen.has(key)) continue;
    seen.add(key);
    const cleanUrl = new URL(url);
    cleanUrl.search = '';
    selected.push(cleanUrl);
    if (selected.length === maxPages) break;
  }
  return selected;
}

const BUSINESS_PATHS: Record<keyof BusinessLinks, RegExp> = {
  pricingUrl: /^(?:pricing|plans|plans-and-pricing)$/,
  careersUrl: /^(?:careers?|jobs|work-with-us|join-us)$/,
  docsUrl: /^(?:docs|documentation|developers?)$/,
  blogUrl: /^(?:blog|company-blog)$/,
  contactUrl: /^(?:contact(?:-us)?|get-in-touch)$/,
  privacyUrl: /^(?:privacy(?:-policy|-notice)?|data-privacy)$/,
};

export function extractBusinessLinks(links: SiteLink[], homepage: URL): BusinessLinks {
  const result: BusinessLinks = {
    pricingUrl: null, careersUrl: null, docsUrl: null, blogUrl: null, contactUrl: null, privacyUrl: null,
  };
  const site = siteDomain(homepage);
  for (const key of Object.keys(BUSINESS_PATHS) as (keyof BusinessLinks)[]) {
    const pattern = BUSINESS_PATHS[key];
    let bestScore = Infinity;
    for (const { url, label } of links) {
      const sameSite = siteDomain(url) === site;
      const segments = pageSegments(url);
      const path = segments.at(-1)?.replace(/\.html?$/, '') ?? '';
      const subdomain = url.hostname.split('.')[0] ?? '';
      const knownAts = /(?:^|\.)(?:greenhouse\.io|greenhouse\.com|lever\.co|ashbyhq\.com|myworkdayjobs\.com|smartrecruiters\.com|workable\.com|breezy\.hr)$/.test(url.hostname);
      const labelMatches = pattern.test(label.toLowerCase().replace(/\s+/g, '-'));
      let score = Infinity;
      if (sameSite && pattern.test(path)) score = segments.length;
      if (sameSite && !segments.length && url.hostname !== homepage.hostname && pattern.test(subdomain)) score = 0;
      if (sameSite && segments.length <= 2 && labelMatches && path) score = Math.min(score, 4);
      if (!sameSite && key === 'careersUrl' && knownAts && (labelMatches || segments.length === 1)) score = 5;
      if (score >= bestScore) continue;
      bestScore = score;
      result[key] = url.href;
    }
  }
  return result;
}

const ORG_TYPE = /(?:^|[/#])(?:organization|corporation|localbusiness|professionalservice|financialservice|onlinebusiness|onlineStore|store|bankorcreditunion|ngo|educationalorganization|governmentorganization|medicalorganization|newsmediaorganization|sportsorganization)$/i;

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function organizationNodes(root: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const pending = [root];
  while (pending.length) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) pending.push(value[i]);
      continue;
    }
    const node = object(value);
    if (!node) continue;
    const types = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
    if (types.some((type) => typeof type === 'string' && ORG_TYPE.test(type))) nodes.push(node);
    for (const key of ['@graph', 'mainEntity', 'publisher']) if (node[key]) pending.push(node[key]);
  }
  return nodes;
}

function nonempty(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

export function extractOrganization($: CheerioAPI, pageUrl: URL): Organization & { sameAs: string[] } {
  const result: Organization & { sameAs: string[] } = {
    companyName: null, description: null, logoUrl: null, sameAs: [],
  };
  for (const element of $('script[type="application/ld+json"]').toArray()) {
    let json: unknown;
    try {
      json = JSON.parse($(element).text());
    } catch {
      continue;
    }
    for (const node of organizationNodes(json)) {
      const ownUrl = typeof node.url === 'string' ? websiteUrl(node.url, pageUrl.href) : null;
      if (ownUrl && siteDomain(ownUrl) !== siteDomain(pageUrl)) continue;
      result.companyName ??= nonempty(node.name) ?? nonempty(node.legalName);
      result.description ??= nonempty(node.description);
      const logo = object(node.logo);
      const logoValue = nonempty(node.logo) ?? nonempty(logo?.url) ?? nonempty(logo?.contentUrl);
      if (logoValue) result.logoUrl ??= websiteUrl(logoValue, pageUrl.href)?.href ?? null;
      const sameAs = Array.isArray(node.sameAs) ? node.sameAs : [node.sameAs];
      for (const link of sameAs) if (typeof link === 'string') result.sameAs.push(link);
    }
  }
  return result;
}

export function parsePage(html: string): CheerioAPI {
  return load(html);
}
