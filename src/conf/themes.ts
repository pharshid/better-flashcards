export type CardTheme = "anki" | "minimal" | "modern" | "obsidian" | "custom";

export const themeOptions: Record<CardTheme, string> = {
  anki: "Keep Anki styling",
  minimal: "Minimal",
  modern: "Modern",
  obsidian: "Obsidian",
  custom: "Custom CSS",
};

type Palette = {
  bg: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  soft: string;
  code: string;
  surface: string;
};

function variables(palette: Palette): string {
  return Object.entries(palette).map(([name, value]) => `  --bf-${name}: ${value};`).join("\n");
}

function makeTheme(name: string, light: Palette, dark: Palette, layout: string): string {
  return `/* Better Flashcards: ${name} */
.card {
${variables(light)}
  box-sizing: border-box;
  background: var(--bf-bg);
  color: var(--bf-text);
  font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans", Tahoma, Arial, sans-serif;
  font-size: 19px;
  line-height: 1.65;
  text-align: start;
  margin: 0;
  padding: clamp(16px, 5vw, 36px);
  overflow-wrap: anywhere;
}
.nightMode, .night_mode, .nightMode .card, .night_mode .card {
${variables(dark)}
}
.card #qa {
  position: relative;
  box-sizing: border-box;
  max-width: 720px;
  margin: 0 auto;
}
.card #qa:has(> .tags) { padding-top: 2.8rem; }
.card p { margin: 0 0 0.9em; }
.card h1, .card h2, .card h3, .card h4, .card h5, .card h6 {
  font-size: 1.15em;
  line-height: 1.4;
  font-weight: 650;
  margin: 1.1em 0 0.5em;
}
.card p, .card li, .card h1, .card h2, .card h3, .card blockquote {
  unicode-bidi: plaintext;
}
.card ul, .card ol { padding-inline-start: 1.5em; margin: 0.6em 0 1em; }
.card li { margin: 0.35em 0; }
.card a { color: var(--bf-accent); text-decoration-thickness: 1px; }
.card img { max-width: 100%; height: auto; }
.card hr { border: 0; border-top: 1px solid var(--bf-line); margin: 1.5em 0; }
.card hr#answer { margin: 1.6em 0; }
.card blockquote {
  margin: 1em 0;
  padding: 0.35em 0.8em;
  border-inline-start: 3px solid var(--bf-accent);
  color: var(--bf-muted);
}
.card code, .card pre {
  font-family: ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 0.9em;
  direction: ltr;
}
.card :not(pre) > code {
  background: var(--bf-code);
  color: var(--bf-text);
  padding: 0.12em 0.35em;
  border-radius: 4px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.card pre {
  padding: 0.9em;
  overflow-x: auto;
  text-align: left;
  background: var(--bf-code);
  border-radius: 7px;
  white-space: pre;
}
.card pre code { padding: 0; background: transparent; }
.card table { border-collapse: collapse; max-width: 100%; }
.card th, .card td { border: 1px solid var(--bf-line); padding: 0.35em 0.6em; }
.card small { color: var(--bf-muted); font-size: 0.76em; }
.card #qa > p[dir="auto"]:first-child {
  color: var(--bf-muted);
  font-size: 0.8em;
  font-weight: 600;
  margin-bottom: 1.2em;
}
.card .tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35em;
  margin: 0.6em 0;
  font-size: 0.68em;
  color: var(--bf-muted);
}
.card #qa:has(> .tags) > .tags {
  position: absolute;
  top: 0;
  inset-inline-end: 0;
  justify-content: flex-end;
  max-width: 100%;
  max-height: 2.5rem;
  overflow: auto;
  margin: 0;
}
.card .tags:empty { display: none; }
.card .tag {
  display: inline-block;
  color: var(--bf-muted);
  background: var(--bf-soft);
  border: 1px solid var(--bf-line);
  padding: 0.12em 0.6em;
  border-radius: 5px;
  font-weight: 500;
  text-decoration: none;
  cursor: default;
}
.card .tag::before { content: "#"; opacity: 0.7; }
.card .cloze { font-weight: 700; color: var(--bf-accent); }
${layout}
@media (max-width: 420px) {
  .card { font-size: 17px; padding: 16px; }
}
`;
}

export const minimalCss = makeTheme(
  "Minimal",
  { bg: "#fafafa", text: "#24272b", muted: "#626971", line: "#d9dde1", accent: "#355f82", soft: "#edf0f2", code: "#eceff1", surface: "#ffffff" },
  { bg: "#202124", text: "#e5e7eb", muted: "#a5adb7", line: "#3d424a", accent: "#a5c8e8", soft: "#2b3036", code: "#2c3138", surface: "#26282c" },
  ".card #qa { max-width: 680px; }\n.card .tag { border: 0; background: transparent; }"
);

export const modernCss = makeTheme(
  "Modern",
  { bg: "#eef2f6", text: "#1e293b", muted: "#52647b", line: "#ccd7e4", accent: "#155e9d", soft: "#e0eaf5", code: "#e8eef5", surface: "#ffffff" },
  { bg: "#141b24", text: "#e6edf6", muted: "#a2b2c7", line: "#364456", accent: "#90c7ff", soft: "#27384c", code: "#273445", surface: "#1c2633" },
  ".card #qa { background: var(--bf-surface); border: 1px solid var(--bf-line); border-radius: 16px; padding: 1.4rem; }\n.card #qa:has(> .tags) { padding-top: 3.3rem; }\n.card #qa:has(> .tags) > .tags { top: 0.65rem; inset-inline-end: 1.4rem; }\n.card .tag { border-radius: 99px; }"
);

export const obsidianCss = makeTheme(
  "Obsidian",
  { bg: "#f6f5f8", text: "#2e2938", muted: "#62596f", line: "#ddd6e7", accent: "#654b9c", soft: "#ede7f6", code: "#e9e5ed", surface: "#ffffff" },
  { bg: "#1e1e22", text: "#e1dfe8", muted: "#aaa3b7", line: "#3b3545", accent: "#c5b0ee", soft: "#30293b", code: "#292631", surface: "#24232a" },
  ".card #qa { max-width: 700px; }\n.card .tag { border-radius: 6px; }\n.card h1, .card h2, .card h3 { letter-spacing: -0.015em; }"
);

/** Undefined means leave existing styles alone and use the original CSS for new models. */
export function getThemeCss(theme: CardTheme, customCss = ""): string | undefined {
  switch (theme) {
    case "minimal": return minimalCss;
    case "modern": return modernCss;
    case "obsidian": return obsidianCss;
    case "custom": return typeof customCss === "string" && customCss.trim() ? customCss : undefined;
    default: return undefined;
  }
}
