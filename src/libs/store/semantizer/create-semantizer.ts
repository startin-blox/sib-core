import dataFactory from '@rdfjs/data-model';
import {
  ConfigurationImpl,
  DatasetBaseFactoryImpl,
  MixinFactoryImpl,
  SemantizerImpl,
} from '@semantizer/core';
import { DatasetCoreRdfjsImpl } from '@semantizer/core-rdfjs';
import { DatasetMixin } from '@semantizer/mixin-dataset';
import type { Semantizer } from '@semantizer/types';
import type LoaderQuadStreamCore from './index-loader-quad.ts';
import type IndexLoader from './index-loader.ts';

const datasetImpl = DatasetMixin(DatasetCoreRdfjsImpl);

/** A semantizer which loads with the given loaders. */
export function createSemantizer(
  loader: IndexLoader,
  loaderQuadStream: LoaderQuadStreamCore,
): Semantizer {
  return new SemantizerImpl(
    new ConfigurationImpl({
      loader,
      loaderQuadStream,
      datasetImpl,
      rdfModelDataFactory: dataFactory,
      mixinFactoryImpl: MixinFactoryImpl,
      datasetBaseFactoryImpl: DatasetBaseFactoryImpl,
    }),
  );
}
