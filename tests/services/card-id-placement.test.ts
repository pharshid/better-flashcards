/**
 * @jest-environment jsdom
 */
import "obsidian-test-mocks/jest-setup";
import { App, TFile } from "obsidian-test-mocks/obsidian";
import type { App as ObsidianApp, TFile as ObsidianTFile } from "obsidian";
import type { Card, AnkiCardPayload, AnkiNoteInfo } from "src/entities/card";
import { CardsService } from "src/services/cards";
import { Parser } from "src/services/parser";
import { Regex } from "src/conf/regex";
import { createSettings } from "../helpers/settings";
import { setActiveDocument } from "../mocks/obsidian";
import { AnkiConnectMock } from "../mocks/anki-connect";

const path = "notes/recipe.md";

AnkiConnectMock.install();

beforeEach(() => {
  AnkiConnectMock.reset();
  setActiveDocument();
});

function parse(content: string, inlineID = false): Card[] {
  const settings = createSettings({ inlineID });
  return new Parser(new Regex(settings), settings).generateFlashcards(
    content, "Default", "Vault", path
  );
}

function setup(content: string, inlineID = false) {
  const app = App.createConfigured__({ files: { [path]: content } });
  const file = app.vault.getAbstractFileByPath(path) as TFile;
  const service = new CardsService(
    app as unknown as ObsidianApp,
    createSettings({ inlineID })
  );
  return {
    run: () => service.execute(file as unknown as ObsidianTFile, true),
    read: () => app.vault.read(file),
    write: (next: string) => app.vault.modify(file, next),
  };
}

function mockAnki(newIds: Array<number | null>, existing: Card[] = []) {
  const notes = new Map<number, AnkiNoteInfo>();
  for (const card of existing) {
    notes.set(card.id, {
      noteId: card.id,
      tags: card.tags,
      fields: Object.fromEntries(
        Object.entries(card.fields).map(([field, value]) => [field, { value }])
      ),
      cards: [],
    });
  }
  AnkiConnectMock.setResponder((request) => {
    if (request.action === "notesInfo") {
      const ids = request.params.notes as number[];
      return { result: ids.map((id) => notes.get(id)).filter(Boolean), error: null };
    }
    if (request.action === "addNotes") {
      const added = request.params.notes as AnkiCardPayload[];
      added.forEach((card, index) => {
        const id = newIds[index];
        if (id !== null) {
          notes.set(id, {
            noteId: id,
            tags: card.tags,
            fields: Object.fromEntries(
              Object.entries(card.fields).map(([field, value]) => [field, { value }])
            ),
            cards: [],
          });
        }
      });
      return { result: newIds, error: null };
    }
    if (request.action === "multi") {
      const actions = request.params.actions as Array<{
        action: string;
        params: { note: AnkiCardPayload };
      }>;
      for (const action of actions) {
        if (action.action === "updateNoteFields") {
          const note = action.params.note;
          const stored = notes.get(note.id);
          if (stored) {
            stored.fields = Object.fromEntries(
              Object.entries(note.fields).map(([field, value]) => [field, { value }])
            );
          }
        }
      }
      return { result: null, error: null };
    }
    if (request.action === "cardsInfo") {
      return { result: [], error: null };
    }
    return { result: null, error: null };
  });
}

function updatedNoteIds(since: number): number[] {
  return AnkiConnectMock.requests.slice(since)
    .filter((request) => request.action === "multi")
    .flatMap((request) => request.params.actions as Array<{
      action: string;
      params: { note: AnkiCardPayload };
    }>)
    .filter((action) => action.action === "updateNoteFields")
    .map((action) => action.params.note.id);
}

describe("CardsService - marker placement", () => {
  test.each([
    { name: "inline", line: "Detail :: One", inlineID: false },
    { name: "inline with inline IDs", line: "Detail :: One", inlineID: true },
    { name: "cloze", line: "Value is ==One==", inlineID: false },
  ])("keeps heading and final $name card IDs distinct across creation and updates", async ({ line, inlineID }) => {
    const content = `# Recipe\n\n## Overview #card\nSome introductory text.\n\n${line}\n`;
    const before = parse(content, inlineID);
    expect(before).toHaveLength(2);
    const note = setup(content, inlineID);
    mockAnki([1811111111111, 1822222222222]);

    await expect(note.run()).resolves.toContain("Inserted successfully 2/2 cards.");
    const created = await note.read();
    const after = parse(created, inlineID);
    expect(after).toHaveLength(2);
    expect(after.map((card) => card.fields)).toEqual(before.map((card) => card.fields));
    expect(new Set(after.map((card) => card.id))).toEqual(new Set([1811111111111, 1822222222222]));
    const parent = after.find((card) => card.initialContent === "Overview");
    const child = after.find((card) => card !== parent);
    expect(parent).toBeDefined();
    expect(child).toBeDefined();
    await expect(note.run()).resolves.toEqual(["Nothing to do. Everything is up to date"]);
    expect(await note.read()).toBe(created);

    // With heading context disabled, changing only this heading updates its card.
    await note.write(created.replace("## Overview #card", "## Summary #card"));
    const headingEditStart = AnkiConnectMock.requests.length;
    await expect(note.run()).resolves.toContain("Updated successfully 1/1 cards.");
    expect(updatedNoteIds(headingEditStart)).toEqual([parent.id]);

    // The final answer line belongs to both cards; update each existing note.
    await note.write((await note.read()).replace("One", "Two"));
    const answerEditStart = AnkiConnectMock.requests.length;
    await expect(note.run()).resolves.toContain("Updated successfully 2/2 cards.");
    expect(updatedNoteIds(answerEditStart).sort()).toEqual([parent.id, child.id].sort());
    expect(AnkiConnectMock.requests.filter((request) => request.action === "addNotes")).toHaveLength(1);
    expect(parse(await note.read(), inlineID).map((card) => card.id)).toEqual(after.map((card) => card.id));
    await expect(note.run()).resolves.toEqual(["Nothing to do. Everything is up to date"]);
  });

  test("recreates an ordinary tagged card without moving its ID into the following paragraph", async () => {
    const oldId = 1711111111111;
    const id = 1811111111111;
    const content = `Question #card\nAnswer\n^${oldId}\n\nUnrelated paragraph.\n`;
    const note = setup(content);
    mockAnki([id]);

    await expect(note.run()).resolves.toContain("Inserted successfully 1/1 cards.");
    const written = await note.read();
    expect(written).toContain(`Question #card\nAnswer\n^${id}\n\nUnrelated paragraph.\n`);
    expect(written).not.toContain(`^${oldId}`);
    expect(parse(written).map((card) => card.id)).toEqual([id]);
    await expect(note.run()).resolves.toEqual(["Nothing to do. Everything is up to date"]);
  });

  test("recreates heading cards with old IDs in the middle without losing list items", async () => {
    const oldIds = [1711111111111, 1722222222222];
    const newIds = [1811111111111, 1822222222222, 1833333333333];
    const content = [
      "# Recipe",
      "",
      "## First #card",
      "First answer.",
      "",
      "## Steps #card",
      `1. Soak the rice. ^${oldIds[0]}`,
      "",
      "2. Add the milk.",
      "",
      "## Ingredients #card",
      "- Rice",
      `^${oldIds[1]}`,
      "",
      "- Milk",
      "",
      "## Notes",
      "Keep this section unchanged.",
      "",
    ].join("\n");
    const before = parse(content);
    expect(before.map((card) => card.id)).toEqual([-1, ...oldIds]);
    const note = setup(content);
    mockAnki(newIds);

    await expect(note.run()).resolves.toContain("Inserted successfully 3/3 cards.");
    const written = await note.read();
    expect(written).toContain("1. Soak the rice.\n\n2. Add the milk.");
    expect(written).toContain("- Rice\n\n- Milk");
    expect(written).toContain("## Notes\nKeep this section unchanged.");
    for (const id of oldIds) expect(written).not.toContain(`^${id}`);
    const after = parse(written);
    expect(after.map((card) => card.id)).toEqual(newIds);
    expect(after.map((card) => card.fields)).toEqual(before.map((card) => card.fields));
    await expect(note.run()).resolves.toEqual(["Nothing to do. Everything is up to date"]);
  });

  test("retains a claimed ID after a blank line instead of deleting its Anki note", async () => {
    const id = 1711111111111;
    const content = `# Recipe\n\n## Steps #card\nFirst step.\n\n^${id}\n\nLast step.\n`;
    const cards = parse(content);
    expect(cards.map((card) => card.id)).toEqual([id]);
    const note = setup(content);
    mockAnki([], cards);

    await expect(note.run()).resolves.toEqual(["Nothing to do. Everything is up to date"]);
    expect(AnkiConnectMock.requests.some((request) => request.action === "deleteNotes")).toBe(false);
    expect(await note.read()).toBe(content);
  });

  test("places new markers correctly when orphan IDs are deleted before and after a card", async () => {
    const orphanIds = [1711111111111, 1722222222222];
    const id = 1811111111111;
    const content = `Removed question\n\n^${orphanIds[0]}\n\nFresh :: Answer\n\nRemoved question\n\n^${orphanIds[1]}\n`;
    const note = setup(content);
    mockAnki([id]);

    await note.run();
    const written = await note.read();
    for (const orphanId of orphanIds) expect(written).not.toContain(`^${orphanId}`);
    expect(written).toContain(`Fresh :: Answer\n^${id}\n\nRemoved question`);
    expect(parse(written).map((card) => card.id)).toEqual([id]);
    const deleted = AnkiConnectMock.requests
      .filter((request) => request.action === "deleteNotes")
      .flatMap((request) => request.params.notes as number[]);
    expect(deleted).toEqual(orphanIds);
  });

  test.each([false, true])("recreates multiple inline cards with inlineID=%s", async (inlineID) => {
    const oldIds = [1711111111111, 1722222222222];
    const newIds = [1811111111111, 1822222222222];
    const separator = inlineID ? " " : "\n";
    const content = `First :: One${separator}^${oldIds[0]}\n\nSecond :: Two${separator}^${oldIds[1]}\n`;
    const note = setup(content, inlineID);
    mockAnki(newIds);

    await note.run();
    const written = await note.read();
    expect(written).toContain(`First :: One${separator}^${newIds[0]}\n\nSecond :: Two${separator}^${newIds[1]}\n`);
    expect(parse(written, inlineID).map((card) => card.id)).toEqual(newIds);
    await expect(note.run()).resolves.toEqual(["Nothing to do. Everything is up to date"]);
  });

  test("keeps the original marker if Anki rejects that card's recreation", async () => {
    const oldIds = [1711111111111, 1722222222222];
    const newId = 1811111111111;
    const content = `First :: One\n^${oldIds[0]}\n\nSecond :: Two\n^${oldIds[1]}\n`;
    const note = setup(content);
    mockAnki([newId, null]);

    await expect(note.run()).resolves.toContain("Inserted successfully 1/2 cards.");
    const written = await note.read();
    expect(written).not.toContain(`^${oldIds[0]}`);
    expect(written).toContain(`Second :: Two\n^${oldIds[1]}\n`);
    expect(parse(written).map((card) => card.id)).toEqual([newId, oldIds[1]]);
  });

  test.each(["", "---\r\ntitle: Recipe\r\n---\r\n"])(
    "preserves CRLF when inserting IDs and updating frontmatter (%j)",
    async (frontmatter) => {
      const id = 1811111111111;
      const content = frontmatter + "# Recipe\r\n\r\n## Ingredients #card\r\n- Rice\r\n\r\n- Milk\r\n";
      const note = setup(content);
      mockAnki([id]);

      await note.run();
      const written = await note.read();
      expect(written).not.toMatch(/(?<!\r)\n/);
      expect(written).toContain("cards-deck: Default\r\n");
      expect(written.match(/^---\r?$/gm)).toHaveLength(2);
      expect(written).toContain(`- Milk\r\n^${id}\r\n`);
      expect(parse(written).map((card) => card.id)).toEqual([id]);
      await expect(note.run()).resolves.toEqual(["Nothing to do. Everything is up to date"]);
    }
  );
});
