import * as WebBrowser from "expo-web-browser";
import { memo, useMemo } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { parseMarkdown, type Block, type Inline } from "@/lib/markdown";
import { fonts, radius, spacing, type } from "@/lib/theme";
import { makeStyles, useColors } from "@/lib/theme-context";

function openLink(url: string) {
  if (/^https?:\/\//i.test(url)) void WebBrowser.openBrowserAsync(url);
}

function Inlines({ inlines }: { inlines: Inline[] }) {
  const styles = useStyles();
  return (
    <>
      {inlines.map((inline, index) => {
        switch (inline.kind) {
          case "text":
            return inline.text;
          case "code":
            return (
              <Text key={index} style={styles.inlineCode}>
                {inline.text}
              </Text>
            );
          case "bold":
            return (
              <Text key={index} style={styles.bold}>
                <Inlines inlines={inline.children} />
              </Text>
            );
          case "italic":
            return (
              <Text key={index} style={styles.italic}>
                <Inlines inlines={inline.children} />
              </Text>
            );
          case "link":
            return (
              <Text
                key={index}
                style={styles.link}
                onPress={() => openLink(inline.url)}
                accessibilityRole="link"
              >
                <Inlines inlines={inline.children} />
              </Text>
            );
        }
      })}
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  const colors = useColors();
  const styles = useStyles();
  switch (block.kind) {
    case "paragraph":
      return (
        <Text style={styles.body} selectable>
          <Inlines inlines={block.inlines} />
        </Text>
      );
    case "heading":
      return (
        <Text style={block.level <= 2 ? styles.heading : styles.subheading} selectable>
          <Inlines inlines={block.inlines} />
        </Text>
      );
    case "list":
      return (
        <View style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.listItem}>
              <Text style={[styles.body, styles.marker]}>
                {block.ordered ? `${block.start + index}.` : "•"}
              </Text>
              <Text style={[styles.body, { flex: 1 }]} selectable>
                <Inlines inlines={item} />
              </Text>
            </View>
          ))}
        </View>
      );
    case "code":
      return (
        <View style={styles.codeBlock}>
          {block.language ? <Text style={styles.codeLanguage}>{block.language}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text style={styles.code} selectable>
              {block.text}
            </Text>
          </ScrollView>
        </View>
      );
    case "quote":
      return (
        <View style={styles.quote}>
          <Text style={[styles.body, { color: colors.textMuted }]} selectable>
            <Inlines inlines={block.inlines} />
          </Text>
        </View>
      );
    case "rule":
      return <View style={styles.rule} />;
  }
}

/** An agent's reply, rendered from Markdown. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const styles = useStyles();
  const blocks = useMemo(() => parseMarkdown(text.trim()), [text]);
  return (
    <View style={styles.container}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </View>
  );
});

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: { gap: 10 },
    body: { ...type.body, color: colors.text },
    heading: { ...type.headline, fontSize: 17, color: colors.text, marginTop: spacing.xs },
    subheading: { ...type.headline, color: colors.text, marginTop: spacing.xs },
    bold: { fontWeight: "700" },
    italic: { fontStyle: "italic" },
    link: { color: colors.info, textDecorationLine: "underline" },
    inlineCode: {
      fontFamily: fonts.mono,
      fontSize: 14,
      color: colors.accent,
      backgroundColor: colors.surfaceRaised,
    },
    list: { gap: 4 },
    listItem: { flexDirection: "row", gap: spacing.sm, paddingRight: spacing.sm },
    marker: { color: colors.textMuted, minWidth: 14, fontVariant: ["tabular-nums"] },
    codeBlock: {
      backgroundColor: colors.codeBackground,
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      gap: 4,
    },
    codeLanguage: { ...type.caption, color: colors.textFaint },
    code: { ...type.code, color: colors.text },
    quote: { borderLeftWidth: 2, borderLeftColor: colors.borderStrong, paddingLeft: spacing.md },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  })
);
