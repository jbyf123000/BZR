# Phase 3 独立审核报告

- 审核日期：2026-07-31
- 审核基线：`96b0eb4 feat(voice): 完成流式 ASR 可靠性收敛`
- 对比基线：`25c7022`
- 审核范围：Phase 3 流式 ASR；当前 Phase 4 提交与行为不计入 Phase 3 缺陷
- 审核结论：`NEEDS_CHANGES`

## 1. Findings

### 1.1 严重：真实火山最终响应会被解析器直接丢弃

涉及位置：

- `src/apps/api/src/adapters/volcano-asr/index.ts:153-155`
- `src/apps/api/test/volcano-asr.test.ts:232-235`

`parseFrame()` 只接受响应 flag `0b0000` 和 `0b0001`，明确拒绝 `FLAG_NEGATIVE_SEQUENCE / 0b0011`。

火山官方协议示例明确规定，最终 `Full server response` 使用 `0b0011`。因此真实最终帧会被解析为 `null`，不会进入 `handleResponse()`，最终表现为等待超时并降级，而不是产生 `final_transcript`。

现有测试不是缺少覆盖，而是把拒绝官方最终帧的错误行为固化成了通过条件。

### 1.2 严重：请求未启用 nonstream，却要求 `definite=true` 才产生 final

涉及位置：

- `src/apps/api/src/adapters/volcano-asr/index.ts:374-379`
- `src/apps/api/src/adapters/volcano-asr/index.ts:453-460`

请求没有设置 `enable_nonstream: true`，但实现只有在以下条件同时满足时才调用 final callback：

```ts
hasDefinite && this.stopped && text.length > 0
```

火山官方文档说明，`definite: true` 只在 nostream 输出中提供。即使修复最终帧 flag，当前请求也不能可靠满足 final 条件。

该问题与 1.1 相互独立，任一项都足以阻断真实 ASR 完成。

### 1.3 严重：`96b0eb4` 不是可独立构建的提交

涉及位置：

- `src/apps/api/src/adapters/volcano-asr/index.ts:340`
- `src/apps/api/src/adapters/volcano-asr/index.ts:523`

adapter 引用了 `config.VOLCANO_ASR_RESOURCE_ID`，但 `96b0eb4` 提交中的 `src/apps/api/src/config/index.ts` 没有该属性，且该提交没有修改配置文件。

当前工作区存在一行未提交配置：

```ts
VOLCANO_ASR_RESOURCE_ID: process.env.VOLCANO_ASR_RESOURCE_ID ?? ""
```

因此当前工作区 build 能通过，但干净检出 `96b0eb4` 后，API 会出现缺失属性的 TypeScript 错误。该提交中也不存在 `src/apps/api/.env.example`，真实配置合同没有完整纳入基线。

### 1.4 严重：旧控制台凭据分支使用了错误鉴权头

涉及位置：

- `src/apps/api/src/adapters/volcano-asr/index.ts:338-348`

实现检测到 `VOLCANO_ASR_ACCESS_KEY` 后发送：

```http
Authorization: Bearer;<ACCESS_KEY>
```

火山官方旧版鉴权要求：

```http
X-Api-App-Key: <APP_ID>
X-Api-Access-Key: <ACCESS_TOKEN>
```

当前旧版分支既使用了错误 header，又没有发送 App Key。配置旧控制台凭据时会鉴权失败。新版 `X-Api-Key` 分支不受此问题影响。

官方依据：[火山引擎流式语音识别 WebSocket 文档](https://www.volcengine.com/docs/6561/1354869)

## 2. 已验证项目

| 验证项 | 结果 |
|---|---|
| Phase 3 聚焦测试 | `90/90`，退出码 0，自然退出 |
| 当前 API 测试 | `175/175`，退出码 0，自然退出 |
| `npm run build` | 退出码 0 |
| `npm run lint` | 退出码 0 |
| `npm run test --workspaces` | 退出码 0；API 175/175，web/shared 当前没有测试 |
| `npm --workspace apps/api run scan:secrets` | 退出码 0，未发现密钥泄露 |
| `git diff --check 25c7022 96b0eb4` | 退出码 0 |
| 当前 `git diff --check` | 退出码 0 |

自动化通过不能覆盖上述协议问题：协议测试当前明确断言拒绝官方最终帧；当前 build 又依赖未提交的配置行。

## 3. 未完成验收

- 未配置真实火山凭据，未完成 5/15/30 秒语音、静音、弱网、断网恢复及错误凭据验收。
- 未完成 iPhone Safari/PWA 真机验收。
- Phase 3 规范要求的真实服务受控测试、弱网测试和真机交付条件尚未满足。

## 4. 范围与工作区保护

审核期间未修改、恢复、暂存或提交已有工作区内容。审核开始时已有以下预存内容：

- 已修改：`.gitignore`
- 已修改：`docs/PROJECT_STATUS.md`
- 已修改：`src/apps/api/src/config/index.ts`
- 已修改：`src/apps/web/vite.config.ts`
- 未跟踪：`AGENTS.md`
- 未跟踪：`docs/PHASE_2_3_ACCEPTANCE_TEST_RECORD.md`
- 未跟踪：`nul`
- 未跟踪：`src/apps/api/test/gateway-message-validate.test.ts`

本报告是审核后唯一新增的交付文件。

## 5. 最终结论

`NEEDS_CHANGES`

在以下问题修复并重新独立审核前，不能把 Phase 3 标记为真实火山 ASR 验收通过：

1. 支持并正确解析真实最终响应 flag。
2. 使请求参数与 final 判定条件符合官方 `definite` 语义。
3. 将 `VOLCANO_ASR_RESOURCE_ID` 配置纳入受控提交和非敏感配置示例。
4. 修正或删除不可用的旧控制台鉴权分支。
5. 完成真实服务、弱网及 iPhone Safari/PWA 验收。

## 6. 修复复核（2026-07-31）

### 6.1 修复结果

本报告 1.1～1.4 的代码问题已在当前工作区修复：

1. `parseFrame()` 已接受 `FLAG_NEGATIVE_SEQUENCE`，使用有符号大端整数读取 sequence；新增官方最终 `Full server response` 形态的正向回归测试和截断边界测试。
2. 真实火山请求 payload 已显式设置 `enable_nonstream: true`；生产连接与测试共用结构化请求 helper，final 判定条件通过纯函数测试锁定。
3. `src/.env.example` 已增加非敏感 `VOLCANO_ASR_RESOURCE_ID=`；`src/apps/api/src/config/index.ts` 中现有资源 ID 配置必须与本次修复一并纳入最终提交，才能保证干净检出自洽。
4. 新版控制台继续发送 `X-Api-Key`；旧版控制台改为发送 `X-Api-App-Key` 与 `X-Api-Access-Key`，并明确验证不再发送 `Authorization`。
5. 新增本地受控 `WebSocketServer` 生产链路测试，真实经过 `VolcanoAsrAdapter.start()`、生产握手 header、首帧 payload、audio/stop、`0b0011` 最终响应、`onFinal` 回调与资源关闭；统一 2 秒 deadline 使连接或 callback 回归确定失败，timer、client、server 和临时 config 均在 `finally` 清理。

修复涉及的 Phase 3 文件：

- `src/.env.example`
- `src/apps/api/src/config/index.ts`（修复前已有、但必须纳入最终提交的资源 ID 配置）
- `src/apps/api/src/adapters/volcano-asr/index.ts`
- `src/apps/api/test/volcano-asr.test.ts`

### 6.2 修复后验证

| 验证项 | 结果 |
|---|---|
| Phase 3 聚焦测试 | `95/95`，退出码 0，自然退出；包含本地生产 adapter 链路 |
| `npm run build` | 退出码 0 |
| `npm run lint` | 退出码 0 |
| `npm --workspace apps/api test` | `183/183`，退出码 0，自然退出 |
| `npm run test --workspaces` | 退出码 0；API `183/183`，web/shared 当前没有测试 |
| `npm --workspace apps/api run scan:secrets` | 退出码 0，未发现密钥泄露 |
| `git diff --check` | 退出码 0 |

### 6.3 修复复核结论

`PASS_WITH_NOTES`

自动化范围内的 4 个 findings 已关闭。以下事项仍未验收，不能据此声称 Phase 3 真实服务或真机验收通过：

本地自动化已经覆盖真实生产 adapter 代码路径，但服务端是受控本地模拟端点，不等价于火山线上服务验收。

- 真实火山凭据下的 5/15/30 秒语音、静音、错误凭据、弱网和断网恢复。
- iPhone Safari/PWA 真机录音、AudioWorklet、流式 final 与 Phase 2 降级闭环。
- 修复尚在工作区中，最终提交必须同时包含上述 4 个 Phase 3 文件，避免再次产生依赖未提交配置的不可构建基线。
