// Writes the catalogue of the components, docs/components.json (Custom Elements
// Manifest) and docs/components.md, read from the sources of src/components and
// of their mixins. Usage: components.mjs [--check]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const COMPONENTS = 'src/components';
const HOOKS = ['created', 'attached', 'detached'];
const NOT_MEMBERS = ['name', 'use', 'attributes', 'initialState'];
const WIDGET = /^solid-(form|display|set|group|multiple|action)(-[a-z]+)*$/;

const sources = new Map();
function source(path) {
  if (!sources.has(path))
    sources.set(
      path,
      ts.createSourceFile(
        path,
        readFileSync(join(root, path), 'utf8'),
        ts.ScriptTarget.Latest,
        true,
      ),
    );
  return sources.get(path);
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, child => walk(child, visit));
}

/** Where the top level name `name` of the file `path` is declared */
function lookup(path, name) {
  for (const statement of source(path).statements) {
    if (ts.isVariableStatement(statement)) {
      for (const node of statement.declarationList.declarations)
        if (node.name.getText() === name) return { path, node, statement };
    } else if (
      (ts.isEnumDeclaration(statement) ||
        ts.isFunctionDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return { path, node: statement, statement };
    } else if (ts.isImportDeclaration(statement)) {
      const { namedBindings } = statement.importClause ?? {};
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.startsWith('.') || !namedBindings?.elements) continue;
      const imported = namedBindings.elements.find(e => e.name.text === name);
      if (imported)
        return lookup(
          join(dirname(path), specifier),
          (imported.propertyName ?? imported.name).text,
        );
    }
  }
}

/** The properties of an object literal, by name */
const properties = object =>
  new Map(object.properties.map(p => [p.name.getText(), p]));

/** A component or a mixin, from its declaration */
function definition({ path, node }) {
  const members = properties(node.initializer);
  return {
    path,
    symbol: node.name.getText(),
    members,
    use: members.get('use')?.initializer.elements.map(e => e.text) ?? [],
  };
}

/** The component and its mixins, in the order of precedence of the Compositor */
function chainOf(component) {
  const chain = [component];
  const add = ({ path, use }) => {
    for (const name of use) {
      const found = lookup(path, name);
      if (!found) throw new Error(`${path}: mixin ${name} not found`);
      const mixin = definition(found);
      if (chain.some(m => m.path === mixin.path && m.symbol === mixin.symbol))
        continue;
      chain.push(mixin);
      add(mixin);
    }
  };
  add(component);
  return chain;
}

const kebab = name =>
  name.replace(/([a-z0-9])([A-Z0-9])/g, '$1-$2').toLowerCase();

/** Source of a default value; members of an enum are replaced by their value */
function defaultText(path, node) {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    const member = lookup(path, node.expression.text)?.node.members?.find(
      m => m.name.getText() === node.name.text,
    );
    if (member?.initializer) return member.initializer.getText();
  }
  return node.getText();
}

const reference = ({ symbol, path }) => ({ name: symbol, module: path });

function declaredAttributes(chain) {
  const attributes = new Map();
  for (const mixin of chain) {
    const declared = mixin.members.get('attributes')?.initializer;
    if (!declared) continue;
    for (const [key, property] of properties(declared)) {
      const name = kebab(key);
      if (attributes.has(name)) continue;
      const options = properties(property.initializer);
      const type = options.get('type')?.initializer.getText() ?? 'String';
      const value = options.get('default')?.initializer;
      attributes.set(name, {
        name,
        fieldName: key,
        type: { text: type.toLowerCase() },
        default: value ? defaultText(mixin.path, value) : 'undefined',
        ...(options.get('required')?.initializer.getText() === 'true' && {
          required: true,
        }),
        ...(mixin !== chain[0] && { inheritedFrom: reference(mixin) }),
        node: property,
        mixin,
      });
    }
  }
  return attributes;
}

/** The nodes which run for a component: what is overridden is left out */
function runningNodes(chain, attributes) {
  const rendersWidgets = chain[0].members
    .values()
    .some(member => member.getText().includes('createWidgetTemplate'));
  const taken = new Set();
  const nodes = [...attributes.values()].map(a => [a.mixin, a.node]);
  for (const mixin of chain) {
    // The rendering of the fields is only used by components which call it
    if (mixin.symbol === 'WidgetMixin' && !rendersWidgets) continue;
    for (const [name, node] of mixin.members) {
      if (NOT_MEMBERS.includes(name)) continue;
      if (!HOOKS.includes(name)) {
        if (taken.has(name)) continue;
        taken.add(name);
      }
      nodes.push([mixin, node]);
    }
  }
  // Overridden methods which are still called: `Mixin.method.call(this)`
  for (const [mixin, node] of nodes) {
    walk(node, child => {
      if (!ts.isCallExpression(child)) return;
      const call = child.expression
        .getText()
        .match(/^(\w+Mixin)\.(\w+)\.call$/);
      if (!call) return;
      const parent = chain.find(m => m.symbol === call[1]);
      const called = parent?.members.get(call[2]);
      if (called && !nodes.some(([, n]) => n === called))
        nodes.push([mixin.path === parent.path ? mixin : parent, called]);
    });
  }
  return nodes;
}

const isElement = node =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node)
    ? isElement(node.expression)
    : node.getText() === 'this.element';

/**
 * Names which an expression can take: `*` stands for the name of a field, and
 * the variables of a loop on a list written in the code are expanded
 */
function names(node, scope) {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node))
    return node.templateSpans.reduce(
      (heads, span) => {
        const values = names(span.expression, scope);
        return heads.flatMap(head =>
          (values.length > 0 ? values : ['*']).map(
            value => head + value + span.literal.text,
          ),
        );
      },
      [node.head.text],
    );
  if (!ts.isIdentifier(node)) return [];
  // The variable of an enclosing loop on a list
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (
      ts.isForOfStatement(parent) &&
      parent.initializer.declarations?.[0].name.getText() === node.text
    ) {
      const list = initialValue(parent.expression.getText(), scope);
      return list && ts.isArrayLiteralExpression(list)
        ? list.elements.map(e => e.text)
        : [];
    }
  }
  // A local constant built from a template
  const value = initialValue(node.text, scope);
  return value && ts.isTemplateExpression(value) ? names(value, scope) : [];
}

/** Initial value of the local variable `name` */
function initialValue(name, scope) {
  let value;
  walk(scope, node => {
    if (ts.isVariableDeclaration(node) && node.name.getText() === name)
      value ??= node.initializer;
  });
  return value;
}

/** Attributes of the element read by this node */
function readAttributes(node, scope, path) {
  if (ts.isCallExpression(node)) {
    const { expression, arguments: args } = node;
    // formatAttributesToSomething(this.element.attributes)
    if (
      ts.isIdentifier(expression) &&
      args[0]?.getText() === 'this.element.attributes'
    ) {
      const found = [];
      const called = lookup(path, expression.text);
      if (called)
        walk(called.node, child => {
          if (
            ts.isCallExpression(child) &&
            ts.isPropertyAccessExpression(child.expression) &&
            child.expression.name.text === 'get' &&
            child.expression.expression.getText() === 'attributes'
          )
            found.push(child.arguments[0].text);
        });
      return found;
    }
    if (!ts.isPropertyAccessExpression(expression) || !args[0]) return [];
    const method = expression.name.text;
    const target = expression.expression;
    if (
      (['getAttribute', 'hasAttribute'].includes(method) &&
        isElement(target)) ||
      (method === 'addToAttributes' && target.getText() === 'this')
    )
      return names(args[0], scope);
    // attr.name.startsWith('label-')
    if (method === 'startsWith' && target.getText().endsWith('.name'))
      return names(args[0], scope).map(name => `${name.replace(/\*$/, '')}*`);
    return [];
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
    node.left.getText() === 'attr.name'
  )
    return names(node.right, scope);
  if (
    (ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)) &&
    ts.isPropertyAccessExpression(node.expression) &&
    isElement(node.expression.expression)
  ) {
    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : node.argumentExpression.text;
    if (node.expression.name.text === 'attributes') return [name];
    if (node.expression.name.text === 'dataset') return [`data-${kebab(name)}`];
  }
  return [];
}

function describe(component) {
  const chain = chainOf(component);
  const tag = component.members.get('name').initializer.text;
  const attributes = declaredAttributes(chain);
  const read = new Map();
  const events = new Set();
  const widgets = new Set();
  const slots = new Set();

  for (const [mixin, node] of runningNodes(chain, attributes)) {
    walk(node, child => {
      for (const name of readAttributes(child, node, mixin.path))
        if (name !== '*' && !attributes.has(name) && !read.has(name))
          read.set(name, mixin);
      if (
        ts.isNewExpression(child) &&
        ['Event', 'CustomEvent'].includes(child.expression.getText()) &&
        ts.isStringLiteralLike(child.arguments[0])
      )
        events.add(child.arguments[0].text);
      if (ts.isStringLiteralLike(child) && WIDGET.test(child.text))
        widgets.add(child.text);
      if (ts.isTemplateLiteralToken(child) || ts.isStringLiteralLike(child))
        for (const match of child.text.matchAll(/<slot(?: name="([^"]*)")?/g))
          slots.add(match[1] ?? '');
    });
  }
  // The components of this folder are not widgets
  for (const name of ['solid-form', 'solid-form-search', 'solid-display'])
    widgets.delete(name);

  const statement = lookup(component.path, component.symbol).statement;
  const docs = ts.getJSDocCommentsAndTags(statement).find(ts.isJSDoc);
  const summary = ts.getTextOfJSDocComment(docs?.comment)?.replace(/\s+/g, ' ');
  const demo = docs?.tags?.find(t => t.tagName.text === 'demo')?.comment;
  if (!summary || !demo)
    throw new Error(`${component.path}: a JSDoc with a @demo is required`);
  if (
    !existsSync(join(root, demo)) ||
    !readFileSync(join(root, demo), 'utf8').includes(`<${tag}`)
  )
    throw new Error(`${component.path}: ${demo} does not use <${tag}>`);

  const byName = (a, b) => a.name.localeCompare(b.name, 'en');
  return {
    kind: 'class',
    customElement: true,
    name: component.symbol,
    tagName: tag,
    summary,
    mixins: chain.slice(1).map(reference),
    attributes: [
      ...[...attributes.values()].map(({ node, mixin, ...a }) => a),
      ...[...read].map(([name, mixin]) => ({
        name,
        type: { text: 'string' },
        description: name.includes('*')
          ? 'Family of attributes, `*` being a name such as a field. Not observed.'
          : 'Read from the element, not observed.',
        ...(mixin !== chain[0] && { inheritedFrom: reference(mixin) }),
      })),
    ].sort(byName),
    events: [...events].sort().map(name => ({
      name,
      type: { text: name === 'submit' ? 'Event' : 'CustomEvent' },
    })),
    slots: [...slots].sort().map(name => ({ name })),
    widgets: [...widgets].sort().map(name => ({ tagName: name })),
    demos: [{ url: demo }],
  };
}

function manifest() {
  const modules = [];
  for (const file of readdirSync(join(root, COMPONENTS)).sort()) {
    const path = `${COMPONENTS}/${file}`;
    const declarations = [];
    walk(source(path), node => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText() === 'Sib.register' &&
        ts.isIdentifier(node.arguments[0]) &&
        lookup(path, node.arguments[0].text)
      )
        declarations.push(
          describe(definition(lookup(path, node.arguments[0].text))),
        );
    });
    if (declarations.length === 0)
      throw new Error(`${path}: no registered component found`);
    modules.push({
      kind: 'javascript-module',
      path,
      declarations,
      exports: declarations.map(({ name, tagName }) => ({
        kind: 'custom-element-definition',
        name: tagName,
        declaration: { name, module: path },
      })),
    });
  }
  return { schemaVersion: '1.0.0', modules };
}

const code = text => `\`${text.replaceAll('|', '\\|')}\``;
const list = items => (items.length > 0 ? items.map(code).join(', ') : 'none');

function markdown({ modules }) {
  const elements = modules
    .flatMap(m => m.declarations.map(d => ({ ...d, module: m.path })))
    .sort((a, b) => a.tagName.localeCompare(b.tagName, 'en'));
  const sections = elements.map(element => {
    const rows = element.attributes.map(a =>
      [
        '',
        code(a.name) + (a.required ? ' (required)' : ''),
        a.type.text,
        a.default ? code(a.default) : '',
        a.inheritedFrom?.name ?? '',
        '',
      ]
        .join(' | ')
        .trim(),
    );
    const { url } = element.demos[0];
    return `## ${element.tagName}

${element.summary}

- Source: [${element.module}](../${element.module})
- Example: [${url}](../${url})
- Events: ${list(element.events.map(e => e.name))}
- Slots: ${list(element.slots.map(s => s.name))}
- Widgets: ${list(element.widgets.map(w => w.tagName))}

| Attribute | Type | Default | From |
| --- | --- | --- | --- |
${rows.join('\n')}
`;
  });
  return `<!-- Generated by scripts/components.mjs: do not edit. Run \`npm run components\`. -->

# Catalogue of the components

The elements registered by \`src/components/\`. The same data is in [components.json](./components.json), in the Custom Elements Manifest format. How components and widgets are built is explained in [component-api.md](./component-api.md).

- An attribute with \`*\` is a family, \`*\` being a name such as a field: \`label-*\` covers \`label-username\`.
- An attribute without a default is read from the element but not observed.
- The components render in the light DOM, so they have no slots.
- Widgets are the ones a component picks by itself; \`widget-*\` chooses another.

${elements.map(e => `- [${e.tagName}](#${e.tagName})`).join('\n')}

${sections.join('\n')}`;
}

/** Formats as `npm run lint` expects it */
function formatted(json) {
  const biome = join(root, 'node_modules/@biomejs/biome/bin/biome');
  const run = spawnSync(
    process.execPath,
    [biome, 'format', '--stdin-file-path=docs/components.json'],
    { cwd: root, input: JSON.stringify(json, null, 2), encoding: 'utf8' },
  );
  if (run.status !== 0) throw new Error(`biome failed: ${run.stderr}`);
  return run.stdout;
}

const data = manifest();
const files = {
  'docs/components.json': formatted(data),
  'docs/components.md': markdown(data),
};
const check = process.argv.includes('--check');
for (const [path, content] of Object.entries(files)) {
  const file = join(root, path);
  if (!check) writeFileSync(file, content);
  else if (!existsSync(file) || readFileSync(file, 'utf8') !== content) {
    console.error(
      `${relative('.', file)} is out of date: run \`npm run components\``,
    );
    process.exitCode = 1;
  }
}
