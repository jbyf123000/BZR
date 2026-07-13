# 班主任 AI 记忆助手 PWA

## 快速开始

```bash
# 安装依赖
npm install

# 初始化数据库
npm run db:migrate --workspace apps/api

# 插入示例数据（可选）
npm run db:seed --workspace apps/api

# 启动开发服务器（同时启动前后端）
npm run dev
```

## 目录结构

```
src/
  apps/
    web/      # React + Vite + PWA 前端
    api/      # Fastify + SQLite 后端
  packages/
    shared/   # 共享类型和 schema
  data/       # SQLite 数据库和音频文件存储
```

## 端口

- 前端: http://localhost:5173
- 后端 API: http://localhost:3001
- 健康检查: http://localhost:3001/api/health

## 环境变量

复制 `.env.example` 为 `.env` 并根据需要修改配置。

## 配置说明

详见根目录 `DEVELOPMENT_PWA.md`。
