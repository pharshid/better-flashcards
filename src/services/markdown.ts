import { escapeRegExp } from "src/utils";

export interface Heading {
  level: number;
  title: string;
  offset: number;
}

interface NoteLine {
  text: string;
  start: number;
  end: number;
  ignored: boolean;
  heading?: Heading;
}

export interface MarkdownStructure {
  lines: NoteLine[];
  headings: Heading[];
  ignoredRanges: Array<[number, number]>;
}

interface CardMarker {
  question: string;
  tags: string;
  kind: "basic" | "reverse" | "spaced";
  prefix: boolean;
}

export interface TaggedCardBlock extends CardMarker {
  headingLevel: number;
  initialOffset: number;
  endOffset: number;
  answer: string;
  id: number;
  legacyBlockId: string;
}

/** Read structure without changing offsets (including CRLF and a missing final newline). */
export function scanMarkdown(
  file: string,
  extraIgnoredRanges: Array<[number, number]> = []
): MarkdownStructure {
  const lines: NoteLine[] = [];
  const headings: Heading[] = [];
  const ignoredRanges: Array<[number, number]> = [];
  let fence: { character: string; length: number } | undefined;
  let frontmatter = false;
  const comments = [...file.matchAll(/<!--[\s\S]*?(?:-->|$)/g)]
    .map((match): [number, number] => [match.index, match.index + match[0].length]);
  const extraRanges = [...extraIgnoredRanges, ...comments];

  for (const match of file.matchAll(/[^\n]*(?:\n|$)/g)) {
    if (!match[0]) continue;
    const start = match.index;
    const end = start + match[0].length;
    const text = match[0].replace(/\r?\n$/, "");
    let ignored = extraRanges.some(([from, to]) => start >= from && start + text.length <= to);
    const fenceMatch = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(text);

    if (start === 0 && text === "---") {
      frontmatter = true;
      ignored = true;
    } else if (frontmatter) {
      ignored = true;
      if (/^(?:---|\.\.\.)[ \t]*$/.test(text)) frontmatter = false;
    } else if (fence) {
      ignored = true;
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.character &&
        fenceMatch[1].length >= fence.length &&
        !fenceMatch[2].trim()
      ) {
        fence = undefined;
      }
    } else if (!ignored && fenceMatch &&
      (fenceMatch[1][0] !== "\x60" || !fenceMatch[2].includes("\x60"))) {
      ignored = true;
      fence = { character: fenceMatch[1][0], length: fenceMatch[1].length };
    } else if (/^(?: {4}|\t)/.test(text)) {
      ignored = true;
    }

    const line: NoteLine = { text, start, end, ignored };
    if (ignored) {
      const previous = ignoredRanges[ignoredRanges.length - 1];
      if (previous && previous[1] === start) previous[1] = end;
      else ignoredRanges.push([start, end]);
    } else {
      const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*$/.exec(text);
      if (heading) {
        line.heading = {
          level: heading[1].length,
          title: heading[2].replace(/[ \t]+#+[ \t]*$/, "").trim(),
          offset: start,
        };
        headings.push(line.heading);
      }
    }
    lines.push(line);
  }

  return { lines, headings, ignoredRanges };
}

function inlineCodeRanges(text: string): Array<[number, number]> {
  return [...text.matchAll(/(\x60+)[\s\S]*?\1/g)]
    .map((match): [number, number] => [match.index, match.index + match[0].length]);
}

function splitTrailingTags(text: string): { text: string; tags: string } {
  const tags = /(?:[ \t]+#[\p{N}\p{L}_/-]+)+[ \t]*$/u.exec(text);
  return tags
    ? { text: text.slice(0, tags.index).trim(), tags: tags[0] }
    : { text: text.trim(), tags: "" };
}

/** A control tag belongs at either end of the question, outside inline code. */
function findCardMarker(text: string, cardTag: string): CardMarker | undefined {
  // Existing list items can be marked without moving their question text.
  text = text.replace(/^ {0,3}(?:[-+*]|\d+[.)])[ \t]+/, "");
  const pattern = new RegExp(
    "(^|[ \\t])#" + escapeRegExp(cardTag) + "(?:[/-](reverse|spaced))?(?=[ \\t]|$)",
    "giu"
  );
  const codeRanges = inlineCodeRanges(text);
  for (const match of text.matchAll(pattern)) {
    const markerStart = match.index + match[1].length;
    if (codeRanges.some(([from, to]) => markerStart >= from && markerStart < to)) continue;
    const before = text.slice(0, match.index).trim();
    const after = splitTrailingTags(" " + text.slice(match.index + match[0].length));
    // Do not turn prose mentioning the tag in the middle of a sentence into a card.
    if (before && after.text) continue;
    const remaining = splitTrailingTags([before, after.text].filter(Boolean).join(" "));
    return {
      question: remaining.text,
      tags: remaining.tags + after.tags,
      kind: (match[2]?.toLowerCase() as "reverse" | "spaced") || "basic",
      prefix: !before,
    };
  }
}

/** Context uses heading text, without control tags, local tags or closing hashes. */
export function headingTitle(heading: Heading, cardTag: string): string {
  return findCardMarker(heading.title, cardTag)?.question ??
    splitTrailingTags(heading.title).text;
}

/**
 * Tagged headings use section boundaries; ordinary questions keep the original
 * paragraph syntax. Existing IDs do not truncate heading sections: old versions
 * often wrote the ID immediately after the first paragraph.
 */
export function parseTaggedCards(
  file: string,
  structure: MarkdownStructure,
  cardTag: string,
  legacyIds: Map<string, number>,
  reservedIds: Set<number> = new Set(),
  reservedLegacyIds: Set<string> = new Set()
): TaggedCardBlock[] {
  const { lines } = structure;
  const candidates: Array<CardMarker & { start: number; marker: number; level: number }> = [];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.ignored) continue;
    const marker = findCardMarker(line.heading?.title ?? line.text, cardTag);
    if (!marker) continue;
    let start = index;
    let level = line.heading?.level ?? -1;

    if (!marker.question) {
      // The standalone marker refers to the immediately preceding paragraph or heading.
      start = index - 1;
      if (start < 0 || !lines[start].text.trim() || lines[start].ignored) continue;
      while (start > 0 && !lines[start].heading) {
        const previous = lines[start - 1];
        if (
          !previous.text.trim() || previous.ignored || previous.heading ||
          /^\s*\^/.test(previous.text) ||
          findCardMarker(previous.text, cardTag)
        ) break;
        start--;
      }
      const questionLines = lines.slice(start, index);
      level = questionLines[0].heading?.level ?? -1;
      marker.question = questionLines.map((questionLine) =>
        questionLine.heading?.title ?? questionLine.text
      ).join("\n").trim();
    }

    if (!marker.question) continue;
    if (!marker.prefix && !line.heading) {
      // Preserve legacy questions spanning a paragraph and ending in a tag.
      while (start > 0) {
        const previous = lines[start - 1];
        if (
          !previous.text.trim() || previous.ignored || previous.heading ||
          /^\s*\^/.test(previous.text) ||
          findCardMarker(previous.text, cardTag)
        ) break;
        start--;
      }
      // A paragraph already started by another card is its answer, not part of this question.
      const previousCard = candidates[candidates.length - 1];
      if (previousCard && start <= previousCard.marker + 1) start = index;
      marker.question = [
        ...lines.slice(start, index).map((questionLine) => questionLine.text),
        marker.question,
      ].join("\n");
    }
    candidates.push({ ...marker, start, marker: index, level });
  }

  const cards: TaggedCardBlock[] = [];
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    if (candidate.kind === "spaced") continue;
    const limit = candidates[index + 1]?.start ?? lines.length;
    const answer: string[] = [];
    let id = -1;
    let legacyBlockId = "";
    let hasBody = false;
    let endOffset = lines[candidate.marker].end;

    for (let lineIndex = candidate.marker + 1; lineIndex < limit; lineIndex++) {
      const line = lines[lineIndex];
      if (line.heading && (candidate.level < 0 || line.heading.level <= candidate.level)) break;
      if (!line.text.trim() && hasBody && candidate.level < 0) break;

      let text = line.text;
      let foundOwnId = false;
      if (!line.ignored) {
        const codeRanges = inlineCodeRanges(text);
        text = text.replace(/(^|[ \t])\^([A-Za-z0-9-]+)(?=[ \t]|$)/g,
          (whole: string, space: string, label: string, offset: number) => {
            const markerOffset = offset + space.length;
            if (codeRanges.some(([from, to]) => markerOffset >= from && markerOffset < to)) return whole;
            const numeric = /^\d{13}$/.test(label);
            const legacy = legacyIds.get(label);
            if (!numeric && legacy === undefined) return whole;
            const reserved = numeric ? reservedIds.has(Number(label)) : reservedLegacyIds.has(label);
            // A registered legacy label wins over a stray numeric migration marker.
            if (!reserved && (id === -1 || (legacy !== undefined && !legacyBlockId))) {
              id = numeric ? Number(label) : legacy;
              legacyBlockId = numeric ? "" : label;
              foundOwnId = true;
            }
            return "";
          });
      }
      // An ID-only line is metadata, not an extra Markdown paragraph break.
      if (text.trim() || !line.text.trim()) answer.push(text);
      if (line.text.trim()) endOffset = line.end;
      if (text.trim()) hasBody = true;
      if (foundOwnId && candidate.level < 0) break;
    }

    const body = answer.join("\n").trim();
    if (!body) continue;
    cards.push({
      question: candidate.question,
      tags: candidate.tags,
      kind: candidate.kind,
      prefix: candidate.prefix,
      headingLevel: candidate.level,
      initialOffset: lines[candidate.start].start,
      endOffset: Math.min(endOffset, file.length),
      answer: body,
      id,
      legacyBlockId,
    });
  }
  return cards;
}
