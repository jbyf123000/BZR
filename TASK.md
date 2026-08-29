# TASK：学生管理批量添加（粘贴 + 照片）

## 范围

学生管理页「批量添加」：粘贴文本或拍照/选图 → 后端固定 prompt 抽出 JSON → 确认表 → 写入当前班级。不写未确认名单。不接 Excel/PDF/Word 文件。不新增 npm 依赖。不改真实 `.env`。不改 Phase 4/5 的 `complete()` 调用方语义：无图时 user `content` 仍是 string，且仍带 `json_object`。

## 允许文件

- `TASK.md`
- `src/packages/shared/src/types/index.ts`
- `src/packages/shared/src/schemas/index.ts`
- `src/apps/api/src/adapters/text-model/index.ts`
- `src/apps/api/src/modules/students/service.ts`
- `src/apps/api/src/modules/students/import.ts`（新建）
- `src/apps/api/src/modules/students/routes.ts`
- `src/apps/api/test/students-import.test.ts`（新建）
- `src/apps/api/test/text-model-adapter.test.ts`（补 complete 无图仍 string + json_object）
- `src/apps/web/src/lib/api.ts`
- `src/apps/web/src/features/students/StudentManagementPage.tsx`
- `src/apps/web/src/features/students/StudentManagementPage.css`

## API（requireAuth，未登录 401）

- `POST /api/students/import/preview`  
  JSON `{ classId, text }` 或 multipart：`classId`、`text`、可选 `file`。  
  无文字且无图 → 400「请粘贴名单或添加图片。」  
  图仅 jpeg/png/webp、≤5MB，否则固定中文与对话图片相同。  
  文本若已是合法学生 JSON，不调用模型。  
  成功 `{ drafts: Array<{ name, gender, studentNo, aliases, existing }> }`，`existing` 为本班同名已有。不写库。
- `POST /api/students/batch`  
  `{ classId, students: [{ name, gender?, studentNo?, aliases? }] }` 1–80 人。确认后才写入。空姓名跳过。

## 模型

固定后端 system prompt。`complete()` 可选 `images`；有图时该条 user 为 text + `image_url` data URI；无图保持 string。禁止改 Phase 4/5 路由。

## 验证（`src/`）

`npm run build && npm run lint && npm run test --workspaces`  
至少：未登录 401；空输入 400；JSON 名单不调模型；preview 不写库；batch 写入；complete 无图仍 json_object 且 content 为 string。
