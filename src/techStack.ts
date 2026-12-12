import type { CheerioAPI } from 'cheerio';
import { load } from 'cheerio';
import type { Page, TechCategory, Technology } from './types.js';

interface Rule {
  html?: RegExp;
  resource?: RegExp;
  generator?: RegExp;
  header?: [string, RegExp?];
}

type Signature = [name: string, category: TechCategory, ...rules: Rule[]];

// Rules use product-specific markers or URLs from resources and links. Plain brand mentions do not qualify.
const SIGNATURES: Signature[] = [
  ['Shopify', 'E-commerce', { resource: /(?:^|\.)(?:myshopify\.com|shopifycdn\.net)\/|^cdn\.shopify\.com\// }, { html: /\bShopify\.(?:shop|theme|routes)\b/i }, { header: ['x-shopify-stage'] }],
  ['WooCommerce', 'E-commerce', { resource: /\/wp-content\/plugins\/woocommerce\// }, { generator: /^WooCommerce\b/i }, { html: /\bwc_add_to_cart_params\b/ }],
  ['BigCommerce', 'E-commerce', { resource: /(?:^|\.)bigcommerce\.com\/(?:s-|stencil\/)|^cdn\d*\.bigcommerce\.com\// }, { html: /\bwindow\.BCData\b/ }],
  ['Adobe Commerce / Magento', 'E-commerce', { resource: /\/(?:Magento_Theme|Magento_Catalog)\//i }, { generator: /^Magento\b/i }, { header: ['x-magento-cache-debug'] }],
  ['Squarespace Commerce', 'E-commerce', { resource: /(?:^|\.)squarespace\.com\/(?:api\/commerce|commerce\/)/ }, { html: /\bSquarespace\.Commerce\b/ }],
  ['Ecwid', 'E-commerce', { resource: /^app\.ecwid\.com\/script\.js/ }],
  ['Stripe', 'Payments', { resource: /^(?:js|buy|checkout)\.stripe\.com\// }, { html: /\bStripe\(['"]pk_(?:live|test)_/ }],
  ['Paddle', 'Payments', { resource: /^cdn\.paddle\.com\/paddle\// }, { html: /\bPaddle\.(?:Initialize|Setup)\s*\(/ }],
  ['PayPal', 'Payments', { resource: /^(?:www\.)?paypal\.com\/sdk\/js|^www\.paypalobjects\.com\/api\/checkout\.js/ }],
  ['Braintree', 'Payments', { resource: /^js\.braintreegateway\.com\/web\// }],
  ['Adyen', 'Payments', { resource: /^checkoutshopper-(?:live|test)\.adyen\.com\// }],
  ['Razorpay', 'Payments', { resource: /^checkout\.razorpay\.com\// }],
  ['Chargebee', 'Payments', { resource: /^js\.chargebee\.com\// }, { html: /\bChargebee\.init\s*\(/ }],
  ['HubSpot', 'CRM/Marketing', { resource: /^(?:js(?:-[a-z0-9]+)?\.(?:hs-scripts|hs-analytics|hsforms|hubspot)\.com|forms\.hsforms\.com)\// }, { html: /\bhbspt\.forms\.create\b/ }],
  ['Salesforce', 'CRM/Marketing', { resource: /(?:^|\.)(?:salesforceliveagent\.com|force\.com)\/(?:servlet|embeddedservice|sfsites|embeddedService|chat)/i }, { html: /\bembedded_svc\.init\s*\(/ }],
  ['Marketo', 'CRM/Marketing', { resource: /^munchkin\.marketo\.net\// }, { html: /\b(?:Munchkin\.init|MktoForms2\.loadForm)\s*\(/ }],
  ['Pardot', 'CRM/Marketing', { resource: /^pi\.pardot\.com\// }, { html: /\bpiAId\s*=\s*['"]?\d+/ }],
  ['Mailchimp', 'CRM/Marketing', { resource: /(?:^|\.)list-manage\.com\/subscribe\/|^chimpstatic\.com\// }],
  ['Klaviyo', 'CRM/Marketing', { resource: /^(?:static|a)\.klaviyo\.com\// }, { html: /\b_klOnsite\.push\b/ }],
  ['ActiveCampaign', 'CRM/Marketing', { resource: /^trackcmp\.net\/|(?:^|\.)activehosted\.com\/(?:f\/|proc\.php)/ }],
  ['Drip', 'CRM/Marketing', { resource: /^tag\.getdrip\.com\// }],
  ['Intercom', 'Support', { resource: /^widget\.intercom\.io\/widget\/|^js\.intercomcdn\.com\// }, { html: /\bwindow\.intercomSettings\b/ }],
  ['Zendesk', 'Support', { resource: /^static\.zdassets\.com\/ekr\/snippet\.js|(?:^|\.)zendesk\.com\/hc(?:\/|$)/ }],
  ['Crisp', 'Support', { resource: /^client\.crisp\.chat\// }, { html: /\bCRISP_WEBSITE_ID\b/ }],
  ['Freshdesk', 'Support', { resource: /(?:^|\.)freshdesk\.com\/support(?:\/|$)|^widget\.freshworks\.com\// }],
  ['Help Scout', 'Support', { resource: /^beacon-v2\.helpscout\.net\// }, { html: /\bBeacon\(['"]init['"]/ }],
  ['Tawk.to', 'Support', { resource: /^embed\.tawk\.to\// }, { html: /\bTawk_API\b/ }],
  ['LiveChat', 'Support', { resource: /^cdn\.livechatinc\.com\// }, { html: /\b__lc\.license\b/ }],
  ['Front', 'Support', { resource: /^chat-assets\.frontapp\.com\// }, { html: /\bFrontChat\(['"]init['"]/ }],
  ['Segment', 'Analytics', { resource: /^cdn\.segment\.com\/analytics\.js\// }, { html: /\banalytics\.SNIPPET_VERSION\b/ }],
  ['PostHog', 'Analytics', { resource: /^(?:[a-z]+-assets\.)?i\.posthog\.com\/static\/|^(?:app|eu|us)\.posthog\.com\/static\// }, { html: /\bposthog\.init\s*\(/ }],
  ['Google Analytics 4', 'Analytics', { resource: /^www\.googletagmanager\.com\/gtag\/js\?.*\bid=G-[A-Z\d]+/ }, { html: /\bgtag\(\s*['"]config['"]\s*,\s*['"]G-[A-Z\d]+/ }],
  ['Google Tag Manager', 'Analytics', { resource: /^www\.googletagmanager\.com\/(?:gtm\.js|ns\.html)\?.*\bid=GTM-[A-Z\d]+/ }],
  ['Meta Pixel', 'Analytics', { resource: /^connect\.facebook\.net\/[^/]+\/fbevents\.js/ }, { html: /\bfbq\(\s*['"]init['"]/ }],
  ['Hotjar', 'Analytics', { resource: /^(?:static|script)\.hotjar\.com\// }, { html: /\b_hjSettings\b/ }],
  ['Mixpanel', 'Analytics', { resource: /^cdn\.mxpnl\.com\// }, { html: /\bmixpanel\.init\s*\(/ }],
  ['Amplitude', 'Analytics', { resource: /^cdn(?:\.[a-z]+)?\.amplitude\.com\// }, { html: /\bamplitude\.(?:getInstance\(\)\.)?init\s*\(/ }],
  ['Plausible', 'Analytics', { resource: /^plausible\.io\/js\// }, { html: /\bplausible\.init\s*\(/ }],
  ['Microsoft Clarity', 'Analytics', { resource: /^(?:www\.)?clarity\.ms\/tag\// }, { html: /clarity\.ms\/tag\// }],
  ['Matomo', 'Analytics', { resource: /\/matomo\.js(?:\?|$)/ }, { html: /\b_paq\.push\(\s*\[\s*['"]trackPageView['"]/ }],
  ['Fathom', 'Analytics', { resource: /^cdn\.usefathom\.com\/script\.js/ }],
  ['Cloudflare', 'Cloud/CDN', { header: ['cf-ray'] }, { header: ['server', /^cloudflare$/i] }, { resource: /\/cdn-cgi\/(?:scripts|image|challenge-platform)\// }],
  ['Vercel', 'Cloud/CDN', { header: ['x-vercel-id'] }, { header: ['server', /^Vercel$/i] }],
  ['Netlify', 'Cloud/CDN', { header: ['x-nf-request-id'] }, { header: ['server', /^Netlify$/i] }],
  ['Amazon CloudFront', 'Cloud/CDN', { header: ['x-amz-cf-id'] }, { header: ['via', /\bcloudfront\b/i] }, { resource: /(?:^|\.)cloudfront\.net\// }],
  ['Fastly', 'Cloud/CDN', { header: ['x-fastly-request-id'] }, { header: ['x-served-by', /\bcache-[a-z]+\d+/i] }],
  ['Akamai', 'Cloud/CDN', { header: ['server', /^AkamaiGHost$/i] }, { resource: /(?:^|\.)(?:akamaihd\.net|akamaized\.net)\// }],
  ['Next.js', 'Frameworks', { resource: /\/_next\/static\// }, { html: /\b(?:__NEXT_DATA__|self\.__next_f)\b/ }, { header: ['x-powered-by', /^Next\.js\b/i] }],
  ['Nuxt', 'Frameworks', { resource: /\/_nuxt\// }, { html: /\b(?:__NUXT_DATA__|window\.__NUXT__)\b/ }],
  ['Gatsby', 'Frameworks', { generator: /^Gatsby\b/i }, { html: /\b(?:___gatsby|window\.___loader)\b/ }],
  ['Astro', 'Frameworks', { generator: /^Astro\b/i }, { html: /<astro-island\b/ }],
  ['SvelteKit', 'Frameworks', { resource: /\/_app\/immutable\// }, { html: /\bdata-sveltekit-(?:preload-data|preload-code)\b/ }],
  ['Webflow', 'Frameworks', { generator: /^Webflow\b/i }, { html: /<html[^>]*\bdata-wf-(?:site|page)=/i }, { resource: /^assets\.website-files\.com\// }],
  ['WordPress', 'Frameworks', { generator: /^WordPress\b/i }, { resource: /\/wp-(?:content|includes)\// }, { header: ['link', /api\.w\.org/i] }],
  ['Wix', 'Frameworks', { generator: /^Wix\.com\b/i }, { html: /\bwix-thunderbolt\b/ }, { resource: /^static\.parastorage\.com\/services\/wix-thunderbolt/ }],
  ['Squarespace', 'Frameworks', { generator: /^Squarespace\b/i }, { resource: /^static\d*\.squarespace\.com\/(?:static|universal)\// }, { html: /\bStatic\.SQUARESPACE_CONTEXT\b/ }],
  ['Drupal', 'Frameworks', { generator: /^Drupal\b/i }, { html: /data-drupal-selector=/ }, { header: ['x-generator', /^Drupal\b/i] }],
  ['Greenhouse', 'ATS', { resource: /^(?:boards(?:-api)?|job-boards)\.(?:eu\.)?greenhouse\.io\/|^job-boards\.greenhouse\.com\// }],
  ['Lever', 'ATS', { resource: /^jobs\.(?:eu\.)?lever\.co\/|^api\.lever\.co\/v0\/postings\// }],
  ['Ashby', 'ATS', { resource: /^jobs\.ashbyhq\.com\/|^api\.ashbyhq\.com\/posting-api\// }],
  ['Workday', 'ATS', { resource: /(?:^|\.)myworkdayjobs\.com\// }],
  ['SmartRecruiters', 'ATS', { resource: /^(?:jobs|careers)\.smartrecruiters\.com\// }],
  ['Workable', 'ATS', { resource: /^apply\.workable\.com\/|(?:^|\.)workable\.com\/j\// }],
  ['Breezy HR', 'ATS', { resource: /(?:^|\.)breezy\.hr\// }],
];

function resourcesOn($: CheerioAPI, pageUrl: string): string[] {
  const base = $('base[href]').first().attr('href');
  let effectiveUrl = pageUrl;
  try {
    if (base) effectiveUrl = new URL(base, pageUrl).href;
  } catch {
    // An invalid base leaves links relative to the page URL.
  }
  return $('script[src], link[href], iframe[src], img[src], a[href]').toArray().flatMap((element) => {
    const value = $(element).attr('src') ?? $(element).attr('href');
    if (!value) return [];
    try {
      const url = new URL(value, effectiveUrl);
      return ['https:', 'http:'].includes(url.protocol) ? [url.hostname + url.pathname + url.search] : [];
    } catch {
      return [];
    }
  });
}

export function detectTechStack(page: Page, $ = load(page.html)): Technology[] {
  const generators = $('meta[name="generator" i]').toArray().map((element) => $(element).attr('content') ?? '');
  const resources = resourcesOn($, page.url);

  return SIGNATURES.flatMap(([name, category, ...rules]) => {
    const found = rules.some(({ html, generator, resource, header }) => {
      if (html?.test(page.html)) return true;
      if (generator && generators.some((value) => generator.test(value))) return true;
      if (resource && resources.some((value) => resource.test(value))) return true;
      if (header) {
        const value = page.headers.get(header[0]);
        return value !== null && (header[1]?.test(value) ?? true);
      }
      return false;
    });
    return found ? [{ name, category }] : [];
  });
}
