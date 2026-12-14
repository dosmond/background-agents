import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RepoList } from "@/components/repo-list";
import { ErrorBanner } from "@/components/ui";
import type { InstallationRepository } from "@/lib/api-types";
import { useApi } from "@/lib/auth";
import { MAX_SUGGESTED_REPOSITORIES } from "@/lib/repo-suggestions";
import { useRepoSuggestions } from "@/lib/use-repo-suggestions";
import { spacing, type } from "@/lib/theme";
import { makeStyles } from "@/lib/theme-context";

/**
 * Choose the repositories a new session offers first. Starred ones show at the top of the
 * repository picker and as quick picks above the composer, on every device signed in as you.
 */
export default function SuggestedReposScreen() {
  const styles = useStyles();
  const { api } = useApi();
  const insets = useSafeAreaInsets();
  const { suggestions, toggle, error } = useRepoSuggestions(api);
  const [repos, setRepos] = useState<InstallationRepository[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listRepos()
      .then((list) => {
        if (!cancelled) setRepos(list.repos.filter((item) => !item.archived));
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setRepos([]);
        setLoadError(cause instanceof Error ? cause.message : "Could not load repositories");
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  return (
    <View style={[styles.screen, { paddingBottom: insets.bottom }]}>
      <Text style={styles.intro}>
        Star the repositories you work in most. New sessions offer them first, in the order you
        starred them, on every device you&apos;re signed in on. Up to {MAX_SUGGESTED_REPOSITORIES}.
      </Text>
      {loadError || error ? <ErrorBanner message={(error ?? loadError) as string} /> : null}
      <RepoList repos={repos} suggestions={suggestions} onToggleSuggestion={toggle} />
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background, paddingTop: spacing.md },
    intro: {
      ...type.footnote,
      color: colors.textMuted,
      paddingHorizontal: spacing.xl,
      paddingBottom: spacing.md,
    },
  })
);
