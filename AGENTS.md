# AGENTS.md — 班主任 AI 记忆助手 PWA

> 本文件为 AI 编码代理（Claude Code / OpenCode / Codex 等）提供项目级指导。
> 所有代理在操作本仓库前必须阅读本文档。

---

## 1. 项目概述

| 项 | 内容 |
|---|---|
| 名称 | 班主任 AI 记忆助手 PWA |
| 位置 | `E:\MyProjects\BZR` |
| 类型 | React PWA + Fastify 后端，npm workspaces monorepo |
| 端口 | 前端 5173，后端 3001 |

---

## 2. 技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 18 + TypeScript + Vite 5 + vite-plugin-pwa |
| 后端 | Node.js + TypeScript + Fastify 4 + WebSocket (`ws` + `@fastify/websocket`) |
| 数据库 | SQLite（better-sqlite3 或类似） |
| 共享 | `packages/shared` — 类型定义 + Zod schema |
| ASR | 火山引擎流式 ASR（当前 Mock 模式，真实凭据未配置） |
| 文本模型 | 豆包（未接入） |

---

## 3. 目录结构

```
BZR/
├── AGENTS.md              ← 本文件（项目级代理指令）
├── TASK.md                ← 当前阶段子任务规范
├── REQUIREMENTS_PWA.md    ← 产品需求文档
├── DEVELOPMENT_PWA.md     ← 开发文档（详细）
├── docs/
│   ├── PROJECT_STATUS.md  ← 项目进度总结
│   └── phases/            ← Phase 1-6 阶段规范
├── demo/                  ← 静态首页 Demo
└── src/
    ├── apps/
    │   ├── web/           # React + Vite + PWA 前端
    │   │   └── src/
    │   │       ├── app/           # App 入口、路由
    │   │       ├── components/    # 通用组件（AppShell、LoginScreen）
    │   │       ├── features/      # 功能模块
    │   │       │   ├── voice/     # 语音录音 + 流式 ASR
    │   │       │   ├── students/  # 学生管理
    │   │       │   ├── records/   # 记录时间线
    │   │       │   └── settings/  # 设置页
    │   │       ├── lib/           # 工具函数（api.ts、reconnect-policy.ts）
    │   │       └── styles/        # 全局样式
    │   └── api/           # Fastify + SQLite 后端
    │       └── src/
    │           ├── config/        # 环境变量读取
    │           ├── db/            # 数据库初始化 + 迁移
    │           ├── modules/       # 业务模块
    │           │   ├── auth/      # 鉴权
    │           │   ├── voice/     # 语音网关 + 服务
    │           │   ├── students/  # 学生 CRUD
    │           │   ├── records/   # 记录 CRUD
    │           │   ├── reminders/ # 提醒
    │           │   ├── ai/        # AI 编排
    │           │   ├── classes/   # 班级
    │           │   └── export/    # 数据导出
    │           ├── adapters/      # 第三方适配层
    │           │   ├── volcano-asr/   # 火山 ASR adapter
    │           │   └── text-model/    # 文本模型 adapter
    │           └── server.ts      # Fastify 启动入口
    ├── packages/
    │   └── shared/        # 共享类型 + schema
    │       └── src/
    │           ├── types/index.ts   # TypeScript 类型定义
    │           └── schemas/index.ts # Zod schema
    └── data/              # SQLite 数据库 + 音频文件存储
```

---

## 4. 工作区命令

> 所有命令在 `src/` 目录下执行。

```powershell
# 开发
npm run dev              # 同时启动前后端
npm run dev:web          # 仅前端
npm run dev:api          # 仅后端

# 构建（按依赖顺序）
npm run build            # shared → api → web

# 验证
npm run lint             # 全工作区 tsc --noEmit
npm run test --workspaces # 全工作区测试

# 数据库
npm run db:migrate       # 运行迁移
```

---

## 5. 当前阶段：Phase 3 — 流式 ASR

### 5.1 状态

- **Mock 闭环**：已完成并验证（commit `3bd94d7`，test 40/40 通过）
- **真实接入**：代码已写但未提交、未验证（5 个修改文件 + 4 个新增未跟踪文件）

### 5.2 未提交改动清单

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/apps/api/src/adapters/volcano-asr/index.ts` | M (+356) | 火山二进制协议帧封装/解析 |
| `src/apps/web/src/features/voice/useVoiceStream.ts` | M (重构) | 接入 PCM Worklet + 复用 decideReconnect |
| `src/apps/api/src/modules/voice/ws-gateway.ts` | M (+16) | 适配真实 ASR 流 |
| `src/apps/api/src/modules/voice/service.ts` | M (+4) | 适配真实落盘 |
| `src/apps/api/src/config/index.ts` | M (+1) | 新增配置项 |
| `src/apps/web/public/pcm-worklet.js` | ?? | PCM AudioWorklet 采集器 |
| `src/apps/web/src/lib/reconnect-policy.ts` | ?? | 重连决策纯函数 |
| `src/apps/api/test/reconnect-policy.test.ts` | ?? | 重连决策单测 |
| `src/apps/api/test/volcano-asr.test.ts` | ?? | 火山协议帧单测 |

### 5.3 下一步

1. 在 `src/` 跑 `npm run build && npm run lint && npm run test --workspaces` 验证未提交改动
2. 验证通过后按逻辑拆分提交
3. 真实服务验收（需 `VOLCANO_ASR_*` 凭据）
4. 真机验收（iPhone Safari/PWA）

---

## 6. 关键设计约束

| 约束 | 说明 |
|---|---|
| 幂等键统一 | 流式路径与 Phase 2 降级路径共用同一 `clientSessionId` |
| 完整音频兜底 | WS 分片同时浏览器累积完整 chunks，任何失败可降级到 Phase 2 |
| 资源清理 | 组件卸载 / cancel / stop / close / error 五条路径均释放资源 |
| 密钥零外泄 | 第三方密钥仅后端 config 读取，前端不接触 |
| 重连策略可测 | `decideReconnect` 抽取为纯函数，前后端共用 |
| PCM 容器适配 | AudioWorklet 直接产出 PCM 16kHz/16bit/mono，规避火山不支持 WebM |

---

## 7. 全局禁止事项

- 不修改 `.env`，不输出、复制或提交任何真实凭据
- 不修改数据库表结构或现有数据
- 不修改后端路由、鉴权实现或 public API 合同
- 不新增 npm 依赖
- 不接入真实 ASR/AI（除明确允许阶段）
- 不重构与本任务无关的模块
- 不在日志、测试数据、截图或提交记录中写入真实学生信息和真实密钥
- 不将 partial transcript 写入学生 records
- 不让业务 service 直接依赖第三方 ASR 响应字段

---

## 8. 代码风格

- TypeScript strict mode
- ESM（`"type": "module"`）
- 前端路径别名：`@/` → `src/`
- 后端使用 `.js` 扩展名导入（ESM + tsx 兼容）
- 不添加代码注释，除非逻辑不自明
- 共享类型定义在 `packages/shared/src/types/index.ts`

---

## 9. 关键文档索引

| 文档 | 用途 |
|---|---|
| `TASK.md` | 当前阶段子任务规范 |
| `docs/phases/README.md` | Phase 1-6 执行总览 |
| `docs/phases/PHASE_3_VOLCANO_INTEGRATION.md` | Phase 3 火山真实接入实施细节 |
| `docs/PROJECT_STATUS.md` | 项目进度总结 |
| `REQUIREMENTS_PWA.md` | 产品需求文档 |
| `DEVELOPMENT_PWA.md` | 开发文档（44KB，详细） |

---

## 10. 安全注意事项

- 本仓库涉及未成年人（学生）数据，所有测试必须使用虚构数据
- 不得在前端暴露任何 API Key 或 Token
- 日志中不得记录完整音频、完整转写或 Cookie
- AI 请求只带当前任务所需的最小上下文

---

## 11. 多代理可靠性工作流

适用于跨前后端、异步状态机、第三方协议或资源清理等中高风险任务。统筹代理只负责阶段切换、范围控制和结果转交；子代理之间不得直接调度。

1. **规划**：使用 `Codex GPT-5.6-Terra / xhigh`。只读现有实现、`git diff` 和相关文档，仅更新 `TASK.md`。任务必须明确允许文件、排除文件、阶段门槛、验证命令、回滚方式和验收标准。
2. **实施**：使用 `Claude Code Sonnet 4.6 1M / max`。严格按 `TASK.md` 实现，不提交。每阶段先通过验证，再继续下一阶段；实施报告必须列出修改文件、验证退出码、风险和未覆盖项。
3. **审核**：使用 `Codex GPT-5.6-Terra / high`。独立根据 `TASK.md` 和实际 diff 审核，不能只相信实施报告。结论只能是 `PASS`、`PASS_WITH_NOTES`、`NEEDS_CHANGES` 或 `HIGH_RISK_REJECT`。
4. **修复循环**：审核为 `NEEDS_CHANGES` 时，统筹代理将精确问题清单交回同一实施代理修复，再次独立审核，直到 `PASS` 或 `PASS_WITH_NOTES`。审核未通过时严禁提交。
5. **提交**：仅在审核通过后，使用 `Codex GPT-5.6-Luna / low` 暂存审核明确批准的文件并提交。提交代理不得触碰范围外的已有改动，必须报告提交哈希和剩余工作区状态。

### 强制门槛

- 测试必须自然结束。禁止使用 `--test-force-exit`、`process.exit()`、`unref()`、`terminate()`、`closeAllConnections()`、未等待的 sleep 或修改 package script 来掩盖未清理的连接、服务器或定时器。
- 对 WebSocket/Fastify 集成测试，必须真实经过 production handler，并在 `finally`/hook 中等待客户端关闭、`app.close()`、定时器清理、临时目录删除和环境变量恢复。
- 断线重连必须区分可恢复的传输断线与真实 ASR 失败：前者可同 `clientSessionId` 重放，后者不能由流式网关覆盖为 completed；Phase 2 的既有失败后上传语义应保持可用。
- 终态转换必须可重入防护，采用“建立内存 fence -> 持久化数据库 -> 清理资源”的明确顺序。成功完成必须清除历史错误码；失败不得伪造 final transcript。
- 异步竞态测试必须证明 callback 真实触发。不能仅通过取消 timer、等待超时或宽泛 `catch` 来声称 callback 已被安全忽略。
