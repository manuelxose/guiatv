import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { readSeed } from './programme-editorial';

test('the curated seed ships inside the build, since a release carries dist and no src', () => {
  assert.ok(fs.existsSync(path.resolve(__dirname, '../shared/data/programme-editorial.json')));
  assert.ok(readSeed().some((entry) => entry.source && entry.presenters?.length));
});
