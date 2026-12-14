// The notebook itself: reading the model's lines, applying changes, and writing the prompts.
// Nothing in this file touches SillyTavern, so it can be tested on its own.

/** The pages a new character starts with. Each can be changed in the notebook's Setup. */
export const DEFAULT_PAGES = [
    { id: 'milestones', name: 'Milestones', statuses: ['ticked', 'crossed', 'waiting', 'untried'], guide: 'Goals and firsts the story is working towards, with progress. A line with id goal can say what they add up to (e.g. "4 of 6").' },
    { id: 'deals', name: 'Deals & debts', statuses: ['open', 'claimed', 'settled', 'promise', 'token'], guide: 'Bets, debts, promises and tokens between them. Say who owes whom in the note. Keep settled deals that still matter.' },
    { id: 'projects', name: 'Projects', statuses: ['planned', 'live', 'done', 'dropped'], guide: 'Pranks, schemes and plans, with dates and targets in the note.' },
    { id: 'notes', name: 'Notes', statuses: ['-'], guide: 'Relationship basics and loose ends that fit nowhere else.' },
];

export const DEFAULT_KEEP = 'Current activity';

/** Statuses that mean "remove this entry". */
const REMOVE = new Set(['remove', 'removed', 'delete', 'deleted']);

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const normId = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
export const keyOf = (e) => `${e.page}/${e.id}`;

// ---------- pages ----------

/** Reads the Setup box: one page per line, "id | Name | status, status | what goes on it". */
export function parsePages(text) {
    const pages = [];
    const errors = [];
    String(text || '').split(/\r?\n/).forEach((line, n) => {
        if (!line.trim()) return;
        const p = line.split('|').map(clean);
        const id = normId(p[0]);
        if (!id) { errors.push(`Line ${n + 1}: no page id.`); return; }
        if (pages.some(x => x.id === id)) { errors.push(`Line ${n + 1}: "${id}" is already a page.`); return; }
        const statuses = (p[2] || '-').split(',').map(s => clean(s).toLowerCase()).filter(Boolean);
        pages.push({ id, name: p[1] || id, statuses: statuses.length ? statuses : ['-'], guide: p.slice(3).join(' | ') });
    });
    if (!pages.length) errors.push('Add at least one page.');
    return { pages, errors };
}

export const pagesToText = (pages) => pages.map(p => `${p.id} | ${p.name} | ${p.statuses.join(', ')} | ${p.guide || ''}`.trim()).join('\n');

/** Finds the page a model line names, by id or by name. */
function findPage(pages, raw) {
    const id = normId(raw);
    return pages.find(p => p.id === id) || pages.find(p => normId(p.name) === id) || null;
}

// ---------- reading the model's block ----------

/**
 * Finds the last <notebook> block in a reply. A block the model didn't close runs to the end.
 * Returns { found, lines, text, start, end } where text is the reply without the block.
 */
export function extractBlock(mes) {
    const s = String(mes ?? '');
    const re = /<notebook>([\s\S]*?)(?:<\/notebook>|$)/gi;
    let m, last = null;
    while ((m = re.exec(s))) last = { start: m.index, end: m.index + m[0].length, body: m[1] };
    if (!last) return { found: false, lines: [], text: s };
    // Also take a code fence the model may have wrapped round the block.
    let { start, end } = last;
    const before = s.slice(0, start), after = s.slice(end);
    const fenceBefore = before.match(/```[a-z]*\s*$/i);
    const fenceAfter = after.match(/^\s*```/);
    if (fenceBefore && fenceAfter) { start -= fenceBefore[0].length; end += fenceAfter[0].length; }
    const text = (s.slice(0, start).replace(/\s+$/, '') + '\n\n' + s.slice(end).replace(/^\s+/, '')).trim();
    const lines = last.body.split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^```/.test(l));
    return { found: true, lines, text, start, end };
}

/**
 * Reads lines in the "page | id | status | title | note" format.
 * Returns { items, warnings }. An item is { page, id, status, title, note } or { page, id, remove: true }.
 */
export function parseLines(lines, pages) {
    const items = [];
    const warnings = [];
    for (const raw of lines) {
        const line = raw.replace(/^[-*•]\s+/, '');
        const p = line.split('|').map(clean);
        if (p.length < 3) { if (line.trim()) warnings.push(`Not a notebook line: ${raw}`); continue; }
        if (normId(p[0]) === 'page' && normId(p[1]) === 'id') continue; // the header line
        const page = findPage(pages, p[0]);
        if (!page) { warnings.push(`Unknown page "${p[0]}": ${raw}`); continue; }
        const id = normId(p[1]);
        if (!id) { warnings.push(`No id: ${raw}`); continue; }
        const status = clean(p[2]).toLowerCase() || '-';
        if (REMOVE.has(status)) { items.push({ page: page.id, id, remove: true }); continue; }
        items.push({ page: page.id, id, status, title: p[3] || '', note: p.slice(4).join(' | ') });
    }
    return { items, warnings };
}

// ---------- applying changes ----------

// Curly and straight quotes, case and spacing don't count as a change.
const loose = (s) => String(s ?? '').replace(/[\u2018\u2019\u201b]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
const sameEntry = (a, b) => !!a && !!b && a.status === b.status && loose(a.title) === loose(b.title) && loose(a.note) === loose(b.note);

/**
 * Applies items to a notebook (an array of entries) and returns { after, changes }.
 * A line that leaves out the title or note keeps the old one. Unchanged lines are not counted.
 */
export function applyItems(before, items) {
    const after = before.map(e => ({ ...e }));
    const changes = [];
    for (const it of items) {
        const key = `${it.page}/${it.id}`;
        const i = after.findIndex(e => keyOf(e) === key);
        const old = i >= 0 ? { ...after[i] } : null;
        if (it.remove) {
            if (i < 0) continue;
            after.splice(i, 1);
            changes.push({ key, kind: 'removed', before: old, after: null });
            continue;
        }
        const next = {
            page: it.page, id: it.id,
            status: it.status || old?.status || '-',
            title: it.title || old?.title || it.id,
            note: it.note || (it.title ? '' : old?.note || ''),
        };
        // A line that repeats the title without a note keeps the old note.
        if (!it.note && old && loose(it.title) === loose(old.title)) next.note = old.note;
        if (sameEntry(old, next)) continue;
        if (i >= 0) after[i] = next; else after.push(next);
        const prior = changes.findIndex(c => c.key === key);
        if (prior >= 0) changes.splice(prior, 1);
        changes.push({ key, kind: old ? 'updated' : 'new', before: old, after: { ...next } });
    }
    return { after, changes };
}

/** Puts one change back the way it was. Returns the new notebook. */
export function undoChange(notebook, change) {
    const out = notebook.map(e => ({ ...e }));
    const i = out.findIndex(e => keyOf(e) === change.key);
    if (change.before) {
        if (i >= 0) out[i] = { ...change.before }; else out.push({ ...change.before });
    } else if (i >= 0) out.splice(i, 1);
    return out;
}

/** Puts an undone change back in. Returns the new notebook. */
export function redoChange(notebook, change) {
    const out = notebook.map(e => ({ ...e }));
    const i = out.findIndex(e => keyOf(e) === change.key);
    if (change.after) {
        if (i >= 0) out[i] = { ...change.after }; else out.push({ ...change.after });
    } else if (i >= 0) out.splice(i, 1);
    return out;
}

/** Reads a whole notebook (the seed run, or a hand edit). Later lines for the same entry win. */
export function notebookFromLines(lines, pages) {
    const { items, warnings } = parseLines(lines, pages);
    const { after } = applyItems([], items.filter(i => !i.remove));
    // Keep page order, then the order the lines came in.
    const order = pages.map(p => p.id);
    after.sort((a, b) => order.indexOf(a.page) - order.indexOf(b.page));
    return { notebook: after, warnings };
}

export const entryLine = (e) => [e.page, e.id, e.status || '-', e.title || '', e.note || ''].join(' | ').replace(/\s\|\s$/, '');
export const notebookToText = (nb) => nb.map(entryLine).join('\n');

// ---------- prompts ----------

function pageList(pages) {
    return pages.map(p => `- ${p.id} (${p.name}): status ${p.statuses.join(', ')}. ${p.guide || ''}`.trim()).join('\n');
}

function keepRule(keep) {
    const k = clean(keep);
    return k
        ? `In the tracker, IMPORTANT STRINGS holds only these lines: ${k}. Everything else is in the notebook, so don't repeat it there.`
        : 'In the tracker, leave IMPORTANT STRINGS out: everything it used to hold is in the notebook.';
}

/** The text added to the end of the prompt on each turn while the notebook is on. */
export function turnPrompt({ title, char, pages, keep, notebook }) {
    return `[${title.toUpperCase()}
For this chat, ${char}'s notebook keeps the ongoing threads instead of the tracker. This is the notebook as it stands (one entry per line: page | id | status | title | note):
<notebook_now>
${notebookToText(notebook) || '(empty)'}
</notebook_now>

Pages:
${pageList(pages)}

Notebook rules for this reply:
1. ${keepRule(keep)}
2. After the tracker, as the very last thing in your reply, write a <notebook> block with only the entries this reply changed: a new entry, a new status or an updated note. Write each changed entry as a full line in the same format.
3. To take an entry out, write: page | id | remove
4. Don't repeat entries that haven't changed. If nothing changed, leave the block out.
5. Keep existing ids exactly as they are; give a new entry a short lowercase id.
6. Notes: at most 15 words, plain facts with days or times where known, only what the story has reached or scheduled. Plain, non-graphic wording; never quote dialogue.
7. Lines with the id margin are ${char}'s own scribbles in the margin of that page, in ${char}'s own voice. Change one only when something on that page shifts the mood.

Example:
<notebook>
projects | example_id | done | Short title | What happened, with the day.
</notebook>]`;
}

/** The one-off request that builds the first version from the chat so far. */
export function seedPrompt({ title, char, pages, keep }) {
    const k = clean(keep);
    return `[OOC: Pause the roleplay. Don't write any story, scene line or tracker this time.

Build the first version of "${title}" from everything you know about this chat: the character card, the summaries and the messages so far. It keeps ${char}'s ongoing threads instead of the tracker's IMPORTANT STRINGS${k ? ` (except ${k}, which stay in the tracker)` : ''}.

Reply with only this block:

<notebook>
page | id | status | title | note
</notebook>

One line per entry.
- page: one of ${pages.map(p => p.id).join(', ')}
- id: a short lowercase name that stays the same from now on
- title: a few plain words
- note: optional, 15 words at most, plain facts with times or days where known

Pages and statuses:
${pageList(pages)}

Also write at most one margin line for each page, as page | margin | - | text: a short line in ${char}'s own voice, as if scribbled in the margin of that page. Leave it out if nothing fits.

Rules:
- Only what the story has actually reached or scheduled. Don't invent anything.
- Plain, non-graphic wording, the same as in the tracker.
- No quoted dialogue.
- Nothing else before or after the block.]`;
}

/** Added once after the notebook is switched off, so the tracker gets its threads back. */
export function handbackPrompt({ char, notebook }) {
    return `[NOTEBOOK SWITCHED OFF
${char}'s notebook is no longer used in this chat. In this reply's tracker, write IMPORTANT STRINGS in full again, carrying over every thread from the notebook that still matters:
<notebook_now>
${notebookToText(notebook) || '(empty)'}
</notebook_now>
Don't write a <notebook> block.]`;
}
