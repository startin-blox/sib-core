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
import {
  type IndexLoadFailureListener,
  indexLoadFailure,
  readIndexAnswer,
} from './index-load-failure.ts';
import type { IndexStore } from './index-store.ts';

export default class LoaderQuadStreamCore
  extends LoaderBase
  implements LoaderQuadStream
{
  private customHeaders: Record<string, string> = {};

  /**
   * @param getStore - the store which asks for the indexes, looked up on each
   * load to avoid circular dependency issues
   * @param onFailure - told about the loads which fail
   */
  constructor(
    private getStore: () => IndexStore,
    private onFailure?: IndexLoadFailureListener,
  ) {
    super();
  }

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
    const store = this.getStore();
    // Merge store headers with custom DSP headers
    const headers = { ...store.headers, ...this.customHeaders };
    console.log('[LoaderQuadStreamCore] Loading URI:', uri);
    console.log('[LoaderQuadStreamCore] Custom headers:', this.customHeaders);
    console.log('[LoaderQuadStreamCore] Final headers:', headers);
    const { response, text: responseText } = await readIndexAnswer(
      uri,
      () =>
        store.fetchAuthn(uri, {
          method: 'GET',
          headers: headers,
          credentials: 'include',
        }),
      this.onFailure,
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
    // Give the quads as they are read, so that a search follows the matching
    // entries of a large index without waiting for its end. An error in the
    // middle does not reach the strategies, which would wait forever: report it
    // and end the stream.
    const answer = new Readable({ objectMode: true, read: () => {} });
    const quads = parserJsonld.import(input);
    quads.on('data', (quad: Quad) => answer.push(quad));
    quads.on('end', () => answer.push(null));
    quads.on('error', error => {
      console.error('[LoaderQuadStreamCore] Error loading quads', error);
      indexLoadFailure(
        uri,
        response,
        'the answer is not a JSON-LD index',
        this.onFailure,
      );
      answer.push(null);
    });

    return answer as unknown as Stream<Quad>;
  }
}
