/** What the loaders of indexes need from the store which asks for them. */
export interface IndexStore {
  headers?: object;
  fetchAuthn(iri: string, options: RequestInit): Promise<Response>;
}
