import type { ContextSource } from './libs/store/contexts/index.ts';
import type { bindResource } from './libs/store/shared/bind-resource.ts';
import type {
  IStore,
  StoreConfig,
  StoreType,
} from './libs/store/shared/types.ts';
import type { StoreService } from './libs/store/storeService.ts';

export declare global {
  interface Window {
    fetchTranslationPromise: Promise<any>;
    cachePropsSearchFilter: {
      [key: string]: {
        setFields: string[] | null;
        setSearchFields: string[] | null;
      };
    };
    sibStore: IStore<any>;
    sib: {
      store: {
        ldp: IStore<any>;
        service: typeof StoreService;
        type: typeof StoreType;
        hasQueryIndex: (store: IStore<any>) => boolean;
        hasSetLocalData: (store: IStore<any>) => boolean;
        hasQueryIndexConjunction: (store: IStore<any>) => boolean;
        registerContext: (url: string, source: ContextSource) => void;
        bindResource: typeof bindResource;
      };
    };
  }
}
