export interface PromptSearchField {
  index: string;
  rdfType: string;
  property: string;
  exact?: boolean;
}

export type PromptSearchFields = Record<string, PromptSearchField>;

export type ExtractedFields = Record<string, string>;

export type ExtractFields = (
  prompt: string,
) => ExtractedFields | Promise<ExtractedFields>;

export interface PromptSearchStore {
  queryIndex?(options: any): Promise<any[]>;
  queryIndexConjunction?(options: any): Promise<any[]>;
}

export interface PromptSearchOptions {
  store: PromptSearchStore;
  extract: ExtractFields;
  fields: PromptSearchFields;
}

export type PromptSearchStatus = 'results' | 'no-result' | 'no-field' | 'error';

export interface PromptSearchResult {
  status: PromptSearchStatus;
  resources: any[];
  fields: ExtractedFields;
  unknownFields: string[];
  error?: Error;
}

export interface PromptSearch {
  search(prompt: string): Promise<PromptSearchResult>;
}

interface Searchable {
  field: string;
  value: string;
  config: PromptSearchField;
}

const INDEX_PREFIX_LENGTH = 3;

const normalize = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const indexPrefix = (value: string): string => {
  const cleaned = value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const word =
    cleaned
      .split(' ')
      .find(candidate => candidate.length >= INDEX_PREFIX_LENGTH) ?? cleaned;
  const prefix = word.slice(0, INDEX_PREFIX_LENGTH);
  return prefix.length > 0
    ? prefix
    : value.trim().toLowerCase().slice(0, INDEX_PREFIX_LENGTH);
};

const matches = (candidate: string, value: string, exact: boolean): boolean => {
  const normalizedValue = normalize(value);
  if (normalizedValue.length === 0) return false;
  const normalizedCandidate = normalize(candidate);
  if (exact) return normalizedCandidate === normalizedValue;
  const boundary = '[^\\p{L}\\p{N}]';
  return new RegExp(
    `(^|${boundary})${escapeRegExp(normalizedValue)}($|${boundary})`,
    'u',
  ).test(normalizedCandidate);
};

const toStrings = (value: unknown): string[] => {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap(toStrings);
  if (typeof value === 'string') return [value];
  if (typeof value === 'number' || typeof value === 'boolean') {
    return [String(value)];
  }
  if (typeof value === 'object') {
    const literal = (value as Record<string, unknown>)['@value'];
    if (typeof literal === 'string') return [literal];
  }
  return [];
};

const readValues = async (
  resource: any,
  property: string,
): Promise<string[]> => {
  if (resource === null || typeof resource !== 'object') return [];
  return toStrings(await resource[property]);
};

const matchesAll = async (
  resource: any,
  items: Searchable[],
): Promise<boolean> => {
  for (const item of items) {
    const values = await readValues(resource, item.config.property);
    const exact = item.config.exact === true;
    if (!values.some(candidate => matches(candidate, item.value, exact))) {
      return false;
    }
  }
  return true;
};

const idOf = async (resource: any): Promise<unknown> => {
  if (resource === null || typeof resource !== 'object') return resource;
  const id = await resource['@id'];
  return id ?? resource;
};

const intersect = async (lists: any[][]): Promise<any[]> => {
  if (lists.length === 1) return lists[0];
  const keys = await Promise.all(
    lists.map(list => Promise.all(list.map(idOf))),
  );
  const [firstKeys, ...otherKeys] = keys;
  return lists[0].filter((_, position) =>
    otherKeys.every(other => other.some(key => key === firstKeys[position])),
  );
};

const queryValue = (item: Searchable): string =>
  item.config.exact === true ? item.value.trim() : indexPrefix(item.value);

const singleQuery = (item: Searchable) => ({
  dataSrcIndex: item.config.index,
  dataRdfType: item.config.rdfType,
  filterValues: { [item.config.property]: { value: queryValue(item) } },
  ...(item.config.exact === true
    ? { exactMatchMapping: { [item.config.property]: true } }
    : {}),
});

const conjunctionQuery = (items: Searchable[]) => {
  const filterValues: Record<string, { value: string }> = {};
  const exactMatchMapping: Record<string, boolean> = {};
  for (const item of items) {
    filterValues[item.config.property] = { value: queryValue(item) };
    if (item.config.exact === true) {
      exactMatchMapping[item.config.property] = true;
    }
  }
  return {
    dataSrcIndex: items[0].config.index,
    dataRdfType: items[0].config.rdfType,
    filterValues,
    useConjunction: true,
    ...(Object.keys(exactMatchMapping).length > 0 ? { exactMatchMapping } : {}),
  };
};

const isAddress = (value: string): boolean => {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
};

const toError = (error: unknown, message: string): Error =>
  error instanceof Error ? error : new Error(message, { cause: error });

const outcome = (
  status: PromptSearchStatus,
  fields: ExtractedFields,
  unknownFields: string[],
  resources: any[] = [],
  error?: Error,
): PromptSearchResult => ({
  status,
  resources,
  fields,
  unknownFields,
  ...(error === undefined ? {} : { error }),
});

const selectFields = (
  found: [string, string][],
  fields: PromptSearchFields,
) => {
  const searched: ExtractedFields = {};
  const unknownFields: string[] = [];
  const searchable: Searchable[] = [];
  for (const [field, value] of found) {
    const config = Object.hasOwn(fields, field) ? fields[field] : undefined;
    if (!config) {
      unknownFields.push(field);
      continue;
    }
    searched[field] = value;
    searchable.push({ field, value, config });
  }
  return { searched, unknownFields, searchable };
};

const matching = async (
  candidates: any[],
  items: Searchable[],
): Promise<any[]> => {
  const resources: any[] = [];
  for (const candidate of candidates) {
    if (await matchesAll(candidate, items)) resources.push(candidate);
  }
  return resources;
};

const queryAll = async (
  store: PromptSearchStore,
  items: Searchable[],
): Promise<any[]> => {
  for (const item of items) {
    if (!isAddress(item.config.index)) {
      throw new Error(
        `The index of the field "${item.field}" is not an address: ${item.config.index}`,
      );
    }
  }
  const { index, rdfType } = items[0].config;
  const oneIndex = items.every(
    item => item.config.index === index && item.config.rdfType === rdfType,
  );
  const queryConjunction = store.queryIndexConjunction;
  if (items.length > 1 && oneIndex && typeof queryConjunction === 'function') {
    return queryConjunction.call(store, conjunctionQuery(items));
  }
  const queryIndex = store.queryIndex;
  if (typeof queryIndex !== 'function') {
    throw new Error('The store cannot search an index: queryIndex is missing');
  }
  const lists: any[][] = [];
  for (const item of items) {
    lists.push(await queryIndex.call(store, singleQuery(item)));
  }
  return intersect(lists);
};

export function createPromptSearch({
  store,
  extract,
  fields,
}: PromptSearchOptions): PromptSearch {
  return {
    async search(prompt: string): Promise<PromptSearchResult> {
      let extracted: ExtractedFields;
      try {
        extracted = (await extract(prompt)) ?? {};
      } catch (error) {
        return outcome(
          'error',
          {},
          [],
          [],
          toError(error, 'The prompt could not be read'),
        );
      }

      const found = Object.entries(extracted).filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === 'string' && entry[1].trim().length > 0,
      );
      if (found.length === 0) return outcome('no-field', {}, []);

      const { searched, unknownFields, searchable } = selectFields(
        found,
        fields,
      );
      if (searchable.length === 0) {
        return outcome('no-result', searched, unknownFields);
      }

      try {
        const resources = await matching(
          await queryAll(store, searchable),
          searchable,
        );
        return outcome(
          resources.length > 0 ? 'results' : 'no-result',
          searched,
          unknownFields,
          resources,
        );
      } catch (error) {
        return outcome(
          'error',
          searched,
          unknownFields,
          [],
          toError(error, 'An index could not be searched'),
        );
      }
    },
  };
}
