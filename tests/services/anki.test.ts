import { Anki } from "src/services/anki";
import { Flashcard } from "src/entities/flashcard";
import { getThemeCss, minimalCss, modernCss, obsidianCss } from "src/conf/themes";
import {
  basicModelName,
  basicReversedModelName,
  clozeModelName,
  codeDeckExtension,
  sourceDeckExtension,
  spacedModelName,
} from "src/conf/constants";
import { AnkiConnectMock } from "../mocks/anki-connect";
import type { AnkiConnectRequest } from "../mocks/anki-connect";

AnkiConnectMock.install();

beforeEach(() => {
  AnkiConnectMock.reset();
});

interface SubAction {
  action: string;
  params: Record<string, unknown>;
}

const ankiConnectVersion = 6;

function multiRequests(): AnkiConnectRequest[] {
  return AnkiConnectMock.requests.filter((r) => r.action === "multi");
}

function subActionsOf(request: AnkiConnectRequest): SubAction[] {
  expect(request.version).toBe(ankiConnectVersion);
  return request.params["actions"] as SubAction[];
}

/** Actions of the only multi request - fails when there isn't exactly one. */
function multiSubActions(): SubAction[] {
  const found = multiRequests();
  expect(found).toHaveLength(1);
  return subActionsOf(found[0]);
}

/** Actions of the last multi request - for flows with several requests. */
function lastMultiSubActions(): SubAction[] {
  const found = multiRequests();
  expect(found.length).toBeGreaterThan(0);
  return subActionsOf(found[found.length - 1]);
}

function createCard(): Flashcard {
  return new Flashcard(
    5,
    "Test deck",
    "original content",
    { Front: "Question", Back: "Answer" },
    false,
    0,
    10,
    ["b", "c"],
    false,
    [],
    false,
  );
}

describe("Anki - connection", () => {
  test("ping returns true when AnkiConnect reports version 6", async () => {
    const reportedVersion = ankiConnectVersion;
    AnkiConnectMock.respondWith(reportedVersion);
    await expect(new Anki().ping()).resolves.toBe(true);
    expect(AnkiConnectMock.requests).toHaveLength(1);
    expect(AnkiConnectMock.requests[0].action).toBe("version");
  });

  test("ping returns false when version differs", async () => {
    const unsupportedVersion = 5;
    AnkiConnectMock.respondWith(unsupportedVersion);
    await expect(new Anki().ping()).resolves.toBe(false);
  });

  test("ping rejects when Anki is unreachable", async () => {
    AnkiConnectMock.setConnectionDown(true);
    await expect(new Anki().ping()).rejects.toThrow();
  });

  test("invoke rejects a malformed response", async () => {
    const malformedResponse = { result: 6 };
    AnkiConnectMock.setResponder(() => malformedResponse);
    await expect(new Anki().ping()).rejects.toThrow();
  });

  test("invoke rejects an error response", async () => {
    const ankiErrorResponse: Record<string, unknown> = {
      result: null,
      error: "boom",
    };
    AnkiConnectMock.setResponder(() => ankiErrorResponse);
    await expect(new Anki().ping()).rejects.toThrow("boom");
  });

  test("requestPermission forwards the AnkiConnect response", async () => {
    const grantedPermission = { permission: "granted" };
    AnkiConnectMock.respondWith(grantedPermission);
    await expect(new Anki().requestPermission()).resolves.toEqual(
      grantedPermission,
    );
    expect(AnkiConnectMock.requests[0].action).toBe("requestPermission");
  });
});

describe("Anki - decks and notes lookup", () => {
  test("getDeckNames returns the deck list", async () => {
    const deckList = ["Default", "Languages"];
    AnkiConnectMock.respondWith(deckList);
    await expect(new Anki().getDeckNames()).resolves.toEqual(deckList);
    expect(AnkiConnectMock.requests[0]).toMatchObject({ action: "deckNames" });
  });

  test("findNotes sends the query", async () => {
    const deckQuery = "deck:Default";
    const foundNoteIds = [11, 22];
    AnkiConnectMock.respondWith(foundNoteIds);
    await expect(new Anki().findNotes(deckQuery)).resolves.toEqual(
      foundNoteIds,
    );
    expect(AnkiConnectMock.requests[0]).toMatchObject({
      action: "findNotes",
      params: { query: deckQuery },
    });
  });

  test("getCards asks notesInfo for the given ids", async () => {
    const requestedNoteIds = [1, 2];
    const notesInfo = [{ noteId: 1 }];
    AnkiConnectMock.respondWith(notesInfo);
    await expect(new Anki().getCards(requestedNoteIds)).resolves.toEqual(
      notesInfo,
    );
    expect(AnkiConnectMock.requests[0]).toMatchObject({
      action: "notesInfo",
      params: { notes: requestedNoteIds },
    });
  });

  test("cardsInfo asks cardsInfo for the given ids", async () => {
    const requestedCardIds = [3];
    AnkiConnectMock.respondWith([]);
    await new Anki().cardsInfo(requestedCardIds);
    expect(AnkiConnectMock.requests[0]).toMatchObject({
      action: "cardsInfo",
      params: { cards: requestedCardIds },
    });
  });

  test("deleteCards asks deleteNotes", async () => {
    const deletedNoteIds = [4];
    AnkiConnectMock.respondWith(null);
    await new Anki().deleteCards(deletedNoteIds);
    expect(AnkiConnectMock.requests[0]).toMatchObject({
      action: "deleteNotes",
      params: { notes: deletedNoteIds },
    });
  });

  test("createDeck sends the deck name", async () => {
    const newDeckName = "Languages";
    const newDeckId = 42;
    AnkiConnectMock.respondWith(newDeckId);
    await expect(new Anki().createDeck(newDeckName)).resolves.toEqual(
      newDeckId,
    );
    expect(AnkiConnectMock.requests[0]).toMatchObject({
      action: "createDeck",
      params: { deck: newDeckName },
    });
  });

  test("changeDeck sends card ids and the deck name", async () => {
    const movedCardIds = [5, 6];
    const targetDeck = "Languages";
    AnkiConnectMock.respondWith(null);
    await expect(
      new Anki().changeDeck(movedCardIds, targetDeck),
    ).resolves.toBeNull();
    expect(AnkiConnectMock.requests[0]).toMatchObject({
      action: "changeDeck",
      params: { cards: movedCardIds, deck: targetDeck },
    });
  });
});

describe("Anki - models", () => {
  const modelCreationResults: unknown[] = [null, null, null, null];
  const expectedModelNames = [
    basicModelName,
    basicReversedModelName,
    clozeModelName,
    spacedModelName,
  ];

  function installModelResponder(
    overrides: Record<string, string[]> = {},
    templateOverrides: Record<string, Record<string, { Front: string; Back: string }>> = {}
  ) {
    const fields = new Map<string, string[]>();
    AnkiConnectMock.setResponder((request) => {
      if (request.action === "multi") {
        const actions = request.params.actions as Array<{ action: string; params: { modelName: string; inOrderFields: string[] } }>;
        for (const action of actions) {
          if (action.action === "createModel") {
            fields.set(action.params.modelName, [...(overrides[action.params.modelName] ?? action.params.inOrderFields)]);
          }
        }
        return { result: actions.map((): null => null), error: null };
      }
      if (request.action === "modelNames") return { result: [...fields.keys()], error: null };
      if (request.action === "modelFieldNames") return { result: fields.get(request.params.modelName as string) ?? null, error: null };
      if (request.action === "modelTemplates") {
        const name = request.params.modelName as string;
        if (templateOverrides[name]) return { result: templateOverrides[name], error: null };
        const current = fields.get(name) ?? [];
        const source = current.length > (name.includes("-cloze") ? 2 : name.includes("-spaced") ? 1 : 2)
          ? current.slice(name.includes("-cloze") ? 2 : name.includes("-spaced") ? 1 : 2).map((field) => `{{${field}}}`).join(" ")
          : "";
        const front = name.includes("-cloze") ? `{{cloze:${current[0]}}}` : `{{${current[0]}}}`;
        const back = name.includes("-cloze")
          ? `{{cloze:${current[0]}}} {{${current[1]}}} ${source}`
          : name.includes("-spaced") ? `{{FrontSide}} ${source}` : `{{FrontSide}} {{${current[1]}}} ${source}`;
        return { result: { Card: { Front: front, Back: back } }, error: null };
      }
      if (request.action === "modelFieldRename") {
        const params = request.params as { modelName: string; oldFieldName: string; newFieldName: string };
        fields.set(params.modelName, fields.get(params.modelName).map((field) => field === params.oldFieldName ? params.newFieldName : field));
        return { result: null, error: null };
      }
      if (request.action === "modelFieldAdd") {
        const params = request.params as { modelName: string; fieldName: string };
        fields.get(params.modelName).push(params.fieldName);
        return { result: null, error: null };
      }
      return { result: null, error: null };
    });
    return fields;
  }

  test("createModels builds the four base models", async () => {
    installModelResponder();
    await expect(new Anki().createModels(false, false)).resolves.toEqual(
      modelCreationResults,
    );

    const actions = multiSubActions();
    expect(actions).toHaveLength(4);
    expect(actions.map((a) => a.action)).toEqual([
      "createModel",
      "createModel",
      "createModel",
      "createModel",
    ]);
    const names = actions.map((a) => (a.params["modelName"] as string) ?? "");
    expect(names).toEqual(expectedModelNames);
  });

  test("uses the chosen CSS for newly created note types without updating existing styling", async () => {
    installModelResponder();
    await new Anki().createModels(true, true, modernCss);
    const actions = multiSubActions();
    expect(actions).toHaveLength(8);
    expect(actions.every((action) => action.params.css === modernCss)).toBe(true);
    expect(AnkiConnectMock.requests.some((request) => request.action === "updateModelStyling")).toBe(false);
  });

  test("createModels with source support adds the Source field", async () => {
    installModelResponder();
    await expect(new Anki().createModels(true, false)).resolves.toEqual(
      modelCreationResults,
    );

    const actions = multiSubActions();
    const names = actions.map((a) => (a.params["modelName"] as string) ?? "");
    for (const name of names) {
      expect(name).toContain(sourceDeckExtension);
    }
    const fields = actions[0].params["inOrderFields"] as string[];
    expect(fields).toContain("Source");
  });


  test("repairs renamed fields in place without dropping existing values", async () => {
    const fields = installModelResponder({ [basicModelName]: ["Question", "Answer"] });
    await new Anki().createModels(false, false);
    expect(fields.get(basicModelName)).toEqual(["Front", "Back"]);
    const renames = AnkiConnectMock.requests.filter((request) => request.action === "modelFieldRename");
    expect(renames.map((request) => request.params)).toEqual([
      { modelName: basicModelName, oldFieldName: "Question", newFieldName: "Front" },
      { modelName: basicModelName, oldFieldName: "Answer", newFieldName: "Back" },
    ]);
  });

  test("restores renamed fields and a missing Source field referenced by the template", async () => {
    const modelName = `${basicModelName}${sourceDeckExtension}`;
    const fields = installModelResponder(
      { [modelName]: ["Question", "Answer"] },
      { [modelName]: { Card: { Front: "{{Question}}", Back: "{{FrontSide}} {{Answer}} {{Source}}" } } }
    );
    await new Anki().createModels(true, false);
    expect(fields.get(modelName)).toEqual(["Front", "Back", "Source"]);
    expect(AnkiConnectMock.requests.filter((request) => request.action === "modelFieldRename").map((request) => request.params)).toEqual([
      { modelName, oldFieldName: "Question", newFieldName: "Front" },
      { modelName, oldFieldName: "Answer", newFieldName: "Back" },
    ]);
    expect(AnkiConnectMock.requests.filter((request) => request.action === "modelFieldAdd").map((request) => request.params)).toEqual([
      { modelName, fieldName: "Source" },
    ]);
  });

  test("repairs template-referenced fields while preserving unrelated custom fields", async () => {
    const fields = installModelResponder({ [basicModelName]: ["Question", "Answer", "Personal"] });
    await new Anki().createModels(false, false);
    expect(fields.get(basicModelName)).toEqual(["Front", "Back", "Personal"]);
  });

  test("does not guess when a required field is missing from both the model and its template", async () => {
    const fields = installModelResponder(
      { [basicModelName]: ["Question", "Personal"] },
      { [basicModelName]: { Card: { Front: "{{Question}}", Back: "{{Answer}}" } } }
    );
    await expect(new Anki().createModels(false, false)).rejects.toThrow(
      'its template refers to "Answer", which is not present'
    );
    expect(fields.get(basicModelName)).toEqual(["Question", "Personal"]);
    expect(AnkiConnectMock.requests.some((request) => request.action === "modelFieldRename" || request.action === "modelFieldAdd")).toBe(false);
  });

  test("createModels with code highlight support doubles the models", async () => {
    const doubledResults = new Array(8).fill(null);
    installModelResponder();
    await expect(new Anki().createModels(false, true)).resolves.toEqual(
      doubledResults,
    );

    const actions = multiSubActions();
    expect(actions).toHaveLength(8);
    const names = actions.map((a) => (a.params["modelName"] as string) ?? "");
    expect(names.slice(4).every((n) => n.includes(codeDeckExtension))).toBe(
      true,
    );
  });
});

describe("Anki - card appearance", () => {
  function installStyles(initial: Record<string, string>, failModel?: string) {
    const styles = new Map(Object.entries(initial));
    AnkiConnectMock.setResponder((request) => {
      if (request.action === "modelNames") return { result: [...styles.keys()], error: null };
      if (request.action === "modelStyling") return { result: { css: styles.get(request.params.modelName as string) }, error: null };
      if (request.action === "updateModelStyling") {
        const { name, css } = request.params.model as { name: string; css: string };
        if (name === failModel) return { result: null, error: "Could not update model" };
        styles.set(name, css);
        return { result: null, error: null };
      }
      return { result: null, error: "Unexpected action" };
    });
    return styles;
  }

  test("presets are distinct stylesheets with dark mode, cloze and tag rules", () => {
    expect(new Set([minimalCss, modernCss, obsidianCss]).size).toBe(3);
    for (const css of [minimalCss, modernCss, obsidianCss]) {
      expect(css).toContain(".nightMode");
      expect(css).toContain(".night_mode");
      expect(css).toContain(".card .cloze");
      expect(css).toContain(".card .tag");
      expect(css).toContain("inset-inline-end");
      expect(css).not.toContain("#9F2BFF");
    }
    expect(getThemeCss("anki")).toBeUndefined();
    expect(getThemeCss("minimal")).toBe(minimalCss);
    expect(getThemeCss("modern")).toBe(modernCss);
    expect(getThemeCss("obsidian")).toBe(obsidianCss);
    expect(getThemeCss("custom", "  .card { color: red; }\n")).toBe("  .card { color: red; }\n");
    expect(getThemeCss("custom", "  ")).toBeUndefined();
  });

  test("applies CSS only to the 16 exact managed note type names", async () => {
    const managed = [basicModelName, basicReversedModelName, clozeModelName, spacedModelName]
      .flatMap((base) => ["", sourceDeckExtension].flatMap((source) => ["", codeDeckExtension].map((code) => base + source + code)));
    const unrelated = ["Basic", "Obsidian-personal", "Obsidian-basic-custom", "Obsidian-basic-code-source"];
    const styles = installStyles(Object.fromEntries([...managed, ...unrelated].map((name) => [name, "old css"])));
    styles.set(basicModelName, minimalCss);
    const result = await new Anki().applyTheme(minimalCss);
    expect(result.updated).toEqual(managed.filter((name) => name !== basicModelName));
    expect(result.unchanged).toEqual([basicModelName]);
    expect(result.failed).toEqual([]);
    expect(unrelated.every((name) => styles.get(name) === "old css")).toBe(true);
    expect(managed.every((name) => styles.get(name) === minimalCss)).toBe(true);
    expect(AnkiConnectMock.requests.every((request) => ["modelNames", "modelStyling", "updateModelStyling"].includes(request.action))).toBe(true);
  });

  test("reports partial failures without overwriting unrelated styles", async () => {
    const styles = installStyles({ [basicModelName]: "old", [clozeModelName]: "old", Basic: "personal" }, basicModelName);
    const result = await new Anki().applyTheme(modernCss);
    expect(result.updated).toEqual([clozeModelName]);
    expect(result.failed).toEqual([{ model: basicModelName, error: "Could not update model" }]);
    expect(styles.get(basicModelName)).toBe("old");
    expect(styles.get("Basic")).toBe("personal");
  });

  test("leaves the collection unchanged when no managed note types exist", async () => {
    installStyles({ Basic: "personal" });
    expect(await new Anki().applyTheme(obsidianCss)).toEqual({ updated: [], unchanged: [], failed: [] });
    expect(AnkiConnectMock.requests.map((request) => request.action)).toEqual(["modelNames"]);
  });

  test("rejects empty custom CSS before contacting Anki", async () => {
    await expect(new Anki().applyTheme("  ")).rejects.toThrow("Enter non-empty Custom CSS");
    expect(AnkiConnectMock.requests).toHaveLength(0);
  });

  test("does not report success when the read-back CSS differs", async () => {
    AnkiConnectMock.setResponder((request) => {
      if (request.action === "modelNames") return { result: [basicModelName], error: null };
      if (request.action === "modelStyling") return { result: { css: "old" }, error: null };
      return { result: null, error: null };
    });
    const result = await new Anki().applyTheme(minimalCss);
    expect(result.updated).toEqual([]);
    expect(result.failed[0].error).toContain("did not retain");
  });
});

describe("Anki - media", () => {
  test("storeMediaFiles skips the request when there is no media", async () => {
    await expect(new Anki().storeMediaFiles([createCard()])).resolves.toEqual(
      [],
    );
    expect(AnkiConnectMock.requests).toHaveLength(0);
  });

  test("storeMediaFiles stores each media file", async () => {
    const mediaFilename = "bf-1234567890abcdef-image.png";
    const mediaContent = "ZGF0YQ==";
    AnkiConnectMock.respondWith(mediaFilename);
    const card = createCard();
    card.mediaNames = ["Images/image.png"];
    card.mediaFilenames = [mediaFilename];
    card.mediaBase64Encoded = [mediaContent];

    await expect(new Anki().storeMediaFiles([card])).resolves.toEqual([
      mediaFilename,
    ]);

    expect(AnkiConnectMock.requests).toHaveLength(1);
    expect(AnkiConnectMock.requests[0]).toMatchObject({
      action: "storeMediaFile",
      params: { filename: mediaFilename, data: mediaContent },
    });
  });

  test("rejects an unexpected filename returned by Anki to prevent broken media links", async () => {
    AnkiConnectMock.respondWith("renamed-by-anki.png");
    const card = createCard();
    card.mediaNames = ["Images/image.png"];
    card.mediaFilenames = ["bf-1234567890abcdef-image.png"];
    card.mediaBase64Encoded = ["ZGF0YQ=="];
    await expect(new Anki().storeMediaFiles([card])).rejects.toThrow(
      'Anki stored media as "renamed-by-anki.png" instead of "bf-1234567890abcdef-image.png"'
    );
  });

  test("storeCodeHighlightMedias does nothing when files exist", async () => {
    AnkiConnectMock.respondWith("file-content");
    await expect(
      new Anki().storeCodeHighlightMedias(),
    ).resolves.toBeUndefined();
    expect(AnkiConnectMock.requests).toHaveLength(1);
    expect(AnkiConnectMock.requests[0].action).toBe("retrieveMediaFile");
  });

  test("storeCodeHighlightMedias stores the three files when missing", async () => {
    const highlightStoreResults: unknown[] = [null, null, null];
    const expectedHighlightFiles = [
      "_highlight.js",
      "_highlightInit.js",
      "_highlight.css",
    ];
    AnkiConnectMock.setResponder((request) =>
      request.action === "retrieveMediaFile"
        ? { result: null, error: null }
        : { result: highlightStoreResults, error: null },
    );
    await expect(
      new Anki().storeCodeHighlightMedias(),
    ).resolves.toEqual(highlightStoreResults);

    expect(AnkiConnectMock.requests).toHaveLength(2);
    const actions = lastMultiSubActions();
    expect(actions.map((a) => a.action)).toEqual([
      "storeMediaFile",
      "storeMediaFile",
      "storeMediaFile",
    ]);
    const filenames = actions.map(
      (a) => (a.params as Record<string, string>)["filename"],
    );
    expect(filenames).toEqual(expectedHighlightFiles);
  });
});

describe("Anki - addCards", () => {
  test("batch success resolves the note ids", async () => {
    const createdNoteIds = [101, 102];
    AnkiConnectMock.respondWith(createdNoteIds);
    const ids = await new Anki().addCards([createCard(), createCard()]);

    expect(ids).toEqual(createdNoteIds);
    expect(AnkiConnectMock.requests).toHaveLength(1);
    const request = AnkiConnectMock.requests[0];
    expect(request.action).toBe("addNotes");
    const notes = request.params["notes"] as Array<Record<string, unknown>>;
    expect(notes).toHaveLength(createdNoteIds.length);
  });

  test("partial per-note errors retain successful IDs and report errors", async () => {
    AnkiConnectMock.respondWith([null, 102], ["duplicate", null]);
    const onError = jest.fn();
    const ids = await new Anki().addCards([createCard(), createCard()], onError);
    expect(ids).toEqual([null, 102]);
    expect(onError).toHaveBeenCalledWith(0, "duplicate");
    expect(AnkiConnectMock.requests).toHaveLength(1);
  });

  test("only retries null batch IDs individually to get the real error", async () => {
    AnkiConnectMock.setResponder((request) => request.action === "addNotes"
      ? { result: [null, 102], error: null }
      : { result: null, error: "cannot create note because it is a duplicate" });
    const onError = jest.fn();
    const ids = await new Anki().addCards([createCard(), createCard()], onError);
    expect(ids).toEqual([null, 102]);
    expect(onError).toHaveBeenCalledWith(0, "cannot create note because it is a duplicate");
    expect(AnkiConnectMock.requests.map((r) => r.action)).toEqual(["addNotes", "addNote"]);
  });

  test("failed batch falls back to actual addNote actions", async () => {
    AnkiConnectMock.setResponder((request) => request.action === "addNotes"
      ? { result: null, error: "batch failed" }
      : { result: 777, error: null });
    expect(await new Anki().addCards([createCard(), createCard()])).toEqual([777, 777]);
    expect(AnkiConnectMock.requests.map((r) => r.action)).toEqual(["addNotes", "addNote", "addNote"]);
  });

  test("failed single notes report their error and resolve to null", async () => {
    AnkiConnectMock.respondWith(null, "boom");
    const onError = jest.fn();
    expect(await new Anki().addCards([createCard(), createCard()], onError)).toEqual([null, null]);
    expect(onError.mock.calls).toEqual([[0, "boom"], [1, "boom"]]);
  });

  test("does not retry after an ambiguous connection failure", async () => {
    AnkiConnectMock.setConnectionDown(true);
    const onError = jest.fn();
    expect(await new Anki().addCards([createCard()], onError)).toEqual([null]);
    expect(onError).toHaveBeenCalledWith(0, expect.stringContaining("failed to issue request"));
    expect(AnkiConnectMock.requests.map((r) => r.action)).toEqual(["addNotes"]);
  });

  test("rejects malformed or incomplete batch responses without replaying writes", async () => {
    AnkiConnectMock.respondWith([101]);
    const onError = jest.fn();
    expect(await new Anki().addCards([createCard(), createCard()], onError)).toEqual([null, null]);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(AnkiConnectMock.requests).toHaveLength(1);
  });

});

describe("Anki - updateCards", () => {
  test("updates fields, merges tags and moves the deck", async () => {
    AnkiConnectMock.respondWith([null, null, null, null]);
    const card = createCard();
    const tagsInAnki = ["a", "b"];
    const tagsInObsidian = ["b", "c"];
    const addedTag = "c";
    const removedTag = "a";
    card.oldTags = tagsInAnki;
    card.tags = tagsInObsidian;

    await new Anki().updateCards([card]);

    const actions = multiSubActions();
    expect(actions.map((a) => a.action)).toEqual([
      "updateNoteFields",
      "addTags",
      "removeTags",
      "changeDeck",
    ]);
    const note = actions[0].params["note"] as Record<string, unknown>;
    expect(note["id"]).toBe(card.id);
    expect(actions[1].params).toMatchObject({
      notes: [card.id],
      tags: addedTag,
    });
    expect(actions[2].params).toMatchObject({
      notes: [card.id],
      tags: removedTag,
    });
    expect(actions[3].params).toMatchObject({
      cards: [card.id],
      deck: card.deckName,
    });
  });
});
