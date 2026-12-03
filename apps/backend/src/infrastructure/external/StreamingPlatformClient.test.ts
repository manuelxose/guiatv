import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StreamingPlatformClient } from './StreamingPlatformClient';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const routes: Record<string, unknown> = {
  '/integration/guiatv/identity-map': {
    data: [{ slug: 'canal-33', guiatvSlug: 'el-33' }, { slug: 'unlinked', guiatvSlug: null }],
    pagination: { total: 2 },
  },
  '/integration/guiatv/channels': { data: [{ slug: 'canal-33', playbackStatus: 'available' }], total: 1 },
  '/channels/canal-33/playback': {
    data: { playback: { status: 'available', engine: 'hls', externalUrl: null, options: [
      { type: 'hls', engine: 'hls', url: 'https://directes-tv-es.example/c33/master.m3u8', label: 'HLS', geoRestricted: true, externalUrl: null },
    ] } },
    attribution: 'Señal de 3Cat',
  },
};

function fakeFetch(calls: string[], fail = false): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname.replace('/api/v1', '')} ${(init?.headers as Record<string, string>)?.authorization ?? ''}`);
    if (fail) throw new Error('ECONNREFUSED');
    const body = routes[url.pathname.replace('/api/v1', '')];
    return body ? json(body) : json({ error: 'not found' }, 404);
  }) as typeof fetch;
}

const config = { baseUrl: 'http://127.0.0.1:4010/api/v1', apiKey: 'k' };

test('maps a GuíaTV slug to its playback descriptor, sending the service key', async () => {
  const calls: string[] = [];
  const client = new StreamingPlatformClient(config, null, fakeFetch(calls));
  assert.deepEqual(await client.liveChannels(), [{ guiatvSlug: 'el-33', slug: 'canal-33', playbackStatus: 'available' }]);
  const playback = await client.livePlayback('el-33');
  assert.equal(playback?.status, 'available');
  assert.equal(playback?.options[0]?.url, 'https://directes-tv-es.example/c33/master.m3u8');
  assert.equal(playback?.attribution, 'Señal de 3Cat');
  assert.ok(calls.every((call) => call.endsWith('Bearer k')));
});

test('an unlinked channel or a disabled client yields null, never a throw', async () => {
  const client = new StreamingPlatformClient(config, null, fakeFetch([]));
  assert.equal(await client.livePlayback('la-1'), null);
  assert.equal(await new StreamingPlatformClient({}, null, fakeFetch([])).liveChannels(), null);
});

test('opens the circuit after repeated failures and stops calling the platform', async () => {
  const calls: string[] = [];
  let now = 0;
  const client = new StreamingPlatformClient(config, null, fakeFetch(calls, true), () => now);
  for (let i = 0; i < 5; i += 1) assert.equal(await client.liveChannels(), null);
  const before = calls.length;
  assert.equal(await client.liveChannels(), null);
  assert.equal(calls.length, before, 'open circuit: no request');
  now += 31_000;
  await client.liveChannels();
  assert.ok(calls.length > before, 'half-open after the cool-down: tries again');
});
