// The catalogue of the components, docs/components.json and docs/components.md.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

const read = path => readFileSync(path, 'utf8');
const elements = JSON.parse(read('docs/components.json')).modules.flatMap(
  module => module.declarations,
);
const element = tag => elements.find(e => e.tagName === tag);
const attribute = (tag, name) =>
  element(tag).attributes.find(a => a.name === name);

const check = cwd =>
  spawnSync(process.execPath, ['scripts/components.mjs', '--check'], {
    cwd,
    encoding: 'utf8',
  });

/** Attributes which any HTML element takes, and those no component reads */
const OTHER = new Set([
  'class',
  'id',
  'style',
  'bind-resources',
  'data-holder',
  'alt',
  'name-image',
]);

/** Names of the attributes written on `<tag>` in a file */
function usedAttributes(tag, path) {
  const start = new RegExp(
    `<${tag}(?=[\\s>/])((?:[^>"']|"[^"]*"|'[^']*')*)>`,
    'g',
  );
  return [...read(path).matchAll(start)].flatMap(([, attributes]) =>
    attributes
      .replace(/=\s*("[^"]*"|'[^']*'|[^\s"']+)/g, ' ')
      .split(/[\s/]+/)
      .filter(Boolean),
  );
}

describe('the catalogue of the components', () => {
  it('is up to date', () => {
    const { status, stderr } = check('.');
    assert.equal(status, 0, stderr);
  });

  it('fails the check when a component changes or a file is edited', () => {
    const copy = mkdtempSync(join(tmpdir(), 'components-'));
    try {
      for (const path of ['src', 'docs', 'examples', 'scripts', 'biome.jsonc'])
        cpSync(path, join(copy, path), { recursive: true });
      symlinkSync(resolve('node_modules'), join(copy, 'node_modules'));
      const fresh = check(copy);
      assert.equal(fresh.status, 0, fresh.stderr);

      const mixin = join(copy, 'src/mixins/nextMixin.ts');
      const original = read(mixin);
      writeFileSync(mixin, original.replace("default: ''", "default: 'home'"));
      const stale = check(copy);
      assert.equal(stale.status, 1);
      assert.match(stale.stderr, /components\.json is out of date/);
      assert.match(stale.stderr, /components\.md is out of date/);

      writeFileSync(mixin, original);
      writeFileSync(join(copy, 'docs/components.md'), 'edited by hand');
      assert.equal(check(copy).status, 1);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it('lists every element registered in src/components', () => {
    const registered = readdirSync('src/components').map(
      file =>
        read(`src/components/${file}`).match(
          /export const \w+ = \{\s*name: '([\w-]+)'/,
        )[1],
    );
    assert.deepEqual(elements.map(e => e.tagName).sort(), registered.sort());
    const readable = read('docs/components.md');
    for (const tag of registered) assert.ok(readable.includes(`\n## ${tag}\n`));
  });

  it('has the attributes of mixins with their type and default', () => {
    assert.deepEqual(attribute('solid-display', 'paginate-by'), {
      name: 'paginate-by',
      fieldName: 'paginateBy',
      type: { text: 'number' },
      default: '0',
      inheritedFrom: {
        name: 'PaginateMixin',
        module: 'src/mixins/paginateMixin.ts',
      },
    });
    assert.equal(attribute('solid-display', 'filtered-on').default, "'client'");
    assert.equal(
      attribute('solid-form', 'default-widget').default,
      "'solid-form-label-text'",
    );
  });

  it('has the attributes which are read but not declared', () => {
    for (const name of [
      'label-*',
      'widget-*',
      'multiple-*-fields',
      'multiple-*-add-label',
      'server-search-fields',
      'server-search-value',
      'server-search-method',
    ])
      assert.ok(attribute('solid-display', name), name);
    assert.ok(attribute('solid-form', 'reset'));
    for (const name of ['widget-*', 'range-*', 'next-*', 'submit-button-*'])
      assert.ok(attribute('solid-table', name), name);
  });

  for (const tag of ['solid-display', 'solid-form']) {
    it(`has the attributes of ${tag} used in README and the examples`, () => {
      const known = element(tag).attributes.map(
        ({ name }) => new RegExp(`^${name.replaceAll('*', '.+')}$`, 'i'),
      );
      const files = [
        'README.md',
        ...readdirSync('examples', { recursive: true })
          .filter(file => file.endsWith('.html'))
          .map(file => `examples/${file}`),
      ];
      const unknown = files.flatMap(file =>
        usedAttributes(tag, file)
          .filter(name => !OTHER.has(name) && !known.some(k => k.test(name)))
          .map(name => `${name} (${file})`),
      );
      assert.deepEqual(unknown, []);
    });
  }
});
