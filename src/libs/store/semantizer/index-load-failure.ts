/**
 * The failure of the load of an index, whatever its level in the index tree.
 */
export class IndexLoadError extends Error {
  /** The address of the index which could not be loaded. */
  readonly address: string;
  /** The status of the answer, 0 when the request gave no answer. */
  readonly status: number;

  constructor(address: string, status: number, reason = '') {
    super(
      `The index ${address} could not be loaded: HTTP ${status}${reason ? ` (${reason})` : ''}`,
    );
    this.name = 'IndexLoadError';
    this.address = address;
    this.status = status;
  }
}

/**
 * How a search hears about the failures of the loads of its indexes. The
 * strategies of the semantizer swallow the errors of the loads they do
 * themselves: each search gives a listener to its own loaders.
 */
export type IndexLoadFailureListener = (error: IndexLoadError) => void;

/**
 * Build the error of a failed load of an index, tell the listener about it
 * and give it back, so that the loader can throw it.
 */
export function indexLoadFailure(
  address: string,
  response?: { status?: number },
  reason = '',
  listener?: IndexLoadFailureListener,
): IndexLoadError {
  const error = new IndexLoadError(address, response?.status ?? 0, reason);
  listener?.(error);
  return error;
}

/**
 * Ask for an index and read its answer. Anything which fails gives an
 * `IndexLoadError` with the address and the status, instead of an index which
 * looks empty.
 * @param address - the address of the index
 * @param request - how the index is asked for
 * @param listener - told about the failure
 */
export async function readIndexAnswer(
  address: string,
  request: () => Promise<Response>,
  listener?: IndexLoadFailureListener,
): Promise<{ response: Response; text: string }> {
  let response: Response | undefined;
  try {
    response = await request();
    if (!response?.ok) {
      throw indexLoadFailure(address, response, '', listener);
    }
    return { response, text: await response.text() };
  } catch (error) {
    throw error instanceof IndexLoadError
      ? error
      : indexLoadFailure(
          address,
          response,
          `the request failed: ${error}`,
          listener,
        );
  }
}
