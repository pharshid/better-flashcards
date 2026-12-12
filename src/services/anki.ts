import { AnkiNoteInfo, Card } from "src/entities/card";
import {
  sourceField,
  codeScript,
  highlightjsBase64,
  hihglightjsInitBase64,
  highlightCssBase64,
  codeDeckExtension,
  sourceDeckExtension,
  basicModelName,
  basicReversedModelName,
  clozeModelName,
  spacedModelName,
} from "src/conf/constants";

export type AnkiActionRequest = {
  action: string;
  params: unknown;
};

type AnkiConnectResponse<T> = {
  result: T;
  error: string | string[] | null;
};

export class Anki {
  public async createModels(
    sourceSupport: boolean,
    codeHighlightSupport: boolean,
    themeCss?: string
  ) {
    let models = this.getModels(sourceSupport, false, themeCss);
    if (codeHighlightSupport) {
      models = models.concat(this.getModels(sourceSupport, true, themeCss));
    }

    const result = await this.invoke<unknown>("multi", 6, { actions: models });
    await this.ensureModelFields(models);
    return result;
  }

  /**
   * Only explicit theme application changes existing CSS. Exact known model
   * names include source/code variants regardless of the current settings.
   * Report partial failures without touching fields, templates or notes.
   */
  public async applyTheme(css: string): Promise<{
    updated: string[];
    unchanged: string[];
    failed: Array<{ model: string; error: string }>;
  }> {
    if (typeof css !== "string" || !css.trim()) {
      throw new Error("Enter non-empty Custom CSS or select a preset theme.");
    }
    const names = await this.invoke<string[]>("modelNames", 6);
    if (!Array.isArray(names)) throw new Error("Anki did not return its note types.");
    const managed = new Set(
      [basicModelName, basicReversedModelName, clozeModelName, spacedModelName]
        .flatMap((base) => ["", sourceDeckExtension]
          .flatMap((source) => ["", codeDeckExtension].map((code) => base + source + code)))
    );
    const result = {
      updated: [] as string[],
      unchanged: [] as string[],
      failed: [] as Array<{ model: string; error: string }>,
    };
    for (const name of names.filter((name) => managed.has(name))) {
      try {
        const current = await this.invoke<{ css: string }>("modelStyling", 6, { modelName: name });
        if (!current || typeof current.css !== "string") {
          throw new Error("Could not read the current CSS.");
        }
        if (current.css === css) {
          result.unchanged.push(name);
          continue;
        }
        await this.invoke<unknown>("updateModelStyling", 6, { model: { name, css } });
        const verified = await this.invoke<{ css: string }>("modelStyling", 6, { modelName: name });
        if (!verified || verified.css !== css) throw new Error("Anki did not retain the requested CSS.");
        result.updated.push(name);
      } catch (error) {
        result.failed.push({ model: name, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return result;
  }

  /**
   * Keep the plugin-owned note types compatible with the fields its cards use.
   * Renaming an Anki field preserves its contents and card scheduling. Use the
   * note type's own templates to identify renamed fields, preserving unrelated
   * custom fields and failing safely when the mapping is ambiguous.
   */
  private async ensureModelFields(models: object[]): Promise<void> {
    const modelNames = await this.invoke<string[]>("modelNames", 6);
    if (!Array.isArray(modelNames)) {
      throw new Error("Anki did not return its note type list. Check that AnkiConnect is up to date.");
    }
    for (const model of models) {
      const params = (model as { params: { modelName: string; inOrderFields: string[] } }).params;
      const modelName = params.modelName;
      const expected = params.inOrderFields;
      if (!modelNames.includes(modelName)) {
        throw new Error(
          `Anki note type "${modelName}" could not be created or found. Check Anki's Manage Note Types and try again.`
        );
      }

      const actual = await this.invoke<string[]>("modelFieldNames", 6, { modelName });
      if (!Array.isArray(actual)) {
        throw new Error(
          `Anki could not read the fields for note type "${modelName}". Open Manage Note Types in Anki and check that the note type exists.`
        );
      }
      const missing = expected.filter((field) => !actual.includes(field));
      if (!missing.length) continue;

      const templates = await this.invoke<Record<string, { Front: string; Back: string }>>(
        "modelTemplates", 6, { modelName }
      );
      const template = templates && Object.values(templates)[0];
      if (!template || typeof template.Front !== "string" || typeof template.Back !== "string") {
        throw new Error(
          `Anki note type "${modelName}" is missing required fields: ${missing.join(", ")}. Current fields: ${actual.join(", ")}. Its card templates could not be inspected, so no fields were changed.`
        );
      }
      const references = (html: string): string[] =>
        [...html.matchAll(/\{\{\s*(?:cloze:)?([^{}:]+?)\s*\}\}/g)]
          .map((match) => match[1].trim())
          .filter((field) => field && field !== "Tags" && field !== "FrontSide");
      const frontReferences = references(template.Front);
      const backReferences = references(template.Back);
      const inferred = new Map<string, string>();

      if (expected.includes("Text")) {
        const clozeField = /\{\{\s*cloze:([^{}]+?)\s*\}\}/.exec(template.Front)?.[1].trim()
          ?? frontReferences[0];
        if (clozeField) inferred.set("Text", clozeField);
        const remaining = backReferences.filter((field) => field !== clozeField);
        if (expected.includes("Source") && remaining.length) inferred.set("Source", remaining.pop());
        if (expected.includes("Extra") && remaining.length) inferred.set("Extra", remaining[0]);
      } else {
        const frontField = expected.includes("Front") ? "Front" : "Prompt";
        if (frontReferences[0]) inferred.set(frontField, frontReferences[0]);
        const remaining = [...backReferences];
        if (expected.includes("Source") && remaining.length) inferred.set("Source", remaining.pop());
        if (expected.includes("Back") && remaining.length) inferred.set("Back", remaining[0]);
      }

      // Infer the renamed fields from Anki's own card templates. This lets us
      // preserve unrelated custom fields instead of renaming them by position.
      const renames: Array<[string, string]> = [];
      const additions: string[] = [];
      const claimedAliases = new Set<string>();
      for (const field of missing) {
        const alias = inferred.get(field);
        if (!alias || claimedAliases.has(alias)) {
          throw new Error(
            `Anki note type "${modelName}" is missing required fields: ${missing.join(", ")}. Current fields: ${actual.join(", ")}. The card templates do not identify the missing fields safely; no fields were changed. Restore the required field names in Manage Note Types, then retry.`
          );
        }
        claimedAliases.add(alias);
        if (actual.includes(alias)) {
          if (expected.includes(alias)) {
            throw new Error(
              `Anki note type "${modelName}" has conflicting field references. Expected: ${expected.join(", ")}. Actual: ${actual.join(", ")}. No fields were changed.`
            );
          }
          renames.push([alias, field]);
        } else if (alias === field) {
          additions.push(field);
        } else {
          throw new Error(
            `Anki note type "${modelName}" is missing required field "${field}"; its template refers to "${alias}", which is not present. Current fields: ${actual.join(", ")}. No fields were changed.`
          );
        }
      }

      for (const [oldFieldName, newFieldName] of renames) {
        await this.invoke<unknown>("modelFieldRename", 6, {
          modelName,
          oldFieldName,
          newFieldName,
        });
      }
      for (const fieldName of additions) {
        await this.invoke<unknown>("modelFieldAdd", 6, { modelName, fieldName });
      }

      const verified = await this.invoke<string[]>("modelFieldNames", 6, { modelName });
      const stillMissing = expected.filter((field) => !verified.includes(field));
      if (stillMissing.length) {
        throw new Error(
          `Anki note type "${modelName}" is still missing required fields: ${stillMissing.join(", ")}. Actual fields: ${verified.join(", ")}.`
        );
      }
    }
  }

  public async createDeck(deckName: string): Promise<number> {
    return this.invoke<number>("createDeck", 6, { deck: deckName });
  }

  public async storeMediaFiles(cards: Card[]) {
    const mediaByFilename = new Map<string, { filename: string; data: string }>();
    for (const card of cards) {
      for (const media of card.getMedias()) {
        const item = media as { filename: string; data: string };
        if (!item.filename || !item.data) {
          throw new Error("A media attachment is missing its filename or data.");
        }
        mediaByFilename.set(item.filename, item);
      }
    }

    const stored: string[] = [];
    for (const media of mediaByFilename.values()) {
      const actualFilename = await this.invoke<string>("storeMediaFile", 6, media);
      if (actualFilename !== media.filename) {
        throw new Error(
          `Anki stored media as "${actualFilename}" instead of "${media.filename}". The card was not created to avoid a broken image link.`
        );
      }
      stored.push(actualFilename);
    }
    return stored;
  }

  public async storeCodeHighlightMedias() {
    const fileExists = await this.invoke<unknown>("retrieveMediaFile", 6, {
      filename: "_highlightInit.js",
    });

    if (!fileExists) {
      const highlightjs = {
        action: "storeMediaFile",
        params: {
          filename: "_highlight.js",
          data: highlightjsBase64,
        },
      };
      const highlightjsInit = {
        action: "storeMediaFile",
        params: {
          filename: "_highlightInit.js",
          data: hihglightjsInitBase64,
        },
      };
      const highlightjcss = {
        action: "storeMediaFile",
        params: {
          filename: "_highlight.css",
          data: highlightCssBase64,
        },
      };
      return this.invoke<unknown>("multi", 6, {
        actions: [highlightjs, highlightjsInit, highlightjcss],
      });
    }
  }

  /** Keep successful batch IDs and recover the real error for rejected notes. */
  public async addCards(
    cards: Card[],
    onError: (index: number, message: string) => void = () => {}
  ): Promise<number[]> {
    const notes = cards.map((card) => card.getCard(false));
    const ids: number[] = notes.map((): number => null);
    let batch: AnkiConnectResponse<number[]>;
    try {
      batch = await this.invokeAllowPartial("addNotes", 6, { notes });
    } catch (error) {
      // A transport failure may happen after Anki committed the notes. Do not
      // replay an ambiguous write or risk attaching an unrelated duplicate.
      notes.forEach((_, index) => onError(index, String(error)));
      return ids;
    }

    for (let index = 0; index < notes.length; index++) {
      const id = batch.result?.[index];
      if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) {
        ids[index] = id;
        continue;
      }
      const detail = Array.isArray(batch.error) ? batch.error[index] : null;
      if (detail) {
        onError(index, String(detail));
        continue;
      }
      // Standard AnkiConnect addNotes can return null with error:null. Its
      // single-note action reports the actual reason (duplicate, model, etc.).
      try {
        const singleId = await this.invoke<number>("addNote", 6, { note: notes[index] });
        if (typeof singleId === "number" && Number.isSafeInteger(singleId) && singleId > 0) {
          ids[index] = singleId;
        } else {
          onError(index, typeof batch.error === "string" ? batch.error : "Anki returned no note ID.");
        }
      } catch (error) {
        onError(index, error instanceof Error ? error.message : String(error));
      }
    }
    return ids;
  }

  private invokeAllowPartial(
    action: string,
    version = 6,
    params: Record<string, unknown> = {}
  ): Promise<AnkiConnectResponse<number[]>> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.addEventListener("error", () => reject(new Error("failed to issue request")));
      xhr.addEventListener("load", () => {
        try {
          const response = JSON.parse(xhr.responseText) as AnkiConnectResponse<number[]>;
          if (!response || !Object.prototype.hasOwnProperty.call(response, "result") ||
            !Object.prototype.hasOwnProperty.call(response, "error") ||
            (response.result !== null && !Array.isArray(response.result))) {
            throw new Error("AnkiConnect returned an invalid addNotes response");
          }
          if (Array.isArray(response.result) && response.result.length !== (params.notes as unknown[]).length) {
            throw new Error("AnkiConnect returned an unexpected number of note IDs; check Anki before retrying");
          }
          resolve(response);
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
      xhr.open("POST", "http://127.0.0.1:8765");
      xhr.send(JSON.stringify({ action, version, params }));
    });
  }

  /**
   * Given the new cards with an optional deck name, it updates all the cards on Anki.
   *
   * Be aware of https://github.com/FooSoft/anki-connect/issues/82. If the Browse pane is opened on Anki,
   * the update does not change all the cards.
   * @param cards the new cards.
   * @param deckName the new deck name.
   */
  public async updateCards(cards: Card[]): Promise<unknown> {
    let updateActions: AnkiActionRequest[] = [];

    // Unfortunately https://github.com/FooSoft/anki-connect/issues/183
    // This means that the delta from the current tags on Anki and the generated one should be added/removed
    // That's what the current approach does, but in the future if the API it is made more consistent
    //  then mergeTags(...) is not needed anymore
    const ids: number[] = [];

    for (const card of cards) {
      updateActions.push({
        action: "updateNoteFields",
        params: {
          note: card.getCard(true),
        },
      });

      updateActions = updateActions.concat(
        this.mergeTags(card.oldTags, card.tags, card.id)
      );
      ids.push(card.id);
    }

    // Update deck
    updateActions.push({
      action: "changeDeck",
      params: {
        cards: ids,
        deck: cards[0].deckName,
      },
    });

    return this.invoke<unknown>("multi", 6, { actions: updateActions });
  }

  public async changeDeck(ids: number[], deckName: string) {
    return await this.invoke<unknown>("changeDeck", 6, {
      cards: ids,
      deck: deckName,
    });
  }

  public async getDeckNames(): Promise<string[]> {
    return await this.invoke<string[]>("deckNames", 6);
  }

  public async findNotes(query: string): Promise<number[]> {
    return await this.invoke<number[]>("findNotes", 6, { query });
  }

  public async cardsInfo(
    ids: number[]
  ): Promise<Array<{ deckName: string }>> {
    return await this.invoke<Array<{ deckName: string }>>("cardsInfo", 6, {
      cards: ids,
    });
  }

  public async getCards(ids: number[]): Promise<AnkiNoteInfo[]> {
    return await this.invoke<AnkiNoteInfo[]>("notesInfo", 6, { notes: ids });
  }

  public async deleteCards(ids: number[]) {
    return this.invoke<unknown>("deleteNotes", 6, { notes: ids });
  }

  public async ping(): Promise<boolean> {
    return (await this.invoke<number>("version", 6)) === 6;
  }

  private mergeTags(oldTags: string[], newTags: string[], cardId: number) {
    const actions = [];

    // Find tags to Add
    for (const tag of newTags) {
      const index = oldTags.indexOf(tag);
      if (index > -1) {
        oldTags.splice(index, 1);
      } else {
        actions.push({
          action: "addTags",
          params: {
            notes: [cardId],
            tags: tag,
          },
        });
      }
    }

    // All Tags to delete
    for (const tag of oldTags) {
      actions.push({
        action: "removeTags",
        params: {
          notes: [cardId],
          tags: tag,
        },
      });
    }

    return actions;
  }

  private invoke<T>(
    action: string,
    version = 6,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.addEventListener("error", () => reject(new Error("failed to issue request")));
      xhr.addEventListener("load", () => {
        try {
          const response = JSON.parse(xhr.responseText) as AnkiConnectResponse<T>;
          if (Object.getOwnPropertyNames(response).length != 2) {
            throw new Error("response has an unexpected number of fields");
          }
          if (!Object.prototype.hasOwnProperty.call(response, "error")) {
            throw new Error("response is missing required error field");
          }
          if (!Object.prototype.hasOwnProperty.call(response, "result")) {
            throw new Error("response is missing required result field");
          }
          if (response.error) {
            throw new Error(typeof response.error === "string" ? response.error : JSON.stringify(response.error));
          }
          resolve(response.result);
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      });

      xhr.open("POST", "http://127.0.0.1:8765");
      xhr.send(JSON.stringify({ action, version, params }));
    });
  }

  private getModels(
    sourceSupport: boolean,
    codeHighlightSupport: boolean,
    themeCss?: string
  ): object[] {
    let sourceFieldContent = "";
    let codeScriptContent = "";
    let sourceExtension = "";
    let codeExtension = "";
    if (sourceSupport) {
      sourceFieldContent = "\r\n" + sourceField;
      sourceExtension = sourceDeckExtension;
    }

    if (codeHighlightSupport) {
      codeScriptContent = "\r\n" + codeScript + "\r\n";
      codeExtension = codeDeckExtension;
    }

    const css = themeCss ??
      '.card {\r\n font-family: arial;\r\n font-size: 20px;\r\n text-align: center;\r\n color: black;\r\n background-color: white;\r\n}\r\n\r\n.tag::before {\r\n\tcontent: "#";\r\n}\r\n\r\n.tag {\r\n  color: white;\r\n  background-color: #9F2BFF;\r\n  border: none;\r\n  font-size: 11px;\r\n  font-weight: bold;\r\n  padding: 1px 8px;\r\n  margin: 0px 3px;\r\n  text-align: center;\r\n  text-decoration: none;\r\n  cursor: pointer;\r\n  border-radius: 14px;\r\n  display: inline;\r\n  vertical-align: middle;\r\n}\r\n .cloze { font-weight: bold; color: blue;}.nightMode .cloze { color: lightblue;}';
    const front = `{{Front}}\r\n<p class="tags">{{Tags}}</p>\r\n\r\n<script>\r\n    var tagEl = document.querySelector('.tags');\r\n    var tags = tagEl.innerHTML.split(' ');\r\n    var html = '';\r\n    tags.forEach(function(tag) {\r\n\tif (tag) {\r\n\t    var newTag = '<span class="tag">' + tag + '</span>';\r\n           html += newTag;\r\n    \t    tagEl.innerHTML = html;\r\n\t}\r\n    });\r\n    \r\n</script>${codeScriptContent}`;
    const back = `{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}${sourceFieldContent}`;
    const frontReversed = `{{Back}}\r\n<p class="tags">{{Tags}}</p>\r\n\r\n<script>\r\n    var tagEl = document.querySelector('.tags');\r\n    var tags = tagEl.innerHTML.split(' ');\r\n    var html = '';\r\n    tags.forEach(function(tag) {\r\n\tif (tag) {\r\n\t    var newTag = '<span class="tag">' + tag + '</span>';\r\n           html += newTag;\r\n    \t    tagEl.innerHTML = html;\r\n\t}\r\n    });\r\n    \r\n</script>${codeScriptContent}`;
    const backReversed = `{{FrontSide}}\n\n<hr id=answer>\n\n{{Front}}${sourceFieldContent}`;
    const prompt = `{{Prompt}}\r\n<p class="tags">🧠spaced {{Tags}}</p>\r\n\r\n<script>\r\n    var tagEl = document.querySelector('.tags');\r\n    var tags = tagEl.innerHTML.split(' ');\r\n    var html = '';\r\n    tags.forEach(function(tag) {\r\n\tif (tag) {\r\n\t    var newTag = '<span class="tag">' + tag + '</span>';\r\n           html += newTag;\r\n    \t    tagEl.innerHTML = html;\r\n\t}\r\n    });\r\n    \r\n</script>${codeScriptContent}`;
    const promptBack = `{{FrontSide}}\n\n<hr id=answer>🧠 Review done.${sourceFieldContent}`;
    const clozeFront = `{{cloze:Text}}\n\n<script>\r\n    var tagEl = document.querySelector('.tags');\r\n    var tags = tagEl.innerHTML.split(' ');\r\n    var html = '';\r\n    tags.forEach(function(tag) {\r\n\tif (tag) {\r\n\t    var newTag = '<span class="tag">' + tag + '</span>';\r\n           html += newTag;\r\n    \t    tagEl.innerHTML = html;\r\n\t}\r\n    });\r\n    \r\n</script>${codeScriptContent}`;
    const clozeBack = `{{cloze:Text}}\n\n<br>{{Extra}}${sourceFieldContent}<script>\r\n    var tagEl = document.querySelector('.tags');\r\n    var tags = tagEl.innerHTML.split(' ');\r\n    var html = '';\r\n    tags.forEach(function(tag) {\r\n\tif (tag) {\r\n\t    var newTag = '<span class="tag">' + tag + '</span>';\r\n           html += newTag;\r\n    \t    tagEl.innerHTML = html;\r\n\t}\r\n    });\r\n    \r\n</script>${codeScriptContent}`;

    let classicFields = ["Front", "Back"];
    let promptFields = ["Prompt"];
    let clozeFields = ["Text", "Extra"];
    if (sourceSupport) {
      classicFields = classicFields.concat("Source");
      promptFields = promptFields.concat("Source");
      clozeFields = clozeFields.concat("Source");
    }

    const obsidianBasic = {
      action: "createModel",
      params: {
        modelName: `${basicModelName}${sourceExtension}${codeExtension}`,
        inOrderFields: classicFields,
        css: css,
        cardTemplates: [
          {
            Name: "Front / Back",
            Front: front,
            Back: back,
          },
        ],
      },
    };

    const obsidianBasicReversed = {
      action: "createModel",
      params: {
        modelName: `${basicReversedModelName}${sourceExtension}${codeExtension}`,
        inOrderFields: classicFields,
        css: css,
        cardTemplates: [
          {
            Name: "Front / Back",
            Front: front,
            Back: back,
          },
          {
            Name: "Back / Front",
            Front: frontReversed,
            Back: backReversed,
          },
        ],
      },
    };

    const obsidianCloze = {
      action: "createModel",
      params: {
        modelName: `${clozeModelName}${sourceExtension}${codeExtension}`,
        inOrderFields: clozeFields,
        css: css,
        isCloze: true,
        cardTemplates: [
          {
            Name: "Cloze",
            Front: clozeFront,
            Back: clozeBack,
          },
        ],
      },
      
    }

    const obsidianSpaced = {
      action: "createModel",
      params: {
        modelName: `${spacedModelName}${sourceExtension}${codeExtension}`,
        inOrderFields: promptFields,
        css: css,
        cardTemplates: [
          {
            Name: "Spaced",
            Front: prompt,
            Back: promptBack,
          },
        ],
      },
    };

    return [obsidianBasic, obsidianBasicReversed, obsidianCloze, obsidianSpaced];
  }

  public async requestPermission() {
    return this.invoke<{ permission: string }>("requestPermission", 6);
  }
}
