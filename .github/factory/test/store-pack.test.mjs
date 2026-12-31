import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isValidVersion, pack, reachable } from '../../store/pack.mjs';

test('only 0.x versions are accepted', () => {
  for (const v of ['0.1.0', '0.12.3', '0.2.0-beta.1'])
    assert.ok(isValidVersion(v), v);
  for (const v of [
    '1.0.0',
    '3.0.0',
    '0.1',
    'v0.1.0',
    '0.01.0',
    '0.1.0; ls',
    '',
    undefined,
  ])
    assert.ok(!isValidVersion(v), String(v));
});

test('follows static, dynamic and side-effect imports', () => {
  const files = {
    'store.js': 'import { a } from "./a.js"; import "lit";',
    'a.js': "import './b.js'; const c = () => import('./sub/c.js');",
    'b.js': 'export * from "./a.js";',
    'sub/c.js': 'import "../d.js";',
    'd.js': '',
    'index.js': 'import "./store.js";',
  };
  assert.deepEqual(
    reachable('store.js', f => files[f]),
    ['a.js', 'b.js', 'd.js', 'store.js', 'sub/c.js'],
  );
});

test('the package holds the store only, under its own name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'store-'));
  const dist = join(dir, 'dist');
  const out = join(dir, 'out');
  mkdirSync(dist);
  writeFileSync(join(dist, 'store.js'), 'export * from "./chunk.js";');
  writeFileSync(join(dist, 'chunk.js'), '');
  writeFileSync(join(dist, 'index.js'), '');
  assert.deepEqual(pack('0.1.0', dist, out), ['chunk.js', 'store.js']);
  const { name, version, repository } = JSON.parse(
    readFileSync(join(out, 'package.json'), 'utf8'),
  );
  assert.equal(name, '@startinblox/store');
  assert.equal(version, '0.1.0');
  assert.match(repository.url, /github\.com\/startin-blox\/sib-core\.git$/);
  assert.ok(!existsSync(join(out, 'dist/index.js')));
  assert.throws(() => pack('0.1.1', dist, out), /not empty/);
});
