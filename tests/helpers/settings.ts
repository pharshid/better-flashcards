import { ISettings } from "src/conf/settings";
import { minimalCss } from "src/conf/themes";

export function createSettings(overrides: Partial<ISettings> = {}): ISettings {
  return {
    contextAwareMode: false,
    includeFilePath: false,
    sourceSupport: false,
    codeHighlightSupport: true,
    inlineID: false,
    contextSeparator: " > ",
    cardTheme: "anki",
    customCardCss: minimalCss,
    deck: "Default",
    folderBasedDeck: false,
    flashcardsTag: "card",
    inlineSeparator: "::",
    inlineSeparatorReverse: ":::",
    defaultAnkiTag: "",
    ankiConnectPermission: false,
    ignoredDirectories: "",
    ...overrides,
  };
}
