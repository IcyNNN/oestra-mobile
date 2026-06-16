# Oestra Mobile

Oestra (潮汐) mobile app built with Expo and React Native.

## Tech Stack

- Expo
- TypeScript
- NativeWind
- Supabase
- Anthropic API

## Run Locally

1. Install dependencies:

```bash
npm install
```

2. Configure environment variables in `.env`:

```env
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
```

3. Start development server:

```bash
npx expo start
```

### Browser preview (`expo start --web`)

Config comes from project root `.env` via `app.config.ts` → `Constants.expoConfig.extra`. If login shows **Failed to fetch**, stop Metro, confirm `.env` has real Supabase values, then run `npx expo start --web` again.

Some networks block `*.supabase.co`; try another network or VPN if fetch still fails.

## Environment Variables

- `EXPO_PUBLIC_SUPABASE_URL`: Supabase project URL (`https://<project-ref>.supabase.co`)
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`: Supabase anonymous key (Dashboard → **Settings → API** → `anon` `public`)

**Local dev:** copy `.env.example` → `.env` and paste real values (`.env` is gitignored).

**EAS / TestFlight:** `.env` is not uploaded to cloud builds. Set the same two variables as **EAS project secrets** (or `eas env:create`) before `eas build`. `app.json` `extra` only holds placeholders.

### Verify Supabase project (wrong-backend checklist)

A TestFlight user on the wrong project usually means the **built app** points at a different ref than the Dashboard where you run SQL / deploy Edge Functions.

1. **Pick the intended project** in [Supabase Dashboard](https://supabase.com/dashboard). Note **Project ref** (subdomain in the URL, e.g. `abcd1234` in `https://abcd1234.supabase.co`).
2. **Dashboard → Settings → API** — copy **Project URL** and **anon public** key from the **same** project. Decode the JWT at [jwt.io](https://jwt.io) and confirm payload `ref` matches the URL subdomain.
3. **CLI link** — `npx supabase link --project-ref <ref>` must use that same ref before `npm run deploy:cloud`.
4. **What the app actually has** — login/register show a banner if config is missing or URL/key refs disagree. Network errors include the baked-in project ref when available.
5. **EAS secrets** — list what cloud builds use:

```bash
npx eas-cli@latest secret:list
# or (newer CLI)
npx eas-cli@latest env:list
```

If variables differ from your intended project, update them (`secret:create` is deprecated — use `env:create`):

```bash
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_URL --value "https://<YOUR_REF>.supabase.co" --environment production --visibility plaintext
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "<YOUR_ANON_KEY>" --environment production --visibility sensitive
```

Verify: `npx eas-cli@latest env:list --environment production`

Then **rebuild** the native app (`npm run eas:build:cloud:ios`). Changing secrets alone does **not** update an already-installed TestFlight binary unless you also ship an **EAS Update** that re-bakes `extra` — for Supabase URL/key, always prefer a **new EAS build**.

**OTA vs rebuild:** `npm run eas:update:production` only updates JS bundles. Supabase URL/key are embedded at **build** time via `app.config.ts` → `Constants.expoConfig.extra`. After fixing secrets or `.env`, run a new `eas build` for TestFlight.

## Auth / 验证邮件与预览账号

**收不到验证邮件**多半是 Supabase 侧原因，不是前端 bug：默认发信易进垃圾箱、有频率限制；生产环境请在 **Authentication → Emails** 配置 **自定义 SMTP**。

**本地预览最快**：Supabase **Authentication → Providers → Email** 里暂时关闭 **Confirm email**，注册后会直接返回 session，无需收邮件。

**默认测试账号（开发模式）**

1. 在 Supabase **Authentication → Users → Add user** 手动添加用户：
   - Email: `test@oestra.preview`
   - Password: `666666`（平台默认最少 6 位密码；若你改成 4 位，请同步修改 `src/constants/devAuth.ts`）
2. 开发模式下登录页可输入账号 **`test`**、密码 **`6666`**（会自动映射到上述邮箱与 6 位密码），或使用「一键填入测试账号并登录」。

## AI chat (Supabase Edge Function)

The app calls **`supabase.functions.invoke("chat")`**, which validates the user JWT, loads profile/context from Postgres, calls Anthropic on the server, and saves `chat_messages` (including assistant `metadata`). **Do not put Anthropic API keys in `.env`.**

**chat attachments:** Create Storage bucket **`chat-attachments`** (private) in the Supabase **Dashboard → Storage** first — SQL cannot insert into `storage.buckets` on hosted projects (`must be owner of table buckets`). Then run migration **`003_chat_attachments_storage.sql`** (RLS policies only). The Edge Function **`chat`** downloads files server-side, sends **images** to Claude as vision blocks and **text/CSV** as excerpt text; structured rows with dates may be inserted into **`symptom_logs`** with **`source = chat_import`**. Deploy **`npm run deploy:chat`** after pulling these changes.

若终端提示 `command not found: supabase`，说明未全局安装 CLI。可直接用 **`npx supabase`**（无需安装），或本项目已加入开发依赖，安装后用 **`npm run deploy:chat`**。

```bash
npm install

npx supabase login
npx supabase link --project-ref <YOUR_PROJECT_REF>
npx supabase secrets set ANTHROPIC_API_KEY=your_real_key
npm run deploy:chat
```

（也可用全局安装：`brew install supabase/tap/supabase`。）

See `supabase/functions/README.md` for curl testing.

## Phase 2 — Apple Health / Android Health Connect

HealthKit 与 Health Connect **不能在 Expo Go 里使用**，需要 **development build**（`expo-dev-client` + `npx expo prebuild` 后 `npx expo run:ios` / `run:android`）。

1. 在 Supabase **SQL Editor** 依次执行迁移：`002_symptom_logs_source.sql`（`symptom_logs.source`）、**`005_health_insight_pipeline.sql`**（`health_records` 等）、**`006_health_records_upsert_unique.sql`**（`health_records` 全量唯一索引，**否则 App 同步 upsert 会报 ON CONFLICT 无匹配约束**）。
2. 重新部署 Edge Function **`chat`**（对话上下文中已加入「健康设备数据」段落）：`npm run deploy:chat` 或 `supabase functions deploy chat`。
3. 部署 **`health-first-aha`**（首次成功把健康历史写入 `health_records` 后，服务端幂等插入一条 `insight_events`，标题「第一个「啊哈时刻」」）：`npm run deploy:health-first-aha`。
4. 部署 **`health-sync-storybook`**（每次成功同步后由 App 调用：读取 `health_records` 按月汇总 → Claude 生成 Markdown《身体时间轴之书》→ upsert `self_book_chapters` 第 100 章）：需 **`ANTHROPIC_API_KEY`**（与 `chat` 相同），`npm run deploy:health-sync-storybook`。
5. 本地生成原生工程并安装到真机：`npx expo prebuild` → `npx expo run:ios`（HealthKit 需真机）或 `npx expo run:android`（Android 14+ Health Connect）。

在 **我的** 页可「连接健康数据授权」与「**同步约 5 年窗口**到云端」（客户端有 **样本条数上限**，超长跨度会均匀抽样后再写入）。同步写入 **`health_records`**（设备客观样本）；`symptom_logs` 仍用于主观/对话抽取等。成功同步后会并行调用 **`health-sync-storybook`**，在 **旅程** 页展示《身体时间轴之书》。

### iOS HealthKit 授权找不到入口 / `HealthKitError`

- **系统界面**：健康数据开关在 **「设置 → 隐私与安全性 → 健康 → 数据访问与设备」**，不在 **「设置 → Oestra」** 里；后者只会出现麦克风、本地网络等。
- **必须重新打原生包**：修改过 `app.config.ts` / Health 插件 / `app.json` 里的 `ios.entitlements` 后，需要重新生成 `ios` 并安装到真机，例如：`npx expo prebuild --clean` → `npx expo run:ios --device`（勿指望仅靠 Metro 热更新）。
- **必须使用付费 Apple Developer Program（约 $99/年）**：仅用 Apple ID 登录 Xcode 时的 **Personal Team（个人免费团队）无法为带 HealthKit entitlement 的 App 生成有效的开发描述文件**，`xcodebuild` 会失败（常见文案包含 *Personal development teams … do not support*、*HealthKit*、*Verifiable Health Records*、exit code **65**）。需要 [加入开发者计划](https://developer.apple.com/programs/enroll/) 后，在 **Certificates, Identifiers & Profiles** 里为 **`com.oestra.app`** 启用 **HealthKit**，再在 Xcode 里把 **Team** 选成该付费账号下的 Team，重新 **Run**。
- **付款审核未生效前的兜底构建**：设置 **`SKIP_HEALTHKIT=true`**（可写在项目根目录 `.env`，或对单次命令 `SKIP_HEALTHKIT=true npx expo prebuild --clean`）。这样会**不包含** HealthKit / Health Connect / `react-native-health` 插件，并去掉 `ios` 里与健康相关的 entitlement，**Personal Team 也能签名**，便于继续调试其它功能。生效后在 Portal / Xcode 配好付费 Team，**删掉 `.env` 里的该项或设为 false**，再 **`npx expo prebuild --clean`** → **`npx expo run:ios --device`** 打回「完整健康能力」包。`我的` 页在兜底构建下会显示说明并禁用健康授权按钮（由 `EXPO_PUBLIC_SKIP_HEALTH_NATIVE` 注入）。
- **Apple Developer（付费账号）**：打开 [Identifiers](https://developer.apple.com/account/resources/identifiers/list)，选中 **Bundle ID `com.oestra.app`**，在 **Capabilities** 里勾选 **HealthKit** 并保存；再用 Xcode 打开 `ios/Oestra.xcworkspace`，**Signing & Capabilities** 中应出现 **HealthKit**（若没有，点「+ Capability」手动添加）。
- 仍报 `expo_healthkit.HealthKitError` 时：删除手机上的 App 后重装，并在 **健康** 里确认曾弹出过授权框（若从未弹出，多半是 entitlement 未打进当前安装包）。

## 云端发布版（不插 Metro、直连 Supabase + EAS）

与「插线 `expo start` + 开发包」不同，**云端发布版**指：

- **客户端**：EAS 打出 **production** 安装包（JS 打进 IPA/APK），真机**无需连电脑 Metro**；可选 **EAS Update** 热更新 JS（`app.json` 里已配 `updates.url` + `runtimeVersion.policy: appVersion`）。
- **服务端**：仍是你线上的 **Supabase 项目**（Postgres / Auth / Storage + Edge Functions），与是否插线无关。

### 一次性准备

1. `npx eas-cli@latest login`，确认 `app.json` 里 **`extra.eas.projectId`** 已填。
2. **Supabase**：迁移、`chat-attachments` bucket、Edge Secrets、`npm run deploy:cloud`（或分别 `deploy:chat` 等）。
3. Set **EAS environment variables** for `production` (required for cloud builds; anon key stays out of `app.json`):

```bash
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_URL --value "https://<YOUR_REF>.supabase.co" --environment production --visibility plaintext
npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "<YOUR_ANON_KEY>" --environment production --visibility sensitive
```

Verify with `npx eas-cli@latest env:list --environment production`. Values must match the Supabase project where you ran migrations and deployed Edge Functions (see **Verify Supabase project** above).

### 打 iOS 云端包（TestFlight / App Store）

```bash
npm run eas:build:cloud:ios
```

使用 **`production`** profile：`channel: production`、`distribution: store`、**非** development client。构建完成后在 [expo.dev](https://expo.dev) 下载或 **`eas submit`** 上传 TestFlight。

内测可先打 **`preview`**（Ad Hoc / 内部安装）：

```bash
npm run eas:build:ios:preview
```

### 只改 JS、不重打原生包（OTA）

```bash
npm run eas:update:production
```

### 开发 vs 云端发布

| 方式 | 命令 | 是否需要 Metro |
|------|------|----------------|
| 本地开发 | `npx expo start` + `expo run:ios` | 是 |
| 云端发布 | `npm run eas:build:cloud:ios` | 否 |

## Voice input (speech-to-text)

Chat and daily note fields use `expo-speech-recognition`: **hold the mic**, speak, **release** to stop. Recognition language follows the **device locale** when you do not pass `speechLang` (see `src/utils/speechLocale.ts`).

This package uses native speech APIs and usually requires a **development build**, not Expo Go:

```bash
npx expo run:ios
# or
npx expo run:android
```
