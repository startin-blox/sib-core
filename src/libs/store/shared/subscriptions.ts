/** Called with the id of the resource which changed */
export type StoreSubscriber = (id: string) => void;

/**
 * The subscribers of a store, by resource id. Ids are matched exactly, and
 * nothing is kept for an id once its last subscription ended.
 */
export class Subscriptions {
  private byId = new Map<string, Set<StoreSubscriber>>();

  /** Number of ids with at least one subscriber */
  get size(): number {
    return this.byId.size;
  }

  subscribe(id: string, callback: StoreSubscriber): () => void {
    // A function of its own: the same callback can subscribe twice
    const subscriber: StoreSubscriber = changed => callback(changed);
    const subscribers = this.byId.get(id) ?? new Set<StoreSubscriber>();
    this.byId.set(id, subscribers.add(subscriber));
    return () => {
      if (!subscribers.delete(subscriber)) return;
      if (subscribers.size === 0) this.byId.delete(id);
    };
  }

  /** Call the subscribers of these ids, after the current task */
  notify(ids: string[]) {
    for (const id of new Set(ids)) {
      const subscribers = this.byId.get(id);
      for (const subscriber of subscribers ?? []) {
        queueMicrotask(() => {
          // Its subscription may have ended in the meantime
          if (!subscribers?.has(subscriber)) return;
          try {
            subscriber(id);
          } catch (error) {
            console.error(id, error);
          }
        });
      }
    }
  }
}
