interface SessionListOptions<T> {
  loading: HTMLElement;
  error: HTMLElement;
  errorMessage: HTMLElement;
  empty: HTMLElement;
  list: HTMLElement;
  retry: HTMLButtonElement;
  heading: HTMLElement;
  actions?: HTMLElement;
  read: () => Promise<readonly T[]>;
  render: (items: readonly T[]) => void;
  failureMessage: string;
}

/** Recover one read-only session list without touching the other list or repeating a mutation. */
export function createSessionListLoader<T>(options: SessionListOptions<T>): () => Promise<void> {
  let active: Promise<void> | undefined;
  let refreshRequested = false;
  const doc = options.retry.ownerDocument;

  async function readOne(isRetry: boolean): Promise<void> {
    const ownedFocus = isRetry && doc.activeElement === options.retry;
    let moved = false;
    const markMoved = (): void => {
      moved = true;
    };
    const recordInteraction = (event: Event): void => {
      if (event.target !== options.retry) markMoved();
    };
    const recordKey = (event: KeyboardEvent): void => {
      if (event.key === "Tab" || event.key === "Escape") markMoved();
    };
    if (ownedFocus) {
      doc.addEventListener("focusin", recordInteraction);
      doc.addEventListener("pointerdown", recordInteraction, true);
      doc.addEventListener("keydown", recordKey, true);
      doc.defaultView?.addEventListener("blur", markMoved);
      doc.defaultView?.addEventListener("pagehide", markMoved);
    }

    options.retry.disabled = true;
    options.loading.style.display = "";
    options.error.style.display = isRetry ? "" : "none";
    options.errorMessage.textContent = "";
    options.empty.style.display = "none";
    options.list.style.display = "none";
    if (options.actions) options.actions.style.display = "none";
    let succeeded = false;
    try {
      const items = await options.read();
      if (!Array.isArray(items)) throw new Error("Invalid session list");
      if (items.length === 0) {
        options.empty.style.display = "";
      } else {
        options.render(items);
        options.list.style.display = "";
        if (options.actions) options.actions.style.display = "";
      }
      succeeded = true;
      options.error.style.display = "none";
    } catch {
      options.errorMessage.textContent = options.failureMessage;
      options.error.style.display = "";
    } finally {
      doc.removeEventListener("focusin", recordInteraction);
      doc.removeEventListener("pointerdown", recordInteraction, true);
      doc.removeEventListener("keydown", recordKey, true);
      doc.defaultView?.removeEventListener("blur", markMoved);
      doc.defaultView?.removeEventListener("pagehide", markMoved);
      options.loading.style.display = "none";
      options.retry.disabled = false;
      if (ownedFocus && !moved && !refreshRequested) {
        (succeeded ? options.heading : options.retry).focus();
      }
    }
  }

  function start(isRetry: boolean): Promise<void> {
    if (active) {
      // An explicit retry is single-flight. A refresh requested by an already
      // completed mutation is not dropped; run a fresh read after the active one.
      if (!isRetry) refreshRequested = true;
      return active;
    }
    active = (async () => {
      try {
        await readOne(isRetry);
        while (refreshRequested) {
          refreshRequested = false;
          await readOne(false);
        }
      } finally {
        active = undefined;
      }
    })();
    return active;
  }

  options.retry.addEventListener("click", () => void start(true));
  return () => start(false);
}
