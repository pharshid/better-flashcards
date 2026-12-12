import { Parser } from "src/services/parser";
import { Regex } from "src/conf/regex";
import { ISettings } from "src/conf/settings";
import { createSettings } from "../helpers/settings";
import { setActiveDocument } from "../mocks/obsidian";
import { Flashcard } from "src/entities/flashcard";
import { Inlinecard } from "src/entities/inlinecard";
import { Spacedcard } from "src/entities/spacedcard";
import { Clozecard } from "src/entities/clozecard";
import {
  basicModelName,
  basicReversedModelName,
  spacedModelName,
} from "src/conf/constants";

function createParser(overrides: Partial<ISettings> = {}): Parser {
  const settings = createSettings(overrides);
  return new Parser(new Regex(settings), settings);
}

function generate(
  file: string,
  overrides: Partial<ISettings> = {},
  globalTags: string[] = []
) {
  return createParser(overrides).generateFlashcards(
    file,
    "Test deck",
    "Vault",
    "Note",
    globalTags
  );
}

beforeEach(() => {
  setActiveDocument();
});

function htmlToPlainText(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}

describe("Parser - inline cards (Q :: A)", () => {
  test("parses basic inline card with fields, deck and offsets", () => {
    const question = "What is 2+2?";
    const answer = "4";
    const cardLine = `${question} :: ${answer}`;
    const file = `${cardLine}\n`;
    const cards = generate(file);

    expect(cards).toHaveLength(1);
    const card = cards[0];
    expect(card).toBeInstanceOf(Inlinecard);
    expect(card.fields["Front"]).toContain(question);
    expect(card.fields["Back"]).toContain(answer);
    expect(card.reversed).toBe(false);
    expect(card.deckName).toBe("Test deck");
    expect(card.initialOffset).toBe(0);
    expect(card.endOffset).toBe(cardLine.length);
    expect(card.inserted).toBe(false);
    expect(card.id).toBe(-1);
  });

  test("parses reversed inline card (:::)", () => {
    const cards = generate("Capital of France ::: Paris\n");

    expect(cards).toHaveLength(1);
    expect(cards[0].reversed).toBe(true);
    expect(cards[0].modelName).toBe(basicReversedModelName);
  });

  test("skips lines starting with cards-deck", () => {
    const cards = generate("cards-deck: Foo :: Bar\n");
    expect(cards).toHaveLength(0);
  });

  test("skips lines starting with tags", () => {
    const cards = generate("tags: #a :: b\n");
    expect(cards).toHaveLength(0);
  });

  test("collects card tags and converts hierarchy separator", () => {
    const cards = generate("Q :: A #science/physics #important\n");

    expect(cards[0].tags).toEqual(["science::physics", "important"]);
  });

  test("merges global tags before card tags", () => {
    const globalTag = "global1";
    const cardTag = "card-tag";
    const cards = generate(
      `Q :: A #${cardTag}\n`,
      {},
      [globalTag]
    );

    expect(cards[0].tags).toEqual([globalTag, cardTag]);
  });

  test("reads inline block ID when inlineID enabled", () => {
    const blockId = 1234567890123;
    const cards = generate(
      `Q :: A ^${blockId}\n`,
      { inlineID: true }
    );

    expect(cards[0].id).toBe(blockId);
    expect(cards[0].inserted).toBe(true);
  });

  test("adds Source field when sourceSupport enabled", () => {
    const vault = "Vault";
    const note = "Note";
    const settings = createSettings({ sourceSupport: true });
    const parser = new Parser(new Regex(settings), settings);
    const cards = parser.generateFlashcards(
      "Q :: A\n",
      "Deck",
      vault,
      note
    );

    expect(cards[0].fields["Source"]).toBe(
      `<a href="obsidian://open?vault=${vault}&file=${note}.md">${note}</a>`
    );
  });

  test("parses card defined in a heading line", () => {
    const question = "Heading question";
    const cards = generate(`# ${question} :: answer\n`);

    expect(cards).toHaveLength(1);
    expect(cards[0].fields["Front"]).toContain("<p>" + question + "</p>");
  });

  test("parses card defined as a list item", () => {
    const question = "List question";
    const cards = generate(`- ${question} :: list answer\n`);

    expect(cards).toHaveLength(1);
    expect(cards[0].fields["Front"]).toContain("<p>" + question + "</p>");
  });

  test("converts markdown to HTML in fields", () => {
    const boldText = "bold";
    const cards = generate(`This is **${boldText}** :: answer\n`);

    expect(cards[0].fields["Front"]).toContain(
      `<p>This is <strong>${boldText}</strong></p>`
    );
  });

  test("detects code in card content", () => {
    const cards = generate("Use `printf` here :: output\n");

    expect(cards).toHaveLength(1);
    expect(cards[0].containsCode).toBe(true);
  });

  test("preserves image filename case and converts wiki embeds to stable Anki media names", () => {
    const sourcePath = "notes/AI Systems.md";
    const cards = createParser().generateFlashcards(
      "What is shown? :: ![[Assets/Chart.PNG|500]]\n",
      "Test deck",
      "Vault",
      sourcePath
    );
    expect(cards).toHaveLength(1);
    expect(cards[0].mediaNames).toEqual(["Assets/Chart.PNG"]);
    const src = cards[0].fields.Back.match(/<img src="([^"]+)"/)?.[1];
    expect(src).toMatch(/^bf-[0-9a-f]{16}-chart\.png$/);
    expect(cards[0].fields.Back).toContain(`<img src="${src}">`);
    expect(cards[0].fields.Back).not.toContain("Assets/Chart.PNG");
  });

  test("supports markdown images with alt text, angle-bracket paths and webp", () => {
    const cards = createParser().generateFlashcards(
      'Question :: ![Chart](<Assets/AI Chart.WEBP?raw=1> "A chart")\n',
      "Test deck",
      "Vault",
      "notes/AI Systems.md"
    );
    expect(cards).toHaveLength(1);
    expect(cards[0].mediaNames).toEqual(["Assets/AI Chart.WEBP"]);
    expect(cards[0].fields.Back).toContain('alt="Chart"');
    expect(cards[0].fields.Back).toMatch(/src="bf-[0-9a-f]{16}-ai chart\.webp"/);
  });

  test("keeps remote markdown image URLs and does not upload them as local media", () => {
    const cards = generate(
      'Question :: ![remote](https://example.com/Chart.PNG)\n'
    );
    expect(cards).toHaveLength(1);
    expect(cards[0].mediaNames).toEqual([]);
    expect(cards[0].fields.Back).toContain('src="https://example.com/Chart.PNG"');
  });

  test("collects wiki image and audio links as medias", () => {
    const image = "photo.png";
    const audio = "voice.mp3";
    const cards = generate(
      `Look ![[${image}]] :: Listen ![[${audio}]]\n`
    );

    expect(cards).toHaveLength(1);
    expect(cards[0].mediaNames).toContain(image);
    expect(cards[0].mediaNames).toContain(audio);
  });
});

describe("Parser - spaced repetition cards", () => {
  test("parses single-line spaced card", () => {
    const prompt = "What is Anki?";
    const cards = generate(`${prompt} #card-spaced\n`);

    expect(cards).toHaveLength(1);
    expect(cards[0]).toBeInstanceOf(Spacedcard);
    expect(cards[0].fields["Prompt"]).toContain("<p>" + prompt + "</p>");
    expect(cards[0].modelName).toBe(spacedModelName);
  });

  test("collects additional tags on spaced card", () => {
    const cards = generate("Addition #card-spaced #math\n");

    expect(cards[0].tags).toEqual(["math"]);
  });

  test("does not create cards from plain lines", () => {
    const cards = generate("Just an ordinary sentence.\n");
    expect(cards).toHaveLength(0);
  });
});

describe("Parser - cloze cards", () => {
  test("converts ==highlight== to cloze deletion", () => {
    const word = "Sun";
    const line = `The ==${word}== is hot`;
    const cards = generate(`${line}\n`);

    expect(cards).toHaveLength(1);
    expect(cards[0]).toBeInstanceOf(Clozecard);
    expect(cards[0].fields["Text"]).toContain(`<p>The {{c1::${word}}} is hot</p>`);
    expect(cards[0].initialContent).toBe(line);
  });

  test("converts {curly} syntax to cloze deletion", () => {
    const word = "dog";
    const cards = generate(`A {${word}} barks\n`);

    expect(cards[0].fields["Text"]).toContain(`<p>A {{c1::${word}}} barks</p>`);
  });

  test("respects explicit cloze numbering ({2:...})", () => {
    const secondWord = "dog";
    const firstWord = "cat";
    const cards = generate(
      `A {2:${secondWord}} and a {1:${firstWord}}\n`
    );

    expect(cards[0].fields["Text"]).toContain(`{{c2::${secondWord}}}`);
    expect(cards[0].fields["Text"]).toContain(`{{c1::${firstWord}}}`);
  });

  test("does not create cloze card without cloze markers", () => {
    const cards = generate("Nothing special here\n");
    expect(cards).toHaveLength(0);
  });

  test("shields math from cloze parsing", () => {
    const math = "E=mc^2";
    const word = "energy";
    const cards = generate(`$${math}$ says ==${word}==\n`);

    expect(cards).toHaveLength(1);
    expect(cards[0].fields["Text"]).toContain(`{{c1::${word}}}`);
    expect(cards[0].fields["Text"]).toContain(math);
  });
});

describe("Parser - multiline cards with tag", () => {
  test("parses multiline card under flashcards tag", () => {
    const question = "Two plus two";
    const answer = "Four";
    const cards = generate(`${question}\n#card\n${answer}\n`);

    expect(cards).toHaveLength(1);
    expect(cards[0]).toBeInstanceOf(Flashcard);
    expect(cards[0].fields["Front"]).toContain(question);
    expect(cards[0].fields["Back"]).toContain(answer);
    expect(cards[0].reversed).toBe(false);
    expect(cards[0].modelName).toBe(basicModelName);
  });

  test("parses reversed multiline card", () => {
    const cards = generate("Capital city\n#card-reverse\nWarsaw\n");

    expect(cards).toHaveLength(1);
    expect(cards[0].reversed).toBe(true);
    expect(cards[0].modelName).toBe(basicReversedModelName);
  });

  test.each([
    "AI Systems-1797066856394.webp",
    "Assets/Chart.WEBP",
    "Assets/Chart.png|500",
    "Assets/Chart.avif",
    "Assets/Chart.tif",
    "Assets/Chart.webp#fragment|300x200",
    "Assets/Recording.MP3|recording",
  ])("does not append the rendered media embed %s to a tagged answer", (embed) => {
    const file = embed.split(/[|#]/, 1)[0];
    const isAudio = file.toLowerCase().endsWith(".mp3");
    const filename = file.split("/").pop();
    setActiveDocument([
      {
        src: embed,
        outerHTML: `<span class="internal-embed image-embed is-loaded" src="${embed}"><img src="app://local/${filename}" alt="${filename}"></span>`,
      },
      {
        src: "embedded-note",
        outerHTML: '<div class="internal-embed">NOTE_TRANSCLUSION_CONTENT</div>',
      },
    ]);
    const cards = generate(
      "# Context\n## Question #card\nBefore\n![[" + embed + "]]\nAfter\n![[embedded-note]]\n"
    );

    expect(cards).toHaveLength(1);
    expect(cards[0].mediaNames).toEqual([file]);
    const back = cards[0].fields.Back;
    expect(back).toContain("Before");
    expect(back).toContain("After");
    expect(back).toContain("NOTE_TRANSCLUSION_CONTENT");
    expect(back.match(/<img\b/g) ?? []).toHaveLength(isAudio ? 0 : 1);
    expect(back.match(/\[sound:/g) ?? []).toHaveLength(isAudio ? 1 : 0);
    expect(back).not.toContain('alt="' + filename + '"');
    expect(back).not.toContain("app://local/");
  });

  test("inlines embedded note content into the answer", () => {
    const embedMarker = "EMBEDCONTENTMARKER";
    const embedSrc = "embedded-note";

    setActiveDocument([
      {
        src: embedSrc,
        outerHTML: `<div class="internal-embed">${embedMarker}</div>`,
      },
    ]);

    const settings = createSettings();
    const parser = new Parser(new Regex(settings), settings);
    jest
      .spyOn(
        (parser as unknown as { htmlConverter: { makeMarkdown: (html: string) => string } })
          .htmlConverter,
        "makeMarkdown"
      )
      .mockReturnValue(embedMarker);

    const cards = parser.generateFlashcards(
      `Front side\n#card\nSee ![[${embedSrc}]]\n`,
      "Test deck",
      "Vault",
      "Note"
    );

    expect(cards).toHaveLength(1);
    expect(cards[0].fields["Back"]).toContain(`<p>See !<a href="obsidian://open?vault=Vault&file=embedded-note.md">${embedSrc}</a>${embedMarker}</p>`);
  });
});

describe("Parser - context aware mode", () => {
  const topic = "Topic";
  const subtopic = "Subtopic";
  const question = "What";
  const file = `# ${topic}\n\n## ${subtopic}\n\n${question} :: Answer\n`;

  test("prepends heading context to the prompt", () => {
    const cards = generate(file, { contextAwareMode: true });
    const front = htmlToPlainText(cards[0].fields["Front"]);

    expect(front).toContain("&gt;");
    expect(front).toContain(topic);
    expect(front).toContain(subtopic);
    expect(front).toContain(question);
    expect(front.match(/&gt;/g)).toHaveLength(2);
  });

  test.each([
    ["tagged heading", "### Question #card\nAnswer\n", "Front"],
    ["inline", "Question :: Answer\n", "Front"],
    ["spaced", "Question #card-spaced\n", "Prompt"],
    ["cloze", "Question ==Answer==\n", "Text"],
  ])("uses the configured separator for %s cards", (_kind, cardSource, field) => {
    const cards = generate("# Topic\n\n## Subtopic\n\n" + cardSource, {
      contextAwareMode: true,
      includeFilePath: false,
      contextSeparator: " → ",
    });
    expect(cards).toHaveLength(1);
    expect(cards[0].fields[field]).toContain("Topic → Subtopic → Question");
  });

  test.each([
    [" / ", "Topic / Subtopic / What"],
    [" | ", "Topic | Subtopic | What"],
    ["<br>", "Topic<br>Subtopic<br>What"],
    ["", "TopicSubtopicWhat"],
  ])("renders custom separator %s without changing the answer", (separator, expected) => {
    const cards = generate(file, { contextAwareMode: true, contextSeparator: separator });
    expect(cards).toHaveLength(1);
    expect(cards[0].fields.Front).toContain(expected);
    expect(cards[0].fields.Back).toBe("<p>Answer</p>\n");
  });

  test("omits context when contextAwareMode disabled", () => {
    const cards = generate(file);
    const front = htmlToPlainText(cards[0].fields["Front"]);

    expect(front).not.toContain("&gt;");
    expect(front).not.toContain(topic);
    expect(front).not.toContain(subtopic);
  });

  test("collects all heading levels from deeply nested notes", () => {
    const deepTopics = [
      "First",
      "Second",
      "Third",
      "Fourth",
      "Fifth",
    ];
    const deepFile =
      deepTopics
        .map((name, i) => `${"#".repeat(i + 1)} ${name}`)
        .join("\n\n") + `\n\n${question} :: Answer\n`;

    const cards = generate(deepFile, { contextAwareMode: true });
    const front = htmlToPlainText(cards[0].fields["Front"]);

    expect(cards).toHaveLength(1);
    expect(front.match(/&gt;/g)).toHaveLength(deepTopics.length);
    for (const name of deepTopics) {
      expect(front).toContain(name);
    }
    expect(front).toContain(question);
  });
});

describe("Parser - filtering and ordering", () => {
  test.each([
    ["code block", "```\nHidden :: Card\n```\n"],
    ["math block", "$$\nx :: y\n$$\n"],
    ["math inline", "$x :: y$\n"],
  ])("discards cards fully inside %s", (_name, file) => {
    expect(generate(file)).toHaveLength(0);
  });

  test("sorts generated cards by end offset", () => {
    const cards = generate("First :: one\n\nSecond :: two\n");

    expect(cards).toHaveLength(2);
    expect(cards[0].endOffset).toBeLessThan(cards[1].endOffset);
  });

  test("appends default Anki tag to all cards", () => {
    const defaultTag = "imported";
    const cards = generate("Q :: A\n", { defaultAnkiTag: defaultTag });

    expect(cards[0].tags).toContain(defaultTag);
  });
});

describe("Parser - public helper methods", () => {
  test("containsCode detects <code> blocks", () => {
    const parser = createParser();

    expect(parser.containsCode(["<code>x = 1</code>"])).toBe(true);
    expect(parser.containsCode(["plain text"])).toBe(false);
  });

  test("getCardsToDelete returns orphan block IDs", () => {
    const parser = createParser();
    const blockId = 1234567890123;

    expect(parser.getCardsToDelete(`text\n\n^${blockId}\n`)).toEqual([
      blockId,
    ]);
  });

  test("reads a Flashcards 2.2.0 label as the Anki note id", () => {
    const ankiNoteId = 1791970143771;
    const file = [
      "---",
      "cards-deck: Old plugin cards",
      "flashcards:",
      `  q-hv4y: { nid: ${ankiNoteId}, hash: 97ajaefb, sync: ayqjbxpa }`,
      "^1791970182702",
      "---",
      "front :: back ^1791970182703",
      "^q-hv4y",
      "",
    ].join("\n");
    const cards = generate(file);

    expect(cards).toHaveLength(1);
    expect(cards[0].id).toBe(ankiNoteId);
    expect(cards[0].inserted).toBe(true);
    expect(cards[0].legacyBlockId).toBe("q-hv4y");
    expect(htmlToPlainText(cards[0].fields["Back"])).toContain("back");
    expect(cards[0].fields["Back"]).not.toContain("1791970182703");
  });

  test("legacy note id is deleted only when its label is gone", () => {
    const parser = createParser();
    const ankiNoteId = 1791970143771;
    const file = [
      "---",
      "flashcards:",
      `  q-hv4y: { nid: ${ankiNoteId}, hash: 97ajaefb, sync: ayqjbxpa }`,
      "---",
      "front :: back",
      "",
    ].join("\n");

    expect(parser.legacyNidsMissingLabel(file, parser.parseLegacyFlashcards(file))).toEqual([
      ankiNoteId,
    ]);
  });

  test("getAnkiIDsBlocks finds all block IDs", () => {
    const parser = createParser();
    const firstId = "1111111111111";
    const secondId = "2222222222222";
    const blocks = parser.getAnkiIDsBlocks(
      `a ^${firstId} b ^${secondId}\n`
    );

    expect(blocks).toHaveLength(2);
    expect(blocks.map((b) => b[1])).toEqual([firstId, secondId]);
  });
});


test("uses a non-code note type when code highlighting is disabled", () => {
  const settings = createSettings({codeHighlightSupport: false});
  const parser = new Parser(new Regex(settings), settings);
  const cards = parser.generateFlashcards("# Topic #card\nUse `code` here\n", "Default", "Vault", "Topic");
  expect(cards).toHaveLength(1);
  expect(cards[0].modelName).toBe("Obsidian-basic");
  expect(cards[0].fields.Back).toContain("<code>code</code>");
});
