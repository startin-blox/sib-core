/**
 * What the LDP store needs from its host: a browser, or Node.
 */

export interface KeyValueStorage {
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
  globals: Pick<Window, 'sib' | 'sibStore'>;
  /** URL against which relative ids are resolved, empty when there is none */
  readonly baseUrl: string;
  /** Language tag of the user, such as `en-US` */
  readonly language: string;
  storage: KeyValueStorage;
  /** First element of the page matching the selectors, null without a page */
  querySelector(selectors: string): Element | null;
}

export function createBrowserPlatform(): Platform {
  return {
    events: document,
    appEvents: window,
    globals: window,
    get baseUrl() {
      return document?.location?.href || '';
    },
    get language() {
      return window.navigator.language;
    },
    // localStorage is read on each call only: merely accessing it can throw
    storage: {
      getItem: key => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: key => localStorage.removeItem(key),
    },
    querySelector: selectors => document.querySelector(selectors),
  };
}

export function createNodePlatform({
  baseUrl = '',
  language = 'en',
}: { baseUrl?: string; language?: string } = {}): Platform {
  const events = new EventTarget();
  const values = new Map<string, string>();
  return {
    events,
    appEvents: events,
    globals: globalThis as unknown as Platform['globals'],
    baseUrl,
    language,
    storage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, String(value));
      },
      removeItem: key => {
        values.delete(key);
      },
    },
    querySelector: () => null,
  };
}

export const platform: Platform =
  typeof window !== 'undefined' && typeof document !== 'undefined'
    ? createBrowserPlatform()
    : createNodePlatform();
