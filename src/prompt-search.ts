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

export interface ModelExtractOptions {
  model: string;
  tokenizer: string;
  labels: string[];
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

interface TransformersTokenizer {
  (prompt: string): { input_ids: { data: ArrayLike<bigint | number> } };
  decode(ids: number[]): string;
}

type TransformersModel = (inputs: unknown) => Promise<{
  logits: { dims: number[]; data: ArrayLike<number> };
}>;

interface TransformersLoading {
  env: { remoteHost: string; remotePathTemplate: string };
}

interface TransformersLibrary {
  AutoTokenizer: {
    from_pretrained(
      id: string,
      options: TransformersLoading,
    ): Promise<TransformersTokenizer>;
  };
  AutoModel: {
    from_pretrained(
      id: string,
      options: TransformersLoading & {
        config: { model_type: string };
        model_file_name: string;
        subfolder: string;
        dtype: string;
        device: string;
      },
    ): Promise<TransformersModel>;
  };
}

interface Address {
  key: string;
  host: string;
  directory: string;
  name: string;
}

interface LoadedModel {
  tokenizer: TransformersTokenizer;
  model: TransformersModel;
}

const TRANSFORMERS = '@huggingface/transformers';
const REPOSITORY = 'prompt-search-model';
const PIECE = '##';
const ONNX = '.onnx';

const downloaded = new Map<string, Promise<LoadedModel>>();

const addressOf = (value: string, role: string): Address => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`The ${role} address is required`);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`The ${role} address is not an address: ${value}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`The ${role} address is not an http address: ${value}`);
  }
  const segments = url.pathname
    .split('/')
    .filter(segment => segment.length > 0);
  const name = segments.pop() ?? '';
  if (name.length === 0) {
    throw new Error(`The ${role} address has no ${role}: ${value}`);
  }
  return {
    key: `${url.origin}/${segments.join('/')}/${name}`,
    host: `${url.origin}/`,
    directory: segments.join('/'),
    name,
  };
};

const labelsOf = (labels: string[]): string[] => {
  const read = Array.isArray(labels) ? labels : [];
  if (
    read.length === 0 ||
    read.some(label => typeof label !== 'string' || label.trim().length === 0)
  ) {
    throw new Error(
      'The labels are required: give one label for each value the model gives',
    );
  }
  return [...read];
};

const download = async (
  model: Address,
  tokenizer: Address,
): Promise<LoadedModel> => {
  let library: TransformersLibrary;
  try {
    library = (await import(
      '@huggingface/transformers'
    )) as unknown as TransformersLibrary;
  } catch (error) {
    throw new Error(
      `Reading a prompt with a model needs ${TRANSFORMERS}, which was not found: install it with "npm install ${TRANSFORMERS}", or map ${TRANSFORMERS} in an import map`,
      { cause: error },
    );
  }
  const [tokenizerInstance, modelInstance] = await Promise.all([
    library.AutoTokenizer.from_pretrained(REPOSITORY, {
      env: {
        remoteHost: tokenizer.host,
        remotePathTemplate: [tokenizer.directory, tokenizer.name]
          .filter(part => part.length > 0)
          .join('/'),
      },
    }),
    library.AutoModel.from_pretrained(REPOSITORY, {
      config: { model_type: 'custom' },
      model_file_name: model.name.slice(0, -ONNX.length),
      subfolder: '',
      dtype: 'fp32',
      device: 'wasm',
      env: {
        remoteHost: model.host,
        remotePathTemplate: model.directory,
      },
    }),
  ]);
  return { tokenizer: tokenizerInstance, model: modelInstance };
};

const load = (model: Address, tokenizer: Address): Promise<LoadedModel> => {
  const key = `${model.key}\n${tokenizer.key}`;
  const pending = downloaded.get(key);
  if (pending) return pending;
  const loading = download(model, tokenizer).catch(error => {
    downloaded.delete(key);
    throw error;
  });
  downloaded.set(key, loading);
  return loading;
};

const bestLabel = (
  data: ArrayLike<number>,
  position: number,
  count: number,
): number => {
  let best = 0;
  for (let label = 1; label < count; label++) {
    if (data[position * count + label] > data[position * count + best]) {
      best = label;
    }
  }
  return best;
};

const predict = (
  logits: { dims: number[]; data: ArrayLike<number> },
  labels: string[],
): string[] => {
  const { dims, data } = logits;
  if (!Array.isArray(dims) || dims.length !== 3) {
    throw new Error('The model gave no label for the tokens of the prompt');
  }
  if (dims[2] !== labels.length) {
    throw new Error(
      `The model gives ${dims[2]} labels, and ${labels.length} were given`,
    );
  }
  const found: string[] = [];
  for (let position = 0; position < dims[1]; position++) {
    found.push(labels[bestLabel(data, position, dims[2])]);
  }
  return found;
};

const fieldOf = (label: string): string => {
  const separator = label.indexOf('-');
  if (separator < 1) return '';
  const prefix = label.slice(0, separator);
  const field = label.slice(separator + 1);
  return (prefix === 'B' || prefix === 'I') && field.length > 0 ? field : '';
};

const readFields = (tokens: string[], labels: string[]): ExtractedFields => {
  const fields: ExtractedFields = {};
  let open: { field: string; words: string[]; word: string } | undefined;
  const close = () => {
    if (!open) return;
    const words =
      open.word.length > 0 ? [...open.words, open.word] : open.words;
    const value = words.join(' ');
    if (value.length > 0 && !Object.hasOwn(fields, open.field)) {
      fields[open.field] = value;
    }
    open = undefined;
  };
  for (
    let position = 0;
    position < Math.min(tokens.length, labels.length);
    position++
  ) {
    const token = tokens[position].trim();
    if (token.length === 0) continue;
    const field = fieldOf(labels[position]);
    if (field.length === 0) {
      close();
      continue;
    }
    if (!open || open.field !== field || labels[position].startsWith('B-')) {
      close();
      open = { field, words: [], word: '' };
    }
    if (token.startsWith(PIECE)) {
      open.word += token.slice(PIECE.length);
    } else if (open.word.length > 0) {
      open.words.push(open.word);
      open.word = token;
    } else {
      open.word = token;
    }
  }
  close();
  return fields;
};

export function createModelExtract({
  model,
  tokenizer,
  labels,
}: ModelExtractOptions): ExtractFields {
  const modelAddress = addressOf(model, 'model');
  if (!modelAddress.name.endsWith(ONNX)) {
    throw new Error(`The model address is not an ${ONNX} file: ${model}`);
  }
  const tokenizerAddress = addressOf(tokenizer, 'tokenizer');
  const names = labelsOf(labels);
  return async (prompt: string): Promise<ExtractedFields> => {
    const loaded = await load(modelAddress, tokenizerAddress);
    const encoded = loaded.tokenizer(prompt);
    const tokens = Array.from(encoded.input_ids.data, id =>
      loaded.tokenizer.decode([Number(id)]),
    );
    const { logits } = await loaded.model(encoded);
    return readFields(tokens, predict(logits, names));
  };
}
