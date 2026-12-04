import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { candidatesKey, hostLimiter, imageCandidates, isPublicHost, needsImage, renderVariants, safeKey, storedLogo } from './programme-images';

const epg = (url: string) => ({ kind: 'poster', source: 'epg_program_image', url });
const logo = { kind: 'channelLogo', source: 'channel_icon', url: '/storage/channel_icons/la1.webp' };

test('candidates put the TMDB poster first, then the TMDB backdrop, then EPG images, without channel logos or duplicates', () => {
  const assets = { primary: epg('https://iptv-epg.org/a.jpg'), poster: epg('https://iptv-epg.org/a.jpg'), channelLogo: logo, candidates: [logo, epg('https://img.rtve.es/b.jpg')] };

  const urls = imageCandidates(assets, { posterPath: '/p.jpg', backdropPath: '/b.jpg' }).map((c) => `${c.source}:${c.url}`);

  assert.deepEqual(urls, [
    'tmdb:https://image.tmdb.org/t/p/w780/p.jpg',
    'tmdb:https://image.tmdb.org/t/p/w780/b.jpg',
    'epg:https://iptv-epg.org/a.jpg',
    'epg:https://img.rtve.es/b.jpg',
  ]);
});

test('a TMDB poster already in the assets is fetched at w780 and ranks before EPG images', () => {
  const assets = { candidates: [epg('https://iptv-epg.org/a.jpg'), { kind: 'poster', source: 'tmdb_poster', url: 'https://image.tmdb.org/t/p/w500/x.jpg' }] };

  assert.deepEqual(imageCandidates(assets, undefined).map((c) => c.url), ['https://image.tmdb.org/t/p/w780/x.jpg', 'https://iptv-epg.org/a.jpg']);
});

test('a brand with only a channel logo has no candidates', () => {
  assert.deepEqual(imageCandidates({ primary: logo, channelLogo: logo, fallbackChain: [logo] }, undefined), []);
});

test('a brand is redone only when its candidate list changes', () => {
  const key = candidatesKey(imageCandidates({ primary: epg('https://iptv-epg.org/a.jpg') }, undefined), undefined);
  const withTmdb = candidatesKey(imageCandidates({ primary: epg('https://iptv-epg.org/a.jpg') }, { posterPath: '/p.jpg' }), undefined);

  assert.equal(needsImage(undefined, key), true);
  assert.equal(needsImage({ candidatesKey: key }, key), false);
  assert.equal(needsImage({ candidatesKey: key }, withTmdb), true);
});

test('image URLs that point at the server itself or a private network are never fetched', () => {
  for (const url of ['http://localhost:4000/v2/health', 'http://127.0.0.1/x.jpg', 'http://10.0.0.5/x.jpg', 'http://192.168.1.1/x.jpg', 'http://172.20.0.1/x.jpg', 'http://169.254.169.254/latest', 'http://[::1]/x.jpg']) {
    assert.equal(isPublicHost(url), false, url);
  }
  assert.equal(isPublicHost('https://iptv-epg.org/a.jpg'), true);
  assert.equal(isPublicHost('https://172.217.0.1/a.jpg'), true);
});

test('the logo fallback takes the brand logo first, then a channel logo, and only logos we store', () => {
  assert.equal(storedLogo('/storage/channel_icons/own.webp', '/storage/channel_icons/la1.webp'), '/storage/channel_icons/own.webp');
  assert.equal(storedLogo(undefined, 'https://cdn.example/logo.png', null, '/storage/channel_icons/la1.webp'), '/storage/channel_icons/la1.webp');
  assert.equal(storedLogo(undefined, 'https://cdn.example/logo.png'), undefined);
});

test('file names keep only safe characters', () => {
  assert.equal(safeKey('El_Hormiguero 3.0/../x'), 'el_hormiguero_3_0_x');
});

test('an image is rendered as WebP at 342 and 780 px wide, keeping its aspect ratio', async () => {
  const png = await sharp({ create: { width: 1000, height: 1500, channels: 3, background: '#336' } }).png().toBuffer();

  const variants = await renderVariants(png);

  assert.deepEqual(variants?.map((v) => [v.width, v.height]), [[342, 513], [780, 1170]]);
  assert.equal((await sharp(variants![0].webp).metadata()).format, 'webp');
});

test('an image narrower than 300 px or bytes that are not an image are refused', async () => {
  const small = await sharp({ create: { width: 200, height: 300, channels: 3, background: '#000' } }).png().toBuffer();

  assert.equal(await renderVariants(small), null);
  assert.equal(await renderVariants(Buffer.from('<html>not found</html>')), null);
});

test('an image between 342 and 780 px wide is not upscaled for the large variant', async () => {
  const png = await sharp({ create: { width: 500, height: 281, channels: 3, background: '#000' } }).png().toBuffer();

  assert.deepEqual((await renderVariants(png))?.map((v) => v.width), [342, 500]);
});

test('the host limiter runs at most N downloads at once per host and does not hold back other hosts', async () => {
  const limit = hostLimiter(2);
  let running = 0;
  let peak = 0;
  const slow = () => limit('https://a.example/x', async () => {
    peak = Math.max(peak, ++running);
    await new Promise((r) => setTimeout(r, 10));
    running -= 1;
  });

  const other = limit('https://b.example/y', async () => 'b');
  await Promise.all([slow(), slow(), slow(), slow(), slow()]);

  assert.equal(peak, 2);
  assert.equal(await other, 'b');
});
