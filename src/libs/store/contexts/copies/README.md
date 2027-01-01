# Copies of well-known JSON-LD contexts

The store answers these URLs from the copies of this directory, so that a
resource which refers to them is displayed without reaching those servers. The
URLs stay identifiers: neither the data, the prefixes nor the vocabularies
change.

`npm run refresh-contexts` downloads them again. Biome formats the copies, so
they are not byte for byte what the servers answer.

| Copy              | Fetched from                                        | Licence                                                                                                                                              |
| ----------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `owl-context.json` | https://cdn.startinblox.com/owl/context.jsonld      | Published by Startin'blox, which publishes this package under the MIT licence (`LICENSE` at the root). The document itself states no licence.          |
| `dcat3.json`      | https://www.w3.org/ns/dcat3.jsonld                  | Part of the DCAT 3 vocabulary of the W3C, a recommendation of 2024, published under the [W3C Software and Document Notice and License (2023)](https://www.w3.org/copyright/software-license-2023/). |
