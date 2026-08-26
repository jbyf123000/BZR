# BZR Phase 2/3 测试执行与验收记录

> 用途：由测试执行者按顺序执行，并直接在本文档的“结果”栏填写实际结果。
> 
> 范围：Phase 2 本地录音与可靠上传、Phase 3 Mock 流式 ASR、Phase 3 真实火山 ASR、故障恢复、真机兼容性和数据安全。
> 
> 代码基线：执行前填写实际 Git commit。当前参考提交为 `96b0eb4`。

---

## 0. 填写规则与安全要求

### 0.1 结果标记

- `PASS`：预期全部满足。
- `FAIL`：预期未满足，必须填写缺陷编号。
- `BLOCKED`：环境或外部服务阻塞，必须填写阻塞原因。
- `SKIP`：明确跳过，必须填写原因。
- `N/A`：确认不适用，必须填写原因。

不要用“基本正常”“差不多”等描述代替结果。每个 FAIL 至少记录：复现步骤、预期、实际、设备/浏览器、时间、相关日志或截图位置。

### 0.2 数据和凭据

- 只使用虚构班级、学生和录音内容；不要把真实学生信息写进本文档、日志或截图。
- 不要把任何 API Key、Access Token、Secret、Cookie、数据库密码或连接串填入本文档。
- 真实火山配置只写在本机测试环境的 `.env` 中；文档中只记录“已配置/未配置”和变量名。
- 测试数据库、音频目录必须是测试环境。不要删除生产数据；执行清理命令前先确认路径。
- 日志截图必须遮挡 Cookie、凭据、完整音频内容和不必要的完整转写。

### 0.3 本轮测试信息

| 项目 | 填写结果 |
|---|---|
| 测试日期/时间 |  |
| 执行人 |  |
| Git commit |  |
| 工作区是否有未提交改动 |  |
| 操作系统 |  |
| Node.js 版本 |  |
| npm 版本 |  |
| 测试数据库路径 |  |
| 音频存储目录 |  |
| 测试账号说明（不要填密码） |  |
| 浏览器/版本 |  |
| 移动设备/iOS 版本 |  |
| 网络环境 |  |
| 真实火山凭据是否配置（是/否） |  |
| 真实火山服务区域/资源说明 |  |

---

## 1. 测试范围和当前已知边界

### 1.1 本轮必须确认的项目

- Phase 2 之前未完成的 iPhone 连续 20 次录音。
- Phase 2 上传中刷新、应用重启、断网恢复、权限拒绝和 90 秒自动停止。
- Phase 3 PCM AudioWorklet 是否真的产出并发送 `16 kHz / 16 bit / mono` PCM。
- Phase 3 MediaRecorder 完整音频是否同时保留，失败时是否只触发一次降级上传。
- 初连尚未建立时停止、重连等待时停止、重连期间新增 PCM、重放后继续发送。
- 旧 WebSocket 被替代后的迟到 ACK、partial、final、error、close 是否影响新连接。
- cancel、页面切换、卸载后的迟到回调是否仍会上传、重连或显示 final。
- 后端 ASR `sendAudioChunk` reject、ASR error、stop reject、no-final timeout 是否只产生一次失败终态。
- 失败后完整音频是否保留，`final_transcript` 是否保持 `NULL`，是否没有伪造 final。
- 真实火山服务的鉴权、5/15/30 秒普通话、静音、限流/错误和真机 Safari/PWA 行为。

### 1.2 不在本轮完成的功能

- Phase 4 AI 整理与确认写入。
- Phase 5 查询、生成和提醒。
- Phase 6 数据保护和真实用户试用。
- 不以 Mock 通过替代真实火山服务验收。
- 不以自动化测试通过替代 iPhone Safari/PWA 验收。

---

## 2. 执行前准备

### 2.1 版本和文件范围检查

在仓库根目录执行：

```powershell
git status --short
git rev-parse HEAD
git diff --name-only
```

记录：

| 检查项 | 结果 |
|---|---|
| 实际 commit |  |
| 是否存在未提交改动 |  |
| 未提交路径是否已确认属于预存工作区内容 |  |
| 是否发现凭据或真实学生数据 |  |

若发现疑似凭据，不要复制内容，只记录文件路径并停止扩散。

### 2.2 配置检查

后端从 `src/.env` 读取配置。不要输出完整 `.env`。只检查变量名是否存在：

```powershell
Select-String -Path .env -Pattern '^(APP_PORT|APP_BASE_URL|WEB_ORIGIN|DATABASE_URL|AUDIO_STORAGE_DIR|AUTH_SINGLE_USER_PASSWORD|SESSION_SECRET|VOLCANO_ASR_APP_ID|VOLCANO_ASR_ACCESS_KEY|VOLCANO_ASR_SECRET_KEY|VOLCANO_ASR_WS_URL|VOLCANO_ASR_RESOURCE_ID)=' | ForEach-Object { $_.Line.Split('=')[0] }
```

记录：

| 检查项 | 结果 |
|---|---|
| `APP_PORT` 已确认（默认 3001） |  |
| `WEB_ORIGIN` 已确认（默认 5173） |  |
| `DATABASE_URL` 指向测试数据库 |  |
| `AUDIO_STORAGE_DIR` 指向测试目录 |  |
| Mock 模式（火山关键配置为空） |  |
| 真实模式（关键配置已配置且未暴露值） |  |

### 2.3 启动服务

在 `src` 目录执行：

```powershell
npm run dev
```

如果需要让手机访问前端，另开终端执行：

```powershell
npm run dev --workspace @bzr/web -- --host
```

健康检查：

```powershell
Invoke-RestMethod http://localhost:3001/api/health
```

预期返回 `ok: true`。记录：

| 检查项 | 结果 |
|---|---|
| API 已启动 |  |
| Web 已启动 |  |
| 健康检查响应 |  |
| 实际 Web 地址 |  |
| 实际 API 地址 |  |

### 2.4 测试数据

准备一组虚构数据，例如：

- 班级：`测试班 2026`
- 学生：`测试学生甲`、`测试学生乙`
- 录音内容：`测试学生甲今天按时完成了作业。`

每轮测试前记录数据库和音频目录基线，不要直接清理不确定的路径：

```powershell
Get-ChildItem <AUDIO_STORAGE_DIR> -File -ErrorAction SilentlyContinue | Select-Object Name,Length,LastWriteTime
```

如使用 `sqlite3`，只查询测试数据库：

```powershell
sqlite3 <TEST_DB_PATH> "SELECT id,status,duration_ms,audio_path,final_transcript,error_code FROM voice_sessions ORDER BY started_at DESC;"
```

若机器没有 `sqlite3`，记录“未安装”，不要为了测试新增依赖。可通过应用界面或现有数据库查看工具完成同等检查。

---

## 3. 自动化验证基线

以下命令在 `src` 目录分别执行，不要串联以隐藏失败。每条命令都要记录退出码和是否自然返回。

### A01 API 测试

```powershell
npm --workspace apps/api test
```

预期：所有测试通过；测试进程在测试报告输出后自行回到 shell；没有 `--test-force-exit`、`process.exit()` 或人工杀进程。

| 项目 | 结果 |
|---|---|
| 状态 |  |
| 退出码 |  |
| tests / pass / fail |  |
| 是否自然退出 |  |
| 用时 |  |
| 输出摘要或日志路径 |  |

### A02 构建

```powershell
npm run build
```

预期：shared、api、web 均构建成功。

| 项目 | 结果 |
|---|---|
| 状态 |  |
| 退出码 |  |
| 输出摘要或日志路径 |  |

### A03 全工作区类型检查

```powershell
npm run lint
```

预期：所有 workspace 的 TypeScript 检查通过。

| 项目 | 结果 |
|---|---|
| 状态 |  |
| 退出码 |  |
| 输出摘要或日志路径 |  |

### A04 全工作区测试

```powershell
npm run test --workspaces
```

预期：API 测试通过；web/shared 若仍显示 `no tests yet`，记录为当前已知测试空缺，不得把它写成业务覆盖已通过。

| 项目 | 结果 |
|---|---|
| 状态 |  |
| 退出码 |  |
| API tests / pass / fail |  |
| web/shared 是否仍无测试 |  |
| 是否自然退出 |  |

### A05 密钥扫描

```powershell
npm --workspace apps/api run scan:secrets
```

预期：未发现密钥泄露。扫描输出中不要复制任何疑似密钥内容。

| 项目 | 结果 |
|---|---|
| 状态 |  |
| 退出码 |  |
| 扫描结果 |  |

---

## 4. Phase 2 真机和降级基线

### 4.1 真机环境要求

- 推荐 iPhone Safari 和“添加到主屏幕”的 PWA 各执行一次。
- `getUserMedia` 需要安全上下文。优先使用 HTTPS 局域网地址。
- 测试前确认麦克风权限为“询问”，并准备一次“拒绝”测试。
- 记录 iPhone 型号、iOS、Safari 版本、是否 PWA、是否 HTTPS。

### P01 首次权限允许

步骤：

1. 登录并进入语音输入。
2. 按住录音按钮。
3. 在权限弹窗中选择允许。

预期：出现权限请求状态，允许后进入录音中；没有重复弹窗、错误或无响应。

| 结果 | 实际现象 | 缺陷编号 |
|---|---|---|
|  |  |  |

### P02 权限拒绝和恢复

步骤：拒绝麦克风权限；观察页面；恢复系统权限后再次录音。

预期：显示明确错误；不产生音频、队列项或 voice session；恢复权限后可以再次录音。

| 结果 | 实际现象 | 缺陷编号 |
|---|---|---|
|  |  |  |

### P03 正常完整音频降级上传

该用例用于验证 MediaRecorder 完整文件和 Phase 2 上传路径，不要求流式路径成功。建议在录音开始后让 WebSocket 不可用，例如临时停止 API 或阻断 `/api/voice/stream`，但保持录音期间可继续产生 MediaRecorder 数据。

步骤：

1. 录音 5-10 秒，内容使用虚构文本。
2. 让流式连接失败或达到降级条件。
3. 松开按钮，等待备用上传结束。
4. 查看 UI、IndexedDB、数据库和音频目录。

预期：

- 只触发一次 `fallbackSaveAndUpload`。
- 使用与流式会话相同的 `clientSessionId`。
- 完整录音先进入队列；上传成功后队列项消失。
- 出现一条模拟转写气泡，数据库状态为 `completed`。
- 音频文件非 0 字节。

| 结果 | 实际现象 | session ID（可填虚构 ID） | 缺陷编号 |
|---|---|---|---|
|  |  |  |  |

### P04 取消录音

步骤：录音约 3 秒后滑出按钮或点击取消。

预期：回到 idle；不出现气泡；不上传；不增加 IndexedDB、voice session 或音频文件；麦克风指示灯熄灭。

| 结果 | 实际现象 | 缺陷编号 |
|---|---|---|
|  |  |  |

### P05 初连或重连等待时停止

步骤：按住按钮后立即停止，或在“正在重连”状态中停止。

预期：本地采集停止；只发生一次降级或保留队列；不会发送缺少 `sessionId` 的 stop；不会在停止后继续发起重连；不会出现第二条上传记录。

| 场景（初连/重连） | 结果 | 实际现象 | 缺陷编号 |
|---|---|---|---|
| 初连 |  |  |  |
| 重连等待 |  |  |  |

### P06 断网录音、恢复和重试

步骤：

1. 录音前准备飞行模式或可控断网。
2. 录音 5-10 秒，松开。
3. 确认录音出现在待上传列表。
4. 恢复网络，点击重试；必要时重新打开应用。

预期：完整音频不丢；队列项保留；恢复后最终只产生一条 completed session 和一条气泡；同一 `clientSessionId` 不变。

| 结果 | 断网时现象 | 恢复后现象 | session ID 是否相同 | 缺陷编号 |
|---|---|---|---|---|
|  |  |  |  |  |

### P07 上传中刷新页面

步骤：在录音结束、上传尚未完成时刷新页面；重新登录并检查待上传列表。

预期：录音不会消失；队列项可见并可重试。若显示 `uploading`，记录为现有行为并验证手动重试可完成，不得无限卡死。

| 结果 | 刷新时机 | 刷新后状态 | 手动重试结果 | 缺陷编号 |
|---|---|---|---|---|
|  |  |  |  |  |

### P08 应用完全重启后恢复

步骤：保留一条 pending/failed 队列项，关闭 Safari 标签页或 PWA，再重新打开。

预期：IndexedDB 项恢复；网络正常时自动重试或可手动重试；最终不重复落盘。

| 结果 | 实际现象 | 是否重复 | 缺陷编号 |
|---|---|---|---|
|  |  |  |  |

### P09 90 秒自动停止

步骤：持续录音至少 90 秒，不主动松开。

预期：约 90 秒自动停止；只产生一次结果或一次降级；后续不继续采集；音频可播放/文件非 0 字节；没有重复 stop。

| 结果 | 实际停止时间 | 上传/流式结果 | 是否重复 | 缺陷编号 |
|---|---|---|---|---|
|  |  |  |  |  |

### P10 连续 20 次录音

步骤：连续完成 20 次，每次录音 2-3 秒并等待本次结果后再开始下一次。

预期：20 次全部有结果；数据库 completed 数、非空音频文件数和有效录音数一致；没有旧转写串到新录音；没有卡顿、麦克风指示灯常亮或页面崩溃。

| 项目 | 结果 |
|---|---|
| 有效录音数 |  |
| UI 气泡数 |  |
| DB completed 数 |  |
| 非空音频文件数 |  |
| 待上传数 |  |
| 重复 session 数 |  |
| 页面/麦克风资源异常 |  |
| 总体结果 |  |

### P11 0 字节或极短录音

步骤：按下后立即松开，重复 2-3 次。

预期：0 字节录音静默丢弃；不出现气泡、不上传、不产生空文件或空 session。若设备无法稳定触发，记录 `SKIP` 和原因。

| 结果 | 实际现象 | 缺陷编号 |
|---|---|---|
|  |  |  |

### P12 页面切换、后台和卸载

步骤：录音中切换标签页、锁屏/回桌面、返回；再执行一次直接关闭页面或 PWA。

预期：回到页面后不会继续向旧会话发数据；取消/卸载不触发 fallback、final 或重连；麦克风轨道释放；迟到的 MediaRecorder 事件不产生上传。

| 场景 | 结果 | 实际现象 | 缺陷编号 |
|---|---|---|---|
| 切换标签页 |  |  |  |
| 回桌面/锁屏 |  |  |  |
| 关闭页面/PWA |  |  |  |

### P13 后端上传幂等

只在测试数据库执行。用同一个虚构 `clientSessionId` 重复提交同一音频，或对已有待上传项重复点击重试。

预期：只保留一条 voice session；completed 后重复请求不重复写文件、不新增记录；Phase 2 降级与流式使用相同 ID 时不产生第二条记录。

| 结果 | session 数 | 文件数/mtime 是否稳定 | 实际现象 | 缺陷编号 |
|---|---:|---|---|---|
|  |  |  |  |  |

---

## 5. Phase 3 Mock 流式验收

本节在未配置真实火山关键变量时执行。Mock 模式只证明本地协议和生命周期，不证明真实识别质量。

### M01 5 秒正常流式闭环

步骤：

1. 确认页面使用语音输入。
2. 录音约 5 秒。
3. 观察 partial、ack、stop 和 final 的顺序。
4. 查询数据库。

预期：

- start 后收到一次 `session_started`。
- 录音期间出现 partial；partial 不写入学生 records。
- 每个新 PCM chunk 只收到一次有效 ACK。
- stop 只在最后一个 chunk 已确认后发送。
- 只显示一次 final；final 后不再显示 partial/error。
- DB 为 `completed`，`final_transcript` 非空，音频非空。

| 结果 | partial 是否出现 | final 次数 | DB 状态 | 音频大小 | 缺陷编号 |
|---|---|---:|---|---:|---|
|  |  |  |  |  |  |

### M02 15 秒和 30 秒流式闭环

分别执行 15 秒、30 秒录音。记录 partial 连续性、最终时长、是否出现重复 final 或内存/页面卡顿。

| 时长 | 结果 | partial 连续性 | final 次数 | DB duration_ms | 缺陷编号 |
|---:|---|---|---:|---:|---|
| 15 秒 |  |  |  |  |  |
| 30 秒 |  |  |  |  |  |

### M03 PCM 采集和双轨验证

使用浏览器开发者工具或测试日志观察：

- AudioContext 实际采样率是否为 16000 Hz。
- AudioWorklet 是否输出 PCM 16 bit mono。
- PCM chunk 是否带唯一递增 `seq` 和稳定 `timestampMs`。
- MediaRecorder 是否同时产生完整降级 Blob。
- AudioWorklet 没有连接到可听输出，不产生回声。

预期：PCM 流和 MediaRecorder 轨道同时存在；流式失败时完整 Blob 仍可降级上传。

| 检查项 | 结果 | 证据位置/说明 | 缺陷编号 |
|---|---|---|---|
| 16000 Hz |  |  |  |
| 16 bit |  |  |  |
| mono |  |  |  |
| seq 唯一且递增 |  |  |  |
| timestampMs 保留 |  |  |  |
| MediaRecorder 完整 Blob |  |  |  |
| 无可听回放/回声 |  |  |  |

### M04 初连期间缓存和发送顺序

使用浏览器网络限速或在 WebSocket 建立后延迟 `session_started`。在 session_started 前产生多个 PCM chunk。

预期：chunk 按原始 seq 缓存；收到 session_started 后按 seq 升序发送；没有丢失、重复或 live chunk 越过历史 chunk。

| 结果 | 采集 seq 范围 | 服务端收到顺序 | 是否重复/丢失 | 缺陷编号 |
|---|---|---|---|---|
|  |  |  |  |  |

### M05 重连完整重放

在已发送至少 3 个 PCM chunk 后断开客户端 WebSocket，等待自动重连。重连成功后继续录音并停止。

预期：

- 使用同一个 `clientSessionId`。
- 新连接建立后从 seq=1 重放当前会话历史。
- 重放期间新 chunk 排队，不能插入历史重放中间。
- 重放后继续发送新 chunk，最后只产生一次 final。
- 旧连接的 close/error/ACK 不影响新连接。

| 结果 | 原连接 seq | 新连接重放 seq | 新增 seq | 顺序是否正确 | final 次数 | 缺陷编号 |
|---|---|---|---|---|---:|---|
|  |  |  |  |  |  |  |

### M06 重连耗尽后只降级一次

阻断 WebSocket 或持续断网，使重连达到上限。

预期：按 1s/2s/4s 退避后停止重连；只调用一次 fallback；保留完整音频；不再发送旧 socket 消息；最终只有一个可恢复队列项/结果。

| 结果 | 实际重连次数 | fallback 次数 | 队列结果 | 是否重复 | 缺陷编号 |
|---|---:|---:|---|---|---|
|  |  |  |  |  |  |

### M07 stop 顺序和尾部 flush

在录音结束时确保 worklet 仍有不足一个 200 ms 的尾部缓冲。

预期顺序：停止输入 → 请求带 requestId 的 flush → 先发送尾部 PCM → 收到同 requestId 的 flushed → MediaRecorder 最终 `dataavailable`/`onstop` → 等 ACK → stop → final。

| 检查项 | 结果 | 证据/实际顺序 | 缺陷编号 |
|---|---|---|---|
| 尾部 PCM 未丢失 |  |  |  |
| flush requestId 匹配 |  |  |  |
| 空尾缓冲可确认 |  |  |  |
| MediaRecorder 最终事件已等待 |  |  |  |
| stop 未早于 ACK barrier |  |  |  |
| final 只出现一次 |  |  |  |

### M08 stop/cancel/卸载互斥

分别在 requesting permission、connecting、recording、flush、等待 ACK、等待 final 阶段执行 stop、cancel、页面卸载。

预期：每种路径只有一个终态；cancel/卸载不 fallback、不 final、不重连；stop 失败只 fallback 一次。

| 阶段 | 操作 | 结果 | fallback 次数 | final 次数 | 是否重连 | 缺陷编号 |
|---|---|---|---:|---:|---|---|
| requesting permission | stop |  |  |  |  |  |
| connecting | stop |  |  |  |  |  |
| recording | cancel |  |  |  |  |  |
| flush | cancel |  |  |  |  |  |
| 等待 ACK | stop |  |  |  |  |  |
| 等待 final | cancel |  |  |  |  |  |
| 任意阶段 | 卸载 |  |  |  |  |  |

---

## 6. Phase 3 后端 production WebSocket 验收

自动化集成测试已经通过真实 Fastify、`@fastify/websocket`、实际 listen 端口和 `ws` 客户端覆盖本节。若需要人工复核，可使用浏览器或脚本连接现有唯一 `/api/voice/stream` 路由，不要新增测试路由或复制网关逻辑。

### G01 正常协议顺序

`start -> session_started -> audio_chunk -> ack -> stop -> final_transcript`。

| 结果 | 实际消息顺序 | DB 状态 | 缺陷编号 |
|---|---|---|---|
|  |  |  |  |

### G02 消息校验和 ACK 规则

逐项验证：错误 session、非法 base64、非法 timestamp、负数/浮点/跳号 seq、错误 lastSeq、重复 seq。

预期：非法数据不 ACK、不落盘、不送 ASR；重复 seq 只 ACK，不重复处理；跳号不 ACK；状态不被非法消息推进。

| 输入 | 结果 | 是否 ACK | 是否落盘/送 ASR | 实际错误 code | 缺陷编号 |
|---|---|---|---|---|---|
| 错误 sessionId |  |  |  |  |  |
| 非法 base64 |  |  |  |  |  |
| timestampMs 非法 |  |  |  |  |  |
| seq 跳号 |  |  |  |  |  |
| 重复 seq |  |  |  |  |  |
| lastSeq 不一致 |  |  |  |  |  |

### G03 连接替换和旧事件隔离

同一 `clientSessionId` 建立两个连接：旧连接先发送部分音频，新连接重新 start 并从 seq=1 重放，随后完成 stop。

预期：旧 state 先被 fence；旧 close/error/ASR callback 不会取消新 ASR、不标记新会话失败、不删除新连接映射；完成后旧连接关闭也不会回退 completed。

| 结果 | 旧连接行为 | 新连接行为 | 最终 DB 状态 | 缺陷编号 |
|---|---|---|---|---|
|  |  |  |  |  |

### G04 cancel 后迟到回调

在 stop 或 ASR 延迟期间发送 cancel，再让 adapter 触发迟到 final、error 和 close。

预期：只收到一次 cancelled；不收到 final/error；DB 保持 cancelled；不保存为 completed；迟到事件不启动重连。

| 回调类型 | 结果 | 客户端消息 | DB 状态 | 缺陷编号 |
|---|---|---|---|---|
| final |  |  |  |  |
| error |  |  |  |  |
| socket close |  |  |  |  |

### G05 ASR send reject

让 adapter 的 `sendAudioChunk` reject 或同步 throw。

预期：该 chunk 不 ACK；只产生一次安全内部错误；DB 为 failed；完整音频按已成功接收部分保留；不伪造 final；不转发第三方原始错误文本。

| 结果 | 是否 ACK 失败 chunk | 客户端错误 code | DB 状态 | final_transcript | 音频是否保留 | 缺陷编号 |
|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |

### G06 ASR onError

让 adapter 触发 `onError`，分别覆盖可映射的 auth、rate limit、timeout 和普通错误。

预期：客户端只收到稳定内部 code 和安全文案；不包含第三方原始 payload、URL、凭据或完整转写；每个会话只进入一次 failed。

| 注入类型 | 结果 | 客户端 code | 是否安全 | DB 状态 | 缺陷编号 |
|---|---|---|---|---|---|
| auth |  |  |  |  |  |
| rate limit |  |  |  |  |  |
| timeout |  |  |  |  |  |
| other |  |  |  |  |  |

### G07 stop reject、no-final 和超时

让 adapter 在 stop 时 reject，或 stop 后不触发 final，使用现有受控 timeout 测试配置。

预期：只进入一次 failed；客户端收到稳定 `ASR_TIMEOUT` 或 `ASR_ERROR`；音频有数据时被保留；`final_transcript` 为 `NULL`；不发送空 final；测试进程无残留 timer。

| 场景 | 结果 | 客户端 code | DB 状态 | final_transcript | 音频大小 | 缺陷编号 |
|---|---|---|---|---|---:|---|
| stop reject |  |  |  |  |  |  |
| no final timeout |  |  |  |  |  |  |
| 空音频 stop |  |  |  |  |  |  |

### G08 completed/cancelled/failed 终态不可覆盖

在 completed、cancelled、failed 后分别发送重复 stop、cancel、audio、关闭 socket，并等待足够时间。

预期：终态不回退、不重复落盘、不重复 final/error；Phase 2 使用同一 ID 成功上传时，只允许按既有幂等语义从 failed 恢复为 completed，网关迟到事件不得覆盖它。

| 初始终态 | 操作 | 结果 | 最终 DB 状态 | 消息次数异常 | 缺陷编号 |
|---|---|---|---|---|---|
| completed | 重复 stop/close |  |  |  |  |
| cancelled | 迟到 final/error/close |  |  |  |  |
| failed | 重复消息/Phase 2 重试 |  |  |  |  |

---

## 7. 真实火山 ASR 验收

只有完成自动化、Mock 和真机降级基线后，才执行本节。需要有效的火山服务配置和可计费配额；凭据只在本机环境中配置，不填入测试记录。

### 7.1 配置确认

需要确认但不记录值：

- `VOLCANO_ASR_APP_ID`
- `VOLCANO_ASR_ACCESS_KEY`（按当前账号模式可能为空）
- `VOLCANO_ASR_SECRET_KEY`（按当前账号模式可能为空）
- `VOLCANO_ASR_WS_URL`
- `VOLCANO_ASR_RESOURCE_ID`

| 项目 | 结果 |
|---|---|
| 变量名已配置 |  |
| 账号/资源权限已确认 |  |
| 计费/配额已确认 |  |
| 未把凭据写入日志、截图、文档或 Git |  |
| 未使用生产学生数据 |  |

### V01 5 秒普通话

录音内容使用虚构句子，例如“测试学生甲今天按时完成了作业”。

预期：连接成功；出现合理 partial；stop 后返回一次非空真实 final；DB completed；音频保存；`simulated` 为 false 或对应真实模式标记。

| 结果 | partial | final 文本是否合理 | final 次数 | DB 状态 | 缺陷编号 |
|---|---|---|---:|---|---|
|  |  |  |  |  |  |

### V02 15 秒普通话

| 结果 | partial 连续性 | final 次数 | DB duration_ms | 错误/延迟 | 缺陷编号 |
|---|---|---:|---:|---|---|
|  |  |  |  |  |  |

### V03 30 秒普通话

| 结果 | partial 连续性 | final 次数 | DB duration_ms | 错误/延迟 | 缺陷编号 |
|---|---|---:|---:|---|---|
|  |  |  |  |  |  |

### V04 静音和极短输入

分别测试 3-5 秒静音、轻微环境噪声和极短语音。

预期：服务返回的空/无识别结果必须安全失败或按产品约定处理；不得伪造 final；完整音频仍按约定保留或可降级。

| 场景 | 结果 | 客户端消息 | DB 状态 | final 是否为空/NULL | 缺陷编号 |
|---|---|---|---|---|---|
| 静音 |  |  |  |  |  |
| 噪声 |  |  |  |  |  |
| 极短语音 |  |  |  |  |  |

### V05 鉴权失败

在测试环境使用无效配置或临时禁用其中一个测试凭据。不要记录无效凭据值。

预期：客户端只看到 `ASR_AUTH_FAILED` 或稳定映射 code；不显示第三方原始响应；不会进入 completed；可按产品路径降级到完整音频上传。

| 结果 | 客户端 code | 是否安全 | 是否降级 | DB 状态 | 缺陷编号 |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

### V06 网络中断和恢复

录音中断网，观察 1/2/4 秒重连；恢复网络后继续录音。

预期：可恢复的传输断线使用同一 session 重连并重放；无法恢复时只降级一次；两条路径不产生重复记录。

| 结果 | 实际重连次数 | 是否重放 | 是否降级 | 最终 DB 状态 | 重复记录 | 缺陷编号 |
|---|---:|---|---|---|---|---|
|  |  |  |  |  |  |  |

### V07 真实 ASR 错误/限流

在不影响生产的前提下使用服务端可控错误或测试配额触发限流；不能伪造客户端成功。

预期：稳定错误 code、安全文案、failed/可降级状态；不输出第三方原始错误。

| 结果 | 错误类型 | code | 是否降级 | DB 状态 | 缺陷编号 |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

### V08 真机 Safari 与 PWA 真实服务

至少在 Safari 和主屏 PWA 各执行 V01、V06、P04。

| 客户端 | 用例 | 结果 | 麦克风/PCM | 重连/降级 | 缺陷编号 |
|---|---|---|---|---|---|
| Safari | V01 |  |  |  |  |
| Safari | V06 |  |  |  |  |
| Safari | P04 |  |  |  |  |
| PWA | V01 |  |  |  |  |
| PWA | V06 |  |  |  |  |
| PWA | P04 |  |  |  |  |

---

## 8. 数据、隐私和资源清理检查

### S01 数据落盘一致性

抽查正常、取消、failed、降级、completed 五类结果：

| 场景 | DB status | final_transcript | error_code | audio_path | 文件是否非空 | 结果 |
|---|---|---|---|---|---|---|
| 正常 completed |  |  |  |  |  |  |
| cancelled |  |  |  |  |  |  |
| ASR failed |  |  |  |  |  |  |
| fallback completed |  |  |  |  |  |  |
| no-final failed |  |  |  |  |  |  |

必须确认：failed/no-final 没有伪造 final；cancelled 没有 final；completed 清除历史 error code。

### S02 partial 不写入学生记录

查询测试学生的 records，并对照录音过程中的 partial。

预期：partial 只显示在流式 UI/会话层；未经 Phase 4 确认，不进入学生 records。

| 结果 | 查询方式 | 实际现象 | 缺陷编号 |
|---|---|---|---|
|  |  |  |  |

### S03 错误和日志安全

检查服务端日志、浏览器 Console、Network 响应、构建产物和 Git diff：

- 没有 API Key、Token、Cookie、数据库密码。
- 没有完整音频或不必要的完整转写。
- 客户端错误是稳定内部 code 和安全文案。
- 没有第三方原始错误 payload/message。

| 检查位置 | 结果 | 发现内容类型（不要填敏感值） | 缺陷编号 |
|---|---|---|---|
| 服务端日志 |  |  |  |
| 浏览器 Console |  |  |  |
| Network 响应 |  |  |  |
| 构建产物 |  |  |  |
| Git diff |  |  |  |

### S04 资源清理

在正常完成、取消、失败、重连、卸载后检查：

- 麦克风指示灯熄灭。
- MediaStream tracks 已停止。
- WebSocket 已关闭或只保留当前连接。
- AudioContext、AudioWorklet、source 和 flush timer 已释放。
- 没有后台重连、final timer 或无穷等待。
- API 测试和开发服务可以正常关闭。

| 场景 | 结果 | 实际残留 | 缺陷编号 |
|---|---|---|---|
| 正常完成 |  |  |  |
| cancel |  |  |  |
| ASR error |  |  |  |
| 重连替换 |  |  |  |
| 页面卸载 |  |  |  |

---

## 9. 缺陷记录

严重级别建议：

- `P0`：丢音频、重复落盘、错误终态、泄露凭据、无法停止麦克风、真实服务完全不可用。
- `P1`：关键恢复路径受影响、错误信息不安全、部分设备不可用、重复 final/error。
- `P2`：非核心体验问题、文案、轻微兼容性或可绕过问题。

| 缺陷编号 | 严重级别 | 用例 | 环境 | 复现步骤 | 预期 | 实际 | 证据位置 | 状态 |
|---|---|---|---|---|---|---|---|---|
| BUG- |  |  |  |  |  |  |  |  |
| BUG- |  |  |  |  |  |  |  |  |
| BUG- |  |  |  |  |  |  |  |  |

---

## 10. 最终验收结论

### 10.1 强制门槛

- [ ] A01 API 测试通过且自然退出。
- [ ] A02 构建通过。
- [ ] A03 lint 通过。
- [ ] A04 全工作区测试通过且自然退出。
- [ ] A05 密钥扫描通过。
- [ ] P03/P04/P05/P06/P07/P08/P09/P10/P12 通过。
- [ ] M01/M03/M04/M05/M06/M07/M08 通过。
- [ ] G01-G08 通过，且没有重复终态、重复 final、重复落盘或旧连接污染新连接。
- [ ] S01-S04 通过。
- [ ] 若宣称 Phase 3 真实完成，V01-V08 必须通过；否则只能标记“自动化 + Mock 完成，真实验收未完成”。

### 10.2 未完成项和风险

| 项目 | 当前状态 | 原因/下一步 | 负责人 | 截止时间 |
|---|---|---|---|---|
| Phase 2 连续 20 次 |  |  |  |  |
| iPhone Safari |  |  |  |  |
| iPhone PWA |  |  |  |  |
| 真实火山 5/15/30 秒 |  |  |  |  |
| 弱网/断网恢复 |  |  |  |  |
| 真实错误/限流 |  |  |  |  |
| 其他 |  |  |  |  |

### 10.3 最终结论

请选择一个并补充依据：

- [ ] `PASS`：全部强制门槛满足，真实服务和目标设备也完成验收。
- [ ] `PASS_WITH_NOTES`：核心门槛满足，仅剩非阻塞问题或明确未覆盖项。
- [ ] `NEEDS_CHANGES`：存在需要修复的 P0/P1 或关键验收失败。
- [ ] `BLOCKED`：因真实凭据、设备、网络或外部服务不可用，无法完成必要验收。

结论说明：

```text
填写最终结论、通过/失败用例、未覆盖项、缺陷编号和下一步。
```
