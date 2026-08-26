import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedWebOrigin } from "../src/shared/cors-origin.js";

describe("Tailscale CORS origin", () => {
  test("允许本机、无 Origin 和 *.ts.net", () => {
    assert.equal(isAllowedWebOrigin(undefined, "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("http://localhost:5173", "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("http://127.0.0.1:5173", "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("http://desktop-lfv7pv8.tail48036e.ts.net:5173", "http://localhost:5173"), true);
    assert.equal(isAllowedWebOrigin("https://iphone184.tail48036e.ts.net", "http://localhost:5173"), true);
  });

  test("拒绝无关域名", () => {
    assert.equal(isAllowedWebOrigin("https://evil.example", "http://localhost:5173"), false);
    assert.equal(isAllowedWebOrigin("not-a-url", "http://localhost:5173"), false);
  });
});
