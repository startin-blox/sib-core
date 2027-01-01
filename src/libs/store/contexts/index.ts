import jsonld from 'jsonld';
import type { Options } from 'jsonld';
import * as JSONLDContextParser from 'jsonld-context-parser';
import type { IDocumentLoader, IJsonLdContext } from 'jsonld-context-parser';

/** Context of the Startin'blox vocabulary, answered from `copies`. */
export const OWL_CONTEXT_URL = 'https://cdn.startinblox.com/owl/context.jsonld';
/** Context of DCAT 3, answered from `copies`. */
export const DCAT3_CONTEXT_URL = 'https://www.w3.org/ns/dcat3.jsonld';

/** The document a context URL answers, which holds an `@context`. */
export type ContextDocument = { '@context'?: unknown; [key: string]: unknown };

/**
 * Where the document of a context URL comes from: the document itself, or a
 * function which gives it, so that a copy can be kept out of the main chunk.
 */
export type ContextSource =
  | ContextDocument
  | (() => ContextDocument | Promise<ContextDocument>);

/** What a document loader of jsonld.js answers. */
type RemoteDocument = {
  contextUrl: string | null;
  documentUrl: string;
  document: ContextDocument;
};

type JsonLdDocumentLoader = NonNullable<Options.Flatten['documentLoader']>;

/** A context parser, which keeps the documents it loaded. */
type ParserWithCache = { documentCache: Record<string, unknown> };

const sources = new Map<string, ContextSource>();
/** What was answered so far, kept for the whole session. */
const answered = new Map<string, Promise<RemoteDocument>>();
const parsers = new Set<ParserWithCache>();

/**
 * Answer a context URL with a document of the application instead of the
 * network. Registering a URL again replaces what it answered before.
 *
 * @param url - the URL of the context, which stays an identifier
 * @param source - the document, or a function which gives it
 */
export function registerContext(url: string, source: ContextSource): void {
  sources.set(url, source);
  answered.delete(url);
  // What the parsers of the stores kept of the previous answer is stale too
  for (const parser of parsers) parser.documentCache = {};
}

async function fromSource(
  url: string,
  source: ContextSource,
): Promise<RemoteDocument> {
  const document = typeof source === 'function' ? await source() : source;
  return { contextUrl: null, documentUrl: url, document };
}

/**
 * Answer a context URL, once per session: from the document registered for
 * it, or from the network.
 *
 * @param url - the URL of the context
 * @param fromNetwork - how the network answers that URL
 */
function load(
  url: string,
  fromNetwork: (url: string) => Promise<RemoteDocument>,
): Promise<RemoteDocument> {
  const known = answered.get(url);
  if (known) return known;

  const source = sources.get(url);
  const pending = (source ? fromSource(url, source) : fromNetwork(url)).catch(
    error => {
      // A failed load is not kept: the next one tries again
      answered.delete(url);
      throw error;
    },
  );
  answered.set(url, pending);
  return pending;
}

const fetchDocumentLoader = new JSONLDContextParser.FetchDocumentLoader();

/** Document loader of the JSON-LD context parsers. */
export const contextDocumentLoader: IDocumentLoader = {
  async load(url: string): Promise<IJsonLdContext> {
    const { document } = await load(url, async remote => ({
      contextUrl: null,
      documentUrl: remote,
      document: (await fetchDocumentLoader.load(remote)) as ContextDocument,
    }));
    return document;
  },
};

async function fromJsonLdNetwork(url: string): Promise<RemoteDocument> {
  const { documentLoader } = jsonld as unknown as {
    documentLoader: (url: string) => Promise<{
      contextUrl?: string | null;
      documentUrl?: string;
      document: unknown;
    }>;
  };
  const remote = await documentLoader(url);
  return {
    contextUrl: remote.contextUrl ?? null,
    documentUrl: remote.documentUrl ?? url,
    document: (typeof remote.document === 'string'
      ? JSON.parse(remote.document)
      : remote.document) as ContextDocument,
  };
}

/** Document loader of the JSON-LD processing of the store. */
export const jsonLdDocumentLoader = ((url: string) =>
  load(url, fromJsonLdNetwork)) as JsonLdDocumentLoader;

/**
 * A context parser which takes the registered contexts, and remembers the
 * documents it loaded, so that a context registered later is taken into
 * account.
 */
export function createContextParser(): JSONLDContextParser.ContextParser {
  const parser = new JSONLDContextParser.ContextParser({
    documentLoader: contextDocumentLoader,
  });
  parsers.add(parser as unknown as ParserWithCache);
  return parser;
}

// The copies are loaded with `import()`, never fetched: they are part of the
// store package, and the large one stays out of its main chunk.
registerContext(OWL_CONTEXT_URL, () =>
  import('./copies/owl-context.json').then(copy => copy.default),
);
registerContext(DCAT3_CONTEXT_URL, () =>
  import('./copies/dcat3.json').then(copy => copy.default),
);
