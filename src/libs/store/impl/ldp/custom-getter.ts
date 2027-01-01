import {
  getRawContext,
  mergeContexts,
  normalizeContext,
} from '../../../store-helpers.ts';
import { platform } from '../../platform/index.ts';
import type { IStore, Resource } from '../../shared/types.ts';
import { StoreService } from '../../storeService.ts';

const NON_RDF_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'svg',
  'webp',
  'ico',
  'bmp',
  'tiff',
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'mp3',
  'mp4',
  'wav',
  'ogg',
  'webm',
  'avi',
  'mov',
  'flac',
  'zip',
  'tar',
  'gz',
  'bz2',
  'rar',
  '7z',
  'css',
  'js',
  'mjs',
  'ts',
  'wasm',
  'woff',
  'woff2',
  'ttf',
  'eot',
];

/**
 * Plain data of a CustomGetter, which is what the cache manager stores: a
 * persistent cache cannot keep the methods of the proxy. Contexts are raw.
 */
export interface CachedGetter {
  '@id': string;
  sibCachedGetter: true;
  resourceId: string;
  resource: any;
  clientContext: object;
  serverContext: object;
  parentId: string;
  serverPagination: object;
  serverSearch: object;
  /** For a page or a search: the id asked for, without its parameters */
  pageOf?: string;
  /** A write was made since the page was fetched */
  outdated?: boolean;
}

/** Options which were given: a getter without them holds an empty object */
const nonEmpty = (options: object): any =>
  options && Object.keys(options).length > 0 ? options : undefined;

export class CustomGetter {
  private cacheData?: CachedGetter;
  readonly #givenStore?: IStore<any>; // store which loaded the resource
  resource: any; // content of the requested resource
  resourceId: string;
  clientContext: object; // context given by the app
  serverContext: object; // context given by the server
  parentId: string; // id of the parent resource, used to get the absolute url of the current resource
  listTypes: string[]; // types of resources interpreted as containers
  serverPagination: object; // pagination attributes to give to server
  serverSearch: object; // search attributes to give to server

  constructor(
    resourceId: string,
    resource: object,
    clientContext: object,
    serverContext: object,
    parentId = '',
    serverPagination: object = {},
    serverSearch: object = {},
    store?: IStore<any>,
  ) {
    this.#givenStore = store;
    this.clientContext = clientContext;
    this.serverContext = serverContext;
    this.parentId = parentId;
    this.resource = resource;
    this.resourceId = resourceId;
    this.serverPagination = serverPagination;
    this.serverSearch = serverSearch;

    this.listTypes = [
      this.getExpandedPredicate('ldp:Container'),
      this.getExpandedPredicate('dcat:Catalog'),
      this.getExpandedPredicate('ldp:BasicContainer'),
      this.getExpandedPredicate('ldp:DirectContainer'),
      this.getExpandedPredicate('ldp:IndirectContainer'),
      this.getExpandedPredicate('sib:federatedContainer'),
    ].filter(Boolean) as string[];
  }

  /**
   * Store the resource is read through: the default one, looked up only when
   * needed, if none was given
   */
  get #store(): IStore<any> {
    return this.#givenStore ?? StoreService.getInstance();
  }

  /**
   * Get the property of a resource for a given path
   * Which means that if the resource is not complete, it will fetch it
   * And that we handle the `.` notation, traversing the path recursively
   * @param path: string
   */
  async get(path: any) {
    if (!path) return;

    // Specific case where the predicates is a full IRI, avoid splitting it on the dot notation
    // My goal is to be able to solve user['circles.ldp:contains'] on the fly
    // If we do not check the url protocol, then it is considered valid
    // No exception is thrown to find it out: it would cost on each property read
    if (typeof path !== 'string' || !/^https?:/i.test(path))
      return this.#getFromPath(path);

    try {
      new URL(path); // throws when it is not valid
      // If the path is a HTTP-scheme based URL, we need to fetch the resource directly
      let resources = await this.getList(path);
      if (!resources || (Array.isArray(resources) && resources.length === 0))
        return undefined;
      if (!Array.isArray(resources)) resources = [resources]; // convert to array if compacted to 1 resource

      const result = resources
        ? Promise.all(
            resources.map(async (res: object) => {
              let resource: any = await this.#store.get(res['@id']);
              if (resource) return resource;

              // if not in cache, generate the basic resource
              resource = new CustomGetter(
                res['@id'],
                { '@id': res['@id'] },
                this.clientContext,
                this.serverContext,
                this.parentId,
                undefined,
                undefined,
                this.#store,
              ).getProxy();
              await this.#store.cacheResource(res['@id'], resource); // put it in cache
              return resource; // and return it
            }),
          )
        : [];

      return result;
    } catch {
      return this.#getFromPath(path);
    }
  }

  /**
   * Value of a property name or of a path with the `.` notation
   */
  async #getFromPath(path: any): Promise<any> {
    if (!path.split) return undefined;

    // Split the path on each dots
    const path1: string[] = path.split('.');

    // Intermediate path var to request each resource individually until the path traversal is completed
    const path2: string[] = [];

    // Actual value found from the store, if any
    let value: any;

    if (!this.isFullResource()) {
      // if resource is not complete, fetch it first
      await this.fetchOwnData();
    }

    // If the path contains dot, we need to traverse the path recursively
    // We do that by poping one element from path1 at each step and affecting it to path2
    // Trying to get the value from it
    while (true) {
      // Try to get the value directly first, then fall back to getList for containers
      value = this.resource[path1[0]];
      if (!value) {
        const expandedPath = this.getExpandedPredicate(path1[0]);
        if (expandedPath) {
          value = this.resource[expandedPath];
        }
      }

      // If still no value, try getList (for container/array cases)
      if (!value) {
        value = await this.getList(path1[0]);
        if (Array.isArray(value) && value.length === 0) {
          value = undefined;
        }
      }

      if (path1.length <= 1) break; // no dot path
      const lastPath1El = path1.pop();
      if (lastPath1El) path2.unshift(lastPath1El);
    }

    if (path2.length === 0) {
      // end of the path
      if (!value || !value['@id']) return this.getLiteralValue(value); // no value or not a resource

      // Check if this is just a reference (like @type: @id properties) that shouldn't be fetched
      // If the object only has @id and optionally @type, handle it specially
      const valueKeys = Object.keys(value).filter(k => k !== '@type');
      if (valueKeys.length === 1 && valueKeys[0] === '@id') {
        // First check if it's already cached - if so, use the cached resource
        const cachedResource = await this.#store.get(value['@id']);
        if (cachedResource) {
          return cachedResource;
        }

        // Try to determine if this is a @type: @id property by checking context
        try {
          const mergedContext = mergeContexts(
            this.clientContext,
            this.serverContext,
          );
          const rawContext = getRawContext(mergedContext);

          // Check both the compact and expanded forms of the path
          const pathsToCheck = [path];

          // Try to get the expanded form too if different from the compact form
          try {
            const expandedPath = this.getExpandedPredicate(path);
            if (expandedPath && expandedPath !== path) {
              pathsToCheck.push(expandedPath);
            }
          } catch (_expandError) {
            // Expansion failed, continue with just the original path
          }

          // Check if any form of the path is defined as @type: @id in context
          for (const pathToCheck of pathsToCheck) {
            if (
              rawContext?.[pathToCheck] &&
              typeof rawContext[pathToCheck] === 'object' &&
              rawContext[pathToCheck]['@type'] === '@id'
            ) {
              // This is a @type: @id property, return the string ID directly
              return value['@id'];
            }
          }
        } catch (error) {
          // If context parsing fails, continue with normal flow
          console.warn('Context parsing failed in CustomGetter:', error);
        }

        // If not explicitly @type: @id or context check failed, try to fetch the resource
        if (!this._isResolvableAsRdf(value['@id'])) {
          return value['@id']; // non-RDF URL, return as string
        }
        try {
          const resource = await this.getResource(
            value['@id'],
            mergeContexts(this.clientContext, this.serverContext),
            this.parentId || this.resourceId,
          );

          // If resource was successfully fetched, return it
          if (resource !== null) {
            return resource;
          }
        } catch (fetchError) {
          // Resource fetch failed, fall back to returning the @id string
          console.warn('Failed to fetch resource:', value['@id'], fetchError);
        }

        // If resource couldn't be fetched or fetch failed, return the @id string directly
        // This handles cases where the context isn't available or the fetch fails
        return value['@id'];
      }

      if (!this._isResolvableAsRdf(value['@id'])) {
        return value['@id']; // non-RDF URL, return as string
      }
      return await this.getResource(
        value['@id'],
        mergeContexts(this.clientContext, this.serverContext),
        this.parentId || this.resourceId,
      ); // return complete resource
    }
    if (!value || !value['@id']) return undefined;

    const resource = await this.getResource(
      value['@id'],
      mergeContexts(this.clientContext, this.serverContext),
      this.parentId || this.resourceId,
    );
    this.#store.subscribeResourceTo(this.resourceId, value['@id']);
    return resource ? await resource[path2.join('.')] : undefined; // return value
  }

  /**
   * Data to put in cache. The same object is returned on each call, so that an
   * in-memory cache keeps being associated with this getter.
   */
  toCacheData(): CachedGetter {
    if (this.cacheData) {
      this.cacheData.resource = this.resource;
      return this.cacheData;
    }
    this.cacheData = {
      '@id': this.resource['@id'] && this.getCompactedIri(this.resource['@id']),
      sibCachedGetter: true,
      resourceId: this.resourceId,
      resource: this.resource,
      clientContext: getRawContext(this.clientContext),
      serverContext: getRawContext(this.serverContext),
      parentId: this.parentId,
      serverPagination: this.serverPagination,
      serverSearch: this.serverSearch,
    };
    return this.cacheData;
  }

  /**
   * Rebuild the proxy of a resource read from the cache
   * @param data - data returned by `toCacheData`
   * @param store - store which reads the cache
   */
  static fromCacheData(data: CachedGetter, store?: IStore<any>) {
    const getter = new CustomGetter(
      data.resourceId,
      data.resource,
      normalizeContext(data.clientContext),
      normalizeContext(data.serverContext),
      data.parentId,
      data.serverPagination,
      data.serverSearch,
      store,
    );
    getter.cacheData = data;
    return getter.getProxy();
  }

  /**
   * Fetch the resource itself. A persistent cache returns a copy of the data, so
   * the fetched data is not necessarily merged into this object.
   */
  private async fetchOwnData(forceFetch = false) {
    const context = { ...this.clientContext, ...this.serverContext };
    const pageOf = this.cacheData?.pageOf;
    // A page is asked for with its parameters, not to be taken for its container
    const fetched: any =
      pageOf === undefined
        ? await this.getResource(
            this.resourceId,
            context,
            this.parentId,
            forceFetch,
          )
        : await this.#store.getData(
            pageOf,
            context,
            this.parentId,
            undefined,
            forceFetch,
            nonEmpty(this.serverPagination),
            nonEmpty(this.serverSearch),
          );
    const data = fetched?.getResourceData?.();
    if (data) this.resource = data;
  }

  /** True for a cached page or search which no write made outdated */
  isCurrentPage(): boolean {
    return this.cacheData?.pageOf !== undefined && !this.cacheData.outdated;
  }

  /** Mark a page as outdated, false when this is not a current page */
  outdate(): boolean {
    if (!this.cacheData || !this.isCurrentPage()) return false;
    this.cacheData.outdated = true;
    return true;
  }

  static getEmptyResource(
    id: string,
    clientContext,
    parentContext,
    store?: IStore<any>,
  ) {
    return new CustomGetter(
      id,
      { '@id': id },
      clientContext,
      parentContext,
      undefined,
      undefined,
      undefined,
      store,
    ).getProxy();
  }

  /**
   * Return value depending of the current language
   * @param value
   * @returns the value of a literal. For texts in several languages: the ones
   * of the language of the store, else the English ones, else the ones of the
   * first language. A list if there are several of them.
   */
  getLiteralValue(value: any): string | string[] | null {
    if (typeof value !== 'object' || value === null) return value;
    // value object: https://www.w3.org/TR/json-ld11/#value-objects
    // A value which is empty or false is a value: `0` and `''` are not `undefined`
    if ('@value' in value) return value['@value']; // 1 language
    if (!Array.isArray(value)) return value;
    if (value.length === 0) return null;
    const shown = this.#shownTexts(value);
    // Resources, plain texts and mixed lists are kept as they are
    if (!shown) return value;
    const texts: string[] = shown.map(v => v['@value']);
    return texts.length === 1 ? texts[0] : texts;
  }

  /**
   * Items of a list of texts in several languages which are shown to the user
   * @param list - the stored list
   * @returns undefined if it is another kind of list
   */
  #shownTexts(list: any): any[] | undefined {
    const isText = (v: any) =>
      typeof v?.['@value'] === 'string' && typeof v['@language'] === 'string';
    if (!Array.isArray(list) || list.length === 0 || !list.every(isText))
      return undefined;

    // Language tags are case insensitive
    const tags: string[] = list.map(v => v['@language'].toLowerCase());
    const primary = (tag: string) => tag.split('-')[0];
    // Tag of the list for a language: itself, else without region, else with one
    const findTag = (language: string) => {
      const ln = language.toLowerCase();
      return (
        tags.find(tag => tag === ln) ??
        tags.find(tag => tag === primary(ln)) ??
        tags.find(tag => primary(tag) === primary(ln))
      );
    };
    const chosen =
      findTag(this.#store._getLanguage()) ?? findTag('en') ?? tags[0];
    return list.filter((_, i) => tags[i] === chosen);
  }

  /**
   * Value to save for a property the user edited. Only the translation which
   * was shown is replaced: the other languages of the stored text are kept.
   * @param predicate - the property
   * @param value - the text typed by the user, or a list of texts
   * @returns the value itself if the property has no translations
   */
  async keepTranslations(predicate: string, value: any): Promise<any> {
    const stored: any[] = await this.getList(predicate);
    const shown = this.#shownTexts(stored);
    const texts = [value].flat();
    if (!shown || texts.some(text => typeof text === 'object' && text !== null))
      return value;

    const edited = texts
      .filter(text => text !== '' && text !== null && text !== undefined)
      .map(
        text =>
          // A form gives `2` for the text `2.0`: keep the one which is stored
          shown.find(
            ({ '@value': v }) =>
              v === String(text) ||
              (typeof text === 'number' && v !== '' && Number(v) === text),
          ) ?? {
            '@language': shown[0]['@language'],
            '@value': String(text),
          },
      );
    return stored.flatMap(item => {
      if (item === shown[0]) return edited;
      return shown.includes(item) ? [] : [item];
    });
  }

  /**
   * Cache resource in the store, and return the created proxy
   * @param id
   * @param context
   * @param iriParent
   */
  async getResource(
    id: string,
    context: object | [],
    iriParent: string,
    forceFetch = false,
  ) {
    if (id.startsWith('_:b')) return await this.#store.get(id + iriParent); // anonymous node = get from cache
    return (await this.#store.getData(
      id,
      context,
      iriParent,
      undefined,
      forceFetch,
    )) as Resource;
  }

  /**
   * Return true if the resource is a container
   */
  isContainer(): boolean {
    if (this.resource['@type']) {
      // @type is an array
      if (Array.isArray(this.resource['@type']))
        return this.listTypes.some(type =>
          this.resource['@type'].includes(type),
        );
      return this.listTypes.includes(this.resource['@type']);
    }
    if (!this.resource.type) return false;

    if (Array.isArray(this.resource.type))
      return this.listTypes.some(type => this.resource.type.includes(type));
    return this.listTypes.includes(this.resource.type);
  }

  /**
   * Return true if the given key in the current resource in an array
   */
  isArray(): boolean {
    if (Array.isArray(this.resource)) return true;

    return false;
  }

  /**
   * Get all properties of a resource
   */
  getProperties(): string[] {
    return Object.keys(this.resource).map(prop =>
      this.getCompactedPredicate(prop),
    );
  }

  /**
   * Get children of container as objects
   */
  async getList(predicateName: string): Promise<object[]> {
    let value = await this.resource[predicateName];

    if (!value) {
      const index = this.getExpandedPredicate(predicateName);
      if (index) {
        value = await this.resource[index];
      }
    }

    if (value === undefined || value === null) {
      return [];
    }
    return value;
  }

  async getListAndCacheIt(predicate: string): Promise<CustomGetter[] | null> {
    let children = await this.getList(predicate);
    if (!children) return null;

    if (!Array.isArray(children)) children = [children]; // convert to array if compacted to 1 resource

    const result = children
      ? await Promise.all(
          children.map(async (res: object) => {
            let resource: any = await this.#store.get(res['@id']);
            if (resource) return resource;

            // if not in cache, generate the basic resource
            resource = new CustomGetter(
              res['@id'],
              { '@id': res['@id'] },
              this.clientContext,
              this.serverContext,
              this.parentId,
              undefined,
              undefined,
              this.#store,
            ).getProxy();
            await this.#store.cacheResource(res['@id'], resource); // put it in cache
            return resource; // and return it
          }),
        )
      : [];

    return result;
  }

  async getDcatDataset(): Promise<CustomGetter[] | null> {
    return await this.getListAndCacheIt('dcat:dataset');
  }

  /**
   * Get children of container as Proxys
   */
  async getLdpContains(): Promise<CustomGetter[] | null> {
    return await this.getListAndCacheIt('ldp:contains');
  }

  merge(resource: CustomGetter) {
    const current = this.getResourceData();
    const incoming = resource.getResourceData();
    // A federation source list only references its sources. Such a reference
    // must not overwrite the @type or permissions of the source itself, or the
    // result would depend on which response was cached last.
    const isSourceReference =
      incoming['@type'] ===
        resource.getExpandedPredicate('sib:federatedContainer') &&
      !incoming[resource.getExpandedPredicate('ldp:contains') as string];
    this.resource = isSourceReference
      ? { ...incoming, ...current }
      : { ...current, ...incoming };
  }

  getResourceData(): object {
    return this.resource;
  }

  /**
   * Get the list of resources associated with the list predicate of the resource
   * If the resource is a container, it will return the ldp:contains list
   * If the resource is a dcat:Catalog, it will return the dcat:dataset list
   * If the resource is not a container or a catalog, it will return null
   * @returns object[] | null
   */
  async getContainerList(): Promise<object[] | null> {
    if (this.hasType('ldp:Container')) {
      return await this.getLdpContains();
    }

    if (this.getType() === 'dcat:Catalog') {
      return await this.getDcatDataset();
    }

    return null;
  }

  /**
   * Check if a URL is likely resolvable as an RDF/JSON-LD resource
   * Avoids fetching images, scripts, stylesheets, etc.
   */
  _isResolvableAsRdf(url: string): boolean {
    if (!url || url.startsWith('_:b')) return false;
    try {
      // Only the path is read: any base will do when the platform has none
      const parsed = new URL(url, platform.baseUrl || 'http://localhost/');
      const ext = parsed.pathname.split('.').pop()?.toLowerCase();
      if (ext && NON_RDF_EXTENSIONS.includes(ext)) return false;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * return true if resource seems complete
   * A resource is considered complete if it has at least one property which is not a permission
   */
  isFullResource(): boolean {
    const propertiesKeys = Object.keys(this.resource).filter(
      p => !p.startsWith('@'),
    );
    if (this.resource['@id'].startsWith('_:b')) return true; // anonymous node = considered as always full

    if (
      propertiesKeys.length === 1 &&
      propertiesKeys[0] === this.getExpandedPredicate('permissions')
    )
      return false;
    if (propertiesKeys.length > 0) return true;

    return false;
  }

  /**
   * Get permissions of a resource
   * @param resourceId
   * @returns
   */
  async getPermissions(): Promise<string[]> {
    const perms = this.getExpandedPredicate('permissions');
    if (!perms) return [];
    let permissions = this.resource[perms];
    if (!permissions) {
      // if no permission, re-fetch data from store
      await this.fetchOwnData(true);
      permissions = this.resource[perms];
    }

    if (permissions === undefined || permissions === null) return [];
    if (!Array.isArray(permissions)) permissions = [permissions]; // convert to array if compacted to 1 resource

    return permissions;
  }

  /**
   * returns compacted @type of resource
   */
  getType(): string | string[] {
    // If type is an array, return an array of compacted types
    if (Array.isArray(this.resource['@type'])) {
      return this.resource['@type'].map(type => this.getCompactedIri(type));
    }
    return this.resource['@type']
      ? this.getCompactedIri(this.resource['@type'])
      : '';
  }

  /**
   * Check if the resource has a specific type
   * @param type
   */
  hasType(type: string): boolean {
    const types = this.getType();
    if (!types) return false;

    // If type is an array, check if the resource has the type in the array
    if (Array.isArray(types)) {
      return types.includes(this.getCompactedIri(type));
    }
    return types === this.getCompactedIri(type);
  }

  /**
   * Remove the resource from the cache
   */
  async clearCache(): Promise<void> {
    await this.#store.clearCache(this.resourceId);
  }

  getExpandedPredicate(property: string) {
    const context = normalizeContext(
      mergeContexts(this.clientContext, this.serverContext),
    );
    return context.expandTerm(property, true);
  }
  getCompactedPredicate(property: string) {
    const context = normalizeContext(
      mergeContexts(this.clientContext, this.serverContext),
    );
    return context.compactIri(property, true);
  }
  getCompactedIri(id: string) {
    const context = normalizeContext(
      mergeContexts(this.clientContext, this.serverContext),
    );
    return context.compactIri(id);
  }
  toString() {
    return this.getCompactedIri(this.resource['@id']);
  }
  [Symbol.toPrimitive]() {
    return this.getCompactedIri(this.resource['@id']);
  }

  /**
   * Returns a Proxy which handles the different get requests
   */
  getProxy() {
    return new Proxy(this, {
      get: (resource, property) => {
        if (!this.resource) return undefined;
        if (typeof resource[property] === 'function')
          return resource[property].bind(resource);

        switch (property) {
          case '@id':
            if (this.resource['@id'])
              return this.getCompactedIri(this.resource['@id']);
            return;
          case '@type':
            return this.resource['@type']; // return synchronously
          case 'properties':
            return this.getProperties();
          case 'ldp:contains':
          case 'listPredicate':
            return this.getContainerList(); // returns standard arrays synchronously
          case 'permissions':
            return this.getPermissions(); // get expanded permissions
          case 'clientContext':
            return getRawContext(this.clientContext); // get saved client context to re-fetch easily a resource
          case 'serverContext':
            return getRawContext(this.serverContext); // get saved client context to re-fetch easily a resource
          case 'then':
            return;
          default:
            // FIXME: missing 'await'
            return resource.get(property);
        }
      },
    });
  }
}
