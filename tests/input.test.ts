import { expect, mock, test } from "bun:test";
import { createViewerInput } from "../src/case/input";

function setup(captured: boolean) {
  const target = document.createElement("div");
  target.hasPointerCapture = () => captured;
  const calls = {
    onGrab() {},
    onTurn: mock(),
    onPitch() {},
    onRelease: mock(),
  };
  createViewerInput(target, calls as never);
  const fire = (type: string, pointerId: number, clientX: number) =>
    target.dispatchEvent(
      new PointerEvent(type, { pointerId, clientX, pointerType: "touch" })
    );
  return { ...calls, fire };
}

test("a second finger neither turns the case nor ends the drag", () => {
  const { fire, onTurn, onRelease } = setup(true);
  fire("pointerdown", 1, 0);
  fire("pointerdown", 2, 250);
  fire("pointermove", 2, 280);
  fire("pointerup", 2, 280);
  expect(onTurn).not.toHaveBeenCalled();
  expect(onRelease).not.toHaveBeenCalled();
  fire("pointermove", 1, 30);
  expect(onTurn).toHaveBeenCalledTimes(1);
});

test("a drag that lost its pointer does not block the next one", () => {
  const { fire, onTurn } = setup(false);
  fire("pointerdown", 1, 0);
  fire("pointerdown", 2, 250);
  fire("pointermove", 2, 280);
  expect(onTurn).toHaveBeenCalledTimes(1);
});
