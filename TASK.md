# TASK: Phase 1 剩余工作 — 记录 CRUD、学生档案与时间线、测试覆盖

## 背景

Phase 1（工程骨架与基础数据闭环）已完成工程基础、登录、班级/学生 CRUD、首页/设置/输入切换（见 `docs/phases/PHASE_1_ENGINEERING_FOUNDATION.md`）。后端 records 模块（list/get/create/update/delete + 按学生/类型/日期筛选）和 students 删除冲突检测已就绪，但前端缺失记录管理界面、学生档案页与时间线，且后端没有任何自动化测试。本任务补齐这些缺口，使 Phase 1 达到验收标准。

## 目标

- 学生档案页展示学生基本信息和按时间倒序的记录时间线，支持类型筛选。
- 手动新增/编辑/删除记录，删除前二次确认。
- 前端 api client 补齐 updateRecord / deleteRecord。
- 后端补齐 Phase 1 测试覆盖：migration、401、学生 CRUD + 删除冲突、记录 CRUD + 筛选 + 时间倒序。
- build、lint、workspace tests 通过且测试非 0 个。

## 允许修改的文件

- `TASK.md`
- `src/apps/web/src/app/**`
- `src/apps/web/src/features/students/**`
- `src/apps/web/src/features/records/**`（新增）
- `src/apps/web/src/lib/api.ts`
- `src/apps/api/src/db/index.ts`（仅增加 `:memory:` 支持和 `resetDbForTesting`）
- `src/apps/api/test/**`（新增）

## 禁止修改的范围

- 不修改数据库表结构或现有数据。
- 不修改后端路由、鉴权实现、records/students service 的 public API 合同。
- 不新增 npm 依赖。
- 不接入真实 ASR/AI。
- 不把密码、Cookie、学生隐私或 API 密钥写入日志和测试数据。
- 不重构与本任务无关的模块。
- 不用空 catch 掩盖网络或数据错误。
- 不用 0 个测试的成功退出码声称测试通过。

## 分步骤实现计划

1. 更新 `TASK.md`。
2. 前端 api client 补齐 `updateRecord` / `deleteRecord`。
3. 新建 `RecordForm`（新增/编辑记录，modal 模式）。
4. 新建 `RecordTimeline`（时间倒序 + 类型筛选 + 编辑/删除）。
5. 新建 `StudentProfilePage`（学生信息 + 时间线 + 新增记录入口）。
6. `app/index.tsx` 接入学生档案导航（点击学生行进入档案，返回回列表）。
7. `db/index.ts` 增加 `:memory:` 支持和 `resetDbForTesting`。
8. 新建 `test/db.test.ts`、`test/auth.test.ts`、`test/students.test.ts`、`test/records.test.ts`。
9. 运行 build、lint、workspace tests 验证。

## 期望行为

- 学生管理页点击学生行进入档案页，档案页高亮“学生”导航。
- 档案页按时间倒序展示该学生记录，可按类型筛选。
- 新增记录默认预选当前学生，必填学生、类型、发生时间、标题、摘要。
- 新增记录成功后立即出现在时间线。
- 编辑记录后时间线显示最新内容。
- 删除记录前二次确认；失败时保留原记录并提示。
- 删除有关联记录的学生时展示后端返回的冲突原因（已有行为，前端在档案页验证）。
- 会话过期回到登录页，不丢失未提交表单且不循环请求。

## 边界情况

- API 未启动、登录失效或请求失败时展示可恢复的错误状态。
- 空时间线、筛选无结果均有明确空状态。
- 不存在的记录返回 404，前端提示可恢复。
- 多次点击保存不会创建重复记录（提交时禁用按钮）。
- 移动端 375px 视口无横向滚动、无遮挡。

## 验证命令

在 `src` 目录运行：

```powershell
npm run build
npm run lint
npm run test --workspaces
```

浏览器验证：桌面与 375px 移动视口打开 `http://localhost:5173`，验证学生档案、记录 CRUD、类型筛选和错误状态。

## 验收标准

- 学生档案页可正常进入并返回，无整页刷新。
- 手动记录完整 CRUD 通过现有后端 API 完成。
- build、lint、workspace tests 通过，且后端测试用例数 > 0。
- 375px 移动视口和桌面视口无文字溢出、遮挡或横向滚动。

## 回滚说明

删除本任务新增的前端 records 目录、StudentProfilePage、后端 test 目录，恢复 `app/index.tsx`、`lib/api.ts`、`db/index.ts` 即可；不涉及数据库迁移或数据回滚。
