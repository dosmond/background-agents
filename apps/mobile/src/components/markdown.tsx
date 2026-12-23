import * as WebBrowser from "expo-web-browser";
import { memo, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { inlineText, parseMarkdown, type Block, type Inline } from "@/lib/markdown";
import { fitColumns, measureColumns, TABLE_CELL_PADDING } from "@/lib/table-layout";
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

type TableBlock = Extract<Block, { kind: "table" }>;

/**
 * A table sized to the space it has: columns share the width, long cells wrap, and it scrolls
 * sideways only when the longest words still do not fit.
 */
function TableView({ block }: { block: TableBlock }) {
  const styles = useStyles();
  const [available, setAvailable] = useState<number | null>(null);
  const sizes = useMemo(
    () =>
      measureColumns(
        block.header.map((header, column) => [
          inlineText(header),
          ...block.rows.map((row) => inlineText(row[column])),
        ])
      ),
    [block]
  );
  const widths = fitColumns(sizes, available);
  const rows = [block.header, ...block.rows];
  return (
    <View style={styles.table} onLayout={(event) => setAvailable(event.nativeEvent.layout.width)}>
      <ScrollView horizontal>
        <View>
          {rows.map((row, rowIndex) => (
            <View
              key={rowIndex}
              style={[
                styles.tableRow,
                rowIndex === 0 ? styles.tableHeaderRow : styles.tableRowBorder,
              ]}
            >
              {widths.map((width, column) => (
                <View key={column} style={[styles.tableCell, { width }]}>
                  <Text
                    style={[
                      styles.tableText,
                      rowIndex === 0 && styles.tableHeaderText,
                      { textAlign: block.align[column] },
                    ]}
                    selectable
                  >
                    <Inlines inlines={row[column] ?? []} />
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

function BlockView({ block, muted }: { block: Block; muted: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const body = muted ? styles.mutedBody : styles.body;
  switch (block.kind) {
    case "paragraph":
      return (
        <Text style={body} selectable>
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
              <Text style={[body, styles.marker]}>
                {block.ordered ? `${block.start + index}.` : "•"}
              </Text>
              <Text style={[body, { flex: 1 }]} selectable>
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
          <Text style={[body, { color: colors.textMuted }]} selectable>
            <Inlines inlines={block.inlines} />
          </Text>
        </View>
      );
    case "table":
      return <TableView block={block} />;
    case "rule":
      return <View style={styles.rule} />;
  }
}

/** An agent's reply, rendered from Markdown. `muted` sets its thinking back from what it says. */
export const Markdown = memo(function Markdown({
  text,
  muted = false,
}: {
  text: string;
  muted?: boolean;
}) {
  const styles = useStyles();
  const blocks = useMemo(() => parseMarkdown(text.trim()), [text]);
  return (
    <View style={styles.container}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} muted={muted} />
      ))}
    </View>
  );
});

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    container: { gap: 10 },
    body: { ...type.body, color: colors.text },
    mutedBody: { ...type.subhead, color: colors.textMuted },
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
    table: {
      borderRadius: radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong,
      overflow: "hidden",
    },
    tableRow: { flexDirection: "row", alignItems: "stretch" },
    tableHeaderRow: { backgroundColor: colors.surfaceRaised },
    tableRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    tableCell: { paddingHorizontal: TABLE_CELL_PADDING, paddingVertical: 8 },
    tableText: { ...type.subhead, color: colors.text },
    tableHeaderText: { fontWeight: "600" },
  })
);
