import { describe, expect, it } from 'vitest';
import { detectTechStack } from '../src/techStack.js';

function from(html: string, headers: HeadersInit = {}) {
  return detectTechStack({ url: 'https://acme.com/', html, headers: new Headers(headers) });
}

const resources = [
  ['Shopify', 'https://cdn.shopify.com/s/files/theme.js'],
  ['WooCommerce', '/wp-content/plugins/woocommerce/main.js'],
  ['BigCommerce', 'https://cdn11.bigcommerce.com/s-ab/store.js'],
  ['Adobe Commerce / Magento', '/themes/Magento_Theme/foo.js'],
  ['Squarespace Commerce', 'https://account.squarespace.com/api/commerce/cart'],
  ['Ecwid', 'https://app.ecwid.com/script.js?123'],
  ['Stripe', 'https://js.stripe.com/v3/'],
  ['Paddle', 'https://cdn.paddle.com/paddle/v2/paddle.js'],
  ['PayPal', 'https://www.paypal.com/sdk/js?client-id=test'],
  ['Braintree', 'https://js.braintreegateway.com/web/3/foo.js'],
  ['Adyen', 'https://checkoutshopper-live.adyen.com/foo.js'],
  ['Razorpay', 'https://checkout.razorpay.com/v1/checkout.js'],
  ['Chargebee', 'https://js.chargebee.com/v2/chargebee.js'],
  ['HubSpot', 'https://js-eu1.hs-scripts.com/123.js'],
  ['Salesforce', 'https://acme.force.com/embeddedservice/foo.js'],
  ['Marketo', 'https://munchkin.marketo.net/munchkin.js'],
  ['Pardot', 'https://pi.pardot.com/pd.js'],
  ['Mailchimp', 'https://acme.list-manage.com/subscribe/post'],
  ['Klaviyo', 'https://static.klaviyo.com/onsite/js/klaviyo.js'],
  ['ActiveCampaign', 'https://acme.activehosted.com/f/2'],
  ['Drip', 'https://tag.getdrip.com/123.js'],
  ['Intercom', 'https://widget.intercom.io/widget/acme'],
  ['Zendesk', 'https://static.zdassets.com/ekr/snippet.js'],
  ['Crisp', 'https://client.crisp.chat/l.js'],
  ['Freshdesk', 'https://help.acme.freshdesk.com/support/home'],
  ['Help Scout', 'https://beacon-v2.helpscout.net/static/js/main.js'],
  ['Tawk.to', 'https://embed.tawk.to/123/default'],
  ['LiveChat', 'https://cdn.livechatinc.com/tracking.js'],
  ['Front', 'https://chat-assets.frontapp.com/v1/chat.bundle.js'],
  ['Segment', 'https://cdn.segment.com/analytics.js/v1/key/analytics.min.js'],
  ['PostHog', 'https://us-assets.i.posthog.com/static/array.js'],
  ['Google Analytics 4', 'https://www.googletagmanager.com/gtag/js?id=G-AB12'],
  ['Google Tag Manager', 'https://www.googletagmanager.com/gtm.js?id=GTM-AB12'],
  ['Meta Pixel', 'https://connect.facebook.net/en_US/fbevents.js'],
  ['Hotjar', 'https://static.hotjar.com/c/hotjar-1.js'],
  ['Mixpanel', 'https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js'],
  ['Amplitude', 'https://cdn.amplitude.com/libs/analytics.js'],
  ['Plausible', 'https://plausible.io/js/script.js'],
  ['Matomo', '/stats/matomo.js'],
  ['Microsoft Clarity', 'https://www.clarity.ms/tag/abc'],
  ['Fathom', 'https://cdn.usefathom.com/script.js'],
  ['Amazon CloudFront', 'https://abc.cloudfront.net/main.js'],
  ['Akamai', 'https://abc.akamaized.net/main.js'],
  ['Next.js', '/_next/static/js/main.js'],
  ['Nuxt', '/_nuxt/entry.js'],
  ['SvelteKit', '/_app/immutable/entry/start.js'],
  ['Wix', 'https://static.parastorage.com/services/wix-thunderbolt/dist/foo.js'],
  ['Squarespace', 'https://static1.squarespace.com/universal/scripts/foo.js'],
  ['Greenhouse', 'https://job-boards.greenhouse.io/acme'],
  ['Lever', 'https://jobs.eu.lever.co/acme'],
  ['Ashby', 'https://jobs.ashbyhq.com/acme'],
  ['Workday', 'https://acme.wd3.myworkdayjobs.com/jobs'],
  ['SmartRecruiters', 'https://jobs.smartrecruiters.com/Acme'],
  ['Workable', 'https://apply.workable.com/acme/'],
  ['Breezy HR', 'https://acme.breezy.hr/'],
] as const;

describe('deterministic tech signatures', () => {
  it.each(resources)('detects %s from a parsed resource URL', (name, url) => {
    expect(from('<a href="' + url + '">Link</a>').map((tech) => tech.name)).toContain(name);
  });

  it.each([
    ['Gatsby', '<meta name="generator" content="Gatsby 5">'],
    ['Astro', '<astro-island></astro-island>'],
    ['Webflow', '<html data-wf-site="abc">'],
    ['WordPress', '<meta name="generator" content="WordPress 6">'],
    ['Drupal', '<meta name="generator" content="Drupal 10">'],
  ])('detects %s from framework markers', (name, html) => {
    expect(from(html)).toContainEqual({ name, category: 'Frameworks' });
  });

  it.each([
    ['Cloudflare', { 'CF-Ray': 'abc-MAA' }],
    ['Vercel', { 'X-Vercel-Id': 'test' }],
    ['Netlify', { server: 'Netlify' }],
    ['Fastly', { 'X-Fastly-Request-Id': 'abc' }],
    ['Shopify', { 'X-Shopify-Stage': 'production' }],
    ['Next.js', { 'X-Powered-By': 'Next.js' }],
  ])('detects %s from HTTP headers', (name, headers) => {
    expect(from('', headers)).toEqual([expect.objectContaining({ name })]);
  });

  it('ignores plain text claims, lookalike hosts and internal URL query strings', () => {
    expect(from(
      '<p>Stripe, Salesforce and Google Analytics 4 are popular tools.</p>' +
      '<script src="https://js.stripe.com.fake.net/v3/"></script>' +
      '<script src="https://other.com/embeddedservice/test"></script>',
    )).toEqual([]);
  });
});
