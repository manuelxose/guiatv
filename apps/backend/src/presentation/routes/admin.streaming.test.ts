import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createAdminRoutes } from './admin.routes';
import { errorHandler } from '../middlewares/errorHandler';

test('streaming overview is admin-only, never cached, and 503 when the platform is down', async () => {
  const previous = process.env.ANALYTICS_ADMIN_KEY;
  process.env.ANALYTICS_ADMIN_KEY = 'test-admin-key';
  let overview: unknown = { catalogue: { published: 3 } };
  const app = express();
  app.use('/v2/admin', createAdminRoutes(
    new Proxy({}, { get: () => () => undefined }) as never,
    { getSession: async () => { throw new Error('no session'); } } as never,
    { adminOverview: async () => overview },
  ));
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v2/admin/streaming/overview`;
  const admin = { headers: { 'x-admin-key': 'test-admin-key' } };
  try {
    assert.ok([401, 403].includes((await fetch(url)).status), 'no credentials: refused');
    const ok = await fetch(url, admin);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.deepEqual(((await ok.json()) as { data: unknown }).data, { catalogue: { published: 3 } });
    overview = null;
    assert.equal((await fetch(url, admin)).status, 503);
  } finally {
    if (previous === undefined) delete process.env.ANALYTICS_ADMIN_KEY; else process.env.ANALYTICS_ADMIN_KEY = previous;
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});
