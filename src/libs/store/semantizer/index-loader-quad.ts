// biome-ignore lint: Readable is coming from a polyfill
import { Readable } from 'stream';
import ParserJsonld from '@rdfjs/parser-jsonld';
import type {
  Fetch,
  LoaderQuadStream,
  LoggingComponent,
  Quad,
  Stream,
} from '@semantizer/types';
import { LoaderBase } from '@semantizer/util-loader-base';
import { contextDocumentLoader } from '../contexts/index.ts';
import { StoreService } from '../storeService.ts';
import { indexLoadFailure, readIndexAnswer } from './index-load-failure.ts';

export default class LoaderQuadStreamCore
  extends LoaderBase
  implements LoaderQuadStream
{
  private customHeaders: Record<string, string> = {};

  public getLoggingComponent(): LoggingComponent {
    return {
      type: 'PACKAGE',
      name: 'loader-quad-stream-core',
    };
  }

  /**
   * Set custom headers for DSP-protected index loading
   * These headers will be merged with default store headers
   */
  public setCustomHeaders(headers: Record<string, string>): void {
    console.log('[LoaderQuadStreamCore] setCustomHeaders called:', headers);
    this.customHeaders = headers;
  }

  /**
   * Clear custom headers
   */
  public clearCustomHeaders(): void {
    console.log('[LoaderQuadStreamCore] clearCustomHeaders called');
    this.customHeaders = {};
  }

  public async load(uri: string, _otherFetch?: Fetch): Promise<Stream<Quad>> {
    // Get store instance lazily to avoid circular dependency issues
    const store = StoreService.getInstance();
    // Merge store headers with custom DSP headers
    const headers = { ...store.headers, ...this.customHeaders };
    console.log('[LoaderQuadStreamCore] Loading URI:', uri);
    console.log('[LoaderQuadStreamCore] Custom headers:', this.customHeaders);
    console.log('[LoaderQuadStreamCore] Final headers:', headers);
    const { response, text: responseText } = await readIndexAnswer(uri, () =>
      store.fetchAuthn(uri, {
        method: 'GET',
        headers: headers,
        credentials: 'include',
      }),
    );

    const input = new Readable({
      read: () => {
        input.push(responseText);
        input.push(null);
      },
    });
    const parserJsonld = new ParserJsonld({
      documentLoader: contextDocumentLoader,
    });
    // Read every quad before giving them: an error in the middle of a stream
    // does not reach the strategies, which would wait for its end forever.
    const quads: Quad[] = [];
    try {
      await new Promise<void>((resolve, reject) => {
        const stream = parserJsonld.import(input);
        stream.on('data', (quad: Quad) => quads.push(quad));
        stream.on('end', () => resolve());
        stream.on('error', reject);
      });
    } catch (error) {
      console.error('[LoaderQuadStreamCore] Error loading quads', error);
      throw indexLoadFailure(
        uri,
        response,
        'the answer is not a JSON-LD index',
      );
    }

    // `Readable.from` does not exist in the browser version of `stream`.
    const answer = new Readable({ objectMode: true, read: () => {} });
    for (const quad of quads) answer.push(quad);
    answer.push(null);
    return answer as unknown as Stream<Quad>;
  }
}
