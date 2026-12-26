import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { item, loader, settle } from "./fakes";

const { attachCases } = await import("../src/dialog");

const games = ["a", "b", "c"].map((id) => item(id));
const button = (id: string) =>
  document.querySelector<HTMLElement>(`[data-game="${id}"]`)!;
const dialog = () => document.querySelector("dialog")!;

const closeButton = () =>
  dialog().querySelector<HTMLElement>("[data-case-close]")!;
const pressEscape = () =>
  dialog().dispatchEvent(new Event("cancel", { cancelable: true }));

const holdScript = () => {
  const script = Promise.withResolvers<void>();
  loader.script = script.promise;
  return async () => {
    script.resolve();
    await settle();
  };
};

const attach = (
  extra: Partial<Parameters<typeof attachCases>[1]> = {},
  target = "[data-game]"
) =>
  attachCases(target, {
    item: (el) => games.find(({ id }) => id === el.dataset.game),
    ...extra,
  });

beforeEach(() => {
  loader.reset();
  document.body.innerHTML = games
    .map(({ id }) => `<button data-game="${id}">${id}</button>`)
    .join("");
});

afterEach(() => {
  document.body.replaceChildren();
});

test("nothing loads until a trigger is used", async () => {
  const cases = attach();
  await settle();
  expect(loader.viewers).toHaveLength(0);
  button("a").click();
  await settle();
  expect(loader.viewers).toHaveLength(1);
  expect(dialog().open).toBe(true);
  expect(dialog().getAttribute("aria-label")).toBe("Game a");
  cases.destroy();
});

test("stepping walks the shelf and stops at the ends", async () => {
  const cases = attach();
  button("b").click();
  await settle();
  const [viewer] = loader.viewers;
  viewer.last.hooks.onStep?.(1);
  expect(viewer.last.item.id).toBe("c");
  viewer.last.hooks.onStep?.(1);
  expect(viewer.shown).toHaveLength(2);
  expect(dialog().open).toBe(true);
  expect(button("b").className).toBe("");
  expect(button("c").className).toBe("keepcase-lifted");
  cases.destroy();
});

test("stepping away and straight back keeps the dialog on the first game", async () => {
  const cases = attach();
  button("b").click();
  await settle();
  const [viewer] = loader.viewers;
  const first = viewer.last;
  first.hooks.onStep?.(1);
  viewer.last.hooks.onStep?.(-1);
  first.hooks.onClosed?.();
  await settle();
  expect(dialog().open).toBe(true);
  expect(dialog().getAttribute("aria-label")).toBe("Game b");
  expect(button("b").className).toBe("keepcase-lifted");
  expect(button("c").className).toBe("");
  cases.close();
  await settle();
  expect(dialog().open).toBe(false);
  expect(button("b").className).toBe("");
  expect(document.activeElement).toBe(button("b"));
  cases.destroy();
});

test("closing hands focus back to the trigger", async () => {
  const cases = attach();
  button("a").click();
  await settle();
  dialog().querySelector<HTMLElement>("[data-case-close]")!.click();
  await settle();
  expect(dialog().open).toBe(false);
  expect(document.activeElement).toBe(button("a"));
  cases.destroy();
});

test("a failed load closes the dialog and can be retried", async () => {
  loader.error = new Error("offline");
  const onError = mock(() => {});
  const cases = attach({ onError });
  button("a").click();
  await settle();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(dialog().open).toBe(false);
  loader.error = null;
  button("a").click();
  await settle();
  expect(dialog().open).toBe(true);
  cases.destroy();
});

test("setTriggers adds, removes and never binds twice", async () => {
  const cases = attach({}, '[data-game="a"]');
  button("b").click();
  await settle();
  expect(loader.viewers).toHaveLength(0);
  cases.setTriggers([button("b")]);
  cases.setTriggers([button("b")]);
  button("a").click();
  await settle();
  expect(loader.viewers).toHaveLength(0);
  button("b").click();
  await settle();
  expect(loader.viewers[0].shown).toHaveLength(1);
  cases.destroy();
});

test("destroying while loading leaves nothing behind", async () => {
  const onError = mock(() => {});
  const cases = attach({ onError });
  button("a").click();
  cases.destroy();
  await settle();
  expect(loader.viewers).toHaveLength(0);
  expect(onError).not.toHaveBeenCalled();
  expect(document.querySelector("dialog")).toBeNull();
  button("a").click();
  await settle();
  expect(loader.viewers).toHaveLength(0);
});

const dismissals = {
  "the escape key": pressEscape,
  "the close button": () => closeButton().click(),
  "a click outside": () =>
    dialog().dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 1 })
    ),
  "a native close": () => dialog().close(),
  "close()": (cases: ReturnType<typeof attach>) => cases.close(),
};

for (const [name, dismiss] of Object.entries(dismissals)) {
  test(`${name} dismisses the dialog while the viewer loads`, async () => {
    const release = holdScript();
    const cases = attach();
    button("a").click();
    await settle();
    expect(dialog().open).toBe(true);
    dismiss(cases);
    await settle();
    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(button("a"));
    await release();
    expect(dialog().open).toBe(false);
    expect(loader.viewers[0].shown).toHaveLength(0);
    cases.destroy();
  });

  test(`${name} dismisses the dialog while the cover loads`, async () => {
    loader.slowCovers = true;
    const cases = attach();
    button("a").click();
    await settle();
    expect(loader.viewers[0].shown).toHaveLength(1);
    expect(dialog().dataset.state).toBe("loading");
    dismiss(cases);
    await settle();
    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(button("a"));
    cases.destroy();
  });
}

test("double-clicking a trigger leaves the dialog open while loading", async () => {
  const release = holdScript();
  const cases = attach();
  button("a").click();
  dialog().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
  await release();
  expect(dialog().dataset.state).toBe("ready");
  expect(dialog().open).toBe(true);
  cases.destroy();
});

test("the dialog is labelled and shows its close button while loading", async () => {
  const styles = document.createElement("style");
  styles.textContent = await Bun.file("src/styles.css").text();
  document.body.append(styles);
  const release = holdScript();
  loader.slowCovers = true;
  const cases = attach();
  expect(getComputedStyle(closeButton()).opacity).toBe("0");
  button("a").click();
  for (const step of [settle, release]) {
    await step();
    expect(dialog().dataset.state).toBe("loading");
    expect(dialog().getAttribute("aria-label")).toBe("Game a");
    expect(getComputedStyle(closeButton()).opacity).toBe("1");
  }
  cases.destroy();
});

for (const next of ["a", "b"]) {
  test(`opening ${next} after dismissing a shows it once`, async () => {
    const release = holdScript();
    const cases = attach();
    button("a").click();
    pressEscape();
    button(next).click();
    await settle();
    expect(dialog().open).toBe(true);
    expect(dialog().getAttribute("aria-label")).toBe(`Game ${next}`);
    await release();
    expect(dialog().open).toBe(true);
    expect(dialog().dataset.state).toBe("ready");
    expect(loader.viewers[0].shown.map(({ item }) => item.id)).toEqual([next]);
    cases.destroy();
  });
}

test("a viewer arriving before the close event shows nothing", async () => {
  const release = holdScript();
  const cases = attach();
  button("a").click();
  dialog().removeAttribute("open");
  await release();
  dialog().dispatchEvent(new Event("close"));
  await settle();
  expect(loader.viewers[0].shown).toHaveLength(0);
  expect(document.activeElement).toBe(button("a"));
  cases.destroy();
});

test("a late close event leaves a reopened dialog alone", async () => {
  loader.slowCovers = true;
  const cases = attach();
  button("a").click();
  await settle();
  dialog().removeAttribute("open");
  button("a").click();
  await settle();
  dialog().dispatchEvent(new Event("close"));
  await settle();
  expect(dialog().open).toBe(true);
  pressEscape();
  await settle();
  expect(dialog().open).toBe(false);
  cases.destroy();
});

test("the dialog closes if its game is gone when the viewer arrives", async () => {
  const release = holdScript();
  const cases = attach();
  button("a").click();
  delete button("a").dataset.game;
  await release();
  expect(dialog().open).toBe(false);
  expect(loader.viewers[0].shown).toHaveLength(0);
  cases.destroy();
});
