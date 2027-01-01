/**
 * The `extract` of the prompt search that reads a prompt with a model:
 * `dist/prompt-search.js`, against the fake library that
 * `examples/e2e/prompt-search-fake-library.html` maps with an import map, so
 * that nothing is downloaded.
 */

const MODEL = 'https://models.example/search/ner_model.onnx';
const TOKENIZER = 'https://models.example/search/ner_tokenizer/';
const LABELS = ['O', 'B-title', 'I-title', 'B-country', 'I-country'];

const CASTLE = {
  tokens: ['[CLS]', 'a', 'castle', '[SEP]'],
  labels: ['O', 'O', 'B-title', 'O'],
};

const createExtract = (win: any, options: any = {}) =>
  win.promptSearch.createModelExtract({
    model: MODEL,
    tokenizer: TOKENIZER,
    labels: [...LABELS],
    ...options,
  });

const scripted = (win: any, answers: Record<string, unknown>) => {
  win.fakeLibrary = {
    labels: [...LABELS],
    answers,
    failures: [],
    loads: [],
  };
  return win.fakeLibrary;
};

const failureOf = async (run: () => Promise<unknown>): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const thrownBy = (run: () => unknown): any => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

const loadsOf = (library: any, name: string) =>
  library.loads.filter((load: any) => load.name === name);

describe('prompt search with a model', () => {
  beforeEach(() => {
    cy.visit('/examples/e2e/prompt-search-fake-library.html');
  });

  it('loads the library on the first prompt only', () => {
    cy.window().then(async (win: any) => {
      const library = scripted(win, { 'a castle': CASTLE });
      const extract = createExtract(win);

      expect(win.fakeLibraryLoaded).to.equal(undefined);
      expect(library.loads).to.deep.equal([]);

      expect(await extract('a castle')).to.deep.equal({ title: 'castle' });
      expect(win.fakeLibraryLoaded).to.equal(true);
      expect(loadsOf(library, 'tokenizer')).to.have.length(1);
      expect(loadsOf(library, 'model')).to.have.length(1);
    });
  });

  it('loads the model and the tokenizer from the addresses it is given', () => {
    cy.window().then(async (win: any) => {
      const library = scripted(win, { 'a castle': CASTLE });

      await createExtract(win)('a castle');

      const [[tokenizerLoad], [modelLoad]] = [
        loadsOf(library, 'tokenizer'),
        loadsOf(library, 'model'),
      ];
      expect(
        `${tokenizerLoad.options.env.remoteHost}${tokenizerLoad.options.env.remotePathTemplate}/tokenizer.json`,
      ).to.equal('https://models.example/search/ner_tokenizer/tokenizer.json');
      expect(
        `${modelLoad.options.env.remoteHost}${modelLoad.options.env.remotePathTemplate}/${modelLoad.options.model_file_name}.onnx`,
      ).to.equal('https://models.example/search/ner_model.onnx');
    });
  });

  it('reads both label forms, and joins the words of a value', () => {
    cy.window().then(async (win: any) => {
      scripted(win, {
        'a castle of Bratislava in Slovakia': {
          tokens: [
            '[CLS]',
            'a',
            'castle',
            'of',
            'bratislava',
            'in',
            'slovakia',
            '[SEP]',
          ],
          labels: [
            'O',
            'O',
            'B-title',
            'I-title',
            'I-title',
            'O',
            'B-country',
            'O',
          ],
        },
      });

      const fields = await createExtract(win)(
        'a castle of Bratislava in Slovakia',
      );

      expect(fields).to.deep.equal({
        title: 'castle of bratislava',
        country: 'slovakia',
      });
    });
  });

  it('joins the pieces of a word', () => {
    cy.window().then(async (win: any) => {
      scripted(win, {
        'a cathedral in Slovakia': {
          tokens: [
            '[CLS]',
            'a',
            'cat',
            '##he',
            '##dral',
            'in',
            '##slov',
            '##akia',
            '[SEP]',
          ],
          labels: [
            'O',
            'O',
            'B-title',
            'I-title',
            'I-title',
            'O',
            'B-country',
            'I-country',
            'O',
          ],
        },
      });

      const fields = await createExtract(win)('a cathedral in Slovakia');

      expect(fields).to.deep.equal({
        title: 'cathedral',
        country: 'slovakia',
      });
    });
  });

  it('keeps the two values of a prompt, and the first of a label found twice', () => {
    cy.window().then(async (win: any) => {
      scripted(win, {
        'a castle or a fortress in Slovakia': {
          tokens: [
            '[CLS]',
            'a',
            'castle',
            'or',
            'a',
            'fortress',
            'in',
            'slovakia',
            '[SEP]',
          ],
          labels: [
            'O',
            'O',
            'B-title',
            'O',
            'O',
            'B-title',
            'O',
            'B-country',
            'O',
          ],
        },
      });

      const fields = await createExtract(win)(
        'a castle or a fortress in Slovakia',
      );

      expect(fields).to.deep.equal({
        title: 'castle',
        country: 'slovakia',
      });
    });
  });

  it('requires the model, the tokenizer and the labels', () => {
    cy.window().then((win: any) => {
      const withoutModel = thrownBy(() =>
        createExtract(win, { model: undefined }),
      );
      const withoutTokenizer = thrownBy(() =>
        createExtract(win, { tokenizer: '' }),
      );
      const withoutLabels = thrownBy(() => createExtract(win, { labels: [] }));
      const relativeModel = thrownBy(() =>
        createExtract(win, { model: 'search/ner_model.onnx' }),
      );
      const otherModel = thrownBy(() =>
        createExtract(win, { model: 'https://models.example/search/ner.bin' }),
      );

      expect(String(withoutModel?.message)).to.contain(
        'model address is required',
      );
      expect(String(withoutTokenizer?.message)).to.contain(
        'tokenizer address is required',
      );
      expect(String(withoutLabels?.message)).to.contain('labels are required');
      expect(String(relativeModel?.message)).to.contain(
        'model address is not an address',
      );
      expect(String(otherModel?.message)).to.contain(
        'model address is not an .onnx file',
      );
      expect(win.fakeLibraryLoaded).to.equal(undefined);
    });
  });

  it('refuses labels the model does not have', () => {
    cy.window().then(async (win: any) => {
      scripted(win, { 'a castle': CASTLE });
      const extract = createExtract(win, { labels: ['O', 'B-title'] });

      const failure = await failureOf(() => extract('a castle'));

      expect(failure).to.exist;
      expect(String(failure.message)).to.contain(
        'gives 5 labels, and 2 were given',
      );
    });
  });

  it('says what to install when the library is missing', () => {
    cy.visit('/examples/e2e/prompt-search.html');
    cy.window().then(async (win: any) => {
      const extract = createExtract(win);

      const failure = await failureOf(() => extract('a castle'));

      expect(failure).to.exist;
      expect(String(failure.message)).to.contain('@huggingface/transformers');
      expect(String(failure.message)).to.contain('npm install');
    });
  });

  it('tries a failed load again', () => {
    cy.window().then(async (win: any) => {
      const library = scripted(win, { 'a castle': CASTLE });
      library.failures.push('tokenizer');
      const extract = createExtract(win);

      const failure = await failureOf(() => extract('a castle'));

      expect(failure).to.exist;
      expect(String(failure.message)).to.contain(
        'could not load the tokenizer',
      );
      expect(loadsOf(library, 'tokenizer')).to.have.length(1);

      expect(await extract('a castle')).to.deep.equal({ title: 'castle' });
      expect(loadsOf(library, 'tokenizer')).to.have.length(2);
      expect(loadsOf(library, 'model')).to.have.length(2);
    });
  });

  it('downloads once when two loads start at the same time', () => {
    cy.window().then(async (win: any) => {
      const library = scripted(win, { 'a castle': CASTLE });
      const first = createExtract(win);
      const second = createExtract(win);

      const [one, other] = await Promise.all([
        first('a castle'),
        second('a castle'),
      ]);

      expect(one).to.deep.equal({ title: 'castle' });
      expect(other).to.deep.equal(one);
      expect(loadsOf(library, 'tokenizer')).to.have.length(1);
      expect(loadsOf(library, 'model')).to.have.length(1);
    });
  });
});
