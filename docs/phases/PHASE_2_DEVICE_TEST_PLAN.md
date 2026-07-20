# Phase 2 真机测试实施文档

> 适用范围：Phase 2「本地录音与可靠上传」的 iPhone Safari / PWA 真机验收
> 配套规范：`docs/phases/PHASE_2_LOCAL_RECORDING_UPLOAD.md` §11 边界情况、§13 验收标准
> 代码基线：`src/apps/web/src/features/voice/**`、`src/apps/web/src/lib/voice-queue.ts`、`src/apps/api/src/modules/voice/**`

---

## 1. 测试目标

验证以下闭环在真机上稳定成立：

1. 录音 → IndexedDB 持久化 → 上传 → 模拟转写回显
2. 失败/断网/刷新后录音不丢，可恢复重试
3. 取消的录音不产生任何业务记录
4. 同一 `clientSessionId` 重试不重复落盘
5. 资源（音轨、定时器）在结束/取消/卸载时全部释放

核心优先级：**不丢录音**。

---

## 2. 环境准备

### 2.1 服务端

```bash
# 在 src 目录
npm run dev
# 后端默认监听 http://localhost:3001
```

确认 `AUDIO_STORAGE_DIR`（`src/apps/api/src/config/index.ts`）指向可写目录，测试前清空该目录下的历史文件。

### 2.2 前端局域网访问

iPhone 无法访问 `localhost`，需要让 Vite 监听局域网 IP：

```bash
# 在 src 目录
npm run dev --workspace @bzr/web -- --host
# 输出会给出 http://192.168.x.x:5173 形式的局域网地址
```

### 2.3 HTTPS 与麦克风权限

**关键约束**：`getUserMedia` 仅在安全上下文可用。iPhone Safari 对局域网 HTTP IP **不信任**，麦克风会被拒绝。三种解决方式：

| 方式 | 操作 | 适用场景 |
|------|------|----------|
| A. Safari 信任 localhost | iPhone Safari 直接访问 `http://<局域网IP>:5173`，Safari 会提示"非安全连接"，需手动信任 | 临时调试，可能仍被拒 |
| B. mkcert 本地证书 + Vite HTTPS | `mkcert <局域网IP>` → 配置 `vite.config.ts` 的 `server.https` | 推荐方案 |
| C. 安装为 PWA 后测试 | Safari 打开 → 分享 → 添加到主屏 → 从主屏启动 | 必测项（PWA 模式） |

> ⚠️ 测试前必须确认 iPhone Safari 能正常弹出麦克风权限请求。若始终不弹，先排查 HTTPS 上下文，否则后续全部场景无效。

### 2.4 测试账号

准备一个已登录账号（Phase 1 已实现登录闭环）。测试前清空该账号的 `voice_sessions` 表与 `AUDIO_STORAGE_DIR`：

```bash
# 谨慎执行，仅测试环境
sqlite3 src/data/bzr.db "DELETE FROM voice_sessions;"
rm -f <AUDIO_STORAGE_DIR>/*.webm <AUDIO_STORAGE_DIR>/*.m4a <AUDIO_STORAGE_DIR>/*.bin
```

### 2.5 iPhone 调试工具

- Mac：Safari → 开发 → iPhone 设备 → 选择页面，可看 console、Network、IndexedDB
- 无 Mac：在页面注入临时日志面板（本测试不强求）

---

## 3. 测试场景矩阵

| 编号 | 场景 | 优先级 | 对应规范条目 |
|------|------|--------|--------------|
| T01 | 首次录音权限请求 | P0 | §10、§11 |
| T02 | 正常录音 → 上传 → 模拟转写回显 | P0 | §13 |
| T03 | 取消录音（按下后滑出取消） | P0 | §10、§13 |
| T04 | 90 秒自动停止 | P0 | §5.1、§13 |
| T05 | 上传中断网 → 队列保留 → 恢复重试 | P0 | §11、§13 |
| T06 | 上传中刷新页面 → 恢复 | P0 | §11、§13 |
| T07 | 应用重启后恢复待上传项 | P0 | §5.2、§13 |
| T08 | 连续录音 20 次无丢失 | P0 | §13 |
| T09 | 权限拒绝处理 | P1 | §10、§11 |
| T10 | 0 字节录音静默丢弃 | P1 | §11 |
| T11 | 幂等重试不重复落盘 | P1 | §5.2、§13 |
| T12 | 手动删除本地录音 | P1 | §5.2 |
| T13 | 页面切换/卸载释放音轨 | P1 | §5.1、§13 |
| T14 | PWA 模式下完整闭环 | P0 | §13 |

---

## 4. 详细测试用例

### T01 首次录音权限请求

**前置**：iPhone Safari 设置 → Safari → 麦克风 → 未设置或"询问"。

**步骤**：
1. 登录后进入首页，确认输入方式为"语音"。
2. 查看状态文案，应为"按住按钮开始说话，松开后完成本次记录。"。
3. 按住录音按钮。
4. 观察 Safari 弹出的麦克风权限请求弹窗。
5. 点击"允许"。

**预期**：
- 步骤 3 后状态文案变为"正在请求麦克风权限..."。
- 步骤 5 后状态切换为录音中，显示 Waveform 动画与 LiveTranscript（初始为空）。

**判定**：✅ 全部预期成立。❌ 弹窗不出现 → 检查 HTTPS 上下文（见 §2.3）。

---

### T02 正常录音 → 上传 → 模拟转写回显

**前置**：T01 已通过，麦克风权限已授予。

**步骤**：
1. 按住按钮，说一句话（约 3-5 秒）。
2. 松开按钮。
3. 等待 1-3 秒。

**预期**：
- 松开后状态切到"transcribing_done"，文案先显示"正在上传录音..."。
- 上传完成后"本次记录"区域顶部出现新气泡，来源标"语音"，内容形如：
  > [模拟转写] 录音时长约 4 秒。这是一条模拟识别结果，真实语音转写将在 Phase 3 接入。
- 待上传列表（页面下方"待上传录音"区块）**不出现**该条目（上传成功已移除）。

**服务端验证**：
```bash
ls <AUDIO_STORAGE_DIR>
# 应有一个 voice_xxxxxxxxxxxx.webm 文件
sqlite3 src/data/bzr.db "SELECT id, status, duration_ms, audio_path, final_transcript FROM voice_sessions;"
# 应有一条 completed 记录，duration_ms 与实际录音时长接近，final_transcript 含"模拟转写"
```

**判定**：✅ 文件存在、DB 记录存在、UI 气泡出现且文案正确。❌ 气泡显示"录音已保留..." → 上传失败，进 T05 排查。

---

### T03 取消录音

**前置**：T01 已通过。

**步骤**：
1. 按住按钮，说几句话（约 3 秒）。
2. 手指滑出按钮区域触发取消（`VoiceButton` 的 `onCancel`）。

**预期**：
- 状态立即回到 idle，文案回到"按住按钮开始说话..."。
- "本次记录"区域**不出现**新气泡。
- "待上传录音"列表**不出现**该条目。

**服务端验证**：
```bash
sqlite3 src/data/bzr.db "SELECT COUNT(*) FROM voice_sessions;"
# 数量不应增加
ls <AUDIO_STORAGE_DIR>
# 不应新增音频文件
```

**IndexedDB 验证**（Safari 开发者工具 → 存储 → IndexedDB → bzr-voice-queue → recordings）：
- 不应有本次取消的记录。

**判定**：✅ UI、服务端、IndexedDB 三处均无残留。❌ 服务端多出记录 → 取消逻辑漏写，属 P0 缺陷。

---

### T04 90 秒自动停止

**前置**：T01 已通过。

**步骤**：
1. 按住按钮，持续不出声或轻声说话。
2. 不松手，等待 90 秒。

**预期**：
- 录音持续期间 Waveform 持续动画。
- 第 90 秒附近（`MAX_DURATION_MS = 90_000`）录音自动停止，状态切到 transcribing_done。
- 后续流程同 T02：气泡出现、模拟转写"录音时长约 90 秒"。
- 期间手指未松开，不应触发取消。

**判定**：✅ 自动停止、上传成功、无取消误触发。❌ 录音超过 90 秒未停 → 定时器失效，P0。

---

### T05 上传中断网 → 队列保留 → 恢复重试

**前置**：T01 已通过。准备好可以快速切换的飞行模式。

**步骤**：
1. 开启飞行模式（或断开 WiFi），确认 iPhone 完全无网。
2. 按住按钮录音 3-5 秒，松开。
3. 观察状态文案。
4. 查看"待上传录音"列表。
5. 关闭飞行模式，恢复网络。
6. 在"待上传录音"列表中点击该条目的"重试"按钮。

**预期**：
- 步骤 3：状态文案显示"录音已保留，可在下方待上传列表重试。"。
- 步骤 4：列表出现一条"待上传"或"失败"状态项，显示时长。
- 步骤 6：点击后按钮变为"上传中..."，成功后该条目从列表消失，"本次记录"区域出现模拟转写气泡。

**服务端验证**（步骤 6 后）：
```bash
sqlite3 src/data/bzr.db "SELECT id, status FROM voice_sessions WHERE id LIKE 'voice_%';"
# 应有一条 completed 记录，且 clientSessionId 与前端 IndexedDB 中此前保留的 id 一致
```

**判定**：✅ 断网不丢、重试成功、id 一致。❌ 断网后气泡显示通用错误而非"录音已保留" → 文案分支错误，P1。

---

### T06 上传中刷新页面

**前置**：T01 已通过。

**步骤**：
1. 按住按钮录音 5-10 秒（稍长一些，给刷新留时间），松开。
2. 在状态显示"正在上传录音..."期间（上传未完成时），立即下拉刷新页面。
3. 页面重新加载完成，登录态保留。
4. 查看"待上传录音"列表。

**预期**：
- 步骤 4：列表应出现该条录音，状态为"待上传"或"失败"（取决于刷新发生在上传的哪个阶段）。
- **不应**出现"上传中"永久卡住的状态（刷新后 `uploading` 状态不会被自动恢复逻辑识别为可重试，但条目仍应显示；若卡在 uploading，需手动点重试）。

> 注：`retryPendingUploads`（HomePage 启动时调用）只对 `pending` 或 `failed` 重试。若刷新时状态停在 `uploading`，需手动点重试按钮。这是已知行为，测试时记录是否影响体验。

**步骤**：
5. 点击"重试"。

**预期**：
- 上传成功后条目消失，气泡出现。

**判定**：✅ 刷新后录音可见、可重试、最终成功。❌ 刷新后录音消失 → IndexedDB 未持久化或刷新时机早于 `putRecording`，P0。

---

### T07 应用重启后恢复待上传项

**前置**：T05 或 T06 已产生一条待上传项。

**步骤**：
1. 确认"待上传录音"列表有至少一条 pending/failed 项。
2. 完全关闭 Safari 标签页或 PWA 进程。
3. 重新打开应用，登录。

**预期**：
- 首页加载完成后，"待上传录音"列表**自动出现**此前保留的项。
- `retryPendingUploads` 会在后台静默重试 pending/failed 项（不加气泡）。
- 若网络正常，几秒内条目消失；若仍失败，保留在列表。

**判定**：✅ 重启后列表恢复、自动重试触发。❌ 重启后列表为空 → IndexedDB 读取失败或 `HomePage` 的 `useEffect` 未执行，P0。

---

### T08 连续录音 20 次无丢失

**前置**：T01 已通过，网络稳定。

**步骤**：
1. 连续进行 20 次完整录音：每次按住 → 说话 2-3 秒 → 松开 → 等待气泡出现。
2. 中间可适当间隔，但不要刷新页面或切换标签。
3. 第 20 次完成后，统计"本次记录"区域语音气泡数量。

**预期**：
- 20 次录音全部产生气泡，文案均为模拟转写且时长递增合理。
- 全程浏览器不卡死、不崩溃、内存不爆（Safari 标签页内存占用观察可选）。
- 服务端文件数 = 20，DB voice_sessions 记录数 = 20。

**验证**：
```bash
ls <AUDIO_STORAGE_DIR> | wc -l   # 应为 20
sqlite3 src/data/bzr.db "SELECT COUNT(*) FROM voice_sessions WHERE status='completed';"  # 应为 20
```

**资源释放验证**：
- 进入 Safari 开发者工具 → 资源 → 检查是否有遗留的 MediaStream track（理想情况无法直接看，可通过页面无残留录音指示灯、无后台录音红点判断）。
- 切到其他标签页再切回，应用应正常响应。

**判定**：✅ 20 条全部落盘+回显、无卡死。❌ 数量 < 20 → 严重 P0，需排查 chunksRef 清空时机或 IndexedDB 写入失败。

> 若 20 次太耗时，可先做 10 次快速验证，再补足 20 次。

---

### T09 权限拒绝处理

**前置**：iPhone 设置 → Safari → 麦克风 → 设为"拒绝"。

**步骤**：
1. 按住录音按钮。

**预期**：
- 状态切到 `permission_denied`。
- 状态区域显示红色错误文案："无法使用麦克风，请检查浏览器权限后重试。"。
- 不创建 voice_session，不写 IndexedDB。

**步骤**：
2. 前往设置恢复权限为"询问"。
3. 返回页面，再次按住按钮。

**预期**：
- 重新弹出权限请求，允许后可正常录音。

**判定**：✅ 拒绝路径有明确提示、可恢复。❌ 卡死或无提示 → P1。

---

### T10 0 字节录音静默丢弃

**说明**：`handleStop` 中 `blob.size === 0` 时不存队列、不上传。真机上难以稳定触发 0 字节（除非设备故障），此用例**可选**。

**触发方式**：
- 按住按钮后立即松开（< 100ms），可能产生极小 blob。
- 或按住后立即取消，观察是否产生气泡。

**预期**：
- 不产生气泡，不写入 IndexedDB，不创建 voice_session。
- 状态回到 idle。

**判定**：✅ 无残留。❌ 产生空气泡或空文件 → P1。

---

### T11 幂等重试不重复落盘

**前置**：T05 已产生一条失败项，已知其 `clientSessionId`（从 Safari 开发者工具 IndexedDB 查看）。

**步骤**：
1. 记录该 `clientSessionId`（形如 `voice_xxxxxxxxxxxx`）。
2. 记录 `<AUDIO_STORAGE_DIR>` 下对应文件的修改时间：
   ```bash
   stat <AUDIO_STORAGE_DIR>/voice_xxxxxxxxxxxx.webm
   ```
3. 在"待上传录音"列表点击"重试"，等待成功。
4. 再次点击"重试"（若条目已消失，可通过手动构造请求或跳过此步）。

**预期**：
- 首次重试成功，气泡出现，条目消失。
- 服务端文件修改时间**不变**（幂等未重写）。
- DB 中该 id 仍只有一条 completed 记录。

**验证**：
```bash
stat <AUDIO_STORAGE_DIR>/voice_xxxxxxxxxxxx.webm   # mtime 不变
sqlite3 src/data/bzr.db "SELECT COUNT(*) FROM voice_sessions WHERE id='voice_xxxxxxxxxxxx';"  # 应为 1
```

**判定**：✅ 文件未重写、记录未重复。❌ 文件 mtime 变化或 DB 出现重复 → 幂等失效，P1。

> 注：前端上传成功后会从 IndexedDB 移除条目，正常流程下不会触发二次重试。此用例主要验证后端 `saveUploadedAudio` 的幂等分支。

---

### T12 手动删除本地录音

**前置**：T05 已产生一条失败项。

**步骤**：
1. 在"待上传录音"列表点击"删除"。
2. 观察 confirm 弹窗。
3. 点击"确认"。

**预期**：
- 弹窗文案："确认删除这条本地录音？此操作无法撤销。"。
- 确认后条目从列表消失。
- IndexedDB 中该条目被删除。
- 服务端无变化（本就未上传成功）。

**验证**：
- Safari 开发者工具 → IndexedDB → recordings，对应 id 消失。

**判定**：✅ 本地清理成功、有二次确认。❌ 无确认直接删 → P1。

---

### T13 页面切换/卸载释放音轨

**前置**：T01 已通过。

**步骤**：
1. 按住按钮开始录音。
2. 录音中，切到其他 Safari 标签页或按 Home 键回桌面。
3. 等待 10 秒。
4. 切回应用标签页。

**预期**：
- 切回后录音状态不应继续（Safari 后台会暂停 MediaRecorder，切回后状态可能停留在 recording 但实际无数据）。
- 释放按钮或点击取消后，状态回到 idle。
- 不应出现"幽灵录音"持续消耗麦克风（iPhone 顶部状态栏的橙色录音指示灯应熄灭）。

**步骤**：
5. 录音中直接关闭标签页或退出 PWA。
6. 重新打开。

**预期**：
- 无报错。
- IndexedDB 中不应有"uploading"状态的残留（取决于关闭时机，若卡在 uploading，重启后需手动重试）。

**判定**：✅ 录音指示灯熄灭、无崩溃。❌ 录音指示灯常亮 → 音轨未释放，P1。

---

### T14 PWA 模式完整闭环

**前置**：通过 Safari 分享 → 添加到主屏，已安装 PWA。

**步骤**：
1. 从主屏图标启动 PWA。
2. 登录。
3. 执行 T02（正常录音闭环）。
4. 执行 T05（断网重试）。

**预期**：
- PWA 模式下麦克风权限独立于 Safari，首次会重新请求。
- 闭环行为与 Safari 一致。
- PWA 全屏模式下 `confirm` 弹窗应正常显示。

**判定**：✅ PWA 行为对齐 Safari。❌ PWA 下麦克风被拒 → 多为 manifest 或 HTTPS 配置问题，P0。

---

## 5. 测试记录模板

每个用例填写一行：

| 用例 | 测试时间 | 结果（✅/❌/⏸跳过） | 实际现象 | 缺陷编号 |
|------|----------|---------------------|----------|----------|
| T01  |          |                     |          |          |
| T02  |          |                     |          |          |
| ...  |          |                     |          |          |

### 缺陷记录格式

```
缺陷编号：BUG-P2-001
用例：T05
现象：断网录音后"待上传录音"列表未出现条目
复现步骤：
  1. ...
预期：条目出现
实际：列表为空
环境：iPhone 13 iOS 17.2 / Safari 17 / 局域网 HTTP
```

---

## 6. 验收清单

测试完成后，逐项确认：

- [ ] T01-T08、T14 全部 ✅（P0 项不可有缺陷）
- [ ] T09-T13 至少 ⏸ 或 ✅（P1 项可有记录在案的已知行为）
- [ ] 连续 20 次录音，服务端文件数 + 本地待上传数 = 有效录音数（§13）
- [ ] 断网/刷新/服务端失败后，完整录音仍可恢复重试（§13）
- [ ] 取消的录音无任何业务记录（§13）
- [ ] 录音指示灯在结束/取消/卸载后熄灭（§13）
- [ ] `npm run build && npm run lint && npm run test --workspaces` 全通过（已确认 33/33）

---

## 7. 已知行为（非缺陷）

测试中遇到以下情况属已知行为，不需要提缺陷：

1. **刷新后条目卡在"上传中"**：`retryPendingUploads` 仅重试 `pending`/`failed`，`uploading` 状态需手动点重试。原因：避免重复上传正在进行的请求。
2. **取消在权限弹窗期间**：`stop()` 在 `requesting_permission` 状态下设 `releaseRequestedRef`，`getUserMedia` 返回后检查 `cancelledRef` 并释放。若弹窗未完成就松开，状态会回到 idle，不创建 session。
3. **模拟转写文案固定**：`[模拟转写] 录音时长约 N 秒...`，N 为 `Math.max(1, Math.round(durationMs/1000))`。这是 Phase 2 的明确标记，Phase 3 替换为真实 ASR。
4. **0 字节录音静默丢弃**：`handleStop` 中 `blob.size === 0` 分支，无提示。真机难触发。

---

## 8. 回滚说明

测试中发现 P0 缺陷需回滚 Phase 2 时：

- **前端回滚**：移除 `useVoiceRecorder`、`UploadQueue`、`voice-queue.ts`，恢复 `HomePage`。IndexedDB 数据保留不删。
- **后端回滚**：移除 `POST /api/voice/upload` 路由和 `saveUploadedAudio`。已上传音频文件和 voice_session 记录保留，不自动删除。

详见 `TASK.md` §回滚说明。

---

## 9. 测试通过后的下一步

Phase 2 验收完成后，进入 **Phase 3：流式 ASR**（`docs/phases/PHASE_3_STREAMING_ASR.md`）。Phase 3 将：
- 替换 `saveUploadedAudio` 中的模拟转写为真实火山/豆包 ASR
- 引入 WebSocket 流式上传和 partial transcript
- `simulated: true` 标记将切换为 `false`

Phase 2 的"不丢录音"基线在 Phase 3 必须保持。
