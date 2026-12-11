# Cards from nested headings

Keep your existing note structure and add `#card` to the headings you want to study. The heading is the question; the content below it is the answer.

## Marking questions and answers

Both placements work:

```markdown
## Ingredients #card
- Rice
- Milk

## #card Preparation
1. Soak the rice.

2. Cook it slowly.
```

A heading card includes the whole section, even when its answer contains blank lines, bullet lists, numbered lists, or untagged subheadings. Its answer ends before the next heading at the same or a higher level, or before another marked card begins. A tagged subheading creates its own card and ends the preceding card's answer.

```markdown
# Biology

## Cells #card
Cells are the basic units of life.

### Structure
- A membrane surrounds the cell.
- The cytoplasm contains its components.

## Tissues
This section is outside the Cells card.
```

The Cells answer includes the Structure subheading and its list. Tissues does not become a card until you mark it.

Plain question lines still work with `#card` before or after the question. The existing separate-line marker also works:

```markdown
What is the capital of France?
#card
Paris.
```

For plain questions, a blank line ends the answer. Use a heading question when an answer needs several paragraphs or list items separated by blank lines. You can also mark an existing list question, such as `- #card Question` or `- Question #card`. Multiline questions can keep the tag on their final line or on its own following line. Reversed cards use `#card-reverse` or `#card/reverse` in the same way. If you have configured a different **Flashcards #tag**, use that tag in place of `#card`.

## Automatic question context

With **Context-aware mode** enabled, the card question includes the headings that contain it. Heading levels can be skipped: an H3 inside an H1 still receives that H1 as context. Headings from an earlier, unrelated section are not included.

**File path in context** adds the note's path above the question. A note at `notes/recipe.md` displays `notes / recipe`; the `.md` extension is omitted. The path is relative to the vault, so no computer-specific directory is shown. Ancestor headings and the question use the configured context separator, whose default is ` > `.

Both settings are enabled by default. Turn off **File path in context** to keep heading context without the path. Turn off **Context-aware mode** to show only the question. Path context works independently of **Source support** and does not require a different Anki note type.

## Persian recipe example

Save the following as `notes/recipe.md`. A ready-to-use example is also available in the test vault at [notes/recipe.md](test-vault/notes/recipe.md).

```markdown
# مراحل درست کردن شیر برنج

## مواد لازم #card
- برنج: ۱ پیمانه
- شیر: ۱ لیتر
- شکر: ۳/۴ پیمانه
- آب: ۲ پیمانه
- گلاب: ۲ قاشق غذاخوری (اختیاری)
- دارچین یا خلال بادام برای تزیین (اختیاری)

## #card مراحل تهیه
1. **خیساندن برنج:** برنج را بشویید و حداقل ۲ ساعت در آب خیس کنید تا نرم شود.

2. **پخت برنج:** برنج خیس‌خورده را همراه با آب در قابلمه بریزید و روی حرارت ملایم بپزید.

3. **اضافه کردن شیر:** شیر را اضافه کنید و مرتب هم بزنید تا ته نگیرد.

4. **افزودن شکر:** شکر را کم‌کم اضافه کنید و هم بزنید تا حل شود.

### نکته
حرارت را ملایم نگه دارید و هم زدن را فراموش نکنید.

## نگهداری
این بخش کارت نیست.
```

This produces two cards:

| Card | Path title | Question context | Answer |
| --- | --- | --- | --- |
| Ingredients | `notes / recipe` | مراحل درست کردن شیر برنج > مواد لازم | All six ingredient bullets |
| Preparation | `notes / recipe` | مراحل درست کردن شیر برنج > مراحل تهیه | All four numbered steps and the نکته subheading with its text |

The `#card` marker is omitted from the question. The original Persian text, list structure, emphasis, and paragraph breaks are preserved in the answer. The untagged نگهداری section is outside both cards.

## Generating and updating

Open Anki with AnkiConnect, then run **Better Flashcards: Generate for the current file** in Obsidian. Use **Generate for all files in vault** when you want to process the whole vault.

The plugin writes an Anki ID below each generated answer. Keep these IDs and any legacy `^q-...` labels in place so later generation updates the same Anki note. Editing an answer or changing its context updates its content while retaining the existing note ID and review history. Moving a note to another folder updates the displayed path on the next generation; your existing folder-based deck setting still controls the deck.

If an older version placed a heading card's ID after only the first paragraph or numbered step, leave it there. Generation now includes the rest of that heading section and updates the existing card. IDs belonging to inline or cloze cards inside the answer remain separate. ID markers are omitted from the rendered answer, while examples inside code fences stay literal.
