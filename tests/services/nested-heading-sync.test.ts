/**
 * @jest-environment jsdom
 *
 * Exercise the real parser, vault writes and Anki request payloads together.
 */
import "obsidian-test-mocks/jest-setup";
import { App, TFile } from "obsidian-test-mocks/obsidian";
import type { App as ObsidianApp, TFile as ObsidianTFile } from "obsidian";
import { CardsService } from "src/services/cards";
import type { AnkiCardPayload } from "src/entities/card";
import type { ISettings } from "src/conf/settings";
import { createSettings } from "../helpers/settings";
import { setActiveDocument } from "../mocks/obsidian";
import { AnkiConnectMock, AnkiConnectRequest } from "../mocks/anki-connect";

AnkiConnectMock.install();

beforeEach(() => {
  AnkiConnectMock.reset();
  setActiveDocument();
});

const nothingToDo = ["Nothing to do. Everything is up to date"];

function setup(
  files: Record<string, string>,
  overrides: Partial<ISettings> = {}
) {
  const app = App.createConfigured__({ files });
  const service = new CardsService(
    app as unknown as ObsidianApp,
    createSettings({
      contextAwareMode: true,
      includeFilePath: true,
      sourceSupport: true,
      ...overrides,
    })
  );
  return { app, service };
}

function getFile(app: App, path: string): TFile {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) {
    throw new Error(`Missing test note: ${path}`);
  }
  return file;
}

function execute(service: CardsService, file: TFile) {
  return service.execute(file as unknown as ObsidianTFile, true);
}

function html(content: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = content;
  return element;
}

/**
 * Store the actual payloads sent by CardsService, so subsequent generations
 * compare against the previous sync rather than regenerated expected fields.
 */
function installAnkiStore(initial: Array<[number, AnkiCardPayload]> = []) {
  const notes = new Map<number, AnkiCardPayload>(initial);
  let nextId = 1791970143771;

  function respond(request: Pick<AnkiConnectRequest, "action" | "params">): unknown {
    switch (request.action) {
      case "addNotes":
        return (request.params.notes as AnkiCardPayload[]).map((note) => {
          while (notes.has(nextId)) nextId++;
          const id = nextId++;
          notes.set(id, {
            ...note,
            fields: { ...note.fields },
            tags: [...note.tags],
          });
          return id;
        });
      case "storeMediaFile":
        return request.params.filename;
      case "notesInfo":
        return (request.params.notes as number[])
          .filter((id) => notes.has(id))
          .map((noteId) => {
            const note = notes.get(noteId);
            return {
              noteId,
              fields: Object.fromEntries(
                Object.entries(note.fields).map(([field, value]) => [
                  field,
                  { value },
                ])
              ),
              tags: [...note.tags],
              cards: [noteId + 100],
            };
          });
      case "cardsInfo":
        return (request.params.cards as number[]).map((id) => ({
          deckName: notes.get(id - 100)?.deckName ?? "Default",
        }));
      case "multi":
        return (request.params.actions as Array<{
          action: string;
          params: Record<string, unknown>;
        }>).map((action): { result: unknown; error: null } => ({ result: respond(action), error: null }));
      case "updateNoteFields": {
        const updated = request.params.note as AnkiCardPayload;
        const previous = notes.get(updated.id);
        notes.set(updated.id, {
          ...previous,
          fields: { ...updated.fields },
        });
        return null;
      }
      case "deleteNotes":
        for (const id of request.params.notes as number[]) notes.delete(id);
        return null;
      default:
        return null;
    }
  }

  AnkiConnectMock.setResponder((request) => ({
    result: respond(request),
    error: null,
  }));
  return notes;
}

function updateRequests() {
  return AnkiConnectMock.requests
    .filter((request) => request.action === "multi")
    .flatMap((request) => request.params.actions as Array<{
      action: string;
      params: { note?: AnkiCardPayload };
    }>)
    .filter((request) => request.action === "updateNoteFields");
}

describe("CardsService - cards from existing nested notes", () => {
  test.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ])("creates, reuses and updates recipe cards with %s line endings", async (_name, newline) => {
    const path = "notes/recipe.md";
    const title = "مراحل درست کردن شیر برنج";
    const ingredients = "مواد لازم";
    const preparation = "مراحل تهیه";
    const original = [
      `# ${title}`,
      "",
      `## ${ingredients} #card`,
      "",
      "- برنج: ۱ پیمانه",
      "",
      "- شیر: ۱ لیتر",
      "",
      `## #card ${preparation}`,
      "",
      "1. برنج را ۲ ساعت خیس کنید.",
      "",
      "2. برنج را بپزید.",
      "",
      "3. شیر را اضافه کنید.",
      "",
      "### نکته",
      "",
      "روی حرارت ملایم هم بزنید.",
      "",
      "## یادداشت شخصی",
      "",
      "این بخش در کارت نیست.",
      "",
    ].join(newline);
    const { app, service } = setup({ [path]: original });
    const file = getFile(app, path);
    const notes = installAnkiStore();

    expect(await execute(service, file)).toContain("Inserted successfully 2/2 cards.");
    expect(notes.size).toBe(2);

    const [[ingredientsId, ingredientsNote], [preparationId, preparationNote]] =
      [...notes.entries()];
    for (const note of [ingredientsNote, preparationNote]) {
      const front = html(note.fields.Front).textContent;
      expect(front).toContain("notes / recipe");
      expect(front).toContain(title);
      expect(front).not.toContain("#card");
      expect(front.indexOf("notes / recipe")).toBeLessThan(front.indexOf(title));
      const source = html(note.fields.Source).querySelector("a");
      expect(source).not.toBeNull();
      expect(new URL(source.href).searchParams.get("file")).toBe(path);
    }
    expect(html(ingredientsNote.fields.Front).textContent).toContain(ingredients);
    expect(html(preparationNote.fields.Front).textContent).toContain(preparation);
    expect(html(ingredientsNote.fields.Back).querySelectorAll("li")).toHaveLength(2);
    expect(html(ingredientsNote.fields.Back).textContent).toContain("شیر: ۱ لیتر");
    expect(html(ingredientsNote.fields.Back).textContent).not.toContain(preparation);
    expect(html(preparationNote.fields.Back).querySelectorAll("li")).toHaveLength(3);
    expect(html(preparationNote.fields.Back).querySelector("h3")?.textContent).toBe("نکته");
    expect(html(preparationNote.fields.Back).textContent).toContain("روی حرارت ملایم هم بزنید.");
    expect(html(preparationNote.fields.Back).textContent).not.toContain("این بخش در کارت نیست.");

    const written = await app.vault.read(file);
    expect(written.match(/^\^\d{13}\r?$/gm)).toHaveLength(2);
    expect(written).toContain(`^${ingredientsId}`);
    expect(written).toContain(`^${preparationId}`);
    // Existing prose, list spacing, heading markers and newline style survive.
    expect(
      written
        .replace(/^---\r?\ncards-deck: Default\r?\n---\r?\n\r?\n/, "")
        .replace(/^\^\d{13}\r?\n/gm, "")
    ).toBe(original);

    expect(await execute(service, file)).toEqual(nothingToDo);
    expect(await app.vault.read(file)).toBe(written);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "addNotes")).toHaveLength(1);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "deleteNotes")).toHaveLength(0);
    expect(updateRequests()).toHaveLength(0);

    const edited = written.replace("۲ ساعت", "۳ ساعت");
    await app.vault.modify(file, edited);
    expect(await execute(service, file)).toContain("Updated successfully 1/1 cards.");
    expect(notes.size).toBe(2);
    expect(updateRequests()).toHaveLength(1);
    expect(updateRequests()[0].params.note.id).toBe(preparationId);
    expect(html(notes.get(preparationId).fields.Back).textContent).toContain("۳ ساعت");
    expect(await app.vault.read(file)).toBe(edited);
    expect(await execute(service, file)).toEqual(nothingToDo);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "addNotes")).toHaveLength(1);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "deleteNotes")).toHaveLength(0);
  });

  test("changing the context separator updates the original Anki note without changing its ID or source path", async () => {
    const path = "notes/ssh client.md";
    const content = "# SSH Arguments\n\n## Local Port Forward #card\n### `-L [bind:]lport:host:rport`\nForward local port to remote host.\n";
    const settings = createSettings({ contextAwareMode: true, includeFilePath: true, sourceSupport: true });
    const app = App.createConfigured__({ files: { [path]: content } });
    const service = new CardsService(app as unknown as ObsidianApp, settings);
    const notes = installAnkiStore();
    const file = getFile(app, path);
    expect(await execute(service, file)).toContain("Inserted successfully 1/1 cards.");
    const [[id, original]] = [...notes.entries()];
    const written = await app.vault.read(file);
    expect(html(original.fields.Front).textContent).toContain("SSH Arguments > Local Port Forward");

    settings.contextSeparator = " → ";
    expect(await execute(service, file)).toContain("Updated successfully 1/1 cards.");
    expect(notes.size).toBe(1);
    const updated = notes.get(id);
    expect(html(updated.fields.Front).textContent).toContain("SSH Arguments → Local Port Forward");
    expect(html(updated.fields.Front).textContent).toContain("notes / ssh client");
    expect(updated.fields.Back).toBe(original.fields.Back);
    expect(updated.fields.Source).toBe(original.fields.Source);
    expect(await app.vault.read(file)).toBe(written);
    expect(updateRequests()[0].params.note.id).toBe(id);
    expect(await execute(service, file)).toEqual(nothingToDo);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "addNotes")).toHaveLength(1);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "deleteNotes")).toHaveLength(0);
  });

  test("uploads embedded images with unique Anki-safe names and preserves filename case", async () => {
    const path = "notes/AI Systems.md";
    const content = "Which chart is correct? :: ![[Assets/Chart.PNG|500]] and ![[Other/Chart.PNG]]\n";
    const { app, service } = setup({ [path]: content });
    const firstBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]).buffer;
    const secondBytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 4, 5, 6]).buffer;
    await app.vault.createBinary("Assets/Chart.PNG", firstBytes);
    await app.vault.createBinary("Other/Chart.PNG", secondBytes);
    const notes = installAnkiStore();
    const file = getFile(app, path);

    expect(await execute(service, file)).toContain("Inserted successfully 1/1 cards.");
    expect(notes.size).toBe(1);
    const note = [...notes.values()][0];
    const sources = [...note.fields.Back.matchAll(/<img src="([^"]+)"/g)].map((match) => match[1]);
    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatch(/^bf-[0-9a-f]{16}-chart\.png$/);
    expect(sources[1]).toMatch(/^bf-[0-9a-f]{16}-chart\.png$/);
    expect(sources[0]).not.toBe(sources[1]);
    const uploads = AnkiConnectMock.requests.filter((request) => request.action === "storeMediaFile");
    expect(uploads).toHaveLength(2);
    expect(uploads.map((request) => request.params.filename)).toEqual(sources);
    expect(uploads.map((request) => request.params.data)).toEqual([
      Buffer.from(firstBytes).toString("base64"),
      Buffer.from(secondBytes).toString("base64"),
    ]);
    expect(await execute(service, file)).toEqual(nothingToDo);
    expect(AnkiConnectMock.requests.filter((request) => request.action === "addNotes")).toHaveLength(1);
  });

  test("reports a missing embedded image and does not create a broken card", async () => {
    const path = "notes/missing-image.md";
    const content = "What is this? :: ![[Assets/Missing.PNG]]\n";
    const { app, service } = setup({ [path]: content });
    const file = getFile(app, path);
    const notes = installAnkiStore();

    const result = await execute(service, file);
    expect(result.join(" ")).toContain('Could not find media file "Assets/Missing.PNG"');
    expect(result.join(" ")).toContain("Check the file path and capitalization.");
    expect(notes.size).toBe(0);
    expect(AnkiConnectMock.requests.some((request) => request.action === "addNotes")).toBe(false);
    expect(AnkiConnectMock.requests.some((request) => request.action === "storeMediaFile")).toBe(false);
    expect(await app.vault.read(file)).toBe(content);
  });

  test("distinguishes identical filenames in different folders and preserves literal path text", async () => {
    const paths = ["notes & recipes/شیر_برنج.md", "archive/شیر_برنج.md"];
    const content = "# آشپزی\n\n## مواد لازم #card\n- برنج\n";
    const { app, service } = setup(Object.fromEntries(paths.map((path) => [path, content])));
    const notes = installAnkiStore();

    for (const path of paths) {
      expect(await execute(service, getFile(app, path))).toContain("Inserted successfully 1/1 cards.");
    }

    expect(notes.size).toBe(2);
    const generated = [...notes.values()];
    expect(html(generated[0].fields.Front).textContent).toContain("notes & recipes / شیر_برنج");
    expect(html(generated[1].fields.Front).textContent).toContain("archive / شیر_برنج");
    for (let i = 0; i < paths.length; i++) {
      const source = html(generated[i].fields.Source).querySelector("a");
      expect(new URL(source.href).searchParams.get("file")).toBe(paths[i]);
      expect(html(generated[i].fields.Front).querySelector("em")).toBeNull();
    }
  });

  test("expands a previously truncated heading answer while retaining an early Anki ID", async () => {
    const path = "notes/recipe.md";
    const existingId = 1792015386098;
    const original = [
      "---",
      "cards-deck: Default",
      "---",
      "# Recipe",
      "",
      "## Preparation #card",
      "1. Soak the rice.",
      `^${existingId}`,
      "",
      "2. Cook the rice.",
      "",
      "3. Add milk.",
      "",
      "## Personal notes",
      "Not part of this answer.",
      "",
    ].join("\n");
    const { app, service } = setup({ [path]: original }, { sourceSupport: false });
    const file = getFile(app, path);
    const notes = installAnkiStore([[existingId, {
      deckName: "Default",
      modelName: "Obsidian-basic",
      fields: { Front: "Preparation", Back: "<ol><li>Soak the rice.</li></ol>" },
      tags: [],
    }]]);

    expect(await execute(service, file)).toContain("Updated successfully 1/1 cards.");
    expect(notes.size).toBe(1);
    expect(updateRequests()).toHaveLength(1);
    expect(updateRequests()[0].params.note.id).toBe(existingId);
    const answer = html(notes.get(existingId).fields.Back);
    expect(answer.querySelectorAll("li")).toHaveLength(3);
    expect(answer.textContent).toContain("Cook the rice.");
    expect(answer.textContent).toContain("Add milk.");
    expect(answer.textContent).not.toContain(String(existingId));
    expect(answer.textContent).not.toContain("Personal notes");
    expect(await app.vault.read(file)).toBe(original);
    expect(await execute(service, file)).toEqual(nothingToDo);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "addNotes")).toHaveLength(0);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "deleteNotes")).toHaveLength(0);
  });

  test("updates a nested heading card using its legacy label without rewriting the note", async () => {
    const path = "notes/recipe.md";
    const legacyId = 1792015386098;
    const original = [
      "---",
      "cards-deck: Default",
      "flashcards:",
      `  q-recipe: { nid: ${legacyId}, hash: old, sync: old }`,
      "---",
      "# Recipe",
      "",
      "## Ingredients #card",
      "",
      "- Rice",
      "",
      "- Milk",
      "^q-recipe",
      "",
      "## Personal notes",
      "Not part of this answer.",
      "",
    ].join("\n");
    const { app, service } = setup({ [path]: original }, { sourceSupport: false });
    const file = getFile(app, path);
    const notes = installAnkiStore([[legacyId, {
      deckName: "Default",
      modelName: "Obsidian-basic",
      fields: { Front: "Old question", Back: "Old answer" },
      tags: [],
    }]]);

    expect(await execute(service, file)).toContain("Updated successfully 1/1 cards.");
    expect(notes.size).toBe(1);
    expect(updateRequests()).toHaveLength(1);
    expect(updateRequests()[0].params.note.id).toBe(legacyId);
    expect(html(notes.get(legacyId).fields.Back).querySelectorAll("li")).toHaveLength(2);
    expect(html(notes.get(legacyId).fields.Back).textContent).not.toContain("^q-recipe");
    expect(html(notes.get(legacyId).fields.Back).textContent).not.toContain("Personal notes");
    expect(await app.vault.read(file)).toBe(original);

    expect(await execute(service, file)).toEqual(nothingToDo);
    expect(await app.vault.read(file)).toBe(original);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "addNotes")).toHaveLength(0);
    expect(AnkiConnectMock.requests.filter((r) => r.action === "deleteNotes")).toHaveLength(0);
    expect(AnkiConnectMock.requests.find((r) => r.action === "notesInfo")?.params).toEqual({
      notes: [legacyId],
    });
  });
});
