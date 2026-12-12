import { describe, expect, it, vi } from 'vitest';

const { resolveMx, resolveTxt, cancel } = vi.hoisted(() => ({
  resolveMx: vi.fn(), resolveTxt: vi.fn(), cancel: vi.fn(),
}));
vi.mock('node:dns/promises', () => ({
  Resolver: class {
    resolveMx = resolveMx;
    resolveTxt = resolveTxt;
    cancel = cancel;
  },
}));

import { checkDomainDns, checkEmailMx, classifyMx, hasTxtPolicy } from '../src/dns.js';

describe('DNS classification and lookups', () => {
  it.each([
    ['ASPMX.L.GOOGLE.COM.', 'Google Workspace'], ['smtp.google.com', 'Google Workspace'],
    ['acme.mail.protection.outlook.com', 'Microsoft 365'], ['route1.mx.cloudflare.net', 'Cloudflare'],
    ['mail.protonmail.ch', 'Proton'], ['mx.zoho.eu', 'Zoho'], ['in1-smtp.messagingengine.com', 'Fastmail'],
    ['fakegoogle.com', 'Other'], ['google.com.bad.net', 'Other'], ['.', null], ['', null],
  ])('classifies %s as %s', (exchange, expected) => {
    expect(classifyMx([{ priority: 1, exchange }])).toBe(expected);
  });

  it('selects the lowest-numbered MX preference', () => {
    expect(classifyMx([{ priority: 20, exchange: 'smtp.google.com' }, { priority: 5, exchange: 'mail.acme.com' }])).toBe('Other');
  });

  it('recognizes chunked SPF and DMARC records without substring matches', () => {
    expect(hasTxtPolicy([['v=sp', 'f1 -all']], 'spf')).toBe(true);
    expect(hasTxtPolicy([['v=DMARC', '1; p=none']], 'dmarc')).toBe(true);
    expect(hasTxtPolicy([['other=v=spf1'], ['v=spf11']], 'spf')).toBe(false);
    expect(hasTxtPolicy([['v=DMARC11']], 'dmarc')).toBe(false);
  });

  it('distinguishes absent records, null MX and DNS failure', async () => {
    resolveMx.mockResolvedValue([{ exchange: '.', priority: 0 }]);
    resolveTxt
      .mockRejectedValueOnce(Object.assign(new Error('no TXT'), { code: 'ENODATA' }))
      .mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }));
    expect(await checkDomainDns('acme.com', 100)).toEqual({
      hasMx: false, mxProvider: null, hasSpf: false, hasDmarc: null,
    });
    expect(await checkEmailMx('acme.com', 100)).toBe(false);
    expect(resolveTxt).toHaveBeenCalledWith('_dmarc.acme.com');
  });

  it('cancels outstanding queries at the hard deadline', async () => {
    vi.useFakeTimers();
    try {
      resolveMx.mockImplementationOnce(() => new Promise((_, reject) => {
        cancel.mockImplementationOnce(() => reject(Object.assign(new Error('cancelled'), { code: 'ECANCELLED' })));
      }));
      const pending = checkEmailMx('acme.com', 50);
      await vi.advanceTimersByTimeAsync(50);
      expect(cancel).toHaveBeenCalledOnce();
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
