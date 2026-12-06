import assert from 'node:assert/strict';
import test from 'node:test';
import { ownPoster } from './ownPoster';

const stored = {
  url: '/storage/programmes/telediario_2-780.webp?v=1', width: 780, height: 1169, source: 'tmdb',
  variants: [{ url: '/storage/programmes/telediario_2-342.webp?v=1', width: 342, height: 513 }, { url: '/storage/programmes/telediario_2-780.webp?v=1', width: 780, height: 1169 }],
};

test('C2 ownPoster: picks the smallest stored variant at least 300 px wide, with its dimensions', () => {
  assert.deepEqual(ownPoster(stored), { url: '/storage/programmes/telediario_2-342.webp?v=1', width: 342, height: 513 });
});

test('C2 ownPoster: with no usable variant falls back to the large image', () => {
  assert.deepEqual(ownPoster({ ...stored, variants: [] }), { url: stored.url, width: 780, height: 1169 });
});

test('C2 ownPoster: a channel logo, a third-party URL or a missing image yields no poster', () => {
  assert.equal(ownPoster({ ...stored, source: 'channel_logo' }), undefined);
  assert.equal(ownPoster({ url: 'https://iptv-epg.org/x.jpg', width: 300, height: 450, source: 'epg' }), undefined);
  assert.equal(ownPoster(undefined), undefined);
});
