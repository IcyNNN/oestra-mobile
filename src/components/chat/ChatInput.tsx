import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { Paperclip, Send, X } from "lucide-react-native";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useTranslation } from "../../i18n";
import { displayFileNameFromUri } from "../../lib/fileNames";
import { ChatSpeechAccessory } from "./ChatSpeechAccessory";

import type { ChatUploadProgressUi, PendingAttachment } from "../../types/chatAttachment";

interface ChatInputProps {
  onSend: (text: string, pending: PendingAttachment[]) => Promise<void> | void;
  loading?: boolean;
  uploadProgress?: ChatUploadProgressUi | null;
  placeholder?: string;
}

const MAX_ATTACHMENTS = 5;

export function ChatInput({
  onSend,
  loading = false,
  uploadProgress = null,
  placeholder,
}: ChatInputProps) {
  const { t, locale } = useTranslation();
  const resolvedPlaceholder = placeholder ?? t("chat.placeholder");
  const [value, setValue] = useState("");
  const [pending, setPending] = useState<PendingAttachment[]>([]);

  const handleSend = async () => {
    const content = value.trim();
    if ((!content && pending.length === 0) || loading) return;
    setValue("");
    const toSend = pending;
    setPending([]);
    await onSend(content, toSend);
  };

  const pickImage = async () => {
    if (pending.length >= MAX_ATTACHMENTS) {
      Alert.alert(t("chat.attachmentLimit"), t("chat.attachmentLimitBody", { max: MAX_ATTACHMENTS }));
      return;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t("chat.photoPermission"), t("chat.photoPermissionBody"));
      return;
    }
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.72,
    });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    setPending((p) => [
      ...p,
      {
        uri: a.uri,
        file_name: displayFileNameFromUri(a.fileName, a.uri, "image.jpg"),
        mime_type: a.mimeType ?? "image/jpeg",
        kind: "image",
      },
    ]);
  };

  const pickFile = async () => {
    if (pending.length >= MAX_ATTACHMENTS) {
      Alert.alert(t("chat.attachmentLimit"), t("chat.attachmentLimitBody", { max: MAX_ATTACHMENTS }));
      return;
    }
    const r = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    setPending((p) => [
      ...p,
      {
        uri: a.uri,
        file_name: displayFileNameFromUri(a.name, a.uri, t("chat.defaultFileName")),
        mime_type: a.mimeType ?? "application/octet-stream",
        kind: "file",
      },
    ]);
  };

  const canSend = (value.trim().length > 0 || pending.length > 0) && !loading;

  return (
    <View style={styles.root}>
      {uploadProgress ? (
        <View style={styles.progressWrap}>
          <Text style={styles.progressLabel} numberOfLines={2}>
            {uploadProgress.label}
          </Text>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(Math.min(1, Math.max(0, uploadProgress.fraction)) * 100)}%` },
              ]}
            />
          </View>
        </View>
      ) : null}

      {pending.length > 0 ? (
        <ScrollView horizontal style={styles.pendingScroll} showsHorizontalScrollIndicator={false}>
          {pending.map((item, idx) => (
            <View key={`${item.uri}-${idx}`} style={styles.pendingChip}>
              <Text style={styles.pendingText} numberOfLines={1}>
                {item.kind === "image" ? t("chat.image") : t("chat.file")} · {item.file_name}
              </Text>
              <Pressable hitSlop={8} onPress={() => setPending((p) => p.filter((_, i) => i !== idx))}>
                <X size={14} color="#6B5A7A" />
              </Pressable>
            </View>
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.composer}>
        <Text style={styles.fieldLabel}>{locale === "en" ? "Type a message" : "输入消息"}</Text>
        <TextInput
          value={value}
          onChangeText={setValue}
          placeholder={resolvedPlaceholder}
          placeholderTextColor="#6B6770"
          multiline
          editable={!loading}
          scrollEnabled
          textAlignVertical="top"
          style={styles.textInput}
          accessibilityLabel={resolvedPlaceholder}
        />

        <View style={styles.toolbar}>
          <Pressable
            onPress={() => {
              Alert.alert(t("chat.addAttachmentTitle"), "", [
                { text: t("chat.pickPhoto"), onPress: () => void pickImage() },
                { text: t("chat.pickFile"), onPress: () => void pickFile() },
                { text: t("common.cancel"), style: "cancel" },
              ]);
            }}
            disabled={loading}
            style={styles.iconBtn}
            accessibilityLabel={t("chat.addAttachment")}
          >
            <Paperclip size={20} color="#3D2B4E" />
          </Pressable>

          <View style={styles.toolbarSpacer} />

          <ChatSpeechAccessory value={value} onChangeText={setValue} disabled={loading} />

          <Pressable
            onPress={() => void handleSend()}
            disabled={!canSend}
            style={[styles.sendBtn, !canSend && styles.sendBtnDisabled]}
            accessibilityLabel={locale === "en" ? "Send" : "发送"}
          >
            <Send size={16} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    borderTopWidth: 1,
    borderTopColor: "#E8E4DD",
    backgroundColor: "#FAF7F2",
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    flexShrink: 0,
  },
  progressWrap: {
    marginBottom: 8,
  },
  progressLabel: {
    fontSize: 12,
    color: "#3D2B4E",
    marginBottom: 4,
  },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: "#E8E4DD",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: "#3D2B4E",
  },
  pendingScroll: {
    marginBottom: 8,
  },
  pendingChip: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E8E4DD",
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginRight: 8,
  },
  pendingText: {
    maxWidth: 140,
    fontSize: 12,
    color: "#3D2B4E",
    marginRight: 4,
  },
  composer: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#E8E4DD",
    backgroundColor: "#FFFFFF",
    padding: 12,
  },
  fieldLabel: {
    fontSize: 11,
    color: "#6B6770",
    marginBottom: 6,
  },
  textInput: {
    minHeight: 48,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: "#E8E4DD",
    borderRadius: 12,
    backgroundColor: "#FAF7F2",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    lineHeight: 22,
    color: "#3D2B4E",
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
  },
  iconBtn: {
    padding: 8,
  },
  toolbarSpacer: {
    flex: 1,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#3D2B4E",
    marginLeft: 8,
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
});
