import assert from "node:assert/strict";
import test from "node:test";
import { scheduleNext } from "../app/scheduler.mjs";

test("grows recall intervals and resets failed recall", () => {
  const first = scheduleNext({ level: 0 }, 2);
  const second = scheduleNext(first, 2);
  const third = scheduleNext(second, 2);
  assert.deepEqual([first.interval, second.interval, third.interval], [1, 3, 7]);
  const failed = scheduleNext(third, 0);
  assert.equal(failed.interval, 0);
  assert.equal(failed.streak, 0);
  assert.ok(failed.ease < third.ease);
});

test("caps long intervals", () => {
  const next = scheduleNext({ level: 6, interval: 150, ease: 2.8, streak: 8 }, 2);
  assert.equal(next.interval, 180);
  assert.equal(next.level, 6);
});
