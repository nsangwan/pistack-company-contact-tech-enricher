import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHtml, normalizeDomain } from '../src/http.js';

afterEach(() => vi.unstubAllGlobals());

describe('HTTP pipeline', () => {
  it('normalizes bare domains and HTTP(S) URLs', () => {
    expect(normalizeDomain('  EXAMPLE.COM ')?.href).toBe('https://example.com/');
    expect(normalizeDomain('http://www.example.com/en/pricing?a=1')?.href).toBe('http://www.example.com/');
    expect(normalizeDomain('bücher.de')?.href).toBe('https://xn--bcher-kva.de/');
  });

  it.each(['localhost', '127.0.0.1', 'http://[::1]/', 'https://user:password@example.com',
    'https://example.com:8080', '//example.com', 'ftp://example.com', 'https://example .com'])('rejects %s', (url) => {
    expect(normalizeDomain(url)).toBeNull();
  });

  it('follows redirects and retries a rate-limited page', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/home' } }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '0' } }))
      .mockResolvedValueOnce(new Response('<h1>Home</h1>', { headers: { 'content-type': 'text/html', 'x-vercel-id': 'test' } }));
    vi.stubGlobal('fetch', fetch);
    const page = await fetchHtml(new URL('https://example.com/'), 1500);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(page.url).toBe('https://example.com/home');
    expect(page.html).toBe('<h1>Home</h1>');
    expect(page.headers.get('x-vercel-id')).toBe('test');
  });

  it('refuses external redirects on internal pages before making a second request', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, {
      status: 302, headers: { location: 'https://outside.com/' },
    }));
    vi.stubGlobal('fetch', fetch);
    await expect(fetchHtml(new URL('https://example.com/contact'), 1000, undefined, 'example.com'))
      .rejects.toThrow('external');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('caps streamed bytes even when Content-Length is absent', async () => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream({ pull: (controller) => controller.enqueue(chunk), cancel });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { headers: { 'content-type': 'text/html' } })));
    await expect(fetchHtml(new URL('https://example.com/'), 1000)).rejects.toThrow('2 MiB');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('honors Retry-After without retrying beyond the timeout', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 503, headers: { 'retry-after': '60' } }));
    vi.stubGlobal('fetch', fetch);
    await expect(fetchHtml(new URL('https://example.com/'), 500)).rejects.toThrow('HTTP 503');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('passes cancellation and the deadline down to fetch', async () => {
    const stop = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async (_url: URL, { signal }: RequestInit) => {
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }));
    const request = fetchHtml(new URL('https://example.com/'), 1000, stop.signal);
    stop.abort(new Error('run stopped'));
    await expect(request).rejects.toThrow('run stopped');
    await expect(fetchHtml(new URL('https://example.com/'), 25)).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});
