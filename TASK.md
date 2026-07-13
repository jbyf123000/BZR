# TASK: Phase 2 — 本地录音与可靠上传

## 背景

Phase 1 已完成（登录、学生/记录 CRUD、时间线、测试覆盖）。Phase 2 目标：浏览器录音、持久化待上传队列、后端音频接收、模拟转写。核心优先级"不丢录音"。详见 `docs/phases/PHASE_2_LOCAL_RECORDING_UPLOAD.md`。

## 技术方案

- **上传方式**：base64 JSON（`POST /api/voice/upload`），不新增 `@fastify/multipart` 依赖。
- **幂等键**：前端生成 `voice_<uuid>` 作为 clientSessionId，复用 `voice_sessions.id`，后端按 id 查重。
- **原子保存**：音频先写 `.tmp` 临时文件，`fs.renameSync` 移动到正式路径。
- **持久化队列**：IndexedDB 存 Blob + 元数据，不用 localStorage。
- **模拟转写**：后端返回固定模拟文本 + `simulated: true` 标记，UI 中明确区分。

## 目标

- 按住录音、松开结束、取消、90 秒上限。
- 录音 Blob 先入 IndexedDB 待上传队列，再尝试上传。
- 后端鉴权接收、校验、原子保存，返回模拟转写。
- 上传成功后才从队列移除；失败保留可重试。
- 同一 clientSessionId 重试返回同一结果，不重复落盘。
- 应用刷新后恢复待上传项。

## 允许修改的文件

- `TASK.md`
- `src/packages/shared/src/types/index.ts`（新增 UploadVoiceResponse）
- `src/apps/api/src/modules/voice/**`
- `src/apps/api/src/server.ts`（仅 bodyLimit）
- `src/apps/api/test/voice.test.ts`（新增）
- `src/apps/web/src/features/voice/**`
- `src/apps/web/src/lib/voice-queue.ts`（新增）
- `src/apps/web/src/lib/api.ts`

## 禁止修改的范围

- 不修改认证模型、学生/记录 public API 或无关数据库表结构。
- 不新增 npm 依赖。
- 不接入第三方 ASR SDK，不增加文本模型依赖。
- 不使用 localStorage 存储音频 Blob。
- 不在上传成功前删除本地音频。
- 不把音频内容或学生信息写入技术日志。
- 不因上传失败自动创建学生记录。
- 不把模拟转写描述为真实识别。
- 不把内存队列当作失败恢复方案。

## 分步骤实现计划

1. 更新 `TASK.md`。
2. shared 新增 `UploadVoiceResponse` 类型。
3. 后端 `voice/service.ts` 新增 `saveUploadedAudio`（幂等+原子保存+模拟转写）。
4. 后端 `voice/routes.ts` 新增 `POST /api/voice/upload`。
5. `server.ts` bodyLimit 调到 25MB。
6. 后端 `test/voice.test.ts`：成功、幂等、校验、401。
7. 前端 `lib/voice-queue.ts`：IndexedDB 封装。
8. 前端 `lib/api.ts` 增加 `uploadVoice`。
9. 前端 `features/voice/useVoiceRecorder.ts`：录音 hook（MIME 检测、90s、取消、资源释放、存队列）。
10. 前端 `features/voice/upload.ts`：上传逻辑（blob→base64→api→成功 remove/失败标记）。
11. 前端 `features/voice/UploadQueue.tsx`：待上传列表 UI。
12. `HomePage.tsx` 接入 hook + UploadQueue。
13. build、lint、test 验证。

## 期望行为

- 首次按下请求权限；拒绝后提示可执行授权步骤。
- 松开后立即结束采集，先存 IndexedDB，再尝试上传。
- 取消录音不存队列、不创建 voice session。
- 上传中断显示"录音已保留"，可手动重试。
- 同一 clientSessionId 重试返回同一结果，不重复落盘。
- 上传成功后清理本地 Blob，气泡显示后端模拟转写。
- 页面切换、卸载、异常时停止音轨释放资源。

## 边界情况

- 浏览器不支持 MediaRecorder 或无可用编码 → 明确提示。
- 权限拒绝、设备占用、录音中音轨结束。
- 0 字节、超长（>90s）、超限文件。
- 断网、超时、5xx、重复提交、响应丢失。
- IndexedDB 不可用或配额不足 → 提示但不崩溃。
- 后端磁盘不可写 → 返回 500，前端保留录音。

## 验证命令

在 `src` 目录运行：

```powershell
npm run build
npm run lint
npm run test --workspaces
```

真机验证（待人工）：iPhone Safari/PWA 连续录音 20 次、断网、上传中刷新、恢复后重试、权限拒绝、90 秒自动停止。

## 验收标准

- 录音→存队列→上传→模拟转写闭环可走通。
- 取消的录音不产生 voice session。
- 断网/失败后录音仍可在队列中看到并重试。
- 上传成功后队列项被移除。
- 同一 clientSessionId 重试不重复落盘。
- build、lint、test 通过且测试非 0。

## 回滚说明

前端回滚：移除 useVoiceRecorder/UploadQueue/voice-queue，恢复 HomePage。IndexedDB 数据可保留不删。后端回滚：移除 upload 路由和 saveUploadedAudio，已上传音频和 voice session 保留不自动删除。
