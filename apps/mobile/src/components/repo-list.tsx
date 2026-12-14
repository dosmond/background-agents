import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { Icon } from "@/components/icons";
import { PickerRow, SheetSection } from "@/components/picker-sheet";
import type { InstallationRepository } from "@/lib/api-types";
import { haptics } from "@/lib/haptics";
import {
  isSuggested,
  offeredRepos,
  refOf,
  repoKey,
  searchRepos,
  type RepoRef,
} from "@/lib/repo-suggestions";
import { radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

/**
 * Every repository the app can reach, with the person's suggestions (or, until they star some,
 * their recent ones) first and a search over the rest. Each row has a star that adds it to or
 * takes it out of the suggestions. `onSelect` makes rows pick a repository; without it, tapping a
 * row stars it, as on the Settings screen.
 */
export function RepoList({
  repos,
  suggestions,
  recent = [],
  selected,
  onSelect,
  onToggleSuggestion,
  autoFocusSearch,
}: {
  /** Null while loading. */
  repos: InstallationRepository[] | null;
  /** Null while loading. */
  suggestions: RepoRef[] | null;
  recent?: RepoRef[];
  selected?: InstallationRepository | null;
  onSelect?(repo: InstallationRepository): void;
  onToggleSuggestion(repo: RepoRef): void;
  autoFocusSearch?: boolean;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [query, setQuery] = useState("");
  const searching = query.trim().length > 0;
  const all = useMemo(() => repos ?? [], [repos]);
  const starred = useMemo(() => suggestions ?? [], [suggestions]);

  const offered = useMemo(
    () => offeredRepos(all, starred, onSelect ? recent : []),
    [all, starred, recent, onSelect]
  );
  const rest = useMemo(
    () => searchRepos(all, query, { exclude: searching ? [] : offered.repos }),
    [all, query, searching, offered.repos]
  );
  // Starred repositories the app can no longer reach, listed only to manage, so they can be removed.
  const unreachable = useMemo(() => {
    if (onSelect || repos === null) return [];
    const reachable = new Set(offered.repos.map((repo) => repoKey(refOf(repo))));
    return starred.filter((ref) => !reachable.has(repoKey(ref)));
  }, [onSelect, repos, offered.repos, starred]);
  // Unsearched, the rest stops at REPO_LIST_LIMIT; say how many a search would find.
  const more = searching ? 0 : Math.max(0, all.length - offered.repos.length - rest.length);

  const row = (repo: InstallationRepository) => {
    const on = isSuggested(starred, repo);
    const star = (
      <Pressable
        onPress={() => {
          haptics.select();
          onToggleSuggestion(refOf(repo));
        }}
        hitSlop={8}
        style={({ pressed }) => [styles.star, pressed && { opacity: 0.5 }]}
        accessibilityRole="button"
        accessibilityLabel={
          on ? `Remove ${repo.fullName} from suggestions` : `Suggest ${repo.fullName}`
        }
        accessibilityState={{ selected: on }}
      >
        <Icon name="star" size={18} color={on ? colors.accent : colors.textFaint} filled={on} />
      </Pressable>
    );
    return (
      <PickerRow
        key={repo.id}
        icon="repo"
        label={repo.fullName}
        detail={[repo.private ? "Private" : null, repo.defaultBranch].filter(Boolean).join(" · ")}
        selected={onSelect ? selected?.id === repo.id : false}
        onPress={() => (onSelect ? onSelect(repo) : onToggleSuggestion(refOf(repo)))}
        trailing={star}
      />
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.search}>
        <Icon name="search" size={16} color={colors.textFaint} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search repositories"
          placeholderTextColor={colors.textFaint}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus={autoFocusSearch}
          clearButtonMode="while-editing"
          style={styles.searchInput}
          accessibilityLabel="Search repositories"
        />
      </View>
      {repos === null ? (
        <ActivityIndicator style={{ padding: spacing.xl }} color={colors.textMuted} />
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {!searching ? (
            <>
              <SheetSection
                title={offered.source === "recent" && offered.repos.length ? "Recent" : "Suggested"}
              />
              {offered.repos.map(row)}
              {unreachable.map((ref) => (
                <PickerRow
                  key={repoKey(ref)}
                  icon="repo"
                  label={`${ref.repoOwner}/${ref.repoName}`}
                  detail="No longer available to the GitHub App. Tap to remove."
                  onPress={() => onToggleSuggestion(ref)}
                />
              ))}
              {offered.repos.length || unreachable.length ? null : (
                <Text style={styles.empty}>
                  Star a repository to keep it here, at the top of the list.
                </Text>
              )}
              {rest.length ? <SheetSection title="All repositories" /> : null}
            </>
          ) : null}
          {rest.map(row)}
          {searching && !rest.length ? (
            <Text style={styles.empty}>No repositories match.</Text>
          ) : null}
          {more > 0 ? <Text style={styles.empty}>Search to find {more} more.</Text> : null}
          {!all.length ? (
            <Text style={styles.empty}>
              No repositories yet. Give the GitHub App access to some on the web.
            </Text>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: { flexShrink: 1 },
    search: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      marginHorizontal: spacing.lg,
      marginBottom: spacing.xs,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      backgroundColor: colors.surfaceRaised,
    },
    searchInput: { ...type.callout, flex: 1, color: colors.text, paddingVertical: 10 },
    star: { padding: spacing.xs },
    empty: {
      ...type.footnote,
      color: colors.textMuted,
      paddingHorizontal: spacing.xl,
      paddingVertical: spacing.sm,
    },
  })
);
