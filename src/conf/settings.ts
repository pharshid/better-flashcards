import type { CardTheme } from "./themes";

export interface ISettings {
  contextAwareMode: boolean;
  includeFilePath: boolean;
  sourceSupport: boolean;
  codeHighlightSupport: boolean;
  inlineID: boolean;
  contextSeparator: string;
  cardTheme: CardTheme;
  customCardCss: string;
  deck: string;
  folderBasedDeck: boolean;
  flashcardsTag: string;
  inlineSeparator: string;
  inlineSeparatorReverse: string;
  defaultAnkiTag: string;
  ankiConnectPermission: boolean;
  ignoredDirectories: string;
}
