import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import type { CaseDock, CaseViewerOptions } from "../src/types";
import { item, settle } from "./fakes";

function fakeScene() {
  let spin = 0;
  let present = false;
  let dockedBack: (() => void) | undefined;
  return {
    warmUp: mock(async () => {}),
    resize: mock(() => {}),
    setReducedMotion: mock(() => {}),
    showCase: mock((_art: unknown, _dock: unknown, docked: () => void) => {
      present = true;
      dockedBack = docked;
    }),
    swapCase: mock(
      (
        _art: unknown,
        _dock: unknown,
        _direction: number,
        docked: () => void,
        swapped: () => void,
        arrived: () => void
      ) => {
        dockedBack = docked;
        swapped();
        setTimeout(arrived, 0);
      }
    ),
    putBack: mock((_dock: CaseDock) => dockedBack?.()),
    isPresent: () => present,
    hideCase: mock(() => {
      present = false;
    }),
    setBack: mock(() => {}),
    setPlastic: mock(() => {}),
    setOpen: mock((_open: boolean) => {}),
    setInspecting: mock((_inspecting: boolean) => {}),
    setDiscTurn: mock(() => {}),
    getDiscTurn: () => 0,
    setLifted: mock(() => {}),
    setSpin: mock((radians: number) => {
      spin = radians;
    }),
    getSpin: () => spin,
    setPitch: mock(() => {}),
    setPointer: mock(() => {}),
    hitTest: () => null,
    dispose: mock(() => {}),
  };
}

let scene: ReturnType<typeof fakeScene>;
const failing = new Set<string>();
const withoutCors = new Set<string>();

await mock.module("../src/case/scene", () => ({
  createCaseScene: () => (scene = fakeScene()),
}));

const { createCaseViewer } = await import("../src/case/controller");
const { clearImageCache } = await import("../src/images");

const RealImage = globalThis.Image;
let container: HTMLElement;

beforeEach(() => {
  failing.clear();
  withoutCors.clear();
  clearImageCache();
  container = document.body.appendChild(document.createElement("div"));
  globalThis.Image = class {
    src = "";
    crossOrigin: string | null = null;
    async decode() {
      const cors = this.crossOrigin === "anonymous";
      const blocked = cors && withoutCors.has(this.src);
      if (blocked || failing.has(this.src)) throw new Error("no image");
    }
  } as unknown as typeof Image;
});

afterEach(() => {
  document.body.replaceChildren();
  globalThis.Image = RealImage;
});

const box = () => container.querySelector<HTMLElement>(".keepcase-stage")!;
const press = (key: string) => {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  box().dispatchEvent(event);
  return event;
};

async function shown(options: CaseViewerOptions = {}, dock?: CaseDock) {
  const viewer = createCaseViewer(container, options);
  const hooks = {
    onChange: mock(() => {}),
    onShown: mock(() => {}),
    onClosing: mock(() => {}),
    onClosed: mock(() => {}),
    onStep: mock(() => {}),
  };
  viewer.show(item("a"), dock, hooks);
  await settle();
  return { viewer, hooks };
}

test("keys open the case, take the disc out and unwind with escape", async () => {
  const { hooks } = await shown();
  press("e");
  expect(hooks.onChange).toHaveBeenLastCalledWith({
    open: true,
    inspecting: true,
  });
  press("Escape");
  expect(hooks.onChange).toHaveBeenLastCalledWith({
    open: true,
    inspecting: false,
  });
  press("Escape");
  expect(hooks.onChange).toHaveBeenLastCalledWith({
    open: false,
    inspecting: false,
  });
  expect(hooks.onClosed).not.toHaveBeenCalled();
  press("Escape");
  expect(hooks.onClosed).toHaveBeenCalledTimes(1);
});

test("escape leaves a case that is not dismissible, and lets the key through", async () => {
  const { hooks } = await shown({ dismissible: false });
  press("Enter");
  expect(press("Escape").defaultPrevented).toBe(true);
  expect(press("Escape").defaultPrevented).toBe(false);
  expect(hooks.onClosing).not.toHaveBeenCalled();
  expect(box().getAttribute("aria-label")).toContain("Game a");
});

test("switching while open retires the old case and opens the next", async () => {
  const { viewer, hooks } = await shown();
  viewer.toggle();
  const onChange = mock(() => {});
  viewer.show(item("b"), undefined, { onChange });
  await settle();
  expect(scene.swapCase).toHaveBeenCalledTimes(1);
  expect(hooks.onClosed).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith({ open: true, inspecting: false });
});

test("a cover that fails to load is reported and closes the case", async () => {
  failing.add("/a.png");
  const onError = mock(() => {});
  const { hooks } = await shown({ onError });
  await settle();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(hooks.onClosed).toHaveBeenCalledTimes(1);
  expect(hooks.onShown).not.toHaveBeenCalled();
});

test("a cover that redirects to a server without CORS is reported", async () => {
  withoutCors.add("/a.png");
  const onError = mock(() => {});
  const { hooks } = await shown({ onError });
  await settle();
  expect(onError).toHaveBeenCalledTimes(1);
  expect(hooks.onShown).not.toHaveBeenCalled();
});

test("destroy frees the scene once and ignores later calls", async () => {
  const { viewer } = await shown();
  viewer.destroy();
  viewer.destroy();
  viewer.show(item("b"));
  await settle();
  expect(scene.dispose).toHaveBeenCalledTimes(1);
  expect(scene.showCase).toHaveBeenCalledTimes(1);
  expect(box()).toBeNull();
});

test("a swipe the browser takes over for scrolling leaves the case as it was", async () => {
  const { hooks } = await shown();
  const touch = (type: string, clientX: number, clientY: number) =>
    box().dispatchEvent(
      new PointerEvent(type, { pointerType: "touch", clientX, clientY })
    );
  touch("pointerdown", 100, 300);
  touch("pointermove", 110, 280);
  expect(scene.setPitch).toHaveBeenCalledTimes(1);
  expect(scene.getSpin()).not.toBe(0);
  touch("pointercancel", 0, 0);
  touch("pointermove", 110, 200);
  touch("pointerup", 110, 200);
  expect(scene.setPitch).toHaveBeenCalledTimes(2);
  expect(scene.setPitch).toHaveBeenLastCalledWith(0);
  expect(scene.getSpin()).toBe(0);
  expect(hooks.onChange).not.toHaveBeenCalled();
});

test("only an inline case lets a vertical swipe scroll the page", async () => {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = await Bun.file("src/styles.css").text();
  await shown();
  const touchAction = () =>
    getComputedStyle(box()).getPropertyValue("touch-action");
  expect(touchAction()).toBe("pan-y");
  container.classList.add("keepcase-dialog");
  expect(touchAction()).toBe("none");
  style.remove();
});
