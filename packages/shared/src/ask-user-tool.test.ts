import { describe, expect, it } from "vitest";
import {
  formatAskUserAnswer,
  isAskUserAnswered,
  parseAskUserQuestions,
  pickAskUserOption,
  typeAskUserAnswer,
} from "./ask-user-tool";

const database = {
  question: "Which database should the cache use?",
  options: [{ label: "Postgres", description: "Already deployed" }, { label: "Redis" }],
};

describe("parseAskUserQuestions", () => {
  it("reads the questions of a valid call", () => {
    expect(parseAskUserQuestions({ questions: [{ ...database, multiSelect: true }] })).toEqual([
      { ...database, multiSelect: true },
    ]);
  });

  it.each([
    undefined,
    {},
    { questions: [] },
    { questions: [{ question: " ", options: database.options }] },
    { questions: [{ question: "Which?", options: [] }] },
    { questions: [{ question: "Which?", options: [{ label: "" }] }] },
  ])("rejects arguments a card can't show: %j", (args) => {
    expect(parseAskUserQuestions(args)).toBeNull();
  });
});

describe("isAskUserAnswered", () => {
  it("counts a pick or typed text, but not whitespace", () => {
    expect(isAskUserAnswered(undefined)).toBe(false);
    expect(isAskUserAnswered({ selected: [], other: "  " })).toBe(false);
    expect(isAskUserAnswered({ selected: ["Redis"], other: "" })).toBe(true);
    expect(isAskUserAnswered({ selected: [], other: "SQLite" })).toBe(true);
  });
});

describe("picking and typing", () => {
  const scope = {
    question: "Which parts?",
    options: [{ label: "API" }, { label: "UI" }],
    multiSelect: true,
  };
  const none = { selected: [], other: "" };

  it("replaces a single choice and toggles several", () => {
    const redis = pickAskUserOption(database, none, "Redis");
    expect(redis).toEqual({ selected: ["Redis"], other: "" });
    expect(pickAskUserOption(database, redis, "Postgres").selected).toEqual(["Postgres"]);
    expect(pickAskUserOption(database, redis, "Redis").selected).toEqual([]);

    const both = pickAskUserOption(scope, pickAskUserOption(scope, none, "API"), "UI");
    expect(both.selected).toEqual(["API", "UI"]);
    expect(pickAskUserOption(scope, both, "API").selected).toEqual(["UI"]);
  });

  it("lets typed text replace a single choice but join several", () => {
    expect(typeAskUserAnswer(database, { selected: ["Redis"], other: "" }, "SQLite")).toEqual({
      selected: [],
      other: "SQLite",
    });
    expect(typeAskUserAnswer(scope, { selected: ["API"], other: "" }, "docs")).toEqual({
      selected: ["API"],
      other: "docs",
    });
  });
});

describe("formatAskUserAnswer", () => {
  it("quotes each question above its answer", () => {
    const scope = {
      question: "Which parts should change?\nPick any.",
      options: [{ label: "API" }, { label: "UI" }],
      multiSelect: true,
    };
    expect(
      formatAskUserAnswer(
        [database, scope],
        [
          { selected: ["Redis"], other: "" },
          { selected: ["API", "UI"], other: " and the docs " },
        ]
      )
    ).toBe(
      [
        "> Which database should the cache use?",
        "Redis",
        "",
        "> Which parts should change?",
        "> Pick any.",
        "API, UI; and the docs",
      ].join("\n")
    );
  });

  it("uses typed text alone when nothing was picked", () => {
    expect(formatAskUserAnswer([database], [{ selected: [], other: "SQLite" }])).toBe(
      "> Which database should the cache use?\nSQLite"
    );
  });
});
