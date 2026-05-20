# obsidian-to-jira

An [Obsidian](https://obsidian.md) plugin that converts the current note from Markdown to [JIRA Wiki Markup](https://jira.atlassian.com/secure/WikiRendererHelpAction.jspa?section=all) and packages any attachments (images + large code blocks) for upload.

---

## Features

- Converts Markdown headings, bold, italic, inline code, links, images, lists, blockquotes, and fenced code blocks to their JIRA equivalents.
- Automatically extracts large code blocks (> 300 characters) into separate `.txt` attachment files so the JIRA description stays under the 32 767-character field limit.
- Copies referenced images into the same attachment folder.
- Writes the converted markup to a `<note>_jira.txt` file next to your note for easy reference.
- Shows the character count against the JIRA limit and warns when you are over.
- **Cleanup checkbox** — tick "Delete generated files when done" before closing the modal and the plugin removes both `<note>_jira.txt` and the `<note>_jira/` attachments folder.

---

## Installation

### Manual (recommended for private/local plugins)

1. Copy this repository's three files into your vault's plugin folder:

   ```
   <vault>/.obsidian/plugins/obsidian-to-jira/
   ├── main.js
   ├── manifest.json
   └── styles.css
   ```

2. In Obsidian open **Settings → Community plugins**, disable Safe Mode if prompted, then enable **Export to JIRA** in the installed plugins list.

### From source

```bash
git clone git@github.com:pat-lego/obisidian-jira.git
cp -r obisidian-jira <vault>/.obsidian/plugins/obsidian-to-jira
```

Reload Obsidian and enable the plugin as above.

---

## Usage

1. Open the Markdown note you want to export.
2. Click the **file-up** ribbon icon, or run the command palette entry **Export current note to JIRA**.
3. The **Export to JIRA** modal opens:
   - The converted JIRA markup is displayed in a read-only textarea.
   - The character count is shown in green (within limit) or red (over limit).
   - If any attachments were generated they are listed below the textarea and already written to `<note>_jira/` next to your note.
4. Click **Copy markup** to copy the text to the clipboard, then paste it into the JIRA description field.
5. Upload the files in `<note>_jira/` as JIRA attachments.
6. Tick **Delete generated files when done** if you no longer need the exported files, then click **Done**.

---

## How the conversion works

| Markdown | JIRA Wiki Markup |
|---|---|
| `# H1` … `###### H6` | `h1.` … `h6.` |
| `**bold**` / `__bold__` | `*bold*` |
| `*italic*` / `_italic_` | `_italic_` |
| `` `inline code` `` | `{{inline code}}` |
| `[text](url)` | `[text\|url]` |
| `![[image.png]]` / `![alt](image.png)` | `!image.png!` |
| `[[note\|alias]]` / `[[note]]` | `alias` / `note` |
| `- item` / `* item` (nested) | `* item` (depth via `*` repetition) |
| `1. item` (nested) | `# item` (depth via `#` repetition) |
| `> blockquote` | `{quote}…{quote}` |
| ` ```lang ` fenced block | `{code:language=lang}…{code}` |
| `---` | `----` |

### Large code block extraction

Any fenced code block whose content exceeds 300 characters is pulled out of the markup and saved as a separate `.txt` file in `<note>_jira/`. The placeholder `[^filename.txt]` is inserted in its place — this is JIRA's syntax for referencing an attachment inline.

File names are derived from the first line of the block: if it looks like a thread name (e.g. `"sling-default-5-com.adobe…"`), that is sanitised into the file name. HTTP thread names produce `http-thread-N.txt`. Anything else falls back to `<note>-block-N.txt`.

---

## Requirements

- Obsidian **0.15.0** or later.
- Desktop only (uses Node.js `fs` and `path` — not available in the mobile app).
