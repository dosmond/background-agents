import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { AppState, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { ApiError } from "@/lib/api";
import type { ProviderUsageResponse, ProviderUsageWindow } from "@/lib/api-types";
import { useApi } from "@/lib/auth";
import { radius, spacing, type Palette } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";
import {
  formatResetsIn,
  ringDashArray,
  selectDisplayedUsage,
  USAGE_POLL_INTERVAL_MS,
  usageLevel,
  usagePercentText,
  usageRingsLabel,
  type AvailableUsage,
  type UsageLevel,
} from "@/lib/usage";

function levelColor(window: ProviderUsageWindow | null, colors: Palette): string {
  if (!window) return colors.textFaint;
  const level: Record<UsageLevel, string> = {
    normal: colors.textMuted,
    warning: colors.warning,
    critical: colors.danger,
  };
  return level[usageLevel(window.percent)];
}

export interface ClaudeUsageState {
  current: ProviderUsageResponse | undefined;
  lastAvailable: AvailableUsage | null;
  /** The token may not read usage (a sign-in from before the app asked for it): stay hidden. */
  forbidden: boolean;
}

/**
 * Claude usage, read now and every USAGE_POLL_INTERVAL_MS while the screen is focused and the app
 * is in the foreground. A refused or failed request leaves the rings as they were: the session list
 * reports a lost sign-in, and a token without `provider_accounts.read` keeps them hidden.
 *
 * Call it from the screen rather than from a header component: focus belongs to the screen.
 */
export function useClaudeUsage(): ClaudeUsageState {
  const { api } = useApi();
  const [state, setState] = useState<ClaudeUsageState>({
    current: undefined,
    lastAvailable: null,
    forbidden: false,
  });

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let foreground = AppState.currentState === "active";
      let forbidden = false;

      const load = async () => {
        try {
          const next = await api.getClaudeUsage();
          if (cancelled) return;
          setState((previous) => ({
            current: next,
            lastAvailable: next.status === "available" ? next : previous.lastAvailable,
            forbidden: false,
          }));
        } catch (cause) {
          if (cancelled) return;
          if (cause instanceof ApiError && (cause.status === 403 || cause.status === 404)) {
            forbidden = true;
            setState((previous) => ({ ...previous, forbidden: true }));
          }
        }
      };

      const tick = async () => {
        if (cancelled) return;
        if (foreground) await load();
        if (cancelled || forbidden) return;
        timer = setTimeout(tick, USAGE_POLL_INTERVAL_MS);
      };
      void tick();

      const subscription = AppState.addEventListener("change", (next) => {
        const wasForeground = foreground;
        foreground = next === "active";
        if (foreground && !wasForeground && !forbidden) {
          if (timer) clearTimeout(timer);
          void tick();
        }
      });
      return () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
        subscription.remove();
      };
    }, [api])
  );

  return state;
}

const SIZE = 26;
const CENTER = SIZE / 2;
const STROKE = 2.75;
const OUTER_RADIUS = CENTER - STROKE / 2;
const INNER_RADIUS = OUTER_RADIUS - STROKE - 2;

function Ring({ r, window }: { r: number; window: ProviderUsageWindow | null }) {
  const colors = useColors();
  return (
    <>
      <Circle
        cx={CENTER}
        cy={CENTER}
        r={r}
        fill="none"
        stroke={colors.border}
        strokeWidth={STROKE}
      />
      {window && window.percent > 0 ? (
        <Circle
          cx={CENTER}
          cy={CENTER}
          r={r}
          fill="none"
          stroke={levelColor(window, colors)}
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={ringDashArray(r, window.percent)}
          transform={`rotate(-90 ${CENTER} ${CENTER})`}
        />
      ) : null}
    </>
  );
}

/** Outer ring: the five-hour session window. Inner ring: the weekly window. */
function UsageRings({
  fiveHour,
  sevenDay,
}: {
  fiveHour: ProviderUsageWindow | null;
  sevenDay: ProviderUsageWindow | null;
}) {
  return (
    <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <Ring r={OUTER_RADIUS} window={fiveHour} />
      <Ring r={INNER_RADIUS} window={sevenDay} />
    </Svg>
  );
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekdayTimeFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

function UsageRow({
  label,
  window,
  now,
  showWeekday,
}: {
  label: string;
  window: ProviderUsageWindow | null;
  now: number;
  showWeekday: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const resetsAt = window?.resetsAt ?? null;
  return (
    <View style={{ gap: 6 }}>
      <View style={styles.rowTop}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={[styles.rowPercent, { color: levelColor(window, colors) }]}>
          {usagePercentText(window)}
        </Text>
      </View>
      <View style={styles.bar}>
        {window ? (
          <View
            style={[
              styles.barFill,
              { width: `${window.percent}%`, backgroundColor: levelColor(window, colors) },
            ]}
          />
        ) : null}
      </View>
      {resetsAt !== null ? (
        <Text style={styles.caption}>
          Resets {formatResetsIn(resetsAt, now)} ·{" "}
          {(showWeekday ? weekdayTimeFormat : timeFormat).format(resetsAt)}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The sessions header's usage indicator: two rings that open a sheet with percentages and reset
 * times. Renders nothing without a connected Claude subscription the token may read.
 */
export function ClaudeUsageIndicator({
  usage: { current, lastAvailable, forbidden },
}: {
  usage: ClaudeUsageState;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const displayed = forbidden ? null : selectDisplayedUsage(current, lastAvailable);
  if (!displayed) return null;
  const { usage, notice } = displayed;
  const fiveHour = usage?.fiveHour ?? null;
  const sevenDay = usage?.sevenDay ?? null;
  const label = usage ? usageRingsLabel(fiveHour, sevenDay) : "Claude usage unavailable";

  return (
    <>
      <Pressable
        onPress={() => {
          setNow(Date.now());
          setOpen(true);
        }}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.trigger}
      >
        <UsageRings fiveHour={fiveHour} sevenDay={sevenDay} />
      </Pressable>
      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
        statusBarTranslucent
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setOpen(false)}
          accessibilityLabel="Close"
        >
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <Text style={styles.title}>Claude usage</Text>
            {usage ? (
              <>
                <UsageRow
                  label="Session (5 hours)"
                  window={fiveHour}
                  now={now}
                  showWeekday={false}
                />
                <UsageRow label="Weekly" window={sevenDay} now={now} showWeekday />
              </>
            ) : null}
            {notice ? <Text style={styles.caption}>{notice}</Text> : null}
            {usage ? (
              <Text style={styles.caption}>
                Updated {timeFormat.format(usage.fetchedAt)}
                {usage.source === "rate_limit_headers" ? " · from rate-limit headers" : ""}
              </Text>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    trigger: { paddingHorizontal: 4, justifyContent: "center", alignItems: "center" },
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: "flex-end",
      padding: spacing.lg,
    },
    sheet: {
      backgroundColor: colors.surfaceRaised,
      borderRadius: radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      padding: spacing.lg,
      gap: spacing.lg,
      marginBottom: spacing.xl,
    },
    title: { color: colors.text, fontSize: 16, fontWeight: "600" },
    rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
    rowLabel: { color: colors.text, fontSize: 14, fontWeight: "500" },
    rowPercent: { fontSize: 14, fontVariant: ["tabular-nums"] },
    bar: { height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: "hidden" },
    barFill: { height: "100%", borderRadius: 2 },
    caption: { color: colors.textMuted, fontSize: 12 },
  })
);
