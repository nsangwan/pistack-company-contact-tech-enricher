import { describe, expect, it } from 'vitest';
import {
  discoverPages, extractBusinessLinks, extractEmails, extractOrganization, extractPhones,
  extractSocials, normalizeSocial, parsePage, readLinks,
} from '../src/extractors.js';

const homepage = new URL('https://www.acme.com/');

describe('email and phone extraction', () => {
  it('decodes mailto recipients and HTML entities, classifies roles, and deduplicates', () => {
    const $ = parsePage(
      '<a href="mailto:Sales%40acme.com,Mary%40acme.com?subject=Contact">Mail</a>' +
      '<div>SALES@ACME.COM</div><div>Support [at] acme [dot] com</div><div>jane&#64;acme.com.</div>',
    );
    expect(extractEmails($, homepage.href)).toEqual([
      { email: 'sales@acme.com', type: 'role', sourceUrl: homepage.href, hasMx: null },
      { email: 'mary@acme.com', type: 'personal', sourceUrl: homepage.href, hasMx: null },
      { email: 'support@acme.com', type: 'role', sourceUrl: homepage.href, hasMx: null },
      { email: 'jane@acme.com', type: 'personal', sourceUrl: homepage.href, hasMx: null },
    ]);
  });

  it('ignores placeholders, asset names, invalid syntax and script payloads', () => {
    const $ = parsePage(
      '<script>window.config={key:"script@acme.com"}</script>' +
      '<p>logo@2x.png logo@image.svg cover@x.webp test@sub.example.com ' +
      'x@sentry.io y@error.wixpress.com bad..name@acme.com no-reply@acme.com abc@-foo.com</p>',
    );
    expect(extractEmails($, homepage.href)).toEqual([]);
  });

  it('infers country from ccTLD, normalizes international formats and preserves raw local numbers', () => {
    const $ = parsePage(
      '<a href="tel:+442079460958">Call</a><p>020 7946 0958</p>' +
      '<a href="tel:+12025550125;ext=12">Switchboard</a><p>Order 2026-12-12</p>',
    );
    expect(extractPhones($, new URL('https://acme.co.uk/'))).toEqual([
      { raw: '+442079460958', e164: '+442079460958' },
      { raw: '+12025550125;ext=12', e164: '+12025550125', extension: '12' },
    ]);
    expect(extractPhones(parsePage('<p>Phone: 020 7946 0958</p>'), homepage)).toEqual([
      { raw: '020 7946 0958', e164: null },
    ]);
  });
});

describe('profiles and business links', () => {
  it('normalizes all supported networks and preserves distinct LinkedIn profile classes', () => {
    expect(extractSocials([
      '//uk.linkedin.com/company/Acme/?trk=1', 'http://www.linkedin.com/company/acme#details',
      'https://linkedin.com/in/Jane-Doe', 'https://twitter.com/Acme?ref=home', 'https://x.com/acme',
      'https://github.com/Acme/project', 'https://youtube.com/channel/UC-AbC', 'https://youtube.com/@Acme/videos',
      'https://instagram.com/Acme/', 'https://m.facebook.com/acme/about',
      'https://facebook.com/profile.php?id=123&ref=home', 'https://tiktok.com/@Acme',
    ], homepage.href)).toEqual({
      linkedinCompany: ['https://www.linkedin.com/company/acme'],
      linkedinPerson: ['https://www.linkedin.com/in/jane-doe'],
      twitter: ['https://x.com/acme'],
      github: ['https://github.com/acme'],
      youtube: ['https://www.youtube.com/channel/UC-AbC', 'https://www.youtube.com/@acme'],
      instagram: ['https://www.instagram.com/acme'],
      facebook: ['https://www.facebook.com/acme', 'https://www.facebook.com/profile.php?id=123'],
      tiktok: ['https://www.tiktok.com/@acme'],
    });
  });

  it.each([
    'https://x.com/intent/tweet', 'https://www.facebook.com/sharer.php',
    'https://youtube.com/watch?v=123', 'https://instagram.com/p/abc',
    'https://linkedin.com.evil.test/company/acme', 'https://x.com/acme/status/1',
    'javascript:alert(1)',
  ])('rejects non-profile URL %s', (url) => {
    expect(normalizeSocial(url, homepage.href)).toBeNull();
  });

  it('prioritizes internal paths, ignores external and asset URLs, and caps the additional pages', () => {
    const $ = parsePage(
      '<a href="/jobs">Jobs</a><a href="/en-us/pricing">Pricing</a><a href="/blog/contact/tips">Post</a>' +
      '<a href="/en/team">Team</a><a href="/about-us">About</a><a href="/contact-us?ref=foo">Contact</a>' +
      '<a href="/contact-us/#help">Contact again</a><a href="https://outside.com/contact">External</a>' +
      '<a href="/imprint.pdf">PDF</a><a href="/legal">Legal</a>',
    );
    expect(discoverPages(readLinks($, homepage), homepage, 4).map((url) => url.pathname)).toEqual([
      '/contact-us', '/about-us', '/en/team', '/en-us/pricing',
    ]);
  });

  it('resolves relative URLs and discovers business pages and external ATS links', () => {
    const $ = parsePage(
      '<base href="/en-us/"><a href="pricing">Pricing</a><a href="/legal/privacy-policy">Privacy</a>' +
      '<a href="/blog/largest-plans">Article</a><a href="/blog">Blog</a><a href="/contact/sales">Contact</a>' +
      '<a href="//docs.acme.com/">Docs</a><a href="https://jobs.ashbyhq.com/acme">Careers</a>',
    );
    expect(extractBusinessLinks(readLinks($, homepage), homepage)).toEqual({
      pricingUrl: 'https://www.acme.com/en-us/pricing',
      careersUrl: 'https://jobs.ashbyhq.com/acme',
      docsUrl: 'https://docs.acme.com/',
      blogUrl: 'https://www.acme.com/blog',
      contactUrl: 'https://www.acme.com/contact/sales',
      privacyUrl: 'https://www.acme.com/legal/privacy-policy',
    });
  });

  it('reads Organization in a graph, skips unrelated publishers, and handles broken JSON-LD', () => {
    const $ = parsePage(
      '<script type="application/ld+json">{bad}</script><script type="application/ld+json">' +
      '{"@graph":[{"@type":"Organization","url":"https://other.com","name":"Other"},' +
      '{"@type":["Thing","https://schema.org/Corporation"],"name":"Acme","description":"Company", ' +
      '"logo":{"contentUrl":"/assets/logo.svg"},"sameAs":"https://x.com/acme"}]}</script>',
    );
    expect(extractOrganization($, homepage)).toEqual({
      companyName: 'Acme', description: 'Company', logoUrl: 'https://www.acme.com/assets/logo.svg',
      sameAs: ['https://x.com/acme'],
    });
  });
});
