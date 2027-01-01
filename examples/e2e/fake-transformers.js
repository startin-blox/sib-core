globalThis.fakeLibraryLoaded = true;

const vocabulary = [];
const ids = new Map();
const sequences = new Map();

const library = () => globalThis.fakeLibrary;

const idOf = token => {
  if (!ids.has(token)) {
    vocabulary.push(token);
    ids.set(token, vocabulary.length - 1);
  }
  return ids.get(token);
};

const load = (name, id, options, instance) => {
  const state = library();
  state.loads.push({ name, id, options });
  if (state.failures.includes(name)) {
    state.failures.splice(state.failures.indexOf(name), 1);
    return Promise.reject(
      new Error(`The fake library could not load the ${name}`),
    );
  }
  return Promise.resolve(instance);
};

const tokenizer = () => {
  const tokenize = prompt => {
    const answer = library().answers[prompt];
    if (!answer) {
      throw new Error(`The fake library has no answer for "${prompt}"`);
    }
    const input = answer.tokens.map(idOf);
    sequences.set(input.join(','), answer.labels);
    return {
      input_ids: { data: input },
      attention_mask: { data: input.map(() => 1) },
      token_type_ids: { data: input.map(() => 0) },
    };
  };
  tokenize.decode = ([id]) => vocabulary[Number(id)] ?? '';
  return tokenize;
};

const model = () => inputs => {
  const state = library();
  const input = Array.from(inputs.input_ids.data, Number);
  const labels = sequences.get(input.join(','));
  if (!labels) {
    throw new Error('The fake library has no labels for these tokens');
  }
  const width = state.labels.length;
  const data = new Float32Array(labels.length * width);
  for (const [position, label] of labels.entries()) {
    const index = state.labels.indexOf(label);
    if (index < 0) {
      throw new Error(`The fake library has no label "${label}"`);
    }
    data[position * width + index] = 1;
  }
  return Promise.resolve({ logits: { dims: [1, labels.length, width], data } });
};

export const AutoTokenizer = {
  from_pretrained: (id, options) => load('tokenizer', id, options, tokenizer()),
};

export const AutoModel = {
  from_pretrained: (id, options) => load('model', id, options, model()),
};
