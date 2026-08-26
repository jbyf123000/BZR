import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  shouldStartHoldTimer,
  shouldConfirmFallback,
  MIN_FALLBACK_DURATION_MS,
} from "../../web/src/lib/voice-press-policy.js";

describe("shouldStartHoldTimer", () => {
  test("connecting 时按住不进入 hold", () => {
    assert.equal(
      shouldStartHoldTimer({ mode: "arming", pointerDown: true, recording: false }),
      false,
    );
  });

  test("进入 recording 且仍按住才启动 hold 计时", () => {
    assert.equal(
      shouldStartHoldTimer({ mode: "arming", pointerDown: true, recording: true }),
      true,
    );
  });

  test("松手后不启动 hold", () => {
    assert.equal(
      shouldStartHoldTimer({ mode: "arming", pointerDown: false, recording: true }),
      false,
    );
  });

  test("toggle 模式不启动 hold", () => {
    assert.equal(
      shouldStartHoldTimer({ mode: "toggle", pointerDown: true, recording: true }),
      false,
    );
  });
});

describe("shouldConfirmFallback", () => {
  test("空音频不进入确认卡", () => {
    assert.equal(
      shouldConfirmFallback({ chunkCount: 0, blobSize: 0, durationMs: 2000 }),
      false,
    );
  });

  test("过短录音不进入确认卡", () => {
    assert.equal(
      shouldConfirmFallback({
        chunkCount: 1,
        blobSize: 1200,
        durationMs: MIN_FALLBACK_DURATION_MS - 1,
      }),
      false,
    );
  });

  test("有内容且够长才走降级确认", () => {
    assert.equal(
      shouldConfirmFallback({
        chunkCount: 2,
        blobSize: 2400,
        durationMs: MIN_FALLBACK_DURATION_MS,
      }),
      true,
    );
  });
});
