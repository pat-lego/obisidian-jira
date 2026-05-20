'use strict';

const obsidian = require('obsidian');
const fs = require('fs');
const nodePath = require('path');

const JIRA_CHAR_LIMIT = 32767;
const EXTRACT_THRESHOLD = 300;

// ---------------------------------------------------------------------------
// Conversion logic (mirrors obsidian_to_jira.py)
// ---------------------------------------------------------------------------

function convertInline(line) {
    // Bold **text** / __text__ → *text*
    line = line.replace(/\*\*(.+?)\*\*/g, '*$1*');
    line = line.replace(/__(.+?)__/g, '*$1*');
    // Italic single *text* / _text_ → _text_  (skip if already bold)
    line = line.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '_$1_');
    line = line.replace(/(?<!_)_(?!_)(.+?)(?<!_)_(?!_)/g, '_$1_');
    // Inline code `code` → {{code}}
    line = line.replace(/`([^`]+)`/g, '{{$1}}');
    // Obsidian image embeds  ![[img.png]] or ![[img.png|size]] → !img.png!
    line = line.replace(/!\[\[([^\]|]+?)(?:\|[^\]]*?)?\]\]/g, (_, p) => `!${nodePath.basename(p)}!`);
    // Standard markdown images  ![alt](path) → !filename!
    line = line.replace(/!\[.*?\]\((.+?)\)/g, (_, p) => `!${nodePath.basename(p)}!`);
    // Links  [text](url) → [text|url]
    line = line.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '[$1|$2]');
    // Obsidian internal links  [[note|alias]] → alias  /  [[note]] → note
    line = line.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2');
    line = line.replace(/\[\[([^\]]+)\]\]/g, '$1');
    return line;
}

function convertListLine(line) {
    let m = line.match(/^( *)[-*+] (.*)$/);
    if (m) {
        const depth = Math.floor(m[1].length / 2) + 1;
        return '*'.repeat(depth) + ' ' + m[2];
    }
    m = line.match(/^( *)\d+\. (.*)$/);
    if (m) {
        const depth = Math.floor(m[1].length / 2) + 1;
        return '#'.repeat(depth) + ' ' + m[2];
    }
    return null;
}

function convert(content) {
    const lines = content.split('\n');
    const output = [];
    const imageNames = [];
    let inCode = false;
    let codeLang = '';
    let inQuote = false;
    let quoteLines = [];

    function flushQuote() {
        if (quoteLines.length) {
            output.push('{quote}', ...quoteLines, '{quote}');
            quoteLines = [];
        }
        inQuote = false;
    }

    for (const line of lines) {
        const fenceMatch = line.trim().match(/^```(\w*)$/);

        if (fenceMatch && !inCode) {
            inCode = true;
            codeLang = fenceMatch[1];
            if (inQuote) flushQuote();
            output.push(`{code${codeLang ? `:language=${codeLang}` : ''}}`);
            continue;
        }

        if (inCode) {
            if (line.trim() === '```') { inCode = false; output.push('{code}'); }
            else output.push(line);
            continue;
        }

        if (line.startsWith('> ')) {
            inQuote = true;
            quoteLines.push(convertInline(line.slice(2)));
            continue;
        } else if (inQuote) {
            flushQuote();
        }

        const headerMatch = line.match(/^(#{1,6}) (.+)$/);
        if (headerMatch) {
            output.push(`h${headerMatch[1].length}. ${convertInline(headerMatch[2])}`);
            continue;
        }

        if (/^---+$/.test(line.trim())) { output.push('----'); continue; }

        const listText = convertListLine(line);
        if (listText !== null) { output.push(convertInline(listText)); continue; }

        // Collect image references
        for (const m of line.matchAll(/!\[\[([^\]|]+?)(?:\|[^\]]*?)?\]\]/g))
            imageNames.push(nodePath.basename(m[1]));
        for (const m of line.matchAll(/!\[.*?\]\((.+?)\)/g))
            imageNames.push(nodePath.basename(m[1]));

        output.push(convertInline(line));
    }

    if (inQuote) flushQuote();
    if (inCode) output.push('{code}');

    return { jiraText: output.join('\n'), imageNames };
}

function blockFilename(content, counter, noteName) {
    const first = (content.trim().split('\n')[0] || '');
    const tm = first.match(/^"([^"]+)"/);
    if (tm) {
        const raw = tm[1];
        if (/^\d+\.\d+\.\d+\.\d+/.test(raw)) return `http-thread-${counter}.txt`;
        const clean = raw.replace(/[^\w-]/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '').slice(0, 60);
        return `${clean}.txt`;
    }
    return `${noteName}-block-${counter}.txt`;
}

function extractLargeBlocks(jiraText, noteName) {
    const extractedBlocks = [];
    const usedNames = new Set();
    let counter = 0;

    const updated = jiraText.replace(/(\{code(?::[^\}]*)?\})([\s\S]*?)(\{code\})/g, (match, open, content) => {
        if (content.trim().length <= EXTRACT_THRESHOLD) return match;
        counter++;
        let filename = blockFilename(content, counter, noteName);
        const base = filename.replace(/\.txt$/, '');
        let n = 1;
        while (usedNames.has(filename)) { filename = `${base}-${n++}.txt`; }
        usedNames.add(filename);
        extractedBlocks.push({ filename, content: content.trim() });
        return `[^${filename}]`;
    });

    return { updated, extractedBlocks };
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

class JiraExportPlugin extends obsidian.Plugin {
    async onload() {
        this.addCommand({
            id: 'export-to-jira',
            name: 'Export current note to JIRA',
            callback: () => this.run(),
        });
        this.addRibbonIcon('file-up', 'Export to JIRA', () => this.run());
    }

    async run() {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== 'md') {
            new obsidian.Notice('Open a markdown note first.');
            return;
        }

        const content = await this.app.vault.read(file);
        const noteName = file.basename;
        const vaultRoot = this.app.vault.adapter.basePath;
        const noteDir = nodePath.join(vaultRoot, nodePath.dirname(file.path));
        const exportDir = nodePath.join(noteDir, `${noteName}_jira`);

        const { jiraText, imageNames } = convert(content);
        const { updated, extractedBlocks } = extractLargeBlocks(jiraText, noteName);

        // Resolve images (deduplicated)
        const imageAttachments = [];
        for (const imgName of [...new Set(imageNames)]) {
            const src = this.resolveFile(imgName, noteDir, vaultRoot);
            if (src) imageAttachments.push({ filename: imgName, srcPath: src });
        }

        // Write main JIRA text to _jira.txt
        const jiraTxtPath = nodePath.join(noteDir, `${noteName}_jira.txt`);
        fs.writeFileSync(jiraTxtPath, updated, 'utf8');

        // Write all attachments to exportDir immediately
        const allAttachments = [...imageAttachments, ...extractedBlocks];
        if (allAttachments.length > 0) {
            fs.mkdirSync(exportDir, { recursive: true });
            for (const img of imageAttachments)
                fs.copyFileSync(img.srcPath, nodePath.join(exportDir, img.filename));
            for (const blk of extractedBlocks)
                fs.writeFileSync(nodePath.join(exportDir, blk.filename), blk.content, 'utf8');
        }

        new JiraExportModal(this.app, { updated, noteName, exportDir, allAttachments, jiraTxtPath }).open();
    }

    resolveFile(name, noteDir, vaultRoot) {
        const direct = nodePath.join(noteDir, name);
        if (fs.existsSync(direct)) return direct;
        return this.walkFind(vaultRoot, name);
    }

    walkFind(dir, name) {
        try {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                if (entry.name.startsWith('.')) continue;
                const full = nodePath.join(dir, entry.name);
                if (entry.isDirectory()) {
                    const hit = this.walkFind(full, name);
                    if (hit) return hit;
                } else if (entry.name === name) {
                    return full;
                }
            }
        } catch (_) { /* skip unreadable dirs */ }
        return null;
    }
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

class JiraExportModal extends obsidian.Modal {
    constructor(app, data) {
        super(app);
        this.data = data;
    }

    onOpen() {
        const { contentEl } = this;
        const { updated, noteName, exportDir, allAttachments, jiraTxtPath } = this.data;
        const charCount = updated.length;
        const overLimit = charCount > JIRA_CHAR_LIMIT;

        contentEl.addClass('jira-export-modal');

        contentEl.createEl('h2', { text: `Export to JIRA — ${noteName}` });

        // Char count
        contentEl.createEl('p', {
            text: `${charCount.toLocaleString()} / ${JIRA_CHAR_LIMIT.toLocaleString()} characters`,
            cls: overLimit ? 'jira-count jira-over' : 'jira-count jira-ok',
        });
        if (overLimit) {
            contentEl.createEl('p', {
                text: 'Still over the limit — split this note into multiple JIRA comments.',
                cls: 'jira-warn',
            });
        }

        // Markup textarea
        const textarea = contentEl.createEl('textarea', { cls: 'jira-textarea' });
        textarea.value = updated;
        textarea.rows = 16;
        textarea.readOnly = true;

        // Copy button
        const copyBtn = contentEl.createEl('button', { text: 'Copy markup', cls: 'mod-cta jira-copy-btn' });
        copyBtn.addEventListener('click', async () => {
            await navigator.clipboard.writeText(updated);
            copyBtn.textContent = 'Copied!';
            setTimeout(() => { copyBtn.textContent = 'Copy markup'; }, 2000);
        });

        // Attachments list
        if (allAttachments.length > 0) {
            contentEl.createEl('p', {
                text: `${allAttachments.length} attachment${allAttachments.length > 1 ? 's' : ''} ready in ${nodePath.basename(exportDir)}/`,
                cls: 'jira-attach-hint',
            });
            const list = contentEl.createEl('ul', { cls: 'jira-attach-list' });
            for (const a of allAttachments)
                list.createEl('li', { text: a.filename });
        }

        // Cleanup section
        const footer = contentEl.createDiv({ cls: 'jira-footer' });
        const cleanupLabel = footer.createEl('label', { cls: 'jira-cleanup-label' });
        const checkbox = cleanupLabel.createEl('input', { type: 'checkbox' });
        cleanupLabel.appendText(' Delete generated files when done');

        const doneBtn = footer.createEl('button', { text: 'Done', cls: 'mod-cta' });
        doneBtn.addEventListener('click', () => {
            if (checkbox.checked) {
                try {
                    if (fs.existsSync(jiraTxtPath))
                        fs.rmSync(jiraTxtPath, { force: true });
                    if (fs.existsSync(exportDir))
                        fs.rmSync(exportDir, { recursive: true, force: true });
                    new obsidian.Notice(`Cleaned up: ${nodePath.basename(jiraTxtPath)} and ${nodePath.basename(exportDir)}/`);
                } catch (e) {
                    new obsidian.Notice(`Cleanup failed: ${e.message}`);
                }
            }
            this.close();
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

module.exports = JiraExportPlugin;
