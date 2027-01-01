/* eslint-disable @typescript-eslint/no-extraneous-class */
import { StoreFactory } from './StoreFactory.ts';
import type { IStore, StoreConfig, StoreInstance } from './shared/types.ts';
import { StoreType } from './shared/types.ts';

// biome-ignore lint/complexity/noStaticOnlyClass: utility class intended
export class StoreService {
  private static stores: Map<string, StoreInstance> = new Map();
  private static defaultStoreName = 'default';

  /**
   * Adds a new store instance to the manager.
   * @param name - The name for the new store instance.
   * @param config - The configuration for the new store.
   * @returns The created store instance.
   */
  public static addStore(name: string, config: StoreConfig): IStore<any> {
    const trimmedName = name.trim();
    if (!trimmedName) {
      throw new Error('[StoreService] Store name cannot be empty.');
    }
    if (!config) {
      throw new Error('[StoreService] Store configuration is required.');
    }

    console.log(`🔧 [StoreService.addStore] Adding store "${trimmedName}":`, {
      storeType: config.type,
      endpoint: config.endpoint,
      alreadyExists: StoreService.stores.has(trimmedName),
    });

    if (StoreService.stores.has(trimmedName)) {
      StoreService.logWarning(
        `Store with name "${trimmedName}" already exists. Overwriting.`,
      );
    }
    const store = StoreFactory.create(config);
    console.log(
      `✅ [StoreService.addStore] Created store for "${trimmedName}":`,
      {
        storeType: typeof store,
        storeConfig: (store as any).config,
        storeEndpoint: (store as any).config?.endpoint,
      },
    );
    StoreService.stores.set(trimmedName, { store, config });
    return store;
  }

  /**
   * Retrieves a store instance by name. If no name is provided, it returns the default store.
   * @param name - The name of the store to retrieve.
   * @returns The store instance or null if not found.
   */
  public static getStore(name?: string): IStore<any> | null {
    const storeName = StoreService.resolveStoreName(name);
    if (!storeName) {
      return null;
    }
    const instance = StoreService.stores.get(storeName);
    if (!instance) {
      // Fallback for backward compatibility
      if (storeName === StoreService.defaultStoreName) {
        return StoreService.fallbackInitIfNeeded();
      }
      StoreService.logWarning(`Store with name "${storeName}" not found.`);
      return null;
    }
    console.log(`📦 [StoreService.getStore] Retrieving store "${storeName}":`, {
      found: !!instance,
      storeEndpoint: (instance.store as any).config?.endpoint,
      configEndpoint: instance.config.endpoint,
    });
    return instance.store;
  }

  /**
   * Sets the default store.
   * @param name - The name of the store to set as default.
   */
  public static setDefaultStore(name: string): void {
    if (!name?.trim()) {
      throw new Error('[StoreService] Store name cannot be empty.');
    }
    if (!StoreService.stores.has(name)) {
      throw new Error(`[StoreService] Store with name "${name}" not found.`);
    }
    StoreService.defaultStoreName = name;
  }

  /**
   * Initialize the store service with a specific configuration.
   * Importing the package creates the default store: when it already exists,
   * its options are taken by that instance instead of being ignored, which is
   * how an application chooses the cache of the default store.
   * @param config
   * @returns
   */
  public static init(config?: StoreConfig): void {
    const storeConfig = config ?? { type: StoreType.LDP };
    const name = StoreService.defaultStoreName;
    const existing = StoreService.stores.get(name);

    if (
      existing &&
      existing.config.type === storeConfig.type &&
      typeof existing.store.applyOptions === 'function'
    ) {
      StoreService.applyOptionsTo(name, existing, storeConfig);
      return;
    }

    StoreService.addStore(name, storeConfig);
    StoreService.setDefaultStore(name);
  }

  /**
   * Apply the options of a configuration to a store which already exists, and
   * warn about the ones which could not be applied.
   * @private
   * @param name - the name of the store.
   * @param instance - the store which already exists and its configuration.
   * @param config - the configuration given to `init`.
   */
  private static applyOptionsTo(
    name: string,
    instance: StoreInstance,
    config: StoreConfig,
  ): void {
    const options = config.options;
    if (!options || Object.keys(options).length === 0) {
      instance.config = config;
      return;
    }

    const ignored = instance.store.applyOptions?.(options) ?? [];
    if (ignored.length > 0) {
      StoreService.logWarning(
        `init() did not apply ${ignored.join(', ')} to the "${name}" store, which already exists. Call it before any data is requested.`,
      );
    }

    const applied = Object.fromEntries(
      Object.entries(options).filter(([option]) => !ignored.includes(option)),
    );
    instance.config = { ...config, options: applied };
  }

  /**
   * Fallback initialization if no store has been set.
   * This creates a default LDP store instance and sets it as the global store.
   * @private
   * @returns {IStore<any>}
   */
  private static fallbackInitIfNeeded(): IStore<any> {
    let instance = StoreService.stores.get(StoreService.defaultStoreName);
    if (!instance) {
      const defaultConfig: StoreConfig = { type: StoreType.LDP };
      const store = StoreFactory.create(defaultConfig);
      instance = { store, config: defaultConfig };
      StoreService.stores.set(StoreService.defaultStoreName, instance);
    }
    return instance.store;
  }
  /**
   * Get the default store synchronously (creates default if missing)
   * @returns {IStore<any>} The current store instance.
   * @throws {Error} If the store type is not registered.
   * @deprecated Use `getStore('default')` instead. Maintained for backward compatibility.
   */
  public static getInstance(): IStore<any> {
    const store = StoreService.getStore(StoreService.defaultStoreName);
    if (!store) {
      throw new Error(
        '[StoreService] Failed to get or create default store instance.',
      );
    }
    return store;
  }

  /**
   * Get the configuration of a store.
   * @returns {StoreConfig | null} The store configuration or null if not found.
   */
  public static getConfig(name?: string): StoreConfig | null {
    const storeName = StoreService.resolveStoreName(name);
    const instance = StoreService.stores.get(storeName);
    return instance?.config || null;
  }

  /**
   * Resolves the store name, using default if not provided.
   * @private
   * @param name - The store name or undefined.
   * @returns The resolved store name.
   */
  private static resolveStoreName(name?: string): string {
    return name?.trim() || StoreService.defaultStoreName;
  }

  private static logWarning(message: string): void {
    console.warn(`[StoreService] ${message}`);
  }
}
