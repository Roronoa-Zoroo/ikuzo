import { HttpError } from "./errors";

const MAX_RETRIES = 3;
const DEFAULT_RETRY_MS = 2000;
/** A long Retry-After would freeze the screen; give up and let the caller retry later instead. */
const MAX_RETRY_MS = 10_000;
const MS_PER_SECOND = 1000;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;

const readBody = async (response: Response): Promise<string> => {
  try {
    return await response.text();
  } catch {
    return "";
  }
};

const sleep = async (ms: number): Promise<void> => {
  // Wrapping setTimeout is the one place a Promise has to be constructed by hand.
  // oxlint-disable-next-line promise/avoid-new
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
};

/**
 * Typed view of an API payload. The upstream APIs are not validated at runtime;
 * callers describe the fields they read and treat everything as optional where it can be missing.
 */
// T is the caller-declared payload shape, so it only appears in the return type.
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters
export const parseJson = <T>(text: string): T => {
  const value: unknown = JSON.parse(text);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return value as T;
};

export const readJson = async <T>(response: Response): Promise<T> => parseJson<T>(await response.text());

/** How a request is queued, and when to forget about it. */
export interface RequestOptions {
  /** "first": what the user just opened. "last": work in the background. Otherwise in between. */
  priority?: "first" | "last";
  /** Nobody waits for the answer any more: a queued request is dropped, a running one is stopped. */
  signal?: AbortSignal;
}

export class RequestCancelledError extends Error {
  constructor() {
    super("The request was cancelled");
    this.name = "RequestCancelledError";
  }
}

const RANKS = { first: 0, last: 2, normal: 1 } as const;

interface Waiting {
  rank: number;
  start: () => void;
}

/**
 * Spaces requests at least `intervalMs` apart. Public anime APIs ban clients that burst
 * (AniList: ~30-90/min, AniDB: 1 per 2s).
 *
 * When several wait, the most urgent goes next (in order of arrival among equals), so a show
 * opened while a whole list refreshes does not wait for that list.
 */
export const createRateLimiter = (intervalMs: number) => {
  const waiting: Waiting[] = [];
  let lastStart = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = (): void => {
    if (timer !== undefined || waiting.length === 0) {
      return;
    }
    // Between 0 and the interval, also when the phone's clock was changed meanwhile.
    const delay = Math.min(intervalMs, Math.max(0, lastStart + intervalMs - Date.now()));
    timer = setTimeout(() => {
      timer = undefined;
      const next = waiting.shift();
      if (next !== undefined) {
        lastStart = Date.now();
        next.start();
      }
      schedule();
    }, delay);
  };

  /** Resolves when it is this request's turn. */
  const turn = async (rank: number, signal: AbortSignal | undefined): Promise<void> => {
    if (waiting.length === 0 && Date.now() - lastStart >= intervalMs) {
      lastStart = Date.now();
      return;
    }
    // oxlint-disable-next-line promise/avoid-new
    await new Promise<void>((resolve, reject) => {
      const item: Waiting = { rank, start: resolve };
      const cancel = () => {
        const index = waiting.indexOf(item);
        if (index !== -1) {
          waiting.splice(index, 1);
          reject(new RequestCancelledError());
        }
      };
      item.start = () => {
        signal?.removeEventListener("abort", cancel);
        resolve();
      };
      signal?.addEventListener("abort", cancel);
      const after = waiting.findIndex((other) => other.rank > rank);
      waiting.splice(after === -1 ? waiting.length : after, 0, item);
      schedule();
    });
  };

  return async <T>(task: () => Promise<T>, { priority, signal }: RequestOptions = {}): Promise<T> => {
    if (signal?.aborted === true) {
      throw new RequestCancelledError();
    }
    await turn(RANKS[priority ?? "normal"], signal);
    return await task();
  };
};

/** Milliseconds to wait before the next attempt, or undefined when the server asks for too long. */
const retryDelay = (response: Response, attempt: number): number | undefined => {
  const header = Number(response.headers.get("retry-after"));
  const delay = Number.isFinite(header) && header > 0 ? header * MS_PER_SECOND : DEFAULT_RETRY_MS * (attempt + 1);
  return delay > MAX_RETRY_MS ? undefined : delay;
};

/** A server that has not answered by now is treated as unreachable instead of hanging the screen. */
const REQUEST_TIMEOUT_MS = 8000;
/** Without a connection there is little to wait for. A try is still made, as the phone may be wrong. */
const OFFLINE_TIMEOUT_MS = 2000;

let timeoutMs = REQUEST_TIMEOUT_MS;

/**
 * Tells requests whether the phone has a connection. A request sent just after losing it can go out
 * over the old connection and would otherwise wait for the whole timeout.
 */
export const setConnected = (connected: boolean): void => {
  timeoutMs = connected ? REQUEST_TIMEOUT_MS : OFFLINE_TIMEOUT_MS;
};

/**
 * fetch that gives up when there is no answer in time, without retries (for APIs that ban retrying
 * clients). `patienceMs` gives up sooner, where something else can answer instead.
 */
export const fetchWithTimeout = async (
  url: string,
  init?: RequestInit,
  patienceMs = Number.POSITIVE_INFINITY
): Promise<Response> => {
  const cancelled = init?.signal ?? undefined;
  const limit = Math.min(timeoutMs, patienceMs);
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
  };
  const timer = setTimeout(stop, limit);
  cancelled?.addEventListener("abort", stop);
  try {
    if (cancelled?.aborted === true) {
      throw new RequestCancelledError();
    }
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (cancelled?.aborted === true) {
      throw new RequestCancelledError();
    }
    if (controller.signal.aborted) {
      throw new Error(`No answer from ${new URL(url).host} within ${limit / MS_PER_SECOND}s`, {
        cause: error,
      });
    }
    throw error;
  } finally {
    clearTimeout(timer);
    cancelled?.removeEventListener("abort", stop);
  }
};

/** fetch with a timeout and retries on 429 / 5xx, honouring Retry-After. */
export const fetchWithRetry = async (url: string, init?: RequestInit): Promise<Response> => {
  for (let attempt = 0; ; attempt += 1) {
    // Retries must run one after another, so awaiting inside the loop is intended.
    // oxlint-disable-next-line no-await-in-loop
    const response = await fetchWithTimeout(url, init);
    const retryable = response.status === HTTP_TOO_MANY_REQUESTS || response.status >= HTTP_SERVER_ERROR;
    const delay = retryable && attempt < MAX_RETRIES ? retryDelay(response, attempt) : undefined;
    if (response.ok) {
      return response;
    }
    if (delay === undefined) {
      // oxlint-disable-next-line no-await-in-loop
      throw new HttpError(response.status, url, await readBody(response));
    }
    // oxlint-disable-next-line no-await-in-loop
    await sleep(delay);
  }
};
