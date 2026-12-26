import { loadCreateCaseViewer } from "./load";
import type {
  CaseBackDetails,
  CaseItem,
  CaseViewer,
  CaseViewerOptions,
} from "./types";

const HOVER_MS = 120;
const LIFTED = "keepcase-lifted";
const ignore = () => {};

export interface AttachCasesOptions extends Omit<
  CaseViewerOptions,
  "loadDetails" | "dismissible"
> {
  item: (trigger: HTMLElement) => CaseItem | undefined;
  details?: CaseViewerOptions["loadDetails"];
  dialog?: HTMLDialogElement;
}

export interface AttachedCases {
  open(trigger: HTMLElement): void;
  close(): void;
  details(id: string): Promise<CaseBackDetails>;
  setTriggers(target: string | Iterable<HTMLElement>): void;
  destroy(): void;
}

function findTriggers(target: string | Iterable<HTMLElement>) {
  return [
    ...(typeof target === "string"
      ? document.querySelectorAll<HTMLElement>(target)
      : target),
  ];
}

function createCloseButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.caseClose = "";
  button.textContent = "close";
  return button;
}

export function attachCases(
  target: string | Iterable<HTMLElement>,
  { item: itemOf, details: fetchDetails, ...options }: AttachCasesOptions
): AttachedCases {
  const bound = new Map<HTMLElement, AbortController>();
  const lifted = new Set<HTMLElement>();
  let triggers: HTMLElement[] = [];
  const dialog =
    options.dialog ??
    document.body.appendChild(document.createElement("dialog"));
  const root = document.createElement("div");
  root.className = "keepcase-root";
  dialog.classList.add("keepcase-dialog");
  dialog.prepend(root);
  if (!dialog.querySelector("[data-case-close]")) {
    dialog.append(createCloseButton());
  }

  const listeners = new AbortController();
  const { signal } = listeners;
  const detailsCache = new Map<string, Promise<CaseBackDetails>>();
  let viewer: Promise<CaseViewer> | null = null;
  let active: { trigger: HTMLElement } | null = null;
  let waiting: { trigger: HTMLElement } | null = null;
  let warmTimer = 0;

  const details = (id: string) => {
    let pending = detailsCache.get(id);
    if (!pending) {
      pending = (async () => {
        try {
          return (await fetchDetails?.(id)) ?? {};
        } catch {
          detailsCache.delete(id);
          return {};
        }
      })();
      detailsCache.set(id, pending);
    }
    return pending;
  };

  const loadViewer = () => {
    viewer ??= loadCreateCaseViewer().then((createCaseViewer) => {
      signal.throwIfAborted();
      return createCaseViewer(root, { ...options, loadDetails: details });
    });
    return viewer;
  };

  const dismiss = (trigger: HTMLElement) => {
    dialog.close();
    trigger.focus({ preventScroll: true });
  };

  const close = () => {
    if (waiting) {
      const { trigger } = waiting;
      waiting = null;
      dismiss(trigger);
    } else {
      viewer?.then((loaded) => loaded.requestClose(), ignore);
    }
  };

  const onLoadError = (error: unknown) => {
    if (signal.aborted) return;
    viewer = null;
    waiting = null;
    dialog.close();
    options.onError?.(error);
  };

  const warm = (trigger: HTMLElement, delay: number) => {
    clearTimeout(warmTimer);
    warmTimer = window.setTimeout(() => {
      const item = itemOf(trigger);
      if (!item) return;
      void details(item.id);
      loadViewer().then((loaded) => loaded.preload(item), onLoadError);
    }, delay);
  };

  const neighbour = (trigger: HTMLElement, direction: 1 | -1) =>
    triggers[triggers.indexOf(trigger) + direction];

  const preload = (loaded: CaseViewer, trigger: HTMLElement | undefined) => {
    const item = trigger && itemOf(trigger);
    if (item) loaded.preload(item);
  };

  const restoreTrigger = (trigger: HTMLElement) => {
    trigger.classList.remove(LIFTED);
    lifted.delete(trigger);
  };

  const show = (loaded: CaseViewer, trigger: HTMLElement) => {
    const item = itemOf(trigger);
    if (!item) return;
    const session = { trigger };
    active = session;
    dialog.setAttribute("aria-label", item.title);
    loaded.show(item, () => trigger.getBoundingClientRect(), {
      onShown: () => {
        if (signal.aborted) return;
        trigger.classList.add(LIFTED);
        lifted.add(trigger);
        dialog.dataset.state = "ready";
        preload(loaded, neighbour(trigger, 1));
        preload(loaded, neighbour(trigger, -1));
      },
      onClosing: () => {
        dialog.dataset.state = "closing";
      },
      onClosed: () => {
        if (active !== session) {
          if (active?.trigger !== trigger) restoreTrigger(trigger);
          return;
        }
        restoreTrigger(trigger);
        active = null;
        dismiss(trigger);
      },
      onStep: (direction) => {
        const next = neighbour(trigger, direction);
        if (!next) return;
        next.scrollIntoView({ block: "nearest", inline: "nearest" });
        show(loaded, next);
      },
    });
  };

  const open = (trigger: HTMLElement) => {
    const item = itemOf(trigger);
    if (!item || dialog.open) return;
    clearTimeout(warmTimer);
    const request = { trigger };
    waiting = request;
    dialog.dataset.state = "loading";
    dialog.setAttribute("aria-label", item.title);
    dialog.showModal();
    loadViewer().then((loaded) => {
      if (waiting !== request || !dialog.open) return;
      if (!itemOf(trigger)) {
        close();
        return;
      }
      waiting = null;
      show(loaded, trigger);
    }, onLoadError);
  };

  const bind = (trigger: HTMLElement) => {
    const binding = new AbortController();
    bound.set(trigger, binding);
    const on = (type: string, listener: () => void) =>
      trigger.addEventListener(type, listener, { signal: binding.signal });
    on("pointerenter", () => warm(trigger, HOVER_MS));
    on("pointerleave", () => clearTimeout(warmTimer));
    on("pointerdown", () => warm(trigger, 0));
    on("focus", () => warm(trigger, HOVER_MS));
    on("click", () => open(trigger));
  };

  const setTriggers = (next: string | Iterable<HTMLElement>) => {
    triggers = findTriggers(next);
    for (const [trigger, binding] of bound) {
      if (triggers.includes(trigger)) continue;
      binding.abort();
      bound.delete(trigger);
    }
    for (const trigger of triggers) {
      if (!bound.has(trigger)) bind(trigger);
    }
  };
  setTriggers(target);

  dialog.addEventListener(
    "cancel",
    (event) => {
      event.preventDefault();
      close();
    },
    { signal }
  );
  dialog.addEventListener(
    "close",
    () => {
      if (!dialog.open) close();
    },
    { signal }
  );
  dialog.addEventListener(
    "click",
    (event) => {
      const pressed = (event.target as Element).closest("[data-case-close]");
      const loading = dialog.dataset.state === "loading";
      if (pressed || (loading && event.detail < 2)) close();
    },
    { signal }
  );

  return {
    open,
    close,
    details,
    setTriggers,
    destroy() {
      listeners.abort();
      clearTimeout(warmTimer);
      waiting = null;
      viewer?.then((loaded) => loaded.destroy(), ignore);
      for (const trigger of lifted) restoreTrigger(trigger);
      setTriggers([]);
      root.remove();
      if (options.dialog) dialog.close();
      else dialog.remove();
    },
  };
}
