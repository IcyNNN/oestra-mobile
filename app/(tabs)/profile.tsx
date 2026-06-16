import * as DocumentPicker from "expo-document-picker";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";

import { useHealthSync } from "../../src/hooks/useHealthSync";
import { useTranslation, type LocalePreference } from "../../src/i18n";
import { sendChatMessage } from "../../src/lib/anthropic";
import { isHealthNativeDisabled } from "../../src/lib/buildFlags";
import { uploadPendingAttachments } from "../../src/lib/chatAttachmentUpload";
import { displayFileNameFromUri } from "../../src/lib/fileNames";
import {
  applyHealthPeriodStartOverride,
  detectHealthAppCycleConflict,
} from "../../src/lib/healthCycleConflict";
import { countUserHealthRecords, invokeHealthSyncStorybook } from "../../src/lib/healthStorybook";
import { supabase } from "../../src/lib/supabase";

interface ProfileData {
  email: string;
  name: string;
  hormoneSummary: string;
  emailVerified: boolean;
}

export default function ProfileScreen() {
  const { t, preference, setPreference } = useTranslation();
  const skipHealthNative = isHealthNativeDisabled();

  const {
    hasPermission,
    requestPermission,
    refreshPermission,
    syncNow,
    isSyncing,
    lastSynced,
    lastResult,
  } = useHealthSync();
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthImportBusy, setHealthImportBusy] = useState(false);

  const [notifyEnabled, setNotifyEnabled] = useState(true);
  const [profile, setProfile] = useState<ProfileData>({
    email: "",
    name: "你",
    hormoneSummary: "尚未完善健康档案",
    emailVerified: false,
  });

  const loadProfile = useCallback(async () => {
    const { data: authData } = await supabase.auth.getUser();
    const user = authData.user;
    if (!user) return;

    const [{ data: hormone }, { data: profileRow }, { count: deviceLogCount, error: logCountErr }] =
      await Promise.all([
        supabase.from("hormone_profiles").select("*").eq("user_id", user.id).maybeSingle(),
        supabase.from("profiles").select("email, display_name").eq("id", user.id).maybeSingle(),
        supabase
          .from("symptom_logs")
          .select("*", { count: "exact", head: true })
          .eq("user_id", user.id)
          .in("source", ["healthkit", "health_connect"]),
      ]);

    const row = profileRow as { email?: string; display_name?: string | null } | null;
    const deviceN = logCountErr ? 0 : deviceLogCount ?? 0;
    let hormoneSummary = hormone ? t("profile.hormoneWithProfile") : t("profile.hormoneDefault");
    if (deviceN > 0) {
      hormoneSummary += t("profile.hormoneDeviceSuffix", { count: deviceN });
    }

    setProfile({
      email: row?.email || user.email || "",
      name: row?.display_name || (user.user_metadata?.name as string) || t("profile.defaultName"),
      hormoneSummary,
      emailVerified: Boolean(user.email_confirmed_at),
    });
  }, [t]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const logout = async () => {
    await supabase.auth.signOut();
    router.replace("/(auth)/login");
  };

  return (
    <ScrollView className="flex-1 bg-oestra-cream" contentContainerStyle={{ padding: 24, paddingBottom: 40 }}>
      <Text className="pt-10 font-serif-medium text-4xl text-oestra-purple">{t("profile.title")}</Text>

      <View className="mt-8 rounded-3xl bg-white p-5">
        <Text className="font-sans-medium text-lg text-oestra-text">{profile.name}</Text>
        <Text className="mt-1 font-sans text-sm text-oestra-text-light">
          {profile.email || t("profile.noEmail")}
        </Text>
        <Text
          className={`mt-1 font-sans text-xs ${profile.emailVerified ? "text-emerald-600" : "text-oestra-blush"}`}
        >
          {profile.emailVerified ? t("profile.emailVerified") : t("profile.emailPending")}
        </Text>
      </View>

      <View className="mt-4 rounded-3xl bg-white p-5">
        <Text className="font-sans-medium text-sm text-oestra-text-light">{t("profile.healthSummary")}</Text>
        <Text className="mt-2 font-sans text-base leading-7 text-oestra-text">{profile.hormoneSummary}</Text>
        <Pressable className="mt-4 self-start rounded-2xl border border-oestra-mist px-4 py-2">
          <Text className="font-sans-medium text-sm text-oestra-purple">{t("profile.editProfile")}</Text>
        </Pressable>
      </View>

      <View className="mt-4 rounded-3xl bg-white p-5">
        <Text className="font-sans-medium text-sm text-oestra-text-light">健康数据同步</Text>
        {skipHealthNative ? (
          <Text className="mt-2 font-sans text-xs leading-5 text-amber-800">
            当前安装包为「无原生健康能力」调试构建（构建时设置了 SKIP_HEALTHKIT）。可正常开发登录、对话、首页等；苹果开发者资格生效后，去掉
            SKIP_HEALTHKIT 并重新 prebuild + 安装即可恢复 HealthKit / Health Connect。
          </Text>
        ) : (
          <Text className="mt-2 font-sans text-xs leading-5 text-oestra-text-light">
            {Platform.OS === "ios"
              ? "从「健康」App 读取睡眠、心率、步数等（需开发构建安装，Expo Go 不可用）。"
              : "通过 Health Connect 读取（Android 14+，需安装 Health Connect）。同样需开发构建。"}
          </Text>
        )}
        {!skipHealthNative ? (
          <Text className="mt-2 font-sans text-xs leading-5 text-oestra-text-light">
            授权 + 首次成功同步，在 Oestra 里常被当作第一个「啊哈时刻」（像一版「身体的 MBTI」）：历史样本写入
            health_records 后，任意会话里的 AI 会把它和近 90 天主观记录、以及本次同步窗口内的设备节律一起当长期底座；洞察与历史切片会叠加上去（模型展示会截断，完整在库）。
          </Text>
        ) : null}
        <Text className="mt-2 font-sans text-xs text-oestra-text-light">
          {Platform.OS === "ios"
            ? hasPermission === null
              ? "本机健康：检测中…"
              : hasPermission
                ? "本机 HealthKit：可用（读取哪些数据需在系统弹窗或「设置 → 健康」里勾选）"
                : "本机 HealthKit：不可用（需真机）"
            : `授权状态：${hasPermission === null ? "未知" : hasPermission ? "已连接 Health Connect" : "未授权"}`}
        </Text>
        {lastSynced ? (
          <Text className="mt-1 font-sans text-xs text-oestra-text-light">
            上次同步：{lastSynced.toLocaleString()}
            {lastResult != null
              ? `（写入 ${lastResult.synced} 条，失败 ${lastResult.errors}）`
              : ""}
          </Text>
        ) : null}
        {healthError ? (
          <Text className="mt-2 font-sans text-xs text-oestra-blush">{healthError}</Text>
        ) : null}
        <Pressable
          disabled={skipHealthNative}
          onPress={async () => {
            if (skipHealthNative) return;
            setHealthError(null);
            try {
              const result = await requestPermission();
              await refreshPermission();
              const iosHint =
                "健康权限不在「设置 → Oestra」里。请到：设置 → 隐私与安全性 → 健康 → 数据访问与设备 → 选择 Oestra，打开需要读取的类型。";
              if (result.ok) {
                Alert.alert(
                  "健康授权已接通",
                  Platform.OS === "ios"
                    ? `已向系统请求读取健康数据。若有弹窗请勾选允许的项目。\n${iosHint}\n\n下一步：点「同步约 5 年窗口到云端」，把历史读入并写入云端——这往往是很多人在 Oestra 的第一个「啊哈时刻」（像一版「身体的 MBTI」：读懂节律，不是看病）。`
                    : "请在随后界面或 Health Connect 中允许 Oestra 读取数据。\n\n下一步：点下方同步，把历史写入云端——这往往是第一个「啊哈时刻」：像一版「身体的 MBTI」，读懂节律而非看病。",
                );
              } else {
                Alert.alert(
                  "无法发起授权",
                  Platform.OS === "ios"
                    ? `${result.reason}\n\n${iosHint}`
                    : `${result.reason}\n\n请确认已安装 Health Connect（Android 14+）并完成初始化。`,
                );
              }
            } catch (e) {
              setHealthError(e instanceof Error ? e.message : "授权失败");
            }
          }}
          className="mt-3 items-center rounded-2xl border border-oestra-purple py-3 disabled:opacity-50"
        >
          <Text className="font-sans-medium text-sm text-oestra-purple">连接健康数据授权</Text>
        </Pressable>
        <Pressable
          disabled={isSyncing || skipHealthNative}
          onPress={async () => {
            if (skipHealthNative) return;
            setHealthError(null);
            try {
              const { data: auth } = await supabase.auth.getUser();
              const uid = auth.user?.id;
              if (!uid) {
                throw new Error("请先登录后再同步健康数据。");
              }

              const conflict = await detectHealthAppCycleConflict(uid);
              if (conflict) {
                const choice = await new Promise<"cancel" | "keep_app" | "use_health">((resolve) => {
                  Alert.alert(
                    "周期起点与健康数据不一致",
                    `应用内上次月经开始：${conflict.appPeriodStart}\n手机健康记录推算：${conflict.healthPeriodStart}\n请先确认是否用手机同步覆盖应用内的周期起点，然后再写入最近数据。`,
                    [
                      { text: "取消", style: "cancel", onPress: () => resolve("cancel") },
                      { text: "保留应用内", onPress: () => resolve("keep_app") },
                      { text: "使用健康数据", onPress: () => resolve("use_health") },
                    ],
                  );
                });
                if (choice === "cancel") return;
                if (choice === "use_health") {
                  await applyHealthPeriodStartOverride(uid, conflict.healthPeriodStart);
                }
              }

              const r = await syncNow();
              await loadProfile();

              const recordCount = await countUserHealthRecords(uid);

              if (r.synced > 0) {
                const { data: ahaData, error: ahaErr } = await supabase.functions.invoke<{
                  created?: boolean;
                  already_exists?: boolean;
                  insight_id?: string;
                  error?: string;
                }>("health-first-aha", { body: {} });

                if (ahaErr) {
                  console.warn("[profile] health-first-aha:", ahaErr.message);
                } else if (ahaData?.created) {
                  Alert.alert(
                    "你的第一个「啊哈时刻」",
                    "历史健康数据已经安全写入云端，并已为你生成一条可回顾的洞察卡片（类型：历史拼图 / historical_pattern）。从这里开始，Oestra 会把睡眠、活动、心率、经期等读成一条会生长的身体叙事——我们常把它比作一版「身体的 MBTI」：不是诊断、不是算命，而是让你第一次说得出「原来我的身体是这样说话的」。\n\n接下来：日常对话里的洞察、周报和历史切片，都会叠在这层底座上。",
                    [
                      {
                        text: "去和潮汐聊聊",
                        onPress: () => {
                          router.push("/(tabs)/chat");
                        },
                      },
                      { text: "知道了", style: "cancel" },
                    ],
                  );
                }
              }

              if (r.synced > 0 || recordCount > 0) {
                const { data: bookData, error: bookErr } = await invokeHealthSyncStorybook();
                if (bookErr) {
                  console.warn("[profile] health-sync-storybook:", bookErr);
                  setHealthError(`健康数据已同步，但《身体时间轴之书》生成失败：${bookErr}`);
                } else if (bookData?.ok) {
                  Alert.alert(
                    "《身体时间轴之书》已就绪",
                    "已按倒叙时间轴（近月按周、近年按月、更早按年）生成长文，可在「旅程」阅读；之后每次成功同步都会刷新。",
                    [
                      { text: "去旅程", onPress: () => router.push("/(tabs)/journey") },
                      { text: "好的", style: "cancel" },
                    ],
                  );
                } else if (bookData?.skipped) {
                  const reason =
                    bookData.reason === "no_health_records"
                      ? "云端尚无 health_records，请先确认同步写入成功。"
                      : bookData.reason === "empty_summary"
                        ? "有记录但无法汇总（可能缺少有效数值）。"
                        : bookData.reason ?? "未知原因";
                  setHealthError(`未能生成时间轴之书：${reason}`);
                }
              }

              if (r.errors > 0 && r.synced === 0) {
                const detail = r.errorMessage
                  ? `\n\n详情：${r.errorMessage}`
                  : r.fetched === 0
                    ? "\n\n本机未读到任何健康样本（请检查 Health 授权与是否有数据）。"
                    : "";
                setHealthError(
                  `同步未写入任何记录。请确认已在 Supabase 执行迁移 005（health_records 表与 RLS）与 006（health_records 唯一索引，修复 upsert / ON CONFLICT），并查看 Metro 日志中的 [healthSync]。${detail}`,
                );
              } else if (r.errorMessage && r.errors > 0) {
                setHealthError(`部分写入失败：${r.errorMessage}`);
              }
            } catch (e) {
              setHealthError(e instanceof Error ? e.message : "同步失败");
            }
          }}
          className="mt-2 items-center rounded-2xl bg-oestra-mist py-3 disabled:opacity-60"
        >
          <Text className="font-sans-medium text-sm text-oestra-text">
            {isSyncing ? "同步中…" : "同步约 5 年窗口到云端（有样本条数上限）"}
          </Text>
        </Pressable>
        <Pressable
          disabled={healthImportBusy}
          onPress={async () => {
            setHealthError(null);
            try {
              const { data: auth } = await supabase.auth.getUser();
              const uid = auth.user?.id;
              if (!uid) {
                Alert.alert("请先登录", "登录后可上传文件并让 AI 解析写入记录。");
                return;
              }
              const pick = await DocumentPicker.getDocumentAsync({
                multiple: false,
                copyToCacheDirectory: true,
              });
              if (pick.canceled || !pick.assets?.[0]) return;
              const file = pick.assets[0];
              setHealthImportBusy(true);
              const refs = await uploadPendingAttachments(uid, [
                {
                  uri: file.uri,
                  file_name: displayFileNameFromUri(file.name, file.uri, "附件"),
                  mime_type: file.mimeType ?? "application/octet-stream",
                  kind: "file",
                },
              ]);
              await sendChatMessage(
                "这是我上传的本地健康相关文件（如导出、化验单、截图 PDF 等）。请阅读附件并摘要；若包含可结构化数据（日期与指标），请纳入我的症状记录数据库并提醒我核对。",
                null,
                refs,
              );
              Alert.alert("已提交", "请到「对话」查看解析说明；表格类文字已尝试写入 symptom_logs（来源 chat_import）。");
              router.push("/(tabs)/chat");
            } catch (e) {
              setHealthError(e instanceof Error ? e.message : "上传失败");
            } finally {
              setHealthImportBusy(false);
            }
          }}
          className="mt-3 items-center rounded-2xl border border-oestra-mist py-3 disabled:opacity-50"
        >
          <Text className="font-sans-medium text-sm text-oestra-text">
            {healthImportBusy ? "处理中…" : "上传本地健康数据文件"}
          </Text>
        </Pressable>
      </View>

      <View className="mt-4 rounded-3xl bg-white p-5">
        <Text className="font-sans-medium text-sm text-oestra-text-light">{t("profile.language")}</Text>
        <Text className="mt-2 font-sans text-xs leading-5 text-oestra-text-light">{t("profile.languageHint")}</Text>
        <View className="mt-3 flex-row flex-wrap gap-2">
          {(
            [
              { value: "system", label: t("profile.languageSystem") },
              { value: "zh", label: t("profile.languageZh") },
              { value: "en", label: t("profile.languageEn") },
            ] as { value: LocalePreference; label: string }[]
          ).map((option) => {
            const active = preference === option.value;
            return (
              <Pressable
                key={option.value}
                onPress={() => void setPreference(option.value)}
                className={`rounded-2xl border px-4 py-2 ${active ? "border-oestra-purple bg-oestra-purple" : "border-oestra-mist bg-white"}`}
              >
                <Text className={`font-sans-medium text-sm ${active ? "text-white" : "text-oestra-text"}`}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View className="mt-4 rounded-3xl bg-white p-5">
        <View className="flex-row items-center justify-between py-2">
          <Text className="font-sans text-base text-oestra-text">{t("profile.notifications")}</Text>
          <Switch value={notifyEnabled} onValueChange={setNotifyEnabled} />
        </View>
        <View className="border-t border-oestra-mist py-3">
          <Text className="font-sans text-base text-oestra-text">{t("profile.dataExport")}</Text>
        </View>
        <View className="border-t border-oestra-mist py-3">
          <Text className="font-sans text-base text-oestra-text">{t("profile.privacy")}</Text>
        </View>
      </View>

      <Pressable onPress={logout} className="mt-6 items-center rounded-2xl bg-oestra-purple py-4">
        <Text className="font-sans-bold text-base text-white">{t("profile.logout")}</Text>
      </Pressable>
    </ScrollView>
  );
}
