# TASK：主页记录/查询硬分流

## 背景

主页语音目前只有写入路径：ASR → `prepareConfirmation` → 确认卡片 → `createRecord`。查询在学生档案页的 `QueryPanel`。老师需要在主页用同一个录音按钮，先用开关选定「记录」或「查询」。

## 目标

1. 主页增加「记录 | 查询」分段开关，默认「记录」，不持久化。
2. 同一套语音/文字入口；开关是硬先验，不靠模型猜意图。
3. 查询路径只读：禁止 `prepareConfirmation`、`createRecord`。
4. 查询默认近 30 天，复用 `POST /api/ai/query-student`。

## 允许修改

- `TASK.md`
- `src/apps/web/src/features/voice/HomePage.tsx`
- `src/apps/web/src/features/voice/HomePage.css`
- `src/apps/web/src/features/voice/VoiceButton.tsx`
- `src/apps/web/src/features/voice/TextInputPanel.tsx`
- `src/apps/web/src/features/query/QueryPanel.tsx`
- `src/apps/web/src/lib/student-match.ts`（新建）
- `src/apps/api/test/student-match.test.ts`（新建）
- `src/apps/web/src/styles/global.css`（仅查询色 token）
- `docs/PROJECT_STATUS.md`

## 禁止

- 不改路由、鉴权、数据库、`.env`、依赖。
- 不把 `query_student` 放进 Phase 4 确认 prompt。
- 查询成功/失败/取消均不得写 `records`。
- 不用圆钮绿/蓝作为唯一模式信号；录音中仍为红色。

## 行为

- 记录：现有确认写入不变。
- 查询：转写后按班级姓名/别名匹配；唯一则自动查询；0 或多名则先选学生。
- 切换用途时若正在录音则取消；有未保存确认卡片时不可切换。
- 待上传队列重试视为记录，不视为查询。
- 模拟文本模型且未开试用反馈时，查询给出与档案页相同的停用提示。

## 验证

在 `src/`：

```
npm run lint --workspace apps/web
npm run lint --workspace apps/api
npm run test --workspace apps/api -- test/student-match.test.ts
```
