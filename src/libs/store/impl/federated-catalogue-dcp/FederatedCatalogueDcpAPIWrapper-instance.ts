import { FederatedCatalogueDcpAPIWrapper } from './FederatedCatalogueDcpAPIWrapper.ts';

type Instances = Map<string, FederatedCatalogueDcpAPIWrapper>;

const anonymousInstances: Instances = new Map();
// One set per fetch function: a store must never send its requests with the
// one of another store
const fetchInstances = new WeakMap<typeof fetch, Instances>();

export function getFederatedCatalogueDcpAPIWrapper(
  baseUrl: string,
  fetchImpl?: typeof fetch,
  apiKey?: string,
): FederatedCatalogueDcpAPIWrapper {
  const resolvedFetch = fetchImpl ?? fetch.bind(globalThis);
  let instances = fetchImpl
    ? fetchInstances.get(fetchImpl)
    : anonymousInstances;
  if (!instances) {
    instances = new Map();
    fetchInstances.set(fetchImpl as typeof fetch, instances);
  }
  const key = `${baseUrl}::${apiKey ?? ''}`;
  let inst = instances.get(key);
  if (!inst) {
    inst = new FederatedCatalogueDcpAPIWrapper(baseUrl, resolvedFetch, {
      apiKey,
    });
    instances.set(key, inst);
  }
  return inst;
}
