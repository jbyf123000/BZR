# PWA 阶段执行总览

## 1. 文档目的

本目录把产品阶段拆成可独立规划、实现、审核和验收的任务规范。每份文档都定义阶段目标、边界、交付物、验证方法和退出门槛。
Phase 1–6 对应 `DEVELOPMENT_PWA.md` 的记忆助手 MVP。Phase 7 是正交的独立对话，产品需求见仓库根目录 `REQUIREMENTS_CHAT.md`。

这些文档是阶段目标规范，不代表对应功能已经完成。完成状态必须由当前阶段的 TASK、Git diff、验证记录和人工验收共同证明。

## 2. 文档索引

| 阶段 | 主题 | 核心 Goal | 文档 |
| --- | --- | --- | --- |
| Phase 1 | 工程骨架与基础数据闭环 | 登录后可管理学生并手动维护学生记录 | [PHASE_1_ENGINEERING_FOUNDATION.md](./PHASE_1_ENGINEERING_FOUNDATION.md) |
| Phase 2 | 本地录音与可靠上传 | 录音即使遇到失败也不丢失，并可上传获得模拟转写 | [PHASE_2_LOCAL_RECORDING_UPLOAD.md](./PHASE_2_LOCAL_RECORDING_UPLOAD.md) |
| Phase 3 | 流式 ASR | 用真实火山/豆包 ASR 返回增量和最终转写 | [PHASE_3_STREAMING_ASR.md](./PHASE_3_STREAMING_ASR.md) |
| Phase 4 | AI 整理与确认写入 | 语音原文经结构化整理、人工确认后才写入档案 | [PHASE_4_AI_CONFIRMATION.md](./PHASE_4_AI_CONFIRMATION.md) |
| Phase 5 | 查询、生成与提醒 | 基于可追溯记录生成近况、谈话卡片和沟通草稿 | [PHASE_5_QUERY_GENERATION.md](./PHASE_5_QUERY_GENERATION.md) |
| Phase 6 | 数据保护与真实试用 | 数据可导出、可备份、可恢复，并完成受控试用 | [PHASE_6_DATA_PROTECTION_TRIAL.md](./PHASE_6_DATA_PROTECTION_TRIAL.md) |
| Phase 7 | 独立文本对话 | 导航内通用多轮聊天，不碰学生档案 | [PHASE_7_INDEPENDENT_CHAT.md](./PHASE_7_INDEPENDENT_CHAT.md) |

## 3. 阶段依赖

```text
Phase 1 基础数据闭环
  -> Phase 2 可靠录音与上传
  -> Phase 3 真实流式 ASR
  -> Phase 4 AI 确认后写入
  -> Phase 5 基于历史记录查询与生成
  -> Phase 6 数据保护与真实试用

Phase 1 登录与 AppShell
  -> Phase 7 独立文本对话（不依赖 Phase 2–6 完成，禁止接入学生数据）
```

Phase 1–6 原则上不得跳过前置阶段。Phase 7 只依赖 Phase 1 的登录/壳与已有文本模型 adapter，不要求 Phase 6 试用结束。允许提前搭建后续阶段的接口骨架或 Mock，但 Mock、空实现、仅可编译代码不能计入该阶段完成度。

## 4. 统一阶段门槛

每个阶段开始前必须满足：

- 上一阶段验收标准全部通过，或明确记录未通过项及风险接受人。
- 为当前阶段创建或更新根目录 `TASK.md`，把阶段文档进一步缩小为一次可审核的实现范围。
- TASK 明确允许修改的文件、禁止范围、验证命令和回滚方案。
- 工作区中的既有未提交变更已识别，不覆盖来源不明的修改。

每个阶段结束时必须提供：

- 与 TASK 对应的最小 Git diff。
- 修改文件和行为变化清单。
- 自动化验证命令及完整结果摘要。
- 未执行验证及原因。
- 人工验收记录；涉及移动端录音时必须包含 iPhone Safari/PWA 结果。
- 风险、假设和回滚说明。
- 大模型根据 TASK 和 Git diff 给出的审核结论。

只有审核结论为 `PASS` 或 `PASS_WITH_NOTES`，且阶段验收门槛满足，才能标记阶段完成。

## 5. 全局边界

Phase 1–7 全程遵守以下规则：

- 仅支持单老师、一个或少量班级，不建设多租户和学校组织体系。
- 所有学生档案写入必须由老师显式确认，不允许模型或后台任务静默写入。
- 独立对话不得读取或写入学生、记录、提醒、语音会话。
- 不允许前端持有或直连第三方服务密钥。
- 不在日志、测试数据、截图或提交记录中写入真实学生信息和真实密钥。
- 不自动发送家校消息；只生成草稿并提示老师复核。
- 不做心理诊断，不给学生贴固定标签，不把模型推测表述为事实。
- 不为了局部阶段引入与目标无关的新架构、依赖或 public API 变更。
- 数据库结构、认证、部署和生产配置仅能在明确允许它们的阶段 TASK 中修改。

## 6. 统一验证基线

在 `src` 目录至少运行：

```powershell
npm run build
npm run lint
npm run test --workspaces
```

测试命令返回 0 但实际执行 0 个测试，不视为测试覆盖达标。每阶段必须按文档补齐对应的单元测试、集成测试或可复核的人工验证证据。

