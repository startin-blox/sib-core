const DIR = 'cypress/downloads/check-platform';

/** Run the check on an entry which imports a file with the given source */
const check = (source: string) => {
  cy.writeFile(`${DIR}/entry.ts`, "import './imported.ts';\n");
  cy.writeFile(`${DIR}/imported.ts`, `${source}\nexport {};\n`);
  return cy.exec(`node scripts/check-platform.mjs ${DIR}/entry.ts`, {
    failOnNonZeroExit: false,
  });
};

describe('platform check', () => {
  after(() => {
    cy.exec(`rm -rf ${DIR}`);
  });

  it('passes on the store', () => {
    cy.exec('node scripts/check-platform.mjs').its('code').should('equal', 0);
  });

  const uses = {
    window: 'window.addEventListener("load", () => {});',
    document: 'document.body.append("a");',
    localStorage: 'localStorage.getItem("a");',
    sessionStorage: 'globalThis.sessionStorage.getItem("a");',
    navigator: 'const { navigator } = globalThis; console.log(navigator);',
  };
  for (const [name, source] of Object.entries(uses)) {
    it(`fails on a use of ${name} in an imported file`, () => {
      check(source).then(result => {
        expect(result.code).to.equal(1);
        expect(result.stderr).to.contain(`imported.ts:1 uses \`${name}\``);
      });
    });
  }

  it('follows dynamic imports', () => {
    cy.writeFile(`${DIR}/lazy.ts`, 'export const title = document.title;\n');
    check("import('./lazy.ts');").then(result => {
      expect(result.code).to.equal(1);
      expect(result.stderr).to.contain('lazy.ts:1 uses `document`');
    });
  });

  it('accepts local names, properties, types and comments', () => {
    check(`
      // window.document
      const document = { window: 1 };
      const other: typeof localStorage | null = null;
      console.log(document.window, other);
    `)
      .its('code')
      .should('equal', 0);
  });
});
