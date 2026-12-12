export const DEFAULT_DOMAINS = ['stripe.com', 'linear.app', 'apify.com'];

export interface ActorInput {
  domains: string[];
  maxPagesPerDomain: number;
  checkDns: boolean;
  includeRawContacts: boolean;
  concurrency: number;
  requestTimeoutMs: number;
}

export type MxProvider =
  | 'Google Workspace' | 'Microsoft 365' | 'Cloudflare' | 'Proton'
  | 'Zoho' | 'Fastmail' | 'Other';

export interface DnsInfo {
  hasMx: boolean | null;
  mxProvider: MxProvider | null;
  hasSpf: boolean | null;
  hasDmarc: boolean | null;
}

export interface EmailContact {
  email: string;
  type: 'role' | 'personal';
  sourceUrl: string;
  hasMx: boolean | null;
}

export interface PhoneContact {
  raw: string;
  e164: string | null;
  extension?: string;
}

export interface SocialProfiles {
  linkedinCompany: string[];
  linkedinPerson: string[];
  twitter: string[];
  github: string[];
  youtube: string[];
  instagram: string[];
  facebook: string[];
  tiktok: string[];
}

export interface BusinessLinks {
  pricingUrl: string | null;
  careersUrl: string | null;
  docsUrl: string | null;
  blogUrl: string | null;
  contactUrl: string | null;
  privacyUrl: string | null;
}

export interface Organization {
  companyName: string | null;
  description: string | null;
  logoUrl: string | null;
}

export type TechCategory =
  | 'E-commerce' | 'Payments' | 'CRM/Marketing' | 'Support'
  | 'Analytics' | 'Cloud/CDN' | 'Frameworks' | 'ATS';

export interface Technology {
  name: string;
  category: TechCategory;
}

export interface DomainRecord extends BusinessLinks, Organization, DnsInfo {
  domain: string;
  websiteUrl: string;
  status: 'ok' | 'homepage_failed';
  error: string | null;
  emails: string[];
  emailDetails?: EmailContact[];
  phones: PhoneContact[];
  socials: SocialProfiles;
  techStack: Technology[];
  pagesScanned: string[];
}

export interface RunSummary {
  inputCount: number;
  uniqueDomains: number;
  invalidInputs: string[];
  duplicateInputs: number;
  recordsWritten: number;
  homepagesFailed: number;
  unprocessedDomains: string[];
  eventChargeLimitReached: boolean;
}

export interface Page {
  url: string;
  html: string;
  headers: Headers;
}

export function readInput(input: Partial<ActorInput> | null): ActorInput {
  const domains = input?.domains === undefined ? DEFAULT_DOMAINS : input.domains;
  if (!Array.isArray(domains) || domains.length === 0 || domains.some((value) => typeof value !== 'string')) {
    throw new Error('domains must be a nonempty array of strings');
  }

  function integer(key: 'maxPagesPerDomain' | 'concurrency' | 'requestTimeoutMs', fallback: number, min: number, max: number) {
    const value = input?.[key] === undefined ? fallback : input[key];
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new Error(`${key} must be an integer between ${min} and ${max}`);
    }
    return value;
  }

  function boolean(key: 'checkDns' | 'includeRawContacts') {
    const value = input?.[key] === undefined ? true : input[key];
    if (typeof value !== 'boolean') throw new Error(`${key} must be a boolean`);
    return value;
  }

  return {
    domains,
    maxPagesPerDomain: integer('maxPagesPerDomain', 5, 1, 15),
    checkDns: boolean('checkDns'),
    includeRawContacts: boolean('includeRawContacts'),
    concurrency: integer('concurrency', 8, 1, 25),
    requestTimeoutMs: integer('requestTimeoutMs', 10000, 3000, 30000),
  };
}
