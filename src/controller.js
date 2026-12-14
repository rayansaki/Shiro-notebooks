// Turns: what goes into the prompt, reading the reply's changes, the first version, undo and edits.
import {
    extractBlock, parseLines, applyItems, undoChange, redoChange, notebookFromLines, notebookToText,
    turnPrompt, seedPrompt, handbackPrompt,
} from './notebook.js';
import {
    ctx, settings, setup, chatMeta, setChatMeta, isActive, isReply, getSnap, writeSnap, writeText,
    snapMatches, notebookAt, latestSnapIndex,
} from './state.js';

const LOG = '[Notebook]';

/** UI listens to this: 'change' with { index } for one reply, or nothing for everything. */
export const bus = new EventTarget();
export const emit = (detail = {}) => bus.dispatchEvent(new CustomEvent('change', { detail }));

export const status = { seeding: false, seedError: '', lastSeedRaw: '' };

let gen = null;          // { type, armed } for the main generation in progress
let seedText = null;     // the seed request's text while it runs

// ---------- generation hooks ----------

export function onGenerationStarted(type, _opts, dryRun) {
    if (dryRun) return;
    const t = type || 'normal';
    const meta = chatMeta();
    const wanted = !['quiet', 'impersonate'].includes(t) && settings().enabled && (isActive() || meta?.handback);
    gen = { type: t, armed: wanted };
}

export function onGenerationEnded() { gen = null; }

/** Adds the notebook to the end of the prompt (after Stitch's Tracker and Post History). */
export function onPromptReady(data) {
    if (!data || data.dryRun || !Array.isArray(data.chat)) return;
    if (seedText) {
        // SillyTavern sends quiet requests as a system message; Gemini would fold that into the
        // system instruction and lose the prompt cache, so send the seed request as the user.
        const m = data.chat.find(x => x?.role === 'system' && x.content === seedText);
        if (m) m.role = 'user';
        return;
    }
    if (!gen?.armed) return;
    gen.armed = false;   // once per generation, even if the event fires again
    const c = ctx();
    const meta = chatMeta();
    const s = setup();
    let upto = c.chat.length;
    if (gen.type === 'swipe' && isReply(c.chat[upto - 1])) upto -= 1;
    const at = notebookAt(upto);
    let text = '';
    if (isActive() && at) text = turnPrompt({ title: s.title, char: s.char, pages: s.pages, keep: s.keep, notebook: at.notebook });
    else if (meta?.handback && at) text = handbackPrompt({ char: s.char, notebook: at.notebook });
    if (!text) return;
    appendUser(data.chat, text);
}

function appendUser(chat, text) {
    const last = chat[chat.length - 1];
    if (last?.role === 'user' && typeof last.content === 'string') last.content = `${last.content}\n\n${text}`;
    else if (last?.role === 'user' && Array.isArray(last.content)) last.content.push({ type: 'text', text });
    else chat.push({ role: 'user', content: text });
}

/** Reads the reply's <notebook> block, takes it out of the text and saves the new copy. */
export async function onMessageReceived(index, type) {
    if (['first_message', 'impersonate', 'quiet'].includes(type)) return;
    const c = ctx();
    const meta = chatMeta();
    if (meta?.handback && !isActive()) { await setChatMeta({ handback: false }); }
    const msg = c.chat[index];
    if (!isActive() || !isReply(msg)) return;
    try {
        processReply(index, type);
        await c.saveChat();
        const el = document.querySelector(`#chat .mes[mesid="${index}"]`);
        if (el) c.updateMessageBlock(index, msg);
    } catch (err) {
        console.error(`${LOG} could not read the reply`, err);
    }
    emit({ index });
}

/** Also run when a reply is rendered: a streamed reply may still hold its block. */
export function ensureProcessed(index) {
    const c = ctx();
    const msg = c.chat[index];
    if (!isActive() || !isReply(msg)) return false;
    const block = extractBlock(msg.mes);
    if (!block.found) return false;
    if (snapMatches(getSnap(msg))) {
        // Already read; the text just came back (e.g. a swipe copy). Take the block out again.
        writeText(index, block.text);
        return true;
    }
    processReply(index, 'normal');
    return true;
}

function processReply(index, type) {
    const c = ctx();
    const msg = c.chat[index];
    const s = setup();
    const own = getSnap(msg);
    // Continuing a reply builds on what that reply already changed; anything else starts from the reply before.
    const continuing = type === 'continue' && snapMatches(own);
    const base = continuing ? own.after : (notebookAt(index)?.notebook || []);
    const block = extractBlock(msg.mes);
    const { items, warnings } = parseLines(block.lines, s.pages);
    const { after, changes } = applyItems(base, items);
    const snap = {
        v: 1,
        epoch: chatMeta().epoch,
        after,
        changes: continuing ? mergeChanges(own.changes, changes) : changes,
        warnings: continuing ? [...(own.warnings || []), ...warnings] : warnings,
        sawBlock: block.found || (continuing && own.sawBlock),
        at: Date.now(),
    };
    if (block.found) writeText(index, block.text);
    writeSnap(index, snap);
}

function mergeChanges(a = [], b = []) {
    const out = a.filter(x => !b.some(y => y.key === x.key));
    return [...out, ...b];
}

// ---------- the first version ----------

/** Asks the main model for the first version, from the whole chat so far. */
export async function buildFirstVersion() {
    const c = ctx();
    if (status.seeding) return;
    const s = setup();
    status.seeding = true;
    status.seedError = '';
    emit();
    const prompt = seedPrompt({ title: s.title, char: s.char, pages: s.pages, keep: s.keep });
    seedText = prompt;
    const chatId = c.getCurrentChatId();
    try {
        const raw = await c.generateQuietPrompt({ quietPrompt: prompt, skipWIAN: false, removeReasoning: true });
        status.lastSeedRaw = raw;
        if (c.getCurrentChatId() !== chatId) throw new Error('A different chat was opened while the notebook was being built.');
        const block = extractBlock(raw);
        if (!block.found) throw new Error('The reply had no <notebook> block.');
        const { notebook, warnings } = notebookFromLines(block.lines, s.pages);
        if (!notebook.length) throw new Error('The reply\'s block had no entries the notebook could read.');
        await setChatMeta({
            enabled: true, handback: false, epoch: Date.now(),
            seed: { notebook, warnings, at: Date.now(), afterIndex: c.chat.length - 1 },
        }, { now: true });
        toastr.success(`${s.title}: ${notebook.length} entries.`);
    } catch (err) {
        console.error(`${LOG} first version failed`, err);
        status.seedError = err.message || String(err);
        toastr.error(status.seedError, 'Notebook');
    } finally {
        seedText = null;
        status.seeding = false;
        emit();
    }
}

// ---------- on and off ----------

export async function setEnabled(on) {
    const meta = chatMeta();
    if (!meta?.seed) return;
    // Switching off asks the next reply to put the threads back into IMPORTANT STRINGS.
    await setChatMeta({ enabled: !!on, handback: !on }, { now: true });
    emit();
}

// ---------- undo and hand edits ----------

/** Undoes one change on the newest reply. Older replies are fixed, because later ones build on them. */
export async function undo(index, changeIndex) {
    const c = ctx();
    if (index !== latestSnapIndex()) return;
    const snap = structuredClone(getSnap(c.chat[index]));
    const ch = snap?.changes?.[changeIndex];
    if (!ch || ch.undone) return;
    snap.after = undoChange(snap.after, ch);
    ch.undone = true;
    writeSnap(index, snap);
    await c.saveChat();
    emit({ index });
}

/** Puts an undone change on the newest reply back in. */
export async function redo(index, changeIndex) {
    const c = ctx();
    if (index !== latestSnapIndex()) return;
    const snap = structuredClone(getSnap(c.chat[index]));
    const ch = snap?.changes?.[changeIndex];
    if (!ch || !ch.undone) return;
    snap.after = redoChange(snap.after, ch);
    delete ch.undone;
    writeSnap(index, snap);
    await c.saveChat();
    emit({ index });
}

/** The notebook as text, for the editor. */
export function currentText() {
    const at = notebookAt();
    return at ? notebookToText(at.notebook) : '';
}

/** Saves a hand edit to the newest copy (or the first version when no reply has one yet). */
export async function saveEdit(text) {
    const c = ctx();
    const s = setup();
    const { notebook, warnings } = notebookFromLines(String(text).split(/\r?\n/), s.pages);
    const i = latestSnapIndex();
    if (i >= 0) {
        const snap = structuredClone(getSnap(c.chat[i]));
        snap.after = notebook;
        snap.edited = true;
        writeSnap(i, snap);
        await c.saveChat();
    } else {
        await setChatMeta({ seed: { ...chatMeta().seed, notebook, edited: true } }, { now: true });
    }
    emit();
    return warnings;
}

/** Removes the notebook from this chat. Copies on old replies are ignored from then on. */
export async function removeNotebook() {
    await setChatMeta(null, { now: true });
    emit();
}
