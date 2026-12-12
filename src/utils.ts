/** Decode a vault link path without failing on literal percent characters. */
export function decodeMediaPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Anki stores media in one flat directory, strips source folder paths, and
 * normalizes media filenames to lowercase. Give each source note + vault path
 * a deterministic, safe, unique filename
 * so the HTML reference always matches the file Anki actually stores.
 */
export function getAnkiMediaFilename(linkPath: string, sourcePath = ""): string {
  const normalizedPath = decodeMediaPath(linkPath)
    .replace(/\\/g, "/")
    .split(/[?#]/, 1)[0];
  const basename = normalizedPath.split("/").pop() || "media";
  const safeBasename = [...basename]
    .map((character) => {
      const code = character.charCodeAt(0);
      return /[<>:"/\\|?*]/.test(character) || code < 32 ? "_" : character;
    })
    .join("")
    .slice(-100)
    .toLowerCase();
  const input = `${sourcePath.replace(/\\/g, "/")}\u0000${normalizedPath}`;
  let first = 2166136261;
  let second = 2246822519;
  for (let index = 0; index < input.length; index++) {
    const code = input.charCodeAt(index);
    first = Math.imul(first ^ code, 16777619) >>> 0;
    second = Math.imul(second ^ code, 3266489917) >>> 0;
  }
  return `bf-${first.toString(16).padStart(8, "0")}${second.toString(16).padStart(8, "0")}-${safeBasename}`;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

export function arraysEqual(a: string[], b: string[]) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (a.length !== b.length) return false;

  a.sort();
  b.sort();

  for (let i = 0; i < a.length; ++i) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function escapeMarkdown(string: string, skips: string[] = []) {
  const replacements: Array<[RegExp, string, string]> = [
    // [/\*/g, "\\*", "asterisks"],
    [/#/g, "#", "number signs"],
    // [/\//g, "\\/", "slashes"],
    [/\\/g, "\\\\", "backslash"],
    [/\(/g, "\\(", "parentheses"],
    [/\)/g, "\\)", "parentheses"],
    [/\[/g, "\\[", "square brackets"],
    [/\]/g, "\\]", "square brackets"],
    [/</g, "&lt;", "angle brackets"],
    [/>/g, "&gt;", "angle brackets"],
    [/_/g, "\\_", "underscores"],
  ];

  return replacements.reduce(function (
    s: string,
    replacement: [RegExp, string, string]
  ) {
    const name = replacement[2];
    return name && skips.indexOf(name) !== -1
      ? s
      : s.replace(replacement[0], replacement[1]);
  }, string);
}


  export function escapeRegExp(str: string) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); // $& means the whole matched string
  }