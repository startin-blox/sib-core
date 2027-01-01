// Fails when a file reachable from the store reads the browser directly instead
// of going through the platform. Usage: check-platform.mjs [entry]
import { relative, resolve } from 'node:path';
import ts from 'typescript';

const FORBIDDEN = new Set([
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'navigator',
]);
const PLATFORM = resolve('src/libs/store/platform/index.ts');

// The program holds the entry and all it imports, statically or dynamically
const program = ts.createProgram([resolve(process.argv[2] ?? 'src/store.ts')], {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  verbatimModuleSyntax: true,
  allowJs: true,
  noEmit: true,
  types: [],
});
const checker = program.getTypeChecker();

// A local variable named `document` is not the one of the browser
const isGlobal = symbol =>
  !symbol?.declarations ||
  symbol.declarations.every(d =>
    program.isSourceFileDefaultLibrary(d.getSourceFile()),
  );

/** `globalThis` or `self`, possibly cast: `(globalThis as any)` */
const isGlobalObject = node =>
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isNonNullExpression(node)
    ? isGlobalObject(node.expression)
    : ts.isIdentifier(node) && ['globalThis', 'self'].includes(node.text);

/** Name of the browser global read by this node, if it reads one */
function browserGlobal(node) {
  const { parent } = node;
  // globalThis['window']
  if (ts.isElementAccessExpression(node))
    return isGlobalObject(node.expression) &&
      ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : undefined;
  // const { document } = globalThis
  if (ts.isBindingElement(node)) {
    const { initializer } = node.parent.parent;
    return initializer && isGlobalObject(initializer)
      ? (node.propertyName ?? node.name).getText()
      : undefined;
  }
  if (!ts.isIdentifier(node)) return;
  // `something.document` is a property, `globalThis.document` is the global
  if (ts.isPropertyAccessExpression(parent) && parent.name === node)
    return isGlobalObject(parent.expression) ? node.text : undefined;
  const symbol =
    ts.isShorthandPropertyAssignment(parent) && parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(parent)
      : checker.getSymbolAtLocation(node);
  // Names of properties, methods, etc. resolve to a declaration of their own
  return isGlobal(symbol) ? node.text : undefined;
}

const errors = [];
for (const file of program.getSourceFiles()) {
  if (
    file.isDeclarationFile ||
    program.isSourceFileFromExternalLibrary(file) ||
    resolve(file.fileName) === PLATFORM
  )
    continue;
  const visit = node => {
    // Types are erased: `typeof window` in a type reads nothing
    if (ts.isTypeNode(node)) return;
    const name = browserGlobal(node);
    if (FORBIDDEN.has(name)) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      errors.push(
        `${relative('.', file.fileName)}:${line + 1} uses \`${name}\``,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  console.error(
    'Files reachable from src/store.ts must use src/libs/store/platform/index.ts',
  );
  process.exit(1);
}
