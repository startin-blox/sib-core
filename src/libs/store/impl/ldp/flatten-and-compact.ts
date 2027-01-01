import jsonld from 'jsonld';
import { jsonLdDocumentLoader } from '../../contexts/index.ts';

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
