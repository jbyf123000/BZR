import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { resetDbForTesting, getDb } from "../src/db/index.js";
import {
  createSessionValue,
  SESSION_COOKIE_NAME,
} from "../src/modules/auth/service.js";
import { createClass } from "../src/modules/classes/service.js";
import { createStudent, listStudents } from "../src/modules/students/service.js";
import { studentRoutes } from "../src/modules/students/routes.js";
import { previewStudentImport } from "../src/modules/students/import.js";

process.env.npm_lifecycle_event = "test";

let app: FastifyInstance | null = null;
let cookieHeader = "";

function authCookie() {
  const value = createSessionValue({
    userId: "user_teacher",
    displayName: "测试老师",
    createdAt: Date.now(),
  });
  return `${SESSION_COOKIE_NAME}=${value}`;
}

async function buildApp() {
  const instance = Fastify({ logger: false, maxParamLength: 256 });
  await instance.register(cookie);
  await instance.register(studentRoutes);
  await instance.ready();
  return instance;
}

beforeEach(async () => {
  resetDbForTesting(":memory:");
  cookieHeader = authCookie();
  app = await buildApp();
});

afterEach(async () => {
  if (app) {
    await app.close();
    app = null;
  }
  resetDbForTesting();
});

describe("student import", () => {
  test("未登录 preview 与 batch 401", async () => {
    assert.ok(app);
    const preview = await app.inject({
      method: "POST",
      url: "/api/students/import/preview",
      headers: { "content-type": "application/json" },
      payload: { classId: "cls_x", text: "张三" },
    });
    assert.equal(preview.statusCode, 401);
    const batch = await app.inject({
      method: "POST",
      url: "/api/students/batch",
      headers: { "content-type": "application/json" },
      payload: { classId: "cls_x", students: [{ name: "张三" }] },
    });
    assert.equal(batch.statusCode, 401);
  });

  test("空输入 400", async () => {
    assert.ok(app);
    const cls = createClass("测试班");
    const response = await app.inject({
      method: "POST",
      url: "/api/students/import/preview",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: { classId: cls.id, text: "  " },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.json().error.message, "请粘贴名单或添加图片。");
  });

  test("合法 JSON 名单不调模型且不写库", async () => {
    assert.ok(app);
    const cls = createClass("测试班");
    createStudent({ classId: cls.id, name: "张三" });
    let called = false;
    const direct = await previewStudentImport({
      classId: cls.id,
      text: JSON.stringify({
        students: [
          { name: "张三" },
          { name: "李四", gender: "女", studentNo: "2" },
        ],
      }),
      complete: async () => {
        called = true;
        return "{}";
      },
    });
    assert.equal(called, false);
    assert.equal(direct.drafts.length, 2);
    assert.equal(direct.drafts[0]?.existing, true);
    assert.equal(direct.drafts[1]?.existing, false);

    const response = await app.inject({
      method: "POST",
      url: "/api/students/import/preview",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: {
        classId: cls.id,
        text: JSON.stringify({ students: [{ name: "王五" }] }),
      },
    });
    assert.equal(response.statusCode, 200);
    assert.equal(listStudents(cls.id).length, 1);
    const counted = getDb()
      .prepare("SELECT COUNT(*) AS n FROM students")
      .get() as { n: number };
    assert.equal(counted.n, 1);
  });

  test("空格逗号分号分隔名单不调模型", async () => {
    const cls = createClass("测试班");
    let called = false;
    const complete = async () => {
      called = true;
      return "{}";
    };
    const space = await previewStudentImport({
      classId: cls.id,
      text: "赵六 钱七",
      complete,
    });
    const comma = await previewStudentImport({
      classId: cls.id,
      text: "赵六,钱七，孙八",
      complete,
    });
    const semi = await previewStudentImport({
      classId: cls.id,
      text: "赵六;钱七；孙八",
      complete,
    });
    assert.equal(called, false);
    assert.deepEqual(space.drafts.map((item) => item.name), ["赵六", "钱七"]);
    assert.deepEqual(comma.drafts.map((item) => item.name), ["赵六", "钱七", "孙八"]);
    assert.deepEqual(semi.drafts.map((item) => item.name), ["赵六", "钱七", "孙八"]);
  });

  test("叙述句走 complete，preview 仍不写库", async () => {
    const cls = createClass("测试班");
    const result = await previewStudentImport({
      classId: cls.id,
      text: "请把高一三班的赵六和钱七加进名单谢谢。",
      complete: async (input) => {
        assert.equal(input.task, "student_import");
        assert.equal(input.images, undefined);
        return JSON.stringify({
          students: [{ name: "赵六" }, { name: "钱七" }],
        });
      },
    });
    assert.equal(result.drafts.map((item) => item.name).join(","), "赵六,钱七");
    assert.equal(listStudents(cls.id).length, 0);
  });

  test("batch 写入确认名单", async () => {
    assert.ok(app);
    const cls = createClass("测试班");
    const response = await app.inject({
      method: "POST",
      url: "/api/students/batch",
      headers: { cookie: cookieHeader, "content-type": "application/json" },
      payload: {
        classId: cls.id,
        students: [
          { name: "周八", gender: "男" },
          { name: "吴九" },
        ],
      },
    });
    assert.equal(response.statusCode, 201);
    const names = listStudents(cls.id).map((item) => item.name).sort();
    assert.deepEqual(names, ["吴九", "周八"]);
  });
});
