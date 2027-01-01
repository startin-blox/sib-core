/**
 * Helpers of the store: they run without a page. `helpers.ts` exports them too.
 */
import { JsonLdContextNormalized } from 'jsonld-context-parser';

/**
 * Checks whether a given resource contains one of the predefined predicates (`ldp:contains` or `dcat:dataset`).
 * This list can be exetnded if needed
 *
 * @param {object | string} resource - The resource in which to check for the predicates.
 *      It can be either an object (a JSON-LD resource) or a string (a resource identifier).
 * @returns {boolean} - Returns `true` if the resource contains at least one of the predicates, otherwise `false`.
 */
function doesResourceContainList(resource: object | string): boolean {
  const predicates = ['ldp:contains', 'dcat:dataset'];

  return predicates.some(predicate =>
    typeof resource === 'object'
      ? predicate in resource
      : typeof resource === 'string' && resource.includes(predicate),
  );
}

function isUrlOrRelativePath(value: string) {
  if (typeof value !== 'string') return false;

  // Exclude blank nodes
  if (value.startsWith('_:')) return false;

  // Accept absolute URIs with any protocol (e.g. http:, ftp:, urn:, did:)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) return true;

  // Accept relative paths starting with /
  if (value.startsWith('/')) return true;

  return false;
}
const mergeContexts = (client: any, server: any) => ({
  ...getRawContext(client),
  ...getRawContext(server),
});

const normalizeContext = (
  ctx: any,
  fallbackCtx: JsonLdContextNormalized | object | null = null,
): JsonLdContextNormalized => {
  if (ctx && !(ctx instanceof JsonLdContextNormalized)) {
    return new JsonLdContextNormalized(ctx);
  }

  if (!ctx && fallbackCtx) {
    return normalizeContext(fallbackCtx);
  }

  return ctx;
};

const getRawContext = (ctx: any): object => {
  if (!ctx) return ctx;

  if (ctx instanceof JsonLdContextNormalized) {
    return ctx.getContextRaw();
  }

  if (Array.isArray(ctx)) {
    return ctx.map(getRawContext); // Recursive call
  }
  if (ctx && typeof ctx === 'object' && 'contextRaw' in ctx) {
    return ctx.contextRaw as object;
  }

  return ctx;
};

export {
  doesResourceContainList,
  isUrlOrRelativePath,
  mergeContexts,
  normalizeContext,
  getRawContext,
};
