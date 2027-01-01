import type { IStore, Resource } from './types.ts';

export type ResourceState =
  | { status: 'loading' }
  /** No resource for this id, or a container without items */
  | { status: 'empty'; resource: Resource | null; stale?: boolean }
  /** `stale`: cached data which is out of date */
  | { status: 'ready'; resource: Resource; stale?: boolean }
  | { status: 'error'; error: unknown };

async function toState(resource: any): Promise<ResourceState> {
  if (!resource) return { status: 'empty', resource: null };
  const items =
    typeof resource.isContainer === 'function'
      ? resource.isContainer()
        ? ((await resource.listPredicate) ?? [])
        : undefined
      : resource['ldp:contains'];
  const empty = Array.isArray(items) && items.length === 0;
  return { status: empty ? 'empty' : 'ready', resource };
}

/**
 * Load a resource and follow its changes, without any UI framework.
 *
 * @param store - store of the resource
 * @param id - id of the resource
 * @param onState - called with `loading`, then with a state after the load and
 * after each change of the resource
 * @returns a function which ends the binding: `onState` is not called anymore
 */
export function bindResource(
  store: IStore<any>,
  id: string,
  onState: (state: ResourceState) => void,
): () => void {
  let active = true;
  let latest = 0;

  const report = (state: ResourceState) => {
    if (!active) return;
    try {
      onState(state);
    } catch (error) {
      console.error(id, error);
    }
  };

  const load = async () => {
    if (!active) return;
    const turn = ++latest;
    let state: ResourceState;
    try {
      const resource = store.loadResource
        ? await store.loadResource(id)
        : ((await store.get(id)) ?? (await store.getData({ id })));
      state = await toState(resource);
      if (
        (state.status === 'ready' || state.status === 'empty') &&
        store.isStale?.(id)
      )
        state = { ...state, stale: true };
    } catch (error) {
      state = { status: 'error', error };
    }
    // A change which came during this load started a more recent one
    if (turn === latest) report(state);
  };

  // Subscribe before loading, not to miss a change made during the load
  const unsubscribe = store.subscribe(id, load);
  report({ status: 'loading' });
  load();

  return () => {
    active = false;
    unsubscribe();
  };
}
