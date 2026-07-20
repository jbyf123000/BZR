# TASK: Phase 3 — 流式 ASR（火山/豆包）

## 背景

Phase 2 已完成本地录音与可靠上传闭环（录音→IndexedDB→base64 上传→模拟转写）。Phase 3 在不削弱本地兜底的前提下，引入 WebSocket 流式通道：前端分片发送音频到后端网关，后端通过 ASR adapter 调用真实火山/豆包 ASR，并实时回传 partial/final 转写。第三方密钥仅驻留服务端。完整原始录音仍可通过 Phase 2 路径降级上传。

## 技术方案

- **传输协议**：WebSocket（`ws://.../api/voice/stream`），JSON 消息 + base64 音频分片。
- **音频采集（目标方案，尚未实施）**：浏览器端通过 `AudioContext` + `AudioWorklet` 把麦克风 MediaStream 实时转为 **PCM 16kHz 16bit mono 裸流**（火山引擎仅支持 PCM/WAV/OGG/MP3 容器，不支持 WebM）。**当前代码仍为 MediaRecorder 输出 WebM/MP4，PCM 化实施路径详见 `docs/phases/PHASE_3_VOLCANO_INTEGRATION.md` §6。**同时用 `MediaRecorder` 累积一份完整音频供降级路径。
- **音频分片**：当前为 MediaRecorder `timeslice=250ms` 分片；目标方案为 AudioWorklet 每攒够 200ms PCM 数据（火山官方推荐）发送一个 `audio_chunk`，前端递增 `seq`。
- **服务端 ack**：每片成功接收后返回 `{type:"ack", seq}`。前端维护未确认队列，断线重连时重发。
- **断线重连**：WS 短断自动重连，指数退避（1s/2s/4s，最多 3 次），重连成功后补发未确认分片；达到上限或离线时降级。
- **幂等**：服务端按 `sessionId + seq` 去重，重复 chunk 直接 ack 但不重复送 ASR。
- **降级**：WS 连接失败、ASR 服务错误或超时，前端将 MediaRecorder 完整录音回退到 Phase 2 的 IndexedDB 上传路径，后端幂等键沿用同一 `clientSessionId`。
- **ASR adapter**：工厂函数 `createAsrAdapter()` 按 `VOLCANO_ASR_*` 环境变量是否配置返回真实或 Mock 实现。真实 adapter 实现火山大模型流式协议（`wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async`），二进制帧封装/解析，错误码映射，详见 `docs/phases/PHASE_3_VOLCANO_INTEGRATION.md` §5。
- **最终落盘**：WS 流式路径在 `stop` 时仍将完整音频原子保存到磁盘（与 Phase 2 相同目录），并写 voice_session `final_transcript` 与 `audio_path`。

## 目标

- 老师录制 5-30 秒普通话短语音时，可实时看到 partial transcript。
- 松开后获得 final transcript，写入 voice_session.final_transcript。
- 弱网、第三方失败、连接中断时，完整原始录音仍可通过 Phase 2 路径重试。
- 任何第三方密钥不出现在日志、API 响应、前端包、Git diff。

## 允许修改的文件

- `TASK.md`
- `src/packages/shared/src/types/index.ts`（新增 WebSocket 消息类型）
- `src/apps/api/src/modules/voice/ws-gateway.ts`（完整重写）
- `src/apps/api/src/modules/voice/service.ts`（新增 saveStreamedAudio）
- `src/apps/api/src/adapters/volcano-asr/index.ts`（扩展 Mock + 真实骨架）
- `src/apps/api/test/voice-stream.test.ts`（新增）
- `src/apps/api/.env.example`（新增/补充非敏感配置示例）
- `src/apps/web/src/features/voice/useVoiceStream.ts`（新增）
- `src/apps/web/src/features/voice/useVoiceRecorder.ts`（接降级分支）
- `src/apps/web/src/features/voice/HomePage.tsx`（接入流式入口）
- `src/apps/web/src/features/voice/LiveTranscript.tsx`（如需扩展 partial 展示）
- `src/apps/web/src/lib/api.ts`（如需新增 WS URL 工具函数）
- `docs/phases/PHASE_3_STREAMING_ASR.md`（同步现状）

## 禁止修改的范围

- 不修改 `.env`，不输出、复制或提交任何真实凭据。
- 不修改认证模型、学生/记录 public API、无关数据库表。
- 不新增 npm 依赖（WebSocket 已有 `ws`、`@fastify/websocket`）。
- 不删除 Phase 2 的完整录音上传路径与 IndexedDB 队列。
- 不将 partial transcript 写入学生 records。
- 不让业务 service 直接依赖第三方 ASR 响应字段。
- 不在日志中记录完整音频、完整转写或 Cookie。
- 不在本阶段接入 AI 语义整理或自动写入学生记录。

## 分步骤实现计划

1. 更新 `TASK.md`。
2. shared 新增 WS 消息类型（`VoiceStreamClientMessage`、`VoiceStreamServerMessage`、错误码枚举）。
3. 扩展 `adapters/volcano-asr/index.ts`：
   - `AsrAdapter` / `AsrStream` 接口保持
   - `MockAsrAdapter` 完整实现 partial/final/error 时序
   - 真实 adapter 骨架（占位实现，标记 TODO，凭据齐全时启用）
   - `createAsrAdapter()` 按配置选择
4. 改造 `ws-gateway.ts`：
   - 鉴权 → start → sessionId → 接收 audio_chunk（seq 校验+ack）→ ASR 流 → partial/final 转发 → stop/cancel 清理
   - 完整音频 buffer 累积，stop 时落盘（复用 Phase 2 saveAudioFile 逻辑）
   - 超时、异常、连接关闭清理
5. `service.ts` 新增 `saveStreamedAudio()`：与 Phase 2 幂等逻辑一致，但 transcript 来自 ASR 而非模拟。
6. 前端 `useVoiceStream.ts`：
   - WebSocket 连接管理（鉴权 cookie 自动携带）
   - MediaRecorder 分片（timeslice=250ms）→ base64 → audio_chunk
   - seq 递增、未确认队列、断线重连重发
   - partial/final 接收、状态机切换
   - 失败时回调降级（外部触发 Phase 2 上传路径）
7. `useVoiceRecorder.ts` 增加降级分支：流式失败时回落到 Phase 2 IndexedDB 路径。
8. `HomePage.tsx` 接入流式入口，LiveTranscript 显示 partial，气泡显示 final。
9. 后端 `test/voice-stream.test.ts`：消息 Schema、seq ack、重复/乱序、cancel/cleanup、Mock adapter 合同测试。
10. build、lint、test 验证。

## 期望行为

- `start` 成功后服务端返回 `{type:"session_started", sessionId}`，之后才接受 audio_chunk。
- 每个 audio_chunk 有序号 seq；服务端只确认成功接收的 seq。
- 重复 seq 幂等：直接 ack，不重复送 ASR、不污染转写。
- partial 可被后续 partial 替换，不持久化。
- `stop` 后等待 final；超时则保留完整音频并允许走 Phase 2 重试。
- `cancel` 后停止 ASR 会话，voice_session 标记 cancelled，不进入后续业务流程。
- 第三方失败时前端显示具体可恢复状态（如"识别服务暂时不可用，已为您保留录音"），而非伪造 final。

## 边界情况

- 连接未建立就产生音频块 → 缓冲，连接成功后补发。
- 消息乱序、重复、缺片、超大、JSON 非法 → 返回 error 或忽略。
- WS 短断、重连失败、stop 响应丢失 → 触发降级到 Phase 2。
- 第三方鉴权失败、限流、超时、协议变更 → 映射为稳定内部错误码。
- 不支持的编码、采样率错误、静音、空音频 → 明确错误提示。
- 用户快速按下松开、cancel 后迟到的 partial/final → 忽略不渲染。
- 同一用户同时打开多个录音页面 → 服务端按 sessionId 隔离。
- 服务进程重启 → 内存会话丢失，客户端检测到连接断开后降级。

## 验证命令

在 `src` 目录运行：

```powershell
npm run build
npm run lint
npm run test --workspaces
```

真实服务验收使用虚构内容，覆盖 5、15、30 秒语音、静音、弱网、断网恢复、主动取消。测试报告只记录结果和非敏感错误码。

## 验收标准

- 5-30 秒语音稳定返回 final transcript，录音中可见 partial。
- 弱网或第三方失败后原始录音仍存在并能降级重试。
- 取消后不产生 final 业务结果。
- 前端网络请求、构建产物、日志、Git diff 中不存在密钥。
- Mock 合同测试与受控真实服务测试均通过。
- build、lint、test 通过且测试非 0。

## 回滚说明

保留配置开关（`VOLCANO_ASR_*` 为空即 Mock）。回退时删除 WS 路由与前端 useVoiceStream 入口，Phase 2 上传路径保留。已录音频和 final_transcript 不删除。
