import { Parser } from "src/services/parser";
import { Regex } from "src/conf/regex";
import type { ISettings } from "src/conf/settings";
import { createSettings } from "../helpers/settings";
import { setActiveDocument } from "../mocks/obsidian";

function parse(
  file: string,
  overrides: Partial<ISettings> = {},
  note = "notes/recipe.md"
) {
  const settings = createSettings({
    contextAwareMode: true,
    includeFilePath: true,
    ...overrides,
  });
  const parser = new Parser(new Regex(settings), settings);
  return parser.generateFlashcards(file, "Recipes", "My vault", note);
}

function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();
}

beforeEach(() => {
  setActiveDocument();
});

describe("Parser - cards in existing heading sections", () => {
  test("turns the Persian recipe into two complete cards with file and heading context", () => {
    const file = [
      "# مراحل درست کردن شیر برنج",
      "",
      "## مواد لازم #card",
      "",
      "- برنج: ۱ پیمانه",
      "- شیر: ۱ لیتر",
      "- شکر: ۳/۴ پیمانه",
      "",
      "## #card مراحل تهیه",
      "",
      "1. خیساندن برنج",
      "",
      "2. پختن برنج",
      "",
      "3. اضافه کردن شیر",
      "",
      "4. سرد کردن و تزئین",
      "",
    ].join("\n");
    const cards = parse(file);

    expect(cards).toHaveLength(2);
    expect(text(cards[0].fields.Front)).toContain("notes / recipe");
    expect(text(cards[0].fields.Front)).toContain("مراحل درست کردن شیر برنج");
    expect(text(cards[0].fields.Front)).toContain("مواد لازم");
    expect(cards[0].fields.Front).not.toContain("#card");
    expect(cards[0].fields.Back).toContain("<ul>");
    expect(cards[0].fields.Back.match(/<li>/g)).toHaveLength(3);
    expect(cards[0].fields.Back).not.toContain("خیساندن");
    expect(cards[1].fields.Back).toContain("<ol>");
    expect(cards[1].fields.Back.match(/<li>/g)).toHaveLength(4);
    expect(text(cards[1].fields.Back)).toContain("سرد کردن و تزئین");
  });

  test("keeps paragraphs, nested lists, and untagged subheadings until a sibling heading", () => {
    const cards = parse([
      "# Recipe",
      "## Method #card",
      "First paragraph.",
      "",
      "Second paragraph.",
      "",
      "### Tips",
      "- Keep stirring",
      "  - Use low heat",
      "",
      "Final paragraph.",
      "",
      "## Storage",
      "Do not include this section.",
      "",
    ].join("\n"));

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Back)).toContain("Second paragraph.");
    expect(cards[0].fields.Back).toContain("<h3>Tips</h3>");
    expect(cards[0].fields.Back.match(/<ul>/g)).toHaveLength(2);
    expect(text(cards[0].fields.Back)).toContain("Final paragraph.");
    expect(cards[0].fields.Back).not.toContain("Storage");
    expect(cards[0].fields.Back).not.toContain("Do not include");
  });

  test("ends a section at a higher-level heading even without a blank line", () => {
    const cards = parse("# First\n### Question #card\nAnswer\n# Second\nUnrelated\n");

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Back)).toBe("Answer");
    expect(cards[0].fields.Back).not.toContain("Second");
  });

  test("a tagged child begins its own card without becoming part of its parent's answer", () => {
    const cards = parse([
      "# Topic",
      "## Parent #card",
      "Parent answer.",
      "",
      "#### Child #card",
      "Child answer.",
      "",
    ].join("\n"));

    expect(cards).toHaveLength(2);
    expect(text(cards[0].fields.Back)).toBe("Parent answer.");
    expect(text(cards[1].fields.Front)).toContain("Topic > Parent > Child");
    expect(cards[1].fields.Front).not.toContain("#card");
    expect(text(cards[1].fields.Back)).toBe("Child answer.");
  });

  test("skipped heading levels retain current ancestors and discard previous branches", () => {
    const cards = parse([
      "# Old root",
      "## Old child",
      "### Old detail",
      "# Current root",
      "#### Current question #card",
      "Current answer.",
      "",
    ].join("\n"));
    const front = text(cards[0].fields.Front);

    expect(cards).toHaveLength(1);
    expect(front).toContain("Current root > Current question");
    expect(front).not.toContain("Old");
  });

  test("a new sibling removes deeper stale headings from subsequent question context", () => {
    const cards = parse([
      "# Topic",
      "## Old section",
      "### Old detail",
      "## New section",
      "#### Question #card",
      "Answer.",
      "",
    ].join("\n"));
    const front = text(cards[0].fields.Front);

    expect(front).toContain("Topic > New section > Question");
    expect(front).not.toContain("Old");
  });

  test.each(["## Question #card", "## #card Question"])(
    "recognizes a card marker at either end of a heading: %s",
    (heading) => {
      const cards = parse("# Topic\n" + heading + "\nAnswer\n");

      expect(cards).toHaveLength(1);
      expect(text(cards[0].fields.Front)).toContain("Topic > Question");
      expect(cards[0].fields.Front).not.toContain("#card");
      expect(text(cards[0].fields.Back)).toBe("Answer");
    }
  );

  test.each(["## Question #study/reverse #science/food", "## #study-reverse Question #science/food"])(
    "supports custom tags, reverse cards, and local tags: %s",
    (heading) => {
      const cards = parse(heading + "\nAnswer\n", { flashcardsTag: "study" });

      expect(cards).toHaveLength(1);
      expect(cards[0].reversed).toBe(true);
      expect(cards[0].tags).toEqual(["science::food"]);
      expect(text(cards[0].fields.Front)).toContain("Question");
      expect(cards[0].fields.Front).not.toContain("#study");
      expect(cards[0].fields.Front).not.toContain("#science");
    }
  );

  test("supports a leading card marker on a plain question and retains paragraph boundaries", () => {
    const cards = parse("# Topic\n#card Question\nAnswer\n\nUnrelated paragraph\n");

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Front)).toContain("Topic > Question");
    expect(text(cards[0].fields.Back)).toBe("Answer");
  });

  test.each(["- #card Question", "- Question #card", "1. #card Question"])(
    "recognizes a list question while retaining heading context and paragraph boundaries: %s",
    (question) => {
      const cards = parse("# Topic\n## Section\n" + question + "\nAnswer\n\nUnrelated paragraph\n");

      expect(cards).toHaveLength(1);
      expect(text(cards[0].fields.Front)).toContain("Topic > Section > Question");
      expect(cards[0].fields.Front).not.toContain("#card");
      expect(text(cards[0].fields.Back)).toBe("Answer");
    }
  );

  test("a standalone card marker after a heading still selects the complete heading section", () => {
    const cards = parse("# Topic\n## Question\n#card\nFirst paragraph.\n\nLast paragraph.\n");

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Front)).toContain("Topic > Question");
    expect(text(cards[0].fields.Back)).toContain("First paragraph.");
    expect(text(cards[0].fields.Back)).toContain("Last paragraph.");
  });

  test("preserves existing multiline questions with a standalone card marker", () => {
    const cards = parse("First question line\nSecond question line\n#card\nAnswer\n\nUnrelated\n");

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Front)).toContain("First question line");
    expect(text(cards[0].fields.Front)).toContain("Second question line");
    expect(text(cards[0].fields.Back)).toBe("Answer");
  });

  test.each(["```", "~~~"])(
    "ignores card markers and headings inside %s fences when constructing cards and context",
    (fence) => {
      const cards = parse([
        "# Real topic",
        fence + "markdown",
        "# False topic",
        "## False question #card",
        "False answer",
        fence,
        "### Real question #card",
        "Real answer",
        "",
      ].join("\n"));

      expect(cards).toHaveLength(1);
      expect(text(cards[0].fields.Front)).toContain("Real topic > Real question");
      expect(cards[0].fields.Front).not.toContain("False");
      expect(text(cards[0].fields.Back)).toBe("Real answer");
    }
  );

  test("keeps fenced examples within the answer without treating their headings as card boundaries", () => {
    const cards = parse([
      "# Topic",
      "## Example #card",
      "Before example.",
      "",
      "```markdown",
      "# Fake #card",
      "This is code.",
      "```",
      "",
      "After example.",
      "",
      "## Next section",
      "Unrelated.",
      "",
    ].join("\n"));

    expect(cards).toHaveLength(1);
    expect(cards[0].fields.Back).toContain("<pre><code");
    expect(text(cards[0].fields.Back)).toContain("# Fake #card");
    expect(text(cards[0].fields.Back)).toContain("After example.");
    expect(cards[0].fields.Back).not.toContain("Unrelated");
  });

  test("frontmatter examples create neither cards nor heading context", () => {
    const cards = parse([
      "---",
      "title: Recipe",
      "# False heading",
      "example: Fake :: Card",
      "question: Fake #card",
      "answer: Fake",
      "---",
      "# Real topic",
      "## Question #card",
      "Answer",
      "",
    ].join("\n"));

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Front)).toContain("Real topic > Question");
    expect(cards[0].fields.Front).not.toContain("False");
    expect(cards[0].fields.Front).not.toContain("Fake");
  });

  test("uses the full vault-relative path in context and in Source without duplicating .md", () => {
    const cards = parse("## Question #card\nAnswer\n", { sourceSupport: true }, "notes/recipe.md");

    expect(text(cards[0].fields.Front)).toContain("notes / recipe");
    expect(cards[0].fields.Front).not.toContain("recipe.md");
    expect(cards[0].fields.Source).toContain("vault=My%20vault&file=notes%2Frecipe.md");
    expect(cards[0].fields.Source).not.toContain(".md.md");
  });

  test("renders special filename characters literally without interpreting Markdown or HTML", () => {
    const cards = parse(
      "## Question #card\nAnswer\n",
      {},
      "my_notes/a*b <recipe>&.md"
    );

    expect(text(cards[0].fields.Front)).toContain("my_notes / a*b <recipe>&");
    expect(cards[0].fields.Front).toContain("&lt;recipe&gt;");
    expect(cards[0].fields.Front).not.toContain("<recipe>");
    expect(cards[0].fields.Front).not.toContain("<em>");
  });

  test("the path toggle can hide the path while keeping ancestor headings", () => {
    const cards = parse("# Topic\n## Question #card\nAnswer\n", { includeFilePath: false });

    expect(text(cards[0].fields.Front)).toContain("Topic > Question");
    expect(cards[0].fields.Front).not.toContain("notes");
    expect(cards[0].fields.Front).not.toContain("recipe");
  });

  test("disabling context hides both the file path and parent headings", () => {
    const cards = parse("# Topic\n## Question #card\nAnswer\n", { contextAwareMode: false });

    expect(text(cards[0].fields.Front)).toBe("Question");
  });

  test("expands an existing heading card beyond its old inline ID without creating a new identity", () => {
    const noteId = 1796972446185;
    const cards = parse([
      "# Recipe",
      "## Steps #card",
      `1. First step ^${noteId}`,
      "",
      "2. Second step",
      "",
      "3. Last step",
      "",
      "## Unrelated",
      "Do not include.",
      "",
    ].join("\n"));

    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(noteId);
    expect(cards[0].inserted).toBe(true);
    expect(cards[0].fields.Back).not.toContain(String(noteId));
    expect(cards[0].fields.Back.match(/<li>/g)).toHaveLength(3);
    expect(text(cards[0].fields.Back)).toContain("Last step");
    expect(cards[0].fields.Back).not.toContain("Do not include");
  });

  test("retains a legacy block label's mapped Anki ID while expanding its heading answer", () => {
    const noteId = 1791970143771;
    const cards = parse([
      "---",
      "flashcards:",
      `  q-recipe: { nid: ${noteId}, hash: old, sync: old }`,
      "---",
      "# Recipe",
      "## Steps #card",
      "First paragraph.",
      "^q-recipe",
      "",
      "Last paragraph.",
      "",
    ].join("\n"));

    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(noteId);
    expect(cards[0].legacyBlockId).toBe("q-recipe");
    expect(cards[0].inserted).toBe(true);
    expect(text(cards[0].fields.Back)).toContain("First paragraph.");
    expect(text(cards[0].fields.Back)).toContain("Last paragraph.");
    expect(cards[0].fields.Back).not.toContain("^q-recipe");
  });

  test("preserves original CRLF offsets and ends before the next heading's blank separator", () => {
    const file = "# Topic\r\n\r\n## Question #card\r\nFirst paragraph.\r\n\r\nLast paragraph.\r\n\r\n## Next\r\nUnrelated\r\n";
    const cards = parse(file);
    const card = cards[0];

    expect(cards).toHaveLength(1);
    expect(card.initialOffset).toBe(file.indexOf("## Question"));
    expect(file.slice(card.initialOffset, card.endOffset)).toContain("Last paragraph.\r\n");
    expect(file.slice(card.endOffset)).toBe("\r\n## Next\r\nUnrelated\r\n");
    expect(card.fields.Back).not.toContain("Unrelated");
  });

  test("keeps the final answer when the file has no final newline", () => {
    const file = "# Topic\n## Question #card\nFirst paragraph.\n\nFinal paragraph.";
    const cards = parse(file);

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Back)).toContain("Final paragraph.");
    expect(cards[0].endOffset).toBe(file.length);
  });
});

describe("Parser - identity ownership and legacy question boundaries", () => {
  test("preserves a multiline plain question whose final line carries the card marker", () => {
    const cards = parse("What is the answer\nto this question? #card\n42\n");

    expect(cards).toHaveLength(1);
    expect(text(cards[0].fields.Front)).toContain("What is the answer");
    expect(text(cards[0].fields.Front)).toContain("to this question?");
    expect(text(cards[0].fields.Back)).toBe("42");
    expect(cards[0].initialOffset).toBe(0);
  });

  test.each([
    ["inline", "Inner question :: Inner answer"],
    ["cloze", "The ==inner answer== belongs to a cloze"],
  ])("keeps a nested %s card's numeric ID separate from its heading card", (_style, innerLine) => {
    const innerId = 1791970143771;
    const headingId = 1791970143772;
    const cards = parse([
      "# Topic",
      "## Section #card",
      "Section introduction.",
      "",
      innerLine,
      `^${innerId}`,
      "",
      "Section continuation.",
      `^${headingId}`,
      "",
    ].join("\n"));
    const heading = cards.find((card) => card.initialContent === "Section");
    const inner = cards.find((card) => card !== heading);

    expect(cards).toHaveLength(2);
    expect(heading.id).toBe(headingId);
    expect(inner.id).toBe(innerId);
    expect(heading.inserted).toBe(true);
    expect(inner.inserted).toBe(true);
    expect(text(heading.fields.Back)).toContain("Section continuation.");
    expect(heading.fields.Back).not.toContain(String(innerId));
    expect(heading.fields.Back).not.toContain(String(headingId));
  });

  test("keeps a nested legacy label attached to its inline card rather than the enclosing heading", () => {
    const innerId = 1791970143771;
    const headingId = 1791970143772;
    const cards = parse([
      "---",
      "flashcards:",
      `  q-inner: { nid: ${innerId}, hash: old, sync: old }`,
      "---",
      "# Topic",
      "## Section #card",
      "Section introduction.",
      "",
      "Inner question :: Inner answer",
      "^q-inner",
      "",
      "Section continuation.",
      `^${headingId}`,
      "",
    ].join("\n"));
    const heading = cards.find((card) => card.initialContent === "Section");
    const inner = cards.find((card) => card !== heading);

    expect(cards).toHaveLength(2);
    expect(heading.id).toBe(headingId);
    expect(heading.legacyBlockId).toBe("");
    expect(inner.id).toBe(innerId);
    expect(inner.legacyBlockId).toBe("q-inner");
    expect(heading.fields.Back).not.toContain("^q-inner");
    expect(text(heading.fields.Back)).toContain("Section continuation.");
  });

  test("leaves ID and card-marker examples inside code literal while finding the real section ID", () => {
    const literalId = 1791970143771;
    const headingId = 1791970143772;
    const cards = parse([
      "# Topic",
      "## Examples #card",
      "Use `#card` to mark a question.",
      "",
      "```markdown",
      "## Example question #card",
      `^${literalId}`,
      "```",
      "",
      "Actual answer.",
      `^${headingId}`,
      "",
    ].join("\n"));

    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(headingId);
    expect(cards[0].fields.Back).toContain(String(literalId));
    expect(cards[0].fields.Back).not.toContain(String(headingId));
    expect(text(cards[0].fields.Back)).toContain("Actual answer.");
  });

  test("a registered legacy label takes precedence over a stray numeric marker on its heading card", () => {
    const legacyId = 1791970143771;
    const strayId = 1791970143772;
    const cards = parse([
      "---",
      "flashcards:",
      `  q-section: { nid: ${legacyId}, hash: old, sync: old }`,
      "---",
      "## Question #card",
      `Answer ^${strayId}`,
      "^q-section",
      "",
      "Later paragraph.",
      "",
    ].join("\n"));

    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(legacyId);
    expect(cards[0].legacyBlockId).toBe("q-section");
    expect(cards[0].inserted).toBe(true);
    expect(text(cards[0].fields.Back)).toContain("Later paragraph.");
    expect(cards[0].fields.Back).not.toContain(String(strayId));
    expect(cards[0].fields.Back).not.toContain("^q-section");
  });

  test("an ordinary card ends at its own ID before the next unseparated question", () => {
    const firstId = 1791970143771;
    const secondId = 1791970143772;
    const cards = parse([
      "First question #card",
      "First answer",
      `^${firstId}`,
      "Second question #card",
      "Second answer",
      `^${secondId}`,
      "",
    ].join("\n"));

    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.id)).toEqual([firstId, secondId]);
    expect(text(cards[0].fields.Back)).toBe("First answer");
    expect(text(cards[1].fields.Back)).toBe("Second answer");
  });
});
