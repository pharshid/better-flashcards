/** @jest-environment jsdom */
import "obsidian-test-mocks/jest-setup";
import { App, TFile } from "obsidian-test-mocks/obsidian";
import type { App as ObsidianApp, TFile as ObsidianTFile } from "obsidian";
import { CardsService } from "src/services/cards";
import { Anki } from "src/services/anki";
import { Flashcard } from "src/entities/flashcard";
import { basicModelName, basicReversedModelName, clozeModelName, spacedModelName, sourceDeckExtension, codeDeckExtension } from "src/conf/constants";
import { getAnkiMediaFilename } from "src/utils";
import { minimalCss, modernCss, obsidianCss } from "src/conf/themes";
import { createSettings } from "../helpers/settings";
import { setActiveDocument } from "../mocks/obsidian";
import { request } from "node:http";

// Real AnkiConnect transport. Only the Obsidian vault/DOM are mocked.
function post(body: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = request("http://127.0.0.1:8765", {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
    }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (part: string) => { text += part; });
      res.on("end", () => resolve(text));
      res.on("error", reject);
    });
    req.setTimeout(30000, () => req.destroy(new Error("AnkiConnect timed out")));
    req.on("error", reject);
    req.end(body);
  });
}
class LiveXHR {
  responseText = "";
  private listeners: Record<string, Array<() => void>> = {};
  addEventListener(event: string, handler: () => void) {
    (this.listeners[event] ??= []).push(handler);
  }
  open(method: string, url: string) {
    if (method !== "POST" || url !== "http://127.0.0.1:8765") throw new Error("Unexpected endpoint");
  }
  send(body: string) {
    void post(body).then((text) => {
      this.responseText = text;
      for (const handler of this.listeners.load ?? []) handler();
    }, () => {
      for (const handler of this.listeners.error ?? []) handler();
    });
  }
}
async function invoke<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const response = JSON.parse(await post(JSON.stringify({ action, version: 6, params }))) as {result: T; error: string | null};
  if (response.error) throw new Error(`${action}: ${response.error}`);
  return response.result;
}

const live = process.env.BETTER_FLASHCARDS_LIVE_ANKI === "1" ? describe : describe.skip;
live("Real AnkiConnect integration (disposable Flashcards QA profile only)", () => {
  const runId = Date.now();
  const deck = `Flashcards QA::${runId}`;
  const originalXHR = globalThis.XMLHttpRequest;
  const anki = new Anki();
  beforeAll(async () => {
    // Never use these integration tests against a normal study profile.
    expect(await invoke<string>("getActiveProfile")).toBe("Flashcards QA");
    Object.assign(globalThis, {XMLHttpRequest: LiveXHR});
    setActiveDocument();
  });
  afterAll(() => { Object.assign(globalThis, {XMLHttpRequest: originalXHR}); });

  test("creates three heading cards, regenerates without duplicates, then updates the same note IDs", async () => {
    const path = "notes/recipe.md";
    const contents = `# Rice pudding ${runId}\n\n## Ingredients #card\n- Rice\n- Milk\n\n## #card Preparation\n1. Soak rice.\n\n2. Cook with milk.\n\n# Biology ${runId}\n\n## Cells #card\nCells are the basic units of life.\n\n### Structure\n- Membrane\n- Cytoplasm\n`;
    const app = App.createConfigured__({files: {[path]: contents}});
    const service = new CardsService(app as unknown as ObsidianApp, createSettings({deck, contextAwareMode: true, includeFilePath: true, codeHighlightSupport: false}));
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const run = () => service.execute(file as unknown as ObsidianTFile);
    const result = await run();
    console.log("LIVE CREATE", result);
    expect(result).toContain("Inserted successfully 3/3 cards.");
    const written = await app.vault.read(file);
    const ids = [...written.matchAll(/\^(\d{13})/g)].map((match) => Number(match[1]));
    expect(ids).toHaveLength(3);
    const notes = await anki.getCards(ids);
    expect(notes).toHaveLength(3);
    expect(notes[0].fields.Front.value).toContain("notes / recipe");
    expect(notes[0].fields.Back.value).toContain("<ul>");
    expect(notes[1].fields.Back.value).toContain("Cook with milk");
    expect(notes[2].fields.Back.value).toContain("Cytoplasm");
    expect(await run()).toEqual(["Nothing to do. Everything is up to date"]);
    await app.vault.modify(file, written.replace("Cook with milk.", "Cook gently with milk."));
    const updated = await run();
    console.log("LIVE UPDATE", updated);
    expect(updated).toContain("Updated successfully 1/1 cards.");
    const updatedNotes = await anki.getCards(ids);
    expect(updatedNotes[1].fields.Back.value).toContain("Cook gently with milk");
    expect(updatedNotes.map((n) => n.noteId)).toEqual(ids);
    expect(updatedNotes.map((n) => n.cards)).toEqual(notes.map((n) => n.cards));
    expect(await invoke<number[]>("findNotes", {query: `deck:"${deck}"`})).toHaveLength(3);
    console.log("LIVE VERIFIED IDs", ids, "card IDs", notes.map((n) => n.cards));
    // Simulate an existing Anki collection with the original unsynced Markdown.
    // Never force duplicates or infer ownership of an existing card.
    const duplicateApp = App.createConfigured__({files: {[path]: contents}});
    const duplicateService = new CardsService(duplicateApp as unknown as ObsidianApp, createSettings({deck, contextAwareMode: true, includeFilePath: true, codeHighlightSupport: false}));
    const duplicateFile = duplicateApp.vault.getAbstractFileByPath(path) as TFile;
    const duplicateResult = await duplicateService.execute(duplicateFile as unknown as ObsidianTFile);
    console.log("LIVE ALL DUPLICATES", duplicateResult);
    expect(duplicateResult).toContain("Inserted successfully 0/3 cards.");
    expect(duplicateResult.filter((message) => /cannot create note because it is a duplicate/i.test(message))).toHaveLength(3);
    expect(await duplicateApp.vault.read(duplicateFile)).toBe(contents);
    expect(await invoke<number[]>("findNotes", {query: `deck:"${deck}"`})).toHaveLength(3);
  }, 90000);

  test("changes the context separator on an existing card through normal sync", async () => {
    const path = "notes/ssh client.md";
    const content = "# SSH Arguments " + runId + "\n\n## Local Port Forward #card\n### `-L [bind:]lport:host:rport`\nForward local port to remote host.\n";
    const settings = createSettings({ deck, contextAwareMode: true, includeFilePath: true, codeHighlightSupport: false });
    const app = App.createConfigured__({ files: { [path]: content } });
    const service = new CardsService(app as unknown as ObsidianApp, settings);
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const run = () => service.execute(file as unknown as ObsidianTFile);
    expect(await run()).toContain("Inserted successfully 1/1 cards.");
    const written = await app.vault.read(file);
    const id = Number(written.match(/\^(\d{13})/)?.[1]);
    expect(id).toBeGreaterThan(0);
    const before = (await anki.getCards([id]))[0];
    expect(before.fields.Front.value).toContain("&gt; Local Port Forward");
    settings.contextSeparator = " → ";
    expect(await run()).toContain("Updated successfully 1/1 cards.");
    const after = (await anki.getCards([id]))[0];
    expect(after.noteId).toBe(id);
    expect(after.cards).toEqual(before.cards);
    expect(after.fields.Front.value).toContain(" → Local Port Forward");
    expect(after.fields.Front.value).toContain("notes / ssh client");
    expect(after.fields.Back.value).toBe(before.fields.Back.value);
    expect(await app.vault.read(file)).toBe(written);
    expect(await run()).toEqual(["Nothing to do. Everything is up to date"]);
    console.log("LIVE CONTEXT SEPARATOR", { noteId: id, cards: after.cards, front: after.fields.Front.value });
  }, 90000);

  test("repairs renamed fields on an existing note type without losing note values or card IDs", async () => {
    const front = `Field repair ${runId}`;
    const [noteId] = await anki.addCards([
      new Flashcard(-1, deck, front, { Front: front, Back: "Existing answer must survive field repair." }, false, 0, 0, [], false, [], false),
    ]);
    expect(noteId).toBeGreaterThan(0);
    const before = (await anki.getCards([noteId]))[0];
    const originalCardIds = before.cards;

    await invoke("modelFieldRename", { modelName: basicModelName, oldFieldName: "Front", newFieldName: "Question" });
    await invoke("modelFieldRename", { modelName: basicModelName, oldFieldName: "Back", newFieldName: "Answer" });
    expect(await invoke<string[]>("modelFieldNames", { modelName: basicModelName })).toEqual(["Question", "Answer"]);
    const renamedTemplates = await invoke<Record<string, { Front: string; Back: string }>>("modelTemplates", { modelName: basicModelName });
    expect(Object.values(renamedTemplates)[0].Front).toContain("{{Question}}");
    expect(Object.values(renamedTemplates)[0].Back).toContain("{{Answer}}");
    const renamed = (await anki.getCards([noteId]))[0];
    expect(renamed.fields.Question.value).toBe(front);
    expect(renamed.fields.Answer.value).toBe("Existing answer must survive field repair.");

    const repairPath = "notes/model-field-repair.md";
    const repairApp = App.createConfigured__({ files: { [repairPath]: `# New card ${runId} #card\nA newly synced answer.\n` } });
    const repairService = new CardsService(
      repairApp as unknown as ObsidianApp,
      createSettings({ deck, codeHighlightSupport: false })
    );
    const repairFile = repairApp.vault.getAbstractFileByPath(repairPath) as TFile;
    const repairResult = await repairService.execute(repairFile as unknown as ObsidianTFile);
    expect(repairResult).toContain("Inserted successfully 1/1 cards.");
    expect(await invoke<string[]>("modelFieldNames", { modelName: basicModelName })).toEqual(["Front", "Back"]);
    const repairedTemplates = await invoke<Record<string, { Front: string; Back: string }>>("modelTemplates", { modelName: basicModelName });
    expect(Object.values(repairedTemplates)[0].Front).toContain("{{Front}}");
    expect(Object.values(repairedTemplates)[0].Back).toContain("{{Back}}");
    const repaired = (await anki.getCards([noteId]))[0];
    expect(repaired.noteId).toBe(noteId);
    expect(repaired.cards).toEqual(originalCardIds);
    expect(repaired.fields.Front.value).toBe(front);
    expect(repaired.fields.Back.value).toBe("Existing answer must survive field repair.");
    const newId = Number((await repairApp.vault.read(repairFile)).match(/\^(\d{13})/)?.[1]);
    expect(newId).toBeGreaterThan(0);
    expect((await anki.getCards([newId]))[0].fields.Back.value).toContain("A newly synced answer.");
    console.log("LIVE MODEL REPAIR", { noteId, cardIds: repaired.cards, fields: Object.keys(repaired.fields), newId });
  }, 90000);

  test("reports actual duplicate and unknown-model errors without losing a successful batch ID", async () => {
    const create = (front: string) => new Flashcard(-1, deck, front, {Front: front, Back: "Answer"}, false, 0, 0, [], false, [], false);
    const front = `Live duplicate ${runId}`;
    const original = create(front);
    const [existingId] = await anki.addCards([original]);
    expect(existingId).toBeGreaterThan(0);
    const invalid = create("Missing model test");
    invalid.modelName = "Flashcards QA intentionally nonexistent note type";
    const errors = new Map<number, string>();
    const ids = await anki.addCards([create(front), create(front + " unique"), invalid], (index, error) => { errors.set(index, error); });
    console.log("LIVE PARTIAL", ids, [...errors.entries()]);
    expect(ids[0]).toBeNull();
    expect(ids[1]).toBeGreaterThan(0);
    expect(ids[2]).toBeNull();
    expect(errors.get(0)).toMatch(/duplicat/i);
    expect(errors.get(2)).toMatch(/model|note type/i);
    expect((await anki.getCards([existingId, ids[1]])).map((n) => n.noteId)).toEqual([existingId, ids[1]]);
  }, 90000);

  test("handles inline code with highlighting disabled", async () => {
    const path = "notes/code.md";
    const app = App.createConfigured__({files: {[path]: `# Code ${runId} #card\nUse \`printf\` here.\n`}});
    const service = new CardsService(app as unknown as ObsidianApp, createSettings({deck, codeHighlightSupport: false}));
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const result = await service.execute(file as unknown as ObsidianTFile);
    console.log("LIVE CODE", result);
    expect(result).toContain("Inserted successfully 1/1 cards.");
    const id = Number((await app.vault.read(file)).match(/\^(\d{13})/)?.[1]);
    const note = (await invoke<Array<{modelName: string; fields: Record<string, {value: string}>}>>("notesInfo", {notes: [id]}))[0];
    expect(note.modelName).toBe(basicModelName);
    expect(note.fields.Back.value).toContain("<code>printf</code>");
  }, 90000);
  test("uploads local Obsidian images to Anki using unique basename-only media names", async () => {
    const path = "notes/Media QA.md";
    const content = "What does this diagram show " + runId + "? :: ![[Assets/Chart.PNG|500]] and ![Second chart](<Other/Chart.PNG>)\n";
    const firstBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]).buffer;
    const secondBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 5, 6, 7, 8]).buffer;
    const app = App.createConfigured__({ files: { [path]: content } });
    await app.vault.createBinary("Assets/Chart.PNG", firstBytes);
    await app.vault.createBinary("Other/Chart.PNG", secondBytes);
    const service = new CardsService(
      app as unknown as ObsidianApp,
      createSettings({ deck, codeHighlightSupport: false })
    );
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const result = await service.execute(file as unknown as ObsidianTFile);
    console.log("LIVE MEDIA CREATE", result);
    expect(result).toContain("Inserted successfully 1/1 cards.");
    const written = await app.vault.read(file);
    const id = Number(written.match(/\^(\d{13})/)?.[1]);
    expect(id).toBeGreaterThan(0);
    const note = (await anki.getCards([id]))[0];
    const filenames = [...note.fields.Back.value.matchAll(/<img src="([^"]+)"/g)].map((match) => match[1]);
    expect(filenames).toHaveLength(2);
    expect(filenames[0]).toBe(getAnkiMediaFilename("Assets/Chart.PNG", path));
    expect(filenames[1]).toBe(getAnkiMediaFilename("Other/Chart.PNG", path));
    expect(filenames[0]).not.toBe(filenames[1]);
    expect(filenames.every((name) => !name.includes("/"))).toBe(true);
    expect(await invoke<string>("retrieveMediaFile", { filename: filenames[0] })).toBe(Buffer.from(firstBytes).toString("base64"));
    expect(await invoke<string>("retrieveMediaFile", { filename: filenames[1] })).toBe(Buffer.from(secondBytes).toString("base64"));
    expect(await service.execute(file as unknown as ObsidianTFile)).toEqual(["Nothing to do. Everything is up to date"]);
    expect((await anki.getCards([id]))[0].fields.Back.value).toBe(note.fields.Back.value);
    console.log("LIVE MEDIA VERIFIED", { noteId: id, filenames });
  }, 90000);

  test("renders two WebP embeds once and repairs duplicate image markup in existing cards", async () => {
    const path = "notes/Media transclusion QA.md";
    const first = "Assets/AI Systems-1797066856394.webp";
    const second = "Assets/AI Systems-1797066946726.WEBP";
    const question = "Which diagrams illustrate calibration " + runId + "?";
    const content = "# Context\n## " + question + " #card\nBefore\n![[" + first + "]]\nBetween\n![[" + second + "|500]]\nAfter\n";
    const files = [
      { path: first, data: "UklGRh4AAABXRUJQVlA4TBEAAAAvF8ADAAdQvFLUt/+BiOh/AAA=" },
      { path: second, data: "UklGRh4AAABXRUJQVlA4TBEAAAAvF8ADAAdQreZ2pP+BiOh/AAA=" },
    ];
    const app = App.createConfigured__({ files: { [path]: content } });
    for (const media of files) {
      await app.vault.createBinary(media.path, Uint8Array.from(Buffer.from(media.data, "base64")).buffer);
    }
    const renderedEmbeds = files.map((media, index) => {
      const filename = media.path.split("/").pop();
      return {
        src: media.path + (index === 1 ? "|500" : ""),
        outerHTML: `<span class="internal-embed image-embed is-loaded"><img src="app://local/${filename}" alt="${filename}"></span>`,
      };
    });
    const settings = createSettings({ deck, codeHighlightSupport: false, contextAwareMode: true, sourceSupport: true });
    const service = new CardsService(app as unknown as ObsidianApp, settings);
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const run = () => service.execute(file as unknown as ObsidianTFile);
    const imageSources = (back: string) => {
      const container = document.createElement("div");
      container.innerHTML = back;
      return Array.from(container.querySelectorAll("img")).map((image) => image.getAttribute("src"));
    };
    setActiveDocument(renderedEmbeds);
    try {
      expect(await run()).toContain("Inserted successfully 1/1 cards.");
      const written = await app.vault.read(file);
      const noteId = Number(written.match(/\^(\d{13})/)?.[1]);
      expect(noteId).toBeGreaterThan(0);
      const before = (await anki.getCards([noteId]))[0];
      const clean = before.fields.Back.value;
      const expected = files.map((media) => getAnkiMediaFilename(media.path, path));
      expect(imageSources(clean)).toEqual(expected);
      expect(clean.indexOf("Before")).toBeLessThan(clean.indexOf(expected[0]));
      expect(clean.indexOf(expected[0])).toBeLessThan(clean.indexOf("Between"));
      expect(clean.indexOf("Between")).toBeLessThan(clean.indexOf(expected[1]));
      expect(clean.indexOf(expected[1])).toBeLessThan(clean.indexOf("After"));
      expect(clean).not.toContain("app://local/");
      for (let index = 0; index < files.length; index++) {
        expect(await invoke<string>("retrieveMediaFile", { filename: expected[index] })).toBe(files[index].data);
      }

      // Reproduce a previously synced 1.2.5 card with the DOM-derived extra
      // image references at the end, then repair it by running normal Generate.
      const legacyBack = clean + files.map((media) => {
        const name = media.path.split("/").pop();
        return `<p><img src="app://local/${name}" alt="${name}"></p>`;
      }).join("");
      await invoke("updateNoteFields", { note: { id: noteId, fields: { Back: legacyBack } } });
      expect(imageSources((await anki.getCards([noteId]))[0].fields.Back.value)).toHaveLength(4);
      const cardState = async () => (await invoke<Array<Record<string, unknown>>>("cardsInfo", { cards: before.cards }))
        .map(({ cardId, note, deckName, due, interval, factor, reps, lapses, type, queue }) =>
          ({ cardId, note, deckName, due, interval, factor, reps, lapses, type, queue }));
      const previousState = await cardState();
      expect(await run()).toContain("Updated successfully 1/1 cards.");
      const after = (await anki.getCards([noteId]))[0];
      expect(after.fields.Back.value).toBe(clean);
      expect(imageSources(after.fields.Back.value)).toEqual(expected);
      expect(after.noteId).toBe(noteId);
      expect(after.cards).toEqual(before.cards);
      expect(await cardState()).toEqual(previousState);
      expect(await app.vault.read(file)).toBe(written);
      expect(await run()).toEqual(["Nothing to do. Everything is up to date"]);
      console.log("LIVE EMBED REPAIR", { noteId, images: imageSources(after.fields.Back.value), cardIds: after.cards, scheduleUnchanged: true });
    } finally {
      setActiveDocument();
    }
  }, 90000);

  test("refuses to create a note when an embedded image cannot be resolved", async () => {
    const path = "notes/Missing Media QA.md";
    const content = "What is missing? :: ![[Assets/Does Not Exist.PNG]]\n";
    const app = App.createConfigured__({ files: { [path]: content } });
    const missingDeck = deck + "::missing-media";
    const service = new CardsService(app as unknown as ObsidianApp, createSettings({ deck: missingDeck, codeHighlightSupport: false }));
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const result = await service.execute(file as unknown as ObsidianTFile);
    expect(result.join(" ")).toContain('Could not find media file "Assets/Does Not Exist.PNG"');
    expect(await app.vault.read(file)).toBe(content);
    expect(await invoke<number[]>("findNotes", { query: "deck:" + JSON.stringify(missingDeck) })).toHaveLength(0);
  }, 90000);

  test("syncs Persian lists and a source link with code highlighting enabled", async () => {
    const path = "notes/persian-recipe.md";
    const content = `# مراحل درست کردن شیر برنج ${runId}\n\n## مواد لازم #card\n- برنج: ۱ پیمانه\n- شیر: ۱ لیتر\n\n## #card مراحل تهیه\n1. برنج را خیس کنید.\n\n2. شیر را اضافه کنید.\n\n### نکته\nحرارت را ملایم نگه دارید.\n`;
    const app = App.createConfigured__({files: {[path]: content}});
    const service = new CardsService(app as unknown as ObsidianApp, createSettings({deck, contextAwareMode: true, includeFilePath: true, sourceSupport: true, codeHighlightSupport: true}));
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const result = await service.execute(file as unknown as ObsidianTFile);
    console.log("LIVE PERSIAN", result);
    expect(result).toContain("Inserted successfully 2/2 cards.");
    const ids = [...(await app.vault.read(file)).matchAll(/\^(\d{13})/g)].map((match) => Number(match[1]));
    const notes = await anki.getCards(ids);
    expect(notes).toHaveLength(2);
    expect(notes[0].fields.Front.value).toContain("مواد لازم");
    expect(notes[0].fields.Back.value).toContain("شیر: ۱ لیتر");
    expect(notes[1].fields.Back.value).toContain("حرارت را ملایم نگه دارید.");
    expect(notes[1].fields.Source.value).toContain("obsidian://open?");
    expect(notes[1].fields.Source.value).toContain("notes%2Fpersian-recipe.md");
  }, 90000);

  test("applies preset and custom CSS to existing note types and preserves notes, templates and manually styled models during sync", async () => {
    const modelNames = await invoke<string[]>("modelNames");
    const managedNames = [basicModelName, basicReversedModelName, clozeModelName, spacedModelName]
      .flatMap((base) => ["", sourceDeckExtension].flatMap((source) => ["", codeDeckExtension].map((code) => base + source + code)));
    // A selected theme is used for genuinely new models, never an update of an existing type.
    const manualCss = ".card { background: #e8dfd3; color: #242424; }";
    await invoke("updateModelStyling", { model: { name: basicModelName, css: manualCss } });
    await anki.createModels(false, true, modernCss);
    const readCss = async (name: string) => (await invoke<{ css: string }>("modelStyling", { modelName: name })).css;
    expect(await readCss(basicModelName)).toBe(manualCss);
    for (const name of managedNames.filter((name) => name.endsWith(codeDeckExtension) && !name.includes(sourceDeckExtension) && !modelNames.includes(name))) {
      expect(await readCss(name)).toBe(modernCss);
    }
    const names = await invoke<string[]>("modelNames");
    const managed = names.filter((name) => managedNames.includes(name));
    expect(managed).toHaveLength(16);
    const originalStyles = new Map<string, string>();
    for (const name of names) originalStyles.set(name, await readCss(name));
    const templates = await invoke<unknown>("modelTemplates", { modelName: basicModelName });
    const fieldNames = await invoke<string[]>("modelFieldNames", { modelName: basicModelName });

    const path = "notes/appearance.md";
    const content = "# Appearance " + runId + "\n## Theme preview #card\nA sample answer with `inline code`.\n- Item one\n- Item two\n";
    const settings = createSettings({ deck, cardTheme: "modern", contextAwareMode: true, includeFilePath: true, codeHighlightSupport: false, defaultAnkiTag: "obsidian" });
    const app = App.createConfigured__({ files: { [path]: content } });
    const service = new CardsService(app as unknown as ObsidianApp, settings);
    const file = app.vault.getAbstractFileByPath(path) as TFile;
    const run = () => service.execute(file as unknown as ObsidianTFile);
    expect(await run()).toContain("Inserted successfully 1/1 cards.");
    expect(await readCss(basicModelName)).toBe(manualCss);
    const written = await app.vault.read(file);
    const id = Number(written.match(/\^(\d{13})/)?.[1]);
    expect(id).toBeGreaterThan(0);
    const original = (await anki.getCards([id]))[0];
    const schedule = async () => (await invoke<Array<Record<string, unknown>>>("cardsInfo", { cards: original.cards }))
      .map(({ cardId, note, deckName, due, interval, factor, reps, lapses, type, queue }) =>
        ({ cardId, note, deckName, due, interval, factor, reps, lapses, type, queue }));
    const beforeSchedule = await schedule();
    try {
      for (const css of [minimalCss, modernCss, obsidianCss, manualCss + "\n.tag { color: teal; }"]) {
        const result = await anki.applyTheme(css);
        expect(result.failed).toEqual([]);
        expect(result.updated.length + result.unchanged.length).toBe(managed.length);
        for (const name of managed) expect(await readCss(name)).toBe(css);
      }
      const custom = manualCss + "\n.tag { color: teal; }";
      const repeat = await anki.applyTheme(custom);
      expect(repeat.updated).toEqual([]);
      expect(repeat.unchanged).toHaveLength(16);
      expect(repeat.failed).toEqual([]);
      for (const name of names.filter((name) => !managedNames.includes(name))) {
        expect(await readCss(name)).toBe(originalStyles.get(name));
      }
      expect(await invoke("modelTemplates", { modelName: basicModelName })).toEqual(templates);
      expect(await invoke("modelFieldNames", { modelName: basicModelName })).toEqual(fieldNames);
      expect(await run()).toEqual(["Nothing to do. Everything is up to date"]);
      expect(await readCss(basicModelName)).toBe(custom);
      expect((await anki.getCards([id]))[0]).toEqual(original);
      expect(await schedule()).toEqual(beforeSchedule);
      expect(await app.vault.read(file)).toBe(written);
      console.log("LIVE THEME VERIFIED", { models: managed.length, themes: 4, noteId: id, cards: original.cards, scheduleUnchanged: true });
    } finally {
      // Restore QA profile CSS so the opt-in suite can be rerun independently.
      for (const name of managed) {
        await invoke("updateModelStyling", { model: { name, css: originalStyles.get(name) } });
      }
    }
  }, 90000);

});
