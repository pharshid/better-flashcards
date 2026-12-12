import { Anki } from "src/services/anki";
import {
  App,
  FrontMatterCache,
  parseFrontMatterEntry,
  TFile,
} from "obsidian";
import { Parser } from "src/services/parser";
import { ISettings } from "src/conf/settings";
import { getThemeCss } from "src/conf/themes";
import { Card, AnkiNoteInfo } from "src/entities/card";
import { arrayBufferToBase64, decodeMediaPath, getAnkiMediaFilename } from "src/utils";
import { Regex } from "src/conf/regex";
import { Inlinecard } from "src/entities/inlinecard";

export class CardsService {
  private app: App;
  private settings: ISettings;
  private regex: Regex;
  private parser: Parser;
  private anki: Anki;

  private updateFile: boolean;
  private fileEdits: { start: number; end: number; length: number }[] = [];
  private file: string;
  private notifications: string[];

  constructor(app: App, settings: ISettings) {
    this.app = app;
    this.settings = settings;
    this.regex = new Regex(this.settings);
    this.parser = new Parser(this.regex, this.settings);
    this.anki = new Anki();
  }

  public async setup(): Promise<void> {
    this.regex.update(this.settings);
    await this.anki.ping();
    await this.anki.storeCodeHighlightMedias();
    await this.anki.createModels(
      this.settings.sourceSupport,
      this.settings.codeHighlightSupport,
      getThemeCss(this.settings.cardTheme, this.settings.customCardCss)
    );
  }

  public async execute(activeFile: TFile, skipSetup = false): Promise<string[]> {
    this.regex.update(this.settings);

    if (!skipSetup) {
      try {
        await this.anki.ping();
      } catch (err) {
        console.error(err);
        return ["Error: Anki must be open with AnkiConnect installed."];
      }
    }

    // Init for the execute phase
    this.updateFile = false;
    this.fileEdits = [];
    this.notifications = [];
    const filePath = activeFile.path;
    const sourcePath = activeFile.path;
    const fileCachedMetadata = this.app.metadataCache.getFileCache(activeFile);
    const vaultName = this.app.vault.getName();
    let globalTags: string[];

    // Parse frontmatter
    const frontmatter = fileCachedMetadata.frontmatter;
    let deckName: string;
    const cardsDeck = parseFrontMatterEntry(frontmatter, "cards-deck");
    if (typeof cardsDeck === "string" && cardsDeck.length > 0) {
      deckName = cardsDeck;
    } else if (this.settings.folderBasedDeck && activeFile.parent.path !== "/") {
      const folderDeck = activeFile.parent.path.split("/").join("::");
      deckName = this.settings.deck + "::" + folderDeck;
    } else {
      deckName = this.settings.deck;
    }

    try {
      if (!skipSetup) {
        await this.anki.storeCodeHighlightMedias();
        await this.anki.createModels(
          this.settings.sourceSupport,
          this.settings.codeHighlightSupport,
          getThemeCss(this.settings.cardTheme, this.settings.customCardCss)
        );
      }
      this.file = await this.app.vault.read(activeFile);
      if (!this.file.endsWith("\n")) {
        this.file += this.lineEnding();
      }
      globalTags = this.parseGlobalTags(this.file);
      const legacyLabels = this.parser.parseLegacyFlashcards(this.file);
      const ankiBlocks = this.parser.getAnkiIDsBlocks(this.file);
      const cards: Card[] = this.parser.generateFlashcards(
        this.file,
        deckName,
        vaultName,
        filePath,
        globalTags
      );
      const lookupIds = [
        ...new Set(
          cards
            .filter((card) => card.inserted && card.id > 0)
            .map((card) => card.id)
        ),
      ];
      const ankiCards = lookupIds.length
        ? await this.anki.getCards(lookupIds)
        : undefined;
      const [cardsToCreate, cardsToUpdate, missingLegacy] =
        this.filterByUpdate(ankiCards, cards);
      for (const card of missingLegacy) {
        this.notifications.push(
          `Error: Anki note ${card.id} for ^${card.legacyBlockId} was not found.`
        );
      }
      const cardIds: number[] = this.getCardsIds(ankiCards, cards);
      let cardsToDelete: number[] = this.parser.getCardsToDelete(this.file);
      if (legacyLabels.size > 0) {
        const headerNids = new Set(legacyLabels.values());
        const missingNids = new Set(
          this.parser.legacyNidsMissingLabel(this.file, legacyLabels)
        );
        cardsToDelete = cardsToDelete.filter(
          (id) => headerNids.has(id) && missingNids.has(id)
        );
        for (const nid of missingNids) {
          if (!cardsToDelete.includes(nid)) {
            cardsToDelete.push(nid);
          }
        }
      }

      // A marker inside a heading answer can follow a blank line and still
      // belong to a live card. Only unclaimed markers are orphaned.
      const claimedIds = new Set(cards.map((card) => card.id));
      cardsToDelete = cardsToDelete.filter((id) => !claimedIds.has(id));

      const hasWork =
        cardsToCreate.length ||
        cardsToUpdate.length ||
        cardsToDelete.length ||
        this.notifications.length;
      if (!hasWork) {
        return ["Nothing to do. Everything is up to date"];
      }
      if (!cardsToCreate.length && !cardsToUpdate.length && !cardsToDelete.length) {
        return this.notifications;
      }

      await this.anki.createDeck(deckName);

      await this.insertMedias(cards, sourcePath);
      await this.deleteCardsOnAnki(cardsToDelete, ankiBlocks);
      await this.updateCardsOnAnki(cardsToUpdate);
      await this.insertCardsOnAnki(cardsToCreate, frontmatter, deckName);

      // Update decks if needed
      const deckNeedToBeChanged = await this.deckNeedToBeChanged(
        cardIds,
        deckName
      );
      if (deckNeedToBeChanged) {
        try {
          await this.anki.changeDeck(cardIds, deckName);
          this.notifications.push("Cards moved in new deck");
        } catch (err) {
          console.error(err);
          return ["Error: Could not update deck the file."];
        }
      }

      // Update file
      if (this.updateFile) {
        try {
          await this.app.vault.modify(activeFile, this.file);
        } catch (err) {
          console.error(err);
          return ["Error: Could not update the file."];
        }
      }

      if (!this.notifications.length) {
        this.notifications.push("Nothing to do. Everything is up to date");
      }
      return this.notifications;
    } catch (err) {
      console.error(err);
      return [`Error: ${err}`];
    }
  }

  private async insertMedias(cards: Card[], sourcePath: string) {
    await this.generateMediaLinks(cards, sourcePath);
    await this.anki.storeMediaFiles(cards);
  }

  private async generateMediaLinks(cards: Card[], sourcePath: string) {
    for (const card of cards) {
      const uploaded = new Set<string>();
      for (const media of card.mediaNames) {
        const decodedPath = decodeMediaPath(media);
        const filename = getAnkiMediaFilename(decodedPath, sourcePath);
        if (uploaded.has(filename)) continue;

        const image = this.app.metadataCache.getFirstLinkpathDest(
          decodedPath,
          sourcePath
        );
        if (!image) {
          throw new Error(
            `Could not find media file "${media}" linked from "${sourcePath}". Check the file path and capitalization.`
          );
        }

        let binaryMedia: ArrayBuffer;
        try {
          binaryMedia = await this.app.vault.readBinary(image);
        } catch (error) {
          throw new Error(
            `Could not read media file "${image.path}" for "${sourcePath}": ${error instanceof Error ? error.message : String(error)}`,
            { cause: error }
          );
        }
        card.mediaFilenames.push(filename);
        card.mediaBase64Encoded.push(arrayBufferToBase64(binaryMedia));
        uploaded.add(filename);
      }
    }
  }

  private async insertCardsOnAnki(
    cardsToCreate: Card[],
    frontmatter: FrontMatterCache,
    deckName: string
  ): Promise<number> {
    if (cardsToCreate.length) {
      let insertedCards = 0;
      try {
        const failures = new Map<number, string>();
        const ids = await this.anki.addCards(cardsToCreate, (index, message) => {
          failures.set(index, message);
        });

        ids.map((id: number, index: number) => {
          cardsToCreate[index].id = id;
        });

        let total = 0;
        cardsToCreate.forEach((card, index) => {
          if (card.id === null) {
            const message = `Error: could not add '${card.initialContent}': ${failures.get(index) ?? "Anki returned no note ID."} (deck: ${card.deckName}; note type: ${card.modelName})`;
            this.notifications.push(message);
            console.warn(`Flashcards: ${message}`);
          } else {
            if (card.reversed) { insertedCards += 2; } else { insertedCards++; }
          }
          if (card.reversed) { total += 2; } else { total++; }
        });

        if (insertedCards > 0) {
          this.updateFrontmatter(frontmatter, deckName);
          this.writeAnkiBlocks(cardsToCreate);
        }

        this.notifications.push(
          `Inserted successfully ${insertedCards}/${total} cards.`
        );
        return insertedCards;
      } catch (err) {
        console.error(err);
        this.notifications.push(`Error: Could not write cards on Anki (${cardsToCreate.map(c => c.initialContent).join(", ")})`);
      }
    }
  }

  private lineEnding(): string {
    return this.file.match(/\r?\n/)?.[0] ?? "\n";
  }

  /** Map a parser offset through every edit made since the original parse. */
  private currentOffset(offset: number): number {
    for (const edit of this.fileEdits) {
      if (offset >= edit.end) {
        offset += edit.length - (edit.end - edit.start);
      } else if (offset > edit.start) {
        offset = edit.start + edit.length;
      }
    }
    return offset;
  }

  private replaceFileRange(start: number, end: number, replacement: string): void {
    this.file = this.file.slice(0, start) + replacement + this.file.slice(end);
    this.fileEdits.push({ start, end, length: replacement.length });
  }

  /** Remove a marker without consuming neighboring paragraphs or list items. */
  private removeBlockMarker(offset: number, length: number): void {
    const lineStart = this.file.lastIndexOf("\n", offset - 1) + 1;
    const nextNewline = this.file.indexOf("\n", offset + length);
    const lineEnd = nextNewline === -1 ? this.file.length : nextNewline;
    const before = this.file.slice(lineStart, offset);
    const after = this.file.slice(offset + length, lineEnd);
    if (/^[ \t]*$/.test(before) && /^[ \t\r]*$/.test(after)) {
      // Remove only this marker line, retaining blank lines on either side.
      this.replaceFileRange(lineStart, nextNewline === -1 ? lineEnd : lineEnd + 1, "");
    } else {
      const spaces = /^[ \t\r]*$/.test(after) ? before.match(/[ \t]*$/)[0].length : 0;
      this.replaceFileRange(offset - spaces, offset + length, "");
    }
    this.updateFile = true;
  }

  private updateFrontmatter(frontmatter: FrontMatterCache, deckName: string) {
    const newline = this.lineEnding();
    const cardsDeckLine = `cards-deck: ${deckName}${newline}`;
    const frontmatterMatch = this.file.match(/^---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/);

    if (frontmatterMatch) {
      if (!frontmatterMatch[0].match(this.regex.cardsDeckLine)) {
        const offset = frontmatterMatch[0].length - 3;
        this.replaceFileRange(offset, offset, cardsDeckLine);
      }
    } else {
      this.replaceFileRange(0, 0, `---${newline}${cardsDeckLine}---${newline}${newline}`);
    }
  }

  private writeAnkiBlocks(cardsToCreate: Card[]) {
    const created = cardsToCreate.filter((card) => card.id !== null && !card.inserted);
    // An unsuccessful recreation must leave its existing marker untouched.
    for (const card of created) {
      if (card.oldId) {
        const start = this.currentOffset(card.initialOffset);
        const end = this.currentOffset(card.endOffset);
        const oldIdPattern = new RegExp(`\\^${card.oldId}(?=\\s|$)`, "g");
        const markers = [...this.file.slice(start, end).matchAll(oldIdPattern)];
        for (const marker of markers.reverse()) {
          this.removeBlockMarker(start + marker.index, marker[0].length);
        }
      }
    }

    for (const card of created) {
      let offset = this.currentOffset(card.endOffset);
      const newline = this.lineEnding();
      const marker = card.getIdFormat().trim();
      let id: string;
      if (card instanceof Inlinecard && this.settings.inlineID) {
        const start = this.currentOffset(card.initialOffset);
        offset = start + this.file.slice(start, offset).trimEnd().length;
        id = " " + marker;
      } else if (offset === 0 || this.file[offset - 1] === "\n") {
        id = marker + newline;
      } else {
        const hasNewlineAfter = /^\r?\n/.test(this.file.slice(offset));
        id = newline + marker + (hasNewlineAfter ? "" : newline);
      }
      this.replaceFileRange(offset, offset, id);
      this.updateFile = true;
    }
  }

  private async updateCardsOnAnki(cards: Card[]): Promise<number> {
    if (cards.length) {
      try {
        await this.anki.updateCards(cards);
        this.notifications.push(
          `Updated successfully ${cards.length}/${cards.length} cards.`
        );
      } catch (err) {
        console.error(err);
        this.notifications.push("Error: Could not update cards on Anki");
      }

      return cards.length;
    }
  }

  public async deleteCardsOnAnki(
    cards: number[],
    ankiBlocks: RegExpMatchArray[]
  ): Promise<number> {
    if (cards.length) {
      const blockIds = new Set(ankiBlocks.map((block) => Number(block[1])));
      const direct = cards.filter((id) => !blockIds.has(id));
      if (direct.length) {
        try {
          await this.anki.deleteCards(direct);
          this.notifications.push(
            `Deleted successfully ${direct.length}/${cards.length} cards.`
          );
        } catch (err) {
          console.error(err);
        }
      }

      let deletedCards = 0;
      for (const block of ankiBlocks) {
        const id = Number(block[1]);

        if (cards.includes(id)) {
          try {
            await this.anki.deleteCards([id]);
            deletedCards++;

            this.removeBlockMarker(
              this.currentOffset(block.index),
              `^${id}`.length
            );
            this.notifications.push(
              `Deleted successfully ${deletedCards}/${cards.length} cards.`
            );
          } catch (err) {
            console.error(err);
          }
        }
      }

      return deletedCards;
    }
  }

  public filterByUpdate(
    ankiCards: AnkiNoteInfo[] | undefined,
    generatedCards: Card[]
  ) {
    let cardsToCreate: Card[] = [];
    const cardsToUpdate: Card[] = [];
    const cardsNotInAnki: Card[] = [];

    if (ankiCards) {
      for (const flashcard of generatedCards) {
        // Inserted means that anki blocks are available, that means that the card should
        // 	(the user can always delete it) be in Anki
        let ankiCard: AnkiNoteInfo | undefined;
        if (flashcard.inserted) {
          ankiCard = ankiCards.filter(
            (card: AnkiNoteInfo) => Number(card.noteId) === flashcard.id
          )[0];
          if (!ankiCard) {
            if (flashcard.legacyBlockId) {
              cardsNotInAnki.push(flashcard);
              continue;
            }
            flashcard.oldId = flashcard.id;
            flashcard.inserted = false;
            cardsToCreate.push(flashcard);
          } else if (!flashcard.match(ankiCard)) {
            flashcard.oldTags = ankiCard.tags;
            cardsToUpdate.push(flashcard);
          }
        } else {
          cardsToCreate.push(flashcard);
        }
      }
    } else {
      cardsToCreate = [...generatedCards];
    }

    return [cardsToCreate, cardsToUpdate, cardsNotInAnki];
  }

  public async deckNeedToBeChanged(cardsIds: number[], deckName: string) {
    const cardsInfo = await this.anki.cardsInfo(cardsIds);
    if (cardsInfo.length !== 0) {
      return cardsInfo[0].deckName !== deckName;
    }

    return false;
  }

  public getCardsIds(
    ankiCards: AnkiNoteInfo[] | undefined,
    generatedCards: Card[]
  ): number[] {
    let ids: number[] = [];

    if (ankiCards) {
      for (const flashcard of generatedCards) {
        let ankiCard: AnkiNoteInfo | undefined;
        if (flashcard.inserted) {
          ankiCard = ankiCards.filter(
            (card: AnkiNoteInfo) => Number(card.noteId) === flashcard.id
          )[0];
          if (ankiCard?.cards) {
            ids = ids.concat(ankiCard.cards);
          }
        }
      }
    }

    return ids;
  }

  public parseGlobalTags(file: string): string[] {
    const tags = file.match(/(?:cards-)?tags: ?(.*)/im);
    const globalTags: string[] = tags
      ? tags[1].match(this.regex.globalTagsSplitter)
      : [];

    if (globalTags) {
      for (let i = 0; i < globalTags.length; i++) {
        globalTags[i] = globalTags[i].replace("#", "");
        globalTags[i] = globalTags[i].replace(/\//g, "::");
        globalTags[i] = globalTags[i].replace(/\[\[(.*)\]\]/, "$1");
        globalTags[i] = globalTags[i].trim();
        globalTags[i] = globalTags[i].replace(/ /g, "-");
      }

      return globalTags;
    }

    return [];
  }
}
