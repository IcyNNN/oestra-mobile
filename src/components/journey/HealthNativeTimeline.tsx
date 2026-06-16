import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import type { TranslationKey } from "../../i18n";
import type {
  HealthTimelineModel,
  MetricSummary,
  TimelineBucket,
  TimelineSection,
} from "../../lib/healthTimelineSummary";

type Tier = TimelineSection["tier"];

function bucketId(bucket: TimelineBucket): string {
  return `${bucket.tier}:${bucket.key}`;
}

const METRIC_LABEL_KEYS: Record<string, TranslationKey> = {
  steps: "journey.metric.steps",
  sleep: "journey.metric.sleep",
  heart_rate: "journey.metric.heart_rate",
  resting_heart_rate: "journey.metric.resting_heart_rate",
  hrv: "journey.metric.hrv",
  active_energy: "journey.metric.active_energy",
  menstrual_flow: "journey.metric.menstrual_flow",
  basal_body_temperature: "journey.metric.basal_body_temperature",
  body_temperature: "journey.metric.body_temperature",
};

function formatMetricValue(
  metric: MetricSummary,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  const labelKey = METRIC_LABEL_KEYS[metric.dataType];
  const label = labelKey ? t(labelKey) : metric.dataType;

  if (metric.textValues?.length) {
    return `${label} · ${metric.textValues.join(" / ")}`;
  }
  if (metric.avg == null) return label;

  const avg = metric.avg;
  switch (metric.dataType) {
    case "steps":
      return t("journey.metricValueSteps", { label, avg: Math.round(avg) });
    case "sleep":
      return t("journey.metricValueSleep", { label, avg: avg.toFixed(1) });
    case "heart_rate":
    case "resting_heart_rate":
      return t("journey.metricValueBpm", { label, avg: avg.toFixed(1) });
    case "hrv":
      return t("journey.metricValueMs", { label, avg: Math.round(avg) });
    case "active_energy":
      return t("journey.metricValueKcal", { label, avg: Math.round(avg) });
    case "basal_body_temperature":
    case "body_temperature":
      return t("journey.metricValueTemp", { label, avg: avg.toFixed(2) });
    default:
      return t("journey.metricValueGeneric", { label, avg: avg.toFixed(1) });
  }
}

function sectionTitleKey(tier: Tier): TranslationKey {
  if (tier === "week") return "journey.nativeSectionWeeks";
  if (tier === "month") return "journey.nativeSectionMonths";
  return "journey.nativeSectionYears";
}

interface HealthNativeTimelineProps {
  model: HealthTimelineModel | null;
  loading?: boolean;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

function TimelineBucketRow({
  bucket,
  expanded,
  onToggle,
  t,
}: {
  bucket: TimelineBucket;
  expanded: boolean;
  onToggle: () => void;
  t: HealthNativeTimelineProps["t"];
}) {
  return (
    <View className="ml-3 border-l border-oestra-mist pl-4">
      <Pressable
        onPress={onToggle}
        className="flex-row items-center py-2.5 active:opacity-80"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        {expanded ? (
          <ChevronDown size={16} color="#6B6770" />
        ) : (
          <ChevronRight size={16} color="#6B6770" />
        )}
        <View className="ml-2 flex-1">
          <Text className="font-sans-medium text-sm text-oestra-text">{bucket.label}</Text>
          <Text className="mt-0.5 font-sans text-[11px] text-oestra-text-light">
            {t("journey.nativeSamples", { count: bucket.sampleCount })}
          </Text>
        </View>
      </Pressable>
      {expanded ? (
        <View className="mb-3 gap-2">
          {bucket.metrics.map((metric) => (
            <View
              key={`${bucket.key}-${metric.dataType}`}
              className="rounded-xl bg-oestra-cream px-3 py-2"
            >
              <Text className="font-sans text-sm leading-5 text-oestra-text">
                {formatMetricValue(metric, t)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function TimelineSectionBlock({
  section,
  expandedIds,
  onToggle,
  t,
}: {
  section: TimelineSection;
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
  t: HealthNativeTimelineProps["t"];
}) {
  return (
    <View className="mt-4">
      <Text className="font-sans-medium text-xs uppercase tracking-wide text-oestra-purple">
        {t(sectionTitleKey(section.tier))}
      </Text>
      {section.buckets.length === 0 ? (
        <Text className="mt-2 font-sans text-sm text-oestra-text-light">{t("journey.nativeNoData")}</Text>
      ) : (
        <View className="mt-2">
          {section.buckets.map((bucket) => {
            const id = bucketId(bucket);
            return (
              <TimelineBucketRow
                key={id}
                bucket={bucket}
                expanded={expandedIds.has(id)}
                onToggle={() => onToggle(id)}
                t={t}
              />
            );
          })}
        </View>
      )}
    </View>
  );
}

export function HealthNativeTimeline({ model, loading = false, t }: HealthNativeTimelineProps) {
  const firstWeekId = useMemo(() => {
    const firstWeek = model?.sections.find((s) => s.tier === "week")?.buckets[0];
    return firstWeek ? bucketId(firstWeek) : null;
  }, [model]);

  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (firstWeekId) {
      setExpandedIds(new Set([firstWeekId]));
    } else {
      setExpandedIds(new Set());
    }
  }, [firstWeekId]);

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (loading) {
    return (
      <View className="items-center py-6">
        <ActivityIndicator color="#6B4E9E" />
        <Text className="mt-2 font-sans text-xs text-oestra-text-light">{t("journey.nativeLoading")}</Text>
      </View>
    );
  }

  if (!model || model.meta.rowCount === 0) {
    return (
      <Text className="mt-2 font-sans text-sm leading-6 text-oestra-text-light">{t("journey.emptyBookNoRecords")}</Text>
    );
  }

  return (
    <View>
      <Text className="font-sans text-xs leading-5 text-oestra-text-light">{t("journey.nativeTimelineHint")}</Text>
      {model.meta.newestDate && model.meta.oldestDate ? (
        <Text className="mt-2 font-sans text-[11px] text-oestra-text-light">
          {t("journey.nativeDateRange", {
            oldest: model.meta.oldestDate,
            newest: model.meta.newestDate,
            count: model.meta.rowCount,
          })}
        </Text>
      ) : null}
      {model.sections.map((section) => (
        <TimelineSectionBlock
          key={section.tier}
          section={section}
          expandedIds={expandedIds}
          onToggle={toggle}
          t={t}
        />
      ))}
    </View>
  );
}
