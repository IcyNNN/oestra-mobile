import { StyleSheet, Text, View } from "react-native";

interface DailyLuckyNoteCardProps {
  note: string;
  dateLabel: string;
  locale?: "zh" | "en";
}

export function DailyLuckyNoteCard({ note, dateLabel, locale = "zh" }: DailyLuckyNoteCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.emoji}>🥠</Text>
        <View style={styles.headerText}>
          <Text style={styles.title}>{locale === "en" ? "Today's Lucky Note" : "今日幸运签"}</Text>
          <Text style={styles.date}>{dateLabel}</Text>
        </View>
      </View>
      <Text style={styles.note}>{note}</Text>
      <Text style={styles.footer}>
        {locale === "en" ? "One note per day · refreshed at midnight" : "每日一签 · 零点更新"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 24,
    marginBottom: 16,
    borderRadius: 24,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E8E4DD",
    paddingHorizontal: 20,
    paddingVertical: 18,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },
  emoji: {
    fontSize: 28,
    marginRight: 12,
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
    color: "#3D2B4E",
  },
  date: {
    marginTop: 2,
    fontSize: 11,
    color: "#6B6770",
  },
  note: {
    fontSize: 16,
    lineHeight: 26,
    color: "#3D2B4E",
  },
  footer: {
    marginTop: 12,
    fontSize: 10,
    color: "#6B6770",
  },
});
