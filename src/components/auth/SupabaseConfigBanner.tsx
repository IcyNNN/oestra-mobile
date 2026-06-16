import { Text, View } from "react-native";

import { getSupabaseConfigDebugLine, getSupabaseConfigIssue, getSupabaseProjectRef, isSupabaseConfigured } from "../../lib/supabase";

export function SupabaseConfigBanner() {
  const issue = getSupabaseConfigIssue();
  if (!issue) {
    return null;
  }

  const ref = getSupabaseProjectRef();
  const detail = isSupabaseConfigured()
    ? `${getSupabaseConfigDebugLine()}。TestFlight 需 EAS production 环境变量 + 重新 eas build。`
    : "本地：.env 填写；TestFlight：EAS → Environment variables → production，然后重新打 iOS 包。";

  return (
    <View className="rounded-2xl border border-oestra-blush bg-white px-4 py-3">
      <Text className="font-sans-medium text-sm text-oestra-blush">{issue}</Text>
      <Text className="mt-2 font-sans text-xs leading-5 text-oestra-text-light">{detail}</Text>
    </View>
  );
}
