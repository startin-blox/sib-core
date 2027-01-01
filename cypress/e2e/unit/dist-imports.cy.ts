const DIST_IMPORTS = [
  '@startinblox/core/dist/store.js',
  '@startinblox/core/dist/index.js',
  '@startinblox/core/prompt-search',
];

describe('package dist imports', () => {
  it('resolves to existing files after a build', () => {
    const script = `
      import { existsSync } from "node:fs";
      import { fileURLToPath } from "node:url";
      const specifiers = ${JSON.stringify(DIST_IMPORTS)};
      for (const specifier of specifiers) {
        const resolved = import.meta.resolve(specifier);
        if (!existsSync(fileURLToPath(resolved))) {
          throw new Error(specifier + " resolved to a missing file: " + resolved);
        }
      }
    `;
    cy.exec(`node --input-type=module -e '${script}'`)
      .its('code')
      .should('equal', 0);
  });
});
