# BZR 项目现状总结

> 生成时间：2026-07-21
> 项目：班主任 AI 记忆助手 PWA（React + Vite + Fastify + SQLite，npm workspaces monorepo）

---

## 1. 阶段总览

| 阶段 | 内容 | 状态 |
|------|------|------|
| Phase 0 | 语音 demo | ✅ 已完成 |
| Phase 1 | 工程骨架与基础数据闭环（登录、班级/学生/记录 CRUD、档案时间线） | ✅ 已完成 |
| Phase 2 | 本地录音与可靠上传 | ✅ 代码完成，⚠️ 真机验收部分通过（连续 20 次录音未覆盖） |
| Phase 3 | 流式 ASR（火山/豆包） | 🟡 **骨架闭环（Mock 模式）**，真实接入未完成 |
| Phase 4 | AI 整理与确认写入 | ⏸ 未开始 |
| Phase 5 | 查询、生成与提醒 | ⏸ 未开始 |
| Phase 6 | 数据保护与真实试用 | ⏸ 未开始 |

**当前位置：Phase 3 骨架完成，采用"方案 X"——Mock 闭环 + 真实接入路径文档化，不被火山凭据阻塞。**

---

## 2. Phase 2 状态（已完成）

### 代码层（全部通过）
- **后端**：`POST /api/voice/upload`（base64 JSON、幂等 `clientSessionId`、原子保存 tmp→rename、模拟转写 `simulated:true`），`voice.test.ts` 6 用例。
- **前端**：`useVoiceRecorder` hook（MIME 探测/90s 上限/取消/资源释放）、IndexedDB 待上传队列（`voice-queue.ts`）、`UploadQueue` UI、`HomePage` 接入。
- **验证**：build ✅ / lint ✅ / test 33/33 ✅。

### 关键 bug 修复（2026-07-14）
`handleStop` 中 `releaseTracks()`（清空 `chunksRef`）曾在 `new Blob(chunksRef)` 之前执行，导致 Blob 永远 0 字节被静默丢弃。已修复为「先 Blob 再释放」。

### 真机验收
- 用户已做真机测试，**未覆盖「连续录音 20 次」压力项**，其余边界场景覆盖情况待确认。
- 交付了 `docs/phases/PHASE_2_DEVICE_TEST_PLAN.md`（14 个用例，与代码逐行对齐，P0/P1 分级）。

---

## 3. Phase 3 本轮做了什么

### 3.1 产出清单（对照实际改动）

| 文件 | 类型 | 变更 |
|------|------|------|
| `TASK.md` | 改 | Phase 3 任务规范，技术方案更新为 PCM 路线 |
| `src/packages/shared/src/types/index.ts` | 改 | 新增 `VoiceStream*` 完整 WS 协议类型 + 9 个稳定错误码 |
| `src/apps/api/src/adapters/volcano-asr/index.ts` | 改 | 完整重写：`MockAsrAdapter` + `VolcanoAsrAdapter` 骨架 + 工厂按凭据切换 |
| `src/apps/api/src/modules/voice/ws-gateway.ts` | 改 | 完整重写：鉴权、Schema 校验、seq ack、幂等、降级落盘、5 条资源清理路径 |
| `src/apps/api/src/modules/voice/service.ts` | 改 | 新增 `saveStreamedAudio`（与 Phase 2 共用幂等键） |
| `src/apps/web/src/features/voice/useVoiceStream.ts` | 新增 | WS + 250ms 分片 + ack 队列 + 断线重连重发 + final 超时 + 降级触发 + 采样率探测 |
| `src/apps/web/src/features/voice/useVoiceRecorder.ts` | 改 | 新增 `fallbackSaveAndUpload` 降级入口 |
| `src/apps/web/src/features/voice/HomePage.tsx` | 改 | 接入流式入口，新增 connecting/重连中/降级 状态展示 |
| `src/apps/api/scripts/scan-secrets.mjs` | 新增 | 密钥扫描脚本（构建产物+源码+Git diff+日志） |
| `src/apps/api/package.json` | 改 | 新增 `scan:secrets` 脚本 |
| `src/apps/api/test/voice-stream.test.ts` | 新增 | 7 个测试（4 个 saveStreamedAudio + 3 个 Mock adapter 合同） |
| `docs/phases/PHASE_3_VOLCANO_INTEGRATION.md` | 新增 | 火山真实接入实施文档（PCM AudioWorklet + 二进制协议 + 步骤） |

### 3.2 核心设计决策

1. **幂等键统一**：流式与 Phase 2 降级路径共用同一 `clientSessionId`，落盘时通过 `saveStreamedAudio` 幂等，重试/降级不产生重复记录。
2. **完整音频兜底**：浏览器端 WS 分片发送的同时累积完整 `chunks`，任何 WS/ASR 失败都能降级到 Phase 2 IndexedDB 上传路径，**不丢录音**。
3. **资源清理 5 条路径**：组件卸载、cancel、stop、WS close、WS error 都正确释放音轨、清定时器、关闭 WS、取消 ASR。
4. **密钥零外泄**：第三方密钥仅后端 `config` 读取，前端不接触；已提供 `scan-secrets.mjs` 自动化扫描。
5. **断线重连**：WS 短断→指数退避重连（1s/2s/4s，最多 3 次）→重发未确认分片→继续流式；重连耗尽才降级。
6. **WebM 不兼容决策**：火山引擎不支持 WebM 容器，最终确定 PCM via AudioWorklet 方案（已文档化，前端 PCM 化改动尚未实施）。

### 3.3 验证结果

```
build ✅   lint ✅   test 40/40 ✅   scan:secrets ✅（无泄露）
└─ Phase 1+2 共 33 个 + Phase 3 新增 7 个
```

### 3.4 多代理协作过程（记录）
- 双轨制：实现代理（default 模型）+ 审核代理（reasoning 模型）。
- 子代理 B（密钥扫描）✅ 落地；子代理 C（采样率探测）✅ 落地；子代理 A（断线重连）改动被 C 覆盖丢失，**由主线程补回**。
- 教训：**并行子代理禁止改同一文件**，否则后者 Write 覆盖前者改动。
- 审核代理终审结论：**PASS_WITH_NOTE**，无 P0，4 个 P1 均为建议级（已修 TASK.md 文档不一致项）。

---

## 4. 还没做什么（Phase 3 闭环缺口）

按项目规则「Mock/空实现不计入完成度」，Phase 3 **尚未闭环**。剩余缺口：

| # | 缺口 | 优先级 | 依赖外部资源 |
|---|------|--------|--------------|
| 1 | `VolcanoAsrAdapter` 真实实现（火山二进制协议帧封装/解析、鉴权、错误映射） | P0 | 火山协议文档（已研究）+ 凭据 |
| 2 | 前端 PCM 化（AudioWorklet 替代 MediaRecorder 输出 16kHz 16bit mono 裸流） | P0 | 无（可先实施） |
| 3 | 真实服务验收（5/15/30s 语音、静音、弱网、断网恢复、主动取消） | P0 | **火山凭据** |
| 4 | 真机验收（iPhone Safari/PWA 流式闭环 + 降级路径） | P1 | iPhone + HTTPS |
| 5 | 断线重连的自动化测试用例 | P2 | 无 |

**当前 `VolcanoAsrAdapter.sendAudioChunk` 仍为骨架（未接真实服务）**，是闭环的核心阻塞项。

---

## 5. 闭环 Phase 3 需要准备什么

### 5.1 必须由你提供
1. **火山引擎账号 + ASR 服务开通**：大模型流式语音识别（bigmodel）服务。
2. **凭据**（配置到后端环境变量，前端不接触）：
   - `VOLCANO_ASR_APP_ID`
   - `VOLCANO_ASR_ACCESS_KEY`
   - `VOLCANO_ASR_SECRET_KEY`
   - `VOLCANO_ASR_WS_URL`（大模型流式端点）
3. **配额确认**：测试期并发数、时长配额，避免验收中途被限流。
4. **一台 iPhone + 局域网 HTTPS 环境**（mkcert 本地证书，见 PHASE_2_DEVICE_TEST_PLAN §2.3）用于真机验收。

### 5.2 我可以在凭据到位前先做
1. **前端 PCM 化**（AudioWorklet）——不依赖凭据，可先实施并跑通 Mock。
2. **补断线重连自动化测试**。
3. **按 `PHASE_3_VOLCANO_INTEGRATION.md` 预写 `VolcanoAsrAdapter` 真实代码**（凭据到位后仅需填参数联调）。

### 5.3 凭据到位后的联调步骤
1. 配置环境变量 → 工厂自动切换到 `VolcanoAsrAdapter`。
2. 跑受控真实服务测试（5/15/30s + 静音 + 弱网 + 断网 + 取消）。
3. `scan:secrets` 确认构建产物/日志/Git diff 无密钥。
4. iPhone 真机验收流式闭环 + 降级路径。
5. 全部通过 → Phase 3 闭环 → 进入 Phase 4。

---

## 6. 未提交改动提醒

以下改动**尚未 git commit**（`git status` 实测）：
- 改：`TASK.md`、`package.json`、`volcano-asr/index.ts`、`service.ts`、`ws-gateway.ts`、`HomePage.tsx`、`useVoiceRecorder.ts`、`shared/types/index.ts`
- 新增：`PHASE_2_DEVICE_TEST_PLAN.md`、`PHASE_3_VOLCANO_INTEGRATION.md`、`scripts/scan-secrets.mjs`、`voice-stream.test.ts`、`useVoiceStream.ts`

建议按「逻辑独立改动拆分提交」原则分批提交（如：Phase 3 协议+网关一提交、密钥扫描一提交、文档一提交）。
