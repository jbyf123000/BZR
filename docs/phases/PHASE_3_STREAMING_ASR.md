# Phase 3：火山/豆包流式 ASR

## 1. 背景

Phase 2 已能可靠保存完整录音。Phase 3 在不削弱本地兜底的前提下，把音频块通过本项目 WebSocket 网关发送到真实火山/豆包 ASR，并展示增量和最终转写。

## 2. Goal

老师录制 5-30 秒普通话短语音时，可以实时看到 partial transcript，松开后获得 final transcript；弱网、第三方失败或连接中断时，完整原始录音仍可用于重试，任何第三方密钥都不离开服务端。

## 3. 完成定义

- 前后端 WebSocket 协议、序号、确认和错误码稳定。
- 后端真实 ASR adapter 可配置启用，Mock 仅用于测试和离线开发。
- 音频编码、采样率、分片与第三方产品要求一致。
- partial 仅展示，final 保存到 voice session。
- 中断重连或降级上传不会丢失原始音频。
- 日志、API 响应和前端包中无密钥。

## 4. 前置条件

- Phase 2 已验收，完整录音本地兜底可用。
- 已从官方文档确认产品名称、endpoint、鉴权、音频格式、采样率、连接时长、分片限制、响应字段和错误码。
- 测试账号配额、数据处理范围和隐私约束已确认。
- 真实凭据仅由运行环境提供，不写入仓库。

## 5. 范围内

### 5.1 前端流式客户端

- 登录态 WebSocket 连接。
- `start`、`audio_chunk`、`stop`、`cancel` 消息。
- 每片递增序号、服务端 ack 和未确认队列。
- partial/final 展示和连接状态。
- 短时重连、重发未确认块和失败后降级到 Phase 2 上传。

### 5.2 后端语音网关

- WebSocket 鉴权和每次连接的 voice session。
- 消息结构、顺序、大小、时长和状态转换校验。
- 客户端音频协议到第三方协议的适配。
- partial/final/error 转发。
- 取消、超时、断开、限流和关闭清理。

### 5.3 ASR adapter

- 第三方协议封装在独立 adapter 中。
- 配置选择 Mock 或真实实现。
- 第三方错误映射为稳定的内部错误码。
- 最终转写和必要的无敏感技术指标保存。

## 6. 范围外

- AI 语义整理、学生匹配、确认卡片和 records 写入。
- 多 ASR 厂商自动切换。
- 前端直连火山、前端签名或前端持有临时密钥。
- 后台/锁屏录音和长会议转写。
- 对识别文本进行事实修正或自动补写。

## 7. 可能涉及的文件

- `src/apps/web/src/features/voice/**`
- `src/apps/web/src/lib/**` 中 WebSocket 和缓冲模块
- `src/apps/api/src/modules/voice/**`
- `src/apps/api/src/adapters/volcano-asr/**`
- `src/apps/api/src/config/**`
- `src/packages/shared/src/**` 中 WebSocket 消息合同
- 对应测试、`.env.example` 和非敏感接入说明

## 8. 禁止修改

- 不修改 `.env`，不输出、复制或提交任何真实凭据。
- 不让业务 service 直接依赖第三方响应字段。
- 不删除 Phase 2 的完整录音和失败恢复机制。
- 不将 partial transcript 写入学生档案。
- 不修改学生、记录、鉴权 public API，除非单独 TASK 明确批准兼容变更。
- 不在日志中记录完整音频、完整转写或 Cookie。

## 9. 实现步骤

1. 根据官方文档形成非敏感参数确认表和协议决策记录。
2. 固化内部 WebSocket 消息 Schema、状态机和错误码。
3. 实现前端分片、ack 队列、重连和降级逻辑。
4. 实现后端严格消息校验和 session 生命周期。
5. 在 adapter 内实现真实鉴权、协议转换和响应解析。
6. 接入 partial、final、cancel、timeout 和错误映射。
7. 增加 Mock 合同测试、真实服务受控测试和日志脱敏检查。
8. 执行弱网、重复连接和真机验收。

## 10. 期望行为

- `start` 成功后服务端返回唯一 sessionId，之后才接受音频块。
- 每个 audio chunk 有 seq；服务端只确认成功接收的序号。
- 重复 seq 按幂等方式处理，不重复发送给 ASR 或污染转写。
- partial 可被后续 partial 替换，不持久化为最终事实。
- `stop` 后等待 final；超时则保留原音频并允许重试。
- `cancel` 后停止第三方会话，不进入后续业务流程。
- 第三方失败时前端显示具体可恢复状态，而不是伪造 final。

## 11. 边界情况

- 连接未建立就产生音频块。
- 消息乱序、重复、缺片、超大或 JSON 非法。
- WebSocket 短断、重连失败或 stop 响应丢失。
- 第三方鉴权失败、限流、超时、服务错误和协议变更。
- 不支持的编码、采样率错误、静音和空音频。
- 用户快速按下松开、取消后迟到的 partial/final。
- 同一用户同时打开多个录音页面。
- 服务进程重启导致内存会话丢失。

## 12. 测试与验证

自动化测试至少覆盖：

- WebSocket 消息 Schema 和状态转换。
- seq ack、重复、乱序和非法消息。
- adapter 对 partial、final 和错误码的解析。
- cancel/close/timeout 后第三方连接释放。
- 短断重连与 Phase 2 降级路径。
- 日志脱敏和前端构建产物密钥扫描。

基础命令：

```powershell
cd src
npm run build
npm run lint
npm run test --workspaces
npm run dev
```

真实服务验收使用虚构内容，覆盖 5、15、30 秒语音、静音、弱网、断网恢复和主动取消。测试报告只记录结果和非敏感错误码。

## 13. 验收标准

- 5-30 秒语音稳定返回 final transcript，录音中可见 partial。
- 弱网或第三方失败后原始录音仍存在并能降级重试。
- 取消后不产生 final 业务结果。
- 前端网络请求、构建产物、日志和 Git diff 中不存在密钥。
- Mock 合同测试与受控真实服务测试均通过。

## 14. 阶段交付物

- 稳定的内部 WebSocket 协议和共享 Schema。
- 真实 ASR adapter 与 Mock adapter 合同测试。
- 前端流式客户端和可靠降级路径。
- 非敏感接入说明、真机和弱网测试记录。

## 15. 回滚

保留配置开关，可回退到 Mock/非流式上传，但不得删除已录音频和 final transcript。若第三方协议异常，关闭真实 adapter 后系统仍须保留 Phase 2 能力。

## 16. 明确禁止事项

- 禁止前端直连第三方或接收服务端密钥。
- 禁止失败时返回伪造的真实识别成功。
- 禁止为了实时性牺牲完整录音兜底。
- 禁止在本阶段自动创建学生记录。

