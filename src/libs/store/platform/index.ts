/**
 * What the store needs from its host: a browser, or Node.
 */

export interface KeyValueStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Platform {
  /** Target of the events of the store (`document` in a browser) */
  events: EventTarget;
  /** Target of the events sent to the whole application (`window`) */
  appEvents: EventTarget;
  /** Object on which the store is exposed (`window`) */
  globals: Pick<Window, 'sib' | 'sibStore' | 'cachePropsSearchFilter'>;
  /** Whether there is a page: false in Node */
  readonly hasPage: boolean;
  /** URL against which relative ids are resolved, empty when there is none */
  readonly baseUrl: string;
  /** Language tag of the user, such as `en-US` */
  readonly language: string;
  /** Kept from one visit to the next (`localStorage`) */
  storage: KeyValueStorage;
  /** Kept as long as the tab is open (`sessionStorage`) */
  sessionStorage: Pick<KeyValueStorage, 'getItem' | 'setItem'>;
  /** First element of the page matching the selectors, null without a page */
  querySelector(selectors: string): Element | null;
  /**
   * Call back when elements are added to or removed from the page, until the
   * returned function is called. Never calls back without a page.
   */
  watchPage(callback: () => void): () => void;
}

export function createBrowserPlatform(): Platform {
  return {
    events: document,
    appEvents: window,
    globals: window,
    hasPage: true,
    get baseUrl() {
      return document?.location?.href || '';
    },
    get language() {
      return window.navigator.language;
    },
    // localStorage is read on each call only: merely accessing it can throw
    storage: {
      get length() {
        return localStorage.length;
      },
      key: index => localStorage.key(index),
      getItem: key => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: key => localStorage.removeItem(key),
    },
    sessionStorage: {
      getItem: key => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
    },
    querySelector: selectors => document.querySelector(selectors),
    watchPage: callback => {
      const observer = new MutationObserver(callback);
      observer.observe(document.body, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
  };
}

export function createNodePlatform({
  baseUrl = '',
  language = 'en',
}: { baseUrl?: string; language?: string } = {}): Platform {
  const events = new EventTarget();
  const values = new Map<string, string>();
  const sessionValues = new Map<string, string>();
  return {
    events,
    appEvents: events,
    globals: globalThis as unknown as Platform['globals'],
    hasPage: false,
    baseUrl,
    language,
    storage: {
      get length() {
        return values.size;
      },
      key: index => [...values.keys()][index] ?? null,
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, String(value));
      },
      removeItem: key => {
        values.delete(key);
      },
    },
    sessionStorage: {
      getItem: key => sessionValues.get(key) ?? null,
      setItem: (key, value) => {
        sessionValues.set(key, String(value));
      },
    },
    querySelector: () => null,
    watchPage: () => () => {},
  };
}

export const platform: Platform =
  typeof window !== 'undefined' && typeof document !== 'undefined'
    ? createBrowserPlatform()
    : createNodePlatform();
