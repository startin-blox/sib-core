import jsonld from 'jsonld';
import { jsonLdDocumentLoader } from '../../contexts/index.ts';

// jsonld-streaming-parser was tried instead of jsonld (issue #20) and rejected:
// it gives RDF quads, which drop empty arrays (an emptied ldp:contains would
// keep its old members in the cache) and whether a number was written with a
// type. It was also much slower on the catalogue of examples/node-dcat.
export async function flattenAndCompact(resources: any): Promise<any[]> {
  const flattenedResources: any = await jsonld.flatten(resources, undefined, {
    documentLoader: jsonLdDocumentLoader,
  });
  return Promise.all(
    flattenedResources.map(async (r: any) =>
      jsonld.compact(await r, {}, { documentLoader: jsonLdDocumentLoader }),
    ),
  );
}
