# Card appearance

Better Flashcards 1.2.4 adds appearance settings for Anki note types directly in Obsidian.

## Choose a theme

1. Open Anki with AnkiConnect enabled.
2. Open **Settings > Better Flashcards > Card appearance** in Obsidian.
3. Choose **Minimal**, **Modern**, **Obsidian**, or **Custom CSS**.
4. To change existing cards, click **Apply theme to Anki**. You do not need to regenerate cards.

| Theme | Appearance |
| --- | --- |
| Minimal | Neutral colors, no bright tag pills, simple typography and reduced visual noise. |
| Modern | Rounded surface, blue accents and subtle rounded tags. |
| Obsidian | Muted violet accent, understated tags, and Obsidian-inspired light and dark palettes. |
| Custom CSS | Complete stylesheet editable in the settings text area. |
| Keep Anki styling | Default. Does not replace existing CSS; new note types use the original plugin stylesheet. |

The presets support light/dark mode, inline and block code, tables, lists, cloze highlights, source links, and mixed-language paragraphs. On current Anki webviews that support the CSS `:has()` selector, the original template's tags move to the upper corner of the card. Older webviews keep understated tags in their original position.

## Custom CSS

Select **Custom CSS** and paste a complete stylesheet into the editor. It starts with the Minimal stylesheet so you can edit the colors, typography, spacing and tags. CSS is stored exactly as typed; blank custom CSS cannot be applied. Click **Apply theme to Anki** when you are ready.

Custom CSS affects appearance only. If your stylesheet relies on specific custom HTML classes, those classes must already exist in your Anki Front/Back templates. Templates can still be edited in Anki's **Tools > Manage Note Types > Cards**. Keep the required field names.

## Existing cards and customizations

The selected theme is used when Better Flashcards creates a new note type. Routine generation and changing the dropdown do not rewrite CSS on an existing note type. Applying the theme explicitly replaces the stylesheet on all existing plugin-managed note types, including basic, reversed, cloze, spaced, source and code variants. Unrelated note types are excluded.

The action changes only CSS, not note fields, card templates, contents, note IDs, card IDs or scheduling. It reports successful, unchanged, and failed note types. Save a copy of your previous custom CSS before applying a theme; selecting **Keep Anki styling** later preserves the current appearance but does not restore an earlier stylesheet.

If no plugin note types exist, generate cards normally to create them with the selected theme. If Anki is not connected, reopen Anki and retry the apply button.
