import { router } from "expo-router";
import { useState } from "react";
import { Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AdvisorComposer, SuggestedQuestion } from "@/components/advisor-composer";
import { Icon } from "@/components/icons";
import {
  EmptyState,
  ErrorBanner,
  InlineSpinner,
  Pill,
  SectionHeader,
  SkeletonRows,
} from "@/components/ui";
import { useApi } from "@/lib/auth";
import { groupChats, starterQuestions } from "@/lib/budget-advisor";
import type { AdvisorChatSummary, MonthOverviewResponse } from "@/lib/budget-types";
import { relativeTime } from "@/lib/format";
import { useAdvisorChats } from "@/lib/hooks";
import { useKeyboardHeight } from "@/lib/keyboard";
import { spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

function openChat(chatId: string) {
  router.push({ pathname: "/budget/advisor/[id]", params: { id: chatId } });
}

function ChatRow({ chat }: { chat: AdvisorChatSummary }) {
  const colors = useColors();
  const styles = useStyles();
  const brief = chat.kind === "brief";
  return (
    <Pressable
      onPress={() => openChat(chat.id)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
      accessibilityRole="button"
      accessibilityLabel={`${brief ? "Weekly brief: " : ""}${chat.title}${chat.answering ? ", answering" : ""}`}
    >
      <View style={styles.rowIcon}>
        {chat.answering ? (
          <InlineSpinner />
        ) : (
          <Icon
            name={brief ? "sparkles" : "wallet"}
            size={17}
            color={brief ? colors.accent : colors.textMuted}
          />
        )}
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {chat.title}
          </Text>
          <Text style={styles.rowTime}>{relativeTime(Date.parse(chat.updatedAt))}</Text>
        </View>
        {brief ? (
          <View style={styles.rowMeta}>
            {/* The title names the week. */}
            <Pill tone="info">Brief</Pill>
          </View>
        ) : chat.answering ? (
          <Text style={[styles.rowMetaText, { color: colors.running }]}>Answering</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** The advisor's chats and weekly briefs, and where to ask something new. */
export function AdvisorList({
  today,
  month,
}: {
  today: string;
  /** This month so far, for the first suggested question; null until it loads. */
  month: MonthOverviewResponse | null;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const { api } = useApi();
  const { data, error, loading, refreshing, refresh } = useAdvisorChats();
  const [sending, setSending] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const unavailable = data?.unavailable === "not_configured";

  const ask = async (question: string): Promise<boolean> => {
    setSending(true);
    setAskError(null);
    try {
      const { chatId } = await api.startAdvisorChat(question, today);
      openChat(chatId);
      void refresh();
      return true;
    } catch (cause) {
      setAskError(cause instanceof Error ? cause.message : "Could not ask the advisor");
      return false;
    } finally {
      setSending(false);
    }
  };

  const chats = data?.chats ?? [];
  const sections = groupChats(chats, today);

  return (
    <View style={[styles.screen, { paddingBottom: keyboardHeight }]}>
      {loading && !data ? (
        <SkeletonRows />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(chat) => chat.id}
          renderSectionHeader={({ section }) => <SectionHeader title={section.title} />}
          renderItem={({ item }) => <ChatRow chat={item} />}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
          ListHeaderComponent={
            <>
              {error ? <ErrorBanner message={error} onRetry={refresh} /> : null}
              {unavailable ? (
                <ErrorBanner
                  message="The advisor is not set up on this deployment. Your chats and briefs are still here to read."
                  style={styles.notice}
                />
              ) : null}
            </>
          }
          ListEmptyComponent={
            <EmptyState
              icon="sparkles"
              title="Ask about your money"
              detail="The advisor reads your ledger to answer. Each Monday it also writes a brief on the week before."
            />
          }
        />
      )}
      <View
        style={[
          styles.composerArea,
          { paddingBottom: keyboardHeight > 0 ? spacing.sm : Math.max(insets.bottom, spacing.md) },
        ]}
      >
        {askError ? (
          <ErrorBanner
            message={askError}
            onDismiss={() => setAskError(null)}
            style={styles.inline}
          />
        ) : null}
        {!unavailable && chats.length === 0 && !loading ? (
          <View style={styles.starters}>
            {starterQuestions(month).map((question) => (
              <SuggestedQuestion
                key={question}
                question={question}
                disabled={sending}
                onPress={() => void ask(question)}
              />
            ))}
          </View>
        ) : null}
        <AdvisorComposer
          placeholder="Ask about your money…"
          disabled={unavailable}
          sending={sending}
          onSend={ask}
        />
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1 },
    notice: { marginBottom: 0 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
    },
    rowIcon: { width: 20, alignItems: "center" },
    rowBody: { flex: 1, gap: 4 },
    rowTop: { flexDirection: "row", alignItems: "baseline", gap: spacing.sm },
    rowTitle: { ...type.callout, flex: 1, color: colors.text, fontWeight: "500" },
    rowTime: { ...type.caption, color: colors.textFaint },
    rowMeta: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    rowMetaText: { ...type.caption, color: colors.textMuted },
    composerArea: { paddingTop: spacing.sm, gap: spacing.sm, backgroundColor: colors.background },
    inline: { marginVertical: 0 },
    starters: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  })
);
