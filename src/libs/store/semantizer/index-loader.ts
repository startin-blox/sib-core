// biome-ignore lint: Readable is coming from a polyfill
import { Readable } from 'stream';
import datasetFactory from '@rdfjs/dataset';
import ParserJsonld from '@rdfjs/parser-jsonld';
import type {
  DatasetCoreRdfjs,
  Loader,
  LoggingComponent,
  Quad,
} from '@semantizer/types';
import { LoaderBase } from '@semantizer/util-loader-base';
import { contextDocumentLoader } from '../contexts/index.ts';
import {
  type IndexLoadFailureListener,
  indexLoadFailure,
  readIndexAnswer,
} from './index-load-failure.ts';
import type { IndexStore } from './index-store.ts';

export default class IndexLoader extends LoaderBase implements Loader {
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

  override getLoggingComponent(): LoggingComponent {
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
    console.log('[IndexLoader] setCustomHeaders called:', headers);
    this.customHeaders = headers;
  }

  /**
   * Clear custom headers
   */
  public clearCustomHeaders(): void {
    console.log('[IndexLoader] clearCustomHeaders called');
    this.customHeaders = {};
  }

  public async load(uri: string): Promise<DatasetCoreRdfjs<Quad, Quad>> {
    const store = this.getStore();
    // Merge store headers with custom DSP headers
    const headers = { ...store.headers, ...this.customHeaders };
    console.log('[IndexLoader] Loading URI:', uri);
    console.log('[IndexLoader] Custom headers:', this.customHeaders);
    console.log('[IndexLoader] Final headers:', headers);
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
    const quads = parserJsonld.import(input);
    const resDataset = datasetFactory.dataset();

    const quadsRes = new Promise<DatasetCoreRdfjs>((resolve, reject) => {
      let settled = false;
      quads.on('data', (quad: Quad) => {
        resDataset.add(quad);
        if (quad === null) {
          settled = true;
          resolve(resDataset);
        }
      });
      quads.on('end', () => {
        settled = true;
        resolve(resDataset);
      });
      quads.on('error', error => {
        console.error('[IndexLoader] Error loading quads', error);
        if (settled) return;
        reject(
          indexLoadFailure(
            uri,
            response,
            'the answer is not a JSON-LD index',
            this.onFailure,
          ),
        );
      });
    });

    return quadsRes;
  }
}
