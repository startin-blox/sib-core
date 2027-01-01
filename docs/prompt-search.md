# Prompt search

`@startinblox/core/prompt-search` searches the [SHACL indexes](./indexing-based-search.md)
of an application from the fields found in a prompt: "a castle in Slovakia"
returns the castles of Slovakia, and neither every castle nor everything in
Slovakia.

The module is an entry of its own, `dist/prompt-search.js`. It holds no index
address and no model: the application gives the store, the fields to search and
the function that reads a prompt.

```js
import { createPromptSearch } from '@startinblox/core/prompt-search';
```

## Creating a search

`createPromptSearch(options)` returns an object with one method,
`search(prompt)`.

| option | type | role |
| --- | --- | --- |
| `store` | a store with `queryIndex`, and `queryIndexConjunction` when available | searches the indexes, for instance `sibStore` of `@startinblox/core/store` |
| `extract` | `(prompt) => fields` or a promise of it | reads the prompt and returns the fields and their values, `{ title: 'castle', country: 'Slovakia' }` |
| `fields` | `{ [field]: { index, rdfType, property, exact? } }` | where each field is searched |

| field option | role |
| --- | --- |
| `index` | address of the index document |
| `rdfType` | RDF type of the resources, e.g. `tc:3DObject` |
| `property` | property the index partitions, e.g. `tc:title` |
| `exact` | `true` when the index partitions by whole values instead of prefixes; `false` by default |

A field that `extract` returns and `fields` does not describe cannot be
searched: it is listed in `unknownFields` instead of being dropped silently.

## Reading a prompt without a model

`extract` is the only place where a model would come in, and it does not have
to: it may read a list of known values, as this one does.

```js
import { createPromptSearch } from '@startinblox/core/prompt-search';
import { sibStore } from '@startinblox/core/store';

const KNOWN_VALUES = {
  title: ['castle', 'fortress', 'palace', 'cathedral'],
  country: ['Croatia', 'Latvia', 'Slovakia', 'Slovenia'],
};

const extract = prompt => {
  const fields = {};
  for (const [field, values] of Object.entries(KNOWN_VALUES)) {
    const found = values.find(value =>
      new RegExp(`\\b${value}\\b`, 'i').test(prompt),
    );
    if (found) fields[field] = found;
  }
  return fields;
};

const search = createPromptSearch({
  store: sibStore,
  extract,
  fields: {
    title: {
      index: 'http://0.0.0.0:3000/examples/data/ai/cypress/3DObjects-index.jsonld',
      rdfType: 'tc:3DObject',
      property: 'tc:title',
    },
    country: {
      index: 'http://0.0.0.0:3000/examples/data/ai/cypress/3DObjects-index.jsonld',
      rdfType: 'tc:3DObject',
      property: 'tc:country',
      exact: true,
    },
  },
});

const result = await search.search('a castle in Slovakia');
```

The indexes of this example are the ones of `examples/data/ai/cypress`, which
`node server.js` serves on `http://0.0.0.0:3000`. An `extract` that calls a
model returns a promise, which the module awaits.

## Reading a prompt with a model

`createModelExtract({ model, tokenizer, labels })` returns an `extract` that
reads the fields of a prompt with an entity recognition model, in the browser.
The three options are required: the module holds neither address nor model.

| option | role |
| --- | --- |
| `model` | address of the `.onnx` file of the model |
| `tokenizer` | address of the directory of its tokenizer, which holds `tokenizer.json` |
| `labels` | labels of the model in the order of its output, e.g. `['O', 'B-title', 'I-title', 'B-country', 'I-country']` |

```js
import { createModelExtract, createPromptSearch } from '@startinblox/core/prompt-search';
import { sibStore } from '@startinblox/core/store';

const search = createPromptSearch({
  store: sibStore,
  extract: createModelExtract({
    model: 'https://cdn.example.org/models/ner_model_quantized.onnx',
    tokenizer: 'https://cdn.example.org/models/ner_tokenizer/',
    labels: ['O', 'B-title', 'I-title', 'B-country', 'I-country'],
  }),
  fields: {
    title: {
      index: 'http://0.0.0.0:3000/examples/data/ai/cypress/3DObjects-index.jsonld',
      rdfType: 'tc:3DObject',
      property: 'tc:title',
    },
    country: {
      index: 'http://0.0.0.0:3000/examples/data/ai/cypress/3DObjects-index.jsonld',
      rdfType: 'tc:3DObject',
      property: 'tc:country',
      exact: true,
    },
  },
});
```

The model runs with `@huggingface/transformers`, which is an optional peer
dependency: an application that never reads a prompt with a model neither
downloads nor installs it, since it is imported on the first prompt only. An
application that does install it — `npm install @huggingface/transformers` — or
maps it in an import map, as `examples/ai/prompt-search-model.html` does, gets
the model and its tokenizer downloaded once, even when two searches start at the
same time; a load that failed can be tried again. Without the library, the
first prompt fails with an error that says what to install.

Both label forms are read. The tokens a value is made of are joined with a
space, and the pieces of a word — the ones that start with `##` — without one,
so `B-title` on `euro`, `I-title` on `##pe` and `##an` gives `european`. A
label found twice keeps its first value, and the labels of a token that are
neither `B-` nor `I-`, `O` for instance, end the value they follow. The number
of labels must be the one of the model: a prompt read with another list fails
instead of reading values that do not exist.

`cypress/e2e/unit/prompt-search-model.cy.ts` runs these rules against a fake
library, without downloading anything.

## What a search returns

```typescript
interface PromptSearchResult {
  status: 'results' | 'no-result' | 'no-field' | 'error';
  resources: any[];            // the resources of the store, empty unless `results`
  fields: Record<string, string>;   // the fields that were searched
  unknownFields: string[];     // the fields found in the prompt without configuration
  error?: Error;               // set when the status is `error`
}
```

| status | meaning |
| --- | --- |
| `no-field` | `extract` found no field in the prompt |
| `no-result` | fields were found, and no resource matches them all |
| `results` | `resources` holds the resources that match every field |
| `error` | `extract` or an index failed; `error` holds the failure |

An index that cannot be read is an `error`, never a `no-result`. So is a field
whose `index` is not an address, a store without `queryIndex`, and an `extract`
that throws.

## How the resources are selected

- **Every field must match.** When the fields share one index and one RDF type
  they are asked in one `queryIndexConjunction` call; otherwise every index is
  queried, one after the other, and only the resources found by all of them are
  kept. The first index that fails gives an `error`.
- **An index is searched with the first 3 letters** of the value — the first 3
  letters of its first word of at least 3 letters —, which is how the index
  entries partition their resources, as
  [indexing-based search](./indexing-based-search.md#4-pattern-matching)
  describes. A resource is only a candidate when its index entry carries that
  prefix. An `exact` field is the exception: its index partitions by whole
  values, so it is asked for the whole value.
- **Every answer is checked against the whole value**, without regard to case
  or accents. A field that is not `exact` keeps the resources whose property
  holds the value as a whole word; an `exact` field keeps the ones whose
  property equals it. A value that shares only its first 3 letters with the
  entries of an index, `casket` against the `cas` entries, matches nothing.

`cypress/e2e/unit/prompt-search.cy.ts` runs these rules against the example
indexes of the repository, with a fake `extract`.
