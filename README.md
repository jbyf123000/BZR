# 班级记忆 · 班主任 AI 记忆助手

给班主任自用的语音记录和回顾工具。课后按住说一段话，松开后查看转写，核对学生和内容再保存。家长沟通或学生谈话前，可以先回看已有记录，再生成一份自己修改的草稿。

项目按单人使用设计，面向手机浏览器，也可作为 PWA 添加到主屏幕；不替代学校的教务系统，也不提供家长端或学生端。

## 现在能做什么

- **语音与文字记录**：支持流式语音识别、文字输入和保存前确认。可以在学生时间线回看记录。
- **学生与班级管理**：支持逐个录入，也可以粘贴名单或上传花名册照片，先预览、核对，再批量添加。
- **查询与沟通准备**：根据已有记录查询学生近况、生成谈话卡和家校沟通草稿。草稿不自动发送。
- **独立对话**：支持流式回复、历史会话、模型切换和图片输入。对话不会自动读取或写入学生档案；图片功能需要配置存储服务和支持视觉输入的模型。
- **数据管理**：支持 JSON 导出、SQLite 备份和在隔离目录中演练恢复。

[静态首页 Demo](demo/index.html) 可下载后在浏览器打开，只用于体验界面，不连接后端。

## 本地运行

需要 **Node.js 24** 和 npm。项目的 npm 工作区在 `src/`，下列命令均从仓库根目录开始：

```bash
cd src
npm ci
cp .env.example .env
```

在 Windows PowerShell 中，最后一行可以换成 `Copy-Item .env.example .env`。在 `src/.env` 中设置自己的 `AUTH_SINGLE_USER_PASSWORD`（用于登录）和 `SESSION_SECRET`（用于会话）。不要将本地开发服务直接暴露到公网。

```bash
npm run build
npm run db:migrate
# 可选：导入虚构示例数据
npm run db:seed --workspace apps/api
npm run dev
```

- 前端：<http://localhost:5173>
- 后端健康检查：<http://localhost:3001/api/health>

`VOLCANO_ASR_*` 用于配置真实语音识别，`TEXT_MODEL_*` 用于配置文本模型；没有真实凭据时可以先验证本地登录和手动记录。调试移动端麦克风时，请用 HTTPS；电脑上的 `localhost` 可直接调试。

## 代码与资料

| 路径 | 用途 |
| --- | --- |
| [`src/apps/web`](src/apps/web) | React、TypeScript、Vite 前端及 PWA |
| [`src/apps/api`](src/apps/api) | Fastify API、WebSocket 语音网关和 SQLite |
| [`src/packages/shared`](src/packages/shared) | 前后端共用的类型和数据校验 |
| [开发文档](DEVELOPMENT_PWA.md) · [项目进度](docs/PROJECT_STATUS.md) | 架构、阶段说明及验证记录 |
| [备份与恢复](docs/operations/BACKUP_RESTORE.md) | 备份、恢复演练和排查 |

在 `src/` 下可以用 `npm run lint` 和 `npm test` 检查代码。

演示和测试请用虚构数据。不要提交真实学生名单、照片、录音、转写、数据备份或 `.env`。启用外部语音或模型服务后，相关输入会交给对应服务商处理；使用真实学生资料前，请先核对学校的数据管理要求。
