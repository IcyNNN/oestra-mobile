import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";

export default function OnboardingScreen() {
  return (
    <View className="flex-1 items-center justify-center bg-oestra-cream px-8">
      <Text className="font-serif-medium text-4xl text-oestra-purple">欢迎来到 Oestra</Text>
      <Text className="mt-4 text-center font-sans text-base leading-7 text-oestra-text">
        在 Oestra 里，第一次成功把系统健康里的历史读进云端，常常就是许多人的第一个「啊哈时刻」——有点像给自己做一版「身体的
        MBTI」：不是医学诊断，而是把睡眠、步数、心率、经期等碎片拼成可读、可对话、会随周期生长的自我叙事起点。之后建档、日常聊天里的洞察与历史切片，都会叠在这层底座上。
      </Text>
      <Text className="mt-3 text-center font-sans text-sm leading-6 text-oestra-text-light">
        建档对话仍在完善中；建议进「我的」完成授权并点一次同步，让这一刻真的发生。
      </Text>
      <Pressable
        onPress={() => router.replace("/(tabs)/home")}
        className="mt-10 rounded-2xl bg-oestra-purple px-8 py-4"
      >
        <Text className="font-sans-bold text-base text-white">进入应用</Text>
      </Pressable>
      <Pressable
        onPress={() => router.replace("/(tabs)/profile")}
        className="mt-4 rounded-2xl border border-oestra-purple px-8 py-3"
      >
        <Text className="font-sans-medium text-base text-oestra-purple">去「我的」连接健康数据</Text>
      </Pressable>
    </View>
  );
}
