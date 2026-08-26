# Phase 6 数据保护增量验收记录

- 日期：2026-08-26
- 分支：`feat/phase6-data-protection`
- 虚构数据；无真实学生、无凭据、无外网。

## 本轮（测试闭环 + 诊断）

- 恢复失败路径：缺清单、坏 JSON、缺库、校验失败、缺音频、非空目标、dry-run
- 全局错误处理：5xx 不回堆栈；BackupError 映射稳定码
- 结构化日志：`code` / `requestId` / `stage` / `durationMs`
- `GET /api/diagnostics/summary`；`npm run query-logs -- --code|--request-id`
- 设置页「最近问题」只显示错误码计数

## 验证

`src/` 逐条，退出码 `0`：

1. `npm --workspace apps/api test` — **243/243**
2. `npm run build` — 0
3. `npm run lint` — 0
4. `npm run test --workspaces` — **243/243**
5. `npm --workspace apps/api run scan:secrets` — 未发现密钥泄露

未执行：真实试用、浏览器点设置页、HTTPS、真实 ASR/模型。
- HTTPS 证书与真实公网部署
- 真实 ASR / 文本模型 / iPhone PWA
