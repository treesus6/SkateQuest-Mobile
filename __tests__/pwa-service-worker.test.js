const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { URL } = require('node:url');

const source = fs.readFileSync(path.join(__dirname, '../public/service-worker.js'), 'utf8');

function harness(scope = 'https://example.test/') {
  const handlers = {};
  const cache = {
    addAll: jest.fn(async () => {}),
    match: jest.fn(async () => undefined),
    put: jest.fn(async () => {}),
  };
  const caches = {
    open: jest.fn(async () => cache),
    keys: jest.fn(async () => ['other-app', 'skatequest-shell-v7']),
    delete: jest.fn(async () => true),
  };
  const fetch = jest.fn(async () => { throw new Error('offline'); });
  const self = {
    registration: { scope },
    clients: { claim: jest.fn(async () => {}) },
    addEventListener: (name, handler) => { handlers[name] = handler; },
  };
  class Response {
    constructor(body, options) { this.body = body; this.status = options.status; }
    static error() { return { type: 'error' }; }
  }
  vm.runInNewContext(source, { self, caches, fetch, URL, Response });
  function request(relative, mode = 'navigate', destination = '', authorized = false) {
    const respondWith = jest.fn();
    handlers.fetch({
      request: { method: 'GET', url: new URL(relative, scope).href, mode, destination,
        headers: { has: () => authorized } },
      respondWith,
    });
    return respondWith;
  }
  return { handlers, cache, caches, fetch, request };
}

describe('PWA service worker', () => {
  it('leaves auth callback, query-bearing and authorized requests uncached', () => {
    const { request } = harness('https://example.test/SkateQuest-Mobile/');
    expect(request('auth/callback')).not.toHaveBeenCalled();
    expect(request('reset-password?code=secret')).not.toHaveBeenCalled();
    expect(request('spots?token=secret')).not.toHaveBeenCalled();
    expect(request('spots', 'navigate', '', true)).not.toHaveBeenCalled();
  });

  it('does not return HTML for a missing offline script', async () => {
    const { request } = harness();
    const response = await request('missing.js', 'cors', 'script').mock.calls[0][0];
    expect(response.type).toBe('error');
  });

  it('returns an explicit offline page for an uncached navigation', async () => {
    const { request } = harness();
    const response = await request('spots').mock.calls[0][0];
    expect(response.status).toBe(503);
    expect(response.body).toContain('You are offline');
  });

  it('preserves caches belonging to other apps', async () => {
    const { handlers, caches } = harness();
    const waitUntil = jest.fn();
    handlers.activate({ waitUntil });
    await waitUntil.mock.calls[0][0];
    expect(caches.delete).toHaveBeenCalledWith('skatequest-shell-v7');
    expect(caches.delete).not.toHaveBeenCalledWith('other-app');
  });

  it('returns the cached asset when the network fails', async () => {
    const { request, cache } = harness();
    const asset = { type: 'basic' };
    cache.match.mockResolvedValue(asset);
    expect(await request('bundle.js', 'cors', 'script').mock.calls[0][0]).toBe(asset);
  });
});
