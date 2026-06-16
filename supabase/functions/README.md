# Supabase Edge Functions

## `chat`（主路径 / IM Channel Gateway ingress）

HTTP 入口已收敛为薄层：**`WebchatChannelConnector`**（verify + parse → **`CanonicalEvent`**）→ **`ingestCanonicalEvent`**（审计钩子）→ **`SupabaseJwtIdentityProvider`** / **`SupabaseChatConversationProvider`** → **`runChatPipelineFromCanonical`**（领域管线，输入为 canonical，输出 **`CanonicalResponse`**）→ **`WebchatRenderer`**（还原为现有 App 兼容的 JSON：`session_id` / `reply` / `metadata` / …）。

实现目录：`supabase/functions/_shared/im-gateway/`（Deno 可解析的相对路径；部署 `chat` 时会一并打包）。

### Secrets（Dashboard → Edge Functions → Secrets）

- **`ANTHROPIC_API_KEY`** — 必填  
- **`ANTHROPIC_MODEL`** — 可选，默认 `claude-sonnet-4-5-20250929`

`SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY` 由平台注入，一般无需手动添加。

### 部署

```bash
supabase login
supabase link --project-ref <PROJECT_REF>
supabase functions deploy chat
```

或一次性指定项目：

```bash
supabase functions deploy chat --project-ref <PROJECT_REF>
```

### 本地 curl 测试

```bash
curl -X POST 'https://<project-ref>.supabase.co/functions/v1/chat' \
  -H 'Authorization: Bearer <用户 access_token JWT>' \
  -H 'Content-Type: application/json' \
  -d '{"message": "你好"}'
```

客户端使用 `supabase.functions.invoke("chat", { body: { session_id?, message } })`，会自动带上当前会话的 `Authorization`。

---

## `health-first-aha`（首次健康同步 → insight_events）

在用户 **JWT** 校验通过后，若该用户尚无固定标题「第一个「啊哈时刻」」且 `insight_type = historical_pattern` 的行，则用 **service role** 插入一条 `insight_events`；已存在则返回 `created: false`（幂等）。

无需额外 Secrets（仅用平台注入的 Supabase 变量）。

### 部署

```bash
supabase functions deploy health-first-aha
```

### curl 测试

```bash
curl -X POST 'https://<project-ref>.supabase.co/functions/v1/health-first-aha' \
  -H 'Authorization: Bearer <用户 access_token JWT>' \
  -H 'Content-Type: application/json' \
  -d '{}'
```

---

## `health-sync-storybook`（健康同步 → 《身体时间轴之书》）

客户端在 **`health_records` 成功写入** 后 `invoke("health-sync-storybook")`。Edge：**JWT** → service role 拉取该用户最多 1 万条 `health_records` → 按月汇总 → **Anthropic** 生成中文 Markdown 正文 → **`self_book_chapters` upsert**（`chapter_number = 100`，`triggered_by = health_sync_timeline`，与里程碑章节 1–5 不冲突）。

### Secrets

- **`ANTHROPIC_API_KEY`** — 必填（与 `chat` 共用即可）
- **`ANTHROPIC_STORYBOOK_MODEL`** — 可选，默认与主对话一致的 Sonnet

### 部署

```bash
npm run deploy:health-sync-storybook
```

### curl 测试

```bash
curl -X POST 'https://<project-ref>.supabase.co/functions/v1/health-sync-storybook' \
  -H 'Authorization: Bearer <用户 access_token JWT>' \
  -H 'Content-Type: application/json' \
  -d '{}'
```

---

## 已移除 `anthropic-proxy`

旧版仅转发 Anthropic、不读写数据库。逻辑已合并进 **`chat`**，避免重复维护与误部署。
