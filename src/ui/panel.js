// The notebook window: the pages, the editor, and Setup.
import { FloatingWindow, esc } from './window.js';
import { ctx, settings, saveSettings, setup, saveSetup, chatMeta, isSoloChat, isActive, notebookAt, getSnap, latestSnapIndex } from '../state.js';
import { status, buildFirstVersion, setEnabled, currentText, saveEdit, removeNotebook } from '../controller.js';
import { parsePages, pagesToText, keyOf } from '../notebook.js';

let win = null;
let view = 'pages';      // pages | edit | setup
let page = null;         // the open page's id
let editDraft = null;

export const panel = () => win;

const TAB_COLOURS = ['#f1b8b1', '#b7d0ee', '#c3e2b9', '#f2dc98', '#d9c4ef', '#f5c9a0'];

// How each status looks. Anything not listed is shown as a plain entry with its status as a label.
const KIND = {
    ticked: 'tick', accepted: 'tick', yes: 'tick',
    done: 'done', settled: 'done', complete: 'done', completed: 'done', paid: 'done',
    crossed: 'cross', rejected: 'cross', dropped: 'cross', failed: 'cross', cancelled: 'cross', refused: 'cross', no: 'cross',
    waiting: 'wait', pending: 'wait', asked: 'wait',
    untried: 'chip', unasked: 'chip', idea: 'chip',
    open: 'pill-orange', owed: 'pill-orange',
    claimed: 'pill-blue', planned: 'pill-blue', scheduled: 'pill-blue',
    live: 'pill-green', active: 'pill-green', running: 'pill-green', ongoing: 'pill-green',
    promise: 'promise', token: 'token',
};
const kindOf = (st) => KIND[String(st || '').toLowerCase()] || (st && st !== '-' ? 'pill-grey' : 'plain');

const GROUP = {
    ticked: 'Ticked off', crossed: 'Crossed out', waiting: 'Waiting', untried: 'Not tried yet',
    open: 'Open', claimed: 'Claimed', settled: 'Settled', promise: 'Promises', token: 'Tokens',
    planned: 'Planned', live: 'Live', done: 'Done', dropped: 'Dropped',
};
const groupLabel = (st) => GROUP[st] || (st === '-' ? '' : st[0].toUpperCase() + st.slice(1));

const ICON = {
    tick: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5"/></svg>',
    cross: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>',
};

export function createPanel() {
    const announce = () => document.dispatchEvent(new CustomEvent('snb-window'));
    win = new FloatingWindow({ id: 'notebook', title: 'Notebook', width: 720, height: 600, minWidth: 320, minHeight: 240, onOpen: announce, onClose: announce });
    win.el.classList.add('snb-notebook-window');
    win.body.addEventListener('click', onClick);
    win.body.addEventListener('change', onChange);
    return win;
}

export function openPanel() {
    if (!win) return;
    win.open();
    renderPanel();
}

export function togglePanel() {
    if (!win) return;
    if (win.isOpen) win.close(); else openPanel();
}

// ---------- rendering ----------

export function renderPanel() {
    if (!win) return;
    const s = setup();
    const meta = chatMeta();
    const sub = !isSoloChat() ? '' : !meta?.seed ? 'Not started in this chat'
        : isActive() ? `On · ${notebookAt()?.notebook.length ?? 0} entries` : 'Off for this chat';
    win.setTitle(isSoloChat() ? s.title : 'Notebook', sub);
    if (!win.isOpen) return;
    if (!isSoloChat()) { win.body.innerHTML = '<div class="snb-empty">Open a one-to-one chat to use a notebook.</div>'; return; }
    if (view === 'setup') { win.body.innerHTML = setupView(s); return; }
    if (!meta?.seed) { win.body.innerHTML = startView(s); return; }
    if (view === 'edit') { win.body.innerHTML = editView(); return; }
    win.body.innerHTML = pagesView(s, meta);
}

function toolbar(meta) {
    const on = isActive();
    return `<div class="snb-toolbar">
        <label class="snb-switch"><input type="checkbox" data-act="toggle" ${on ? 'checked' : ''}><span>${on ? 'On for this chat' : 'Off for this chat'}</span></label>
        <span class="snb-flex"></span>
        <button type="button" class="menu_button" data-act="edit"><i class="fa-solid fa-pen"></i> Edit</button>
        <button type="button" class="menu_button" data-act="setup"><i class="fa-solid fa-sliders"></i> Setup</button>
        <button type="button" class="menu_button" data-act="rebuild" ${status.seeding ? 'disabled' : ''}><i class="fa-solid fa-rotate"></i> Rebuild</button>
    </div>${meta.handback ? '<div class="snb-notice">The next reply will be asked to put these threads back into IMPORTANT STRINGS.</div>' : ''}${status.seeding ? '<div class="snb-notice"><i class="fa-solid fa-spinner fa-spin"></i> Rebuilding from the whole chat…</div>' : ''}`;
}

function startView(s) {
    return `<div class="snb-start">
        <p>No notebook in this chat yet. <b>Build the first version</b> asks your current model to read the chat so far and write every ongoing thread into these pages:</p>
        <ul>${s.pages.map(p => `<li><b>${esc(p.name)}</b>: ${esc(p.guide || '')}</li>`).join('')}</ul>
        <p class="snb-hint">After that, each reply only writes what changed. The tracker's IMPORTANT STRINGS keeps just: <b>${esc(s.keep || 'nothing')}</b>. Change pages and kept lines in Setup.</p>
        ${status.seedError ? `<div class="snb-notice snb-warn">${esc(status.seedError)}${status.lastSeedRaw ? `<details><summary>The model's reply</summary><pre>${esc(status.lastSeedRaw)}</pre></details>` : ''}</div>` : ''}
        <div class="snb-row">
            <button type="button" class="menu_button" data-act="build" ${status.seeding ? 'disabled' : ''}>${status.seeding ? '<i class="fa-solid fa-spinner fa-spin"></i> Building…' : '<i class="fa-solid fa-book-open"></i> Build the first version'}</button>
            <button type="button" class="menu_button" data-act="setup"><i class="fa-solid fa-sliders"></i> Setup</button>
        </div>
    </div>`;
}

function pagesView(s, meta) {
    const at = notebookAt();
    const nb = at?.notebook || [];
    if (!page || !s.pages.some(p => p.id === page)) page = s.pages[0]?.id;
    // The newest reply's changes are marked like tracked changes; they go once the next reply arrives.
    const latest = latestSnapIndex();
    const marks = new Map();
    if (latest >= 0) for (const c of getSnap(ctx().chat[latest])?.changes || []) if (!c.undone) marks.set(c.key, c);
    const removed = [...marks.values()].filter(c => c.kind === 'removed' && c.before).map(c => ({ ...c.before, removedNow: true }));
    const p = s.pages.find(x => x.id === page);
    const tabs = s.pages.map((x, i) => {
        const n = nb.filter(e => e.page === x.id && e.id !== 'margin' && e.id !== 'goal').length;
        const changed = [...marks.keys()].some(k => k.startsWith(`${x.id}/`));
        return `<button type="button" class="snb-tab ${x.id === page ? 'snb-on' : ''}" data-page="${esc(x.id)}" style="--snb-tab:${TAB_COLOURS[i % TAB_COLOURS.length]}" aria-pressed="${x.id === page}">
            <span>${esc(x.name)}</span><small>${n} ${n === 1 ? 'entry' : 'entries'}${changed ? ' · changed' : ''}</small></button>`;
    }).join('');
    const entries = p ? [...nb.filter(e => e.page === p.id), ...removed.filter(e => e.page === p.id)] : [];
    return `${toolbar(meta)}
        <div class="snb-book">
            <div class="snb-rings" aria-hidden="true">${'<span></span>'.repeat(6)}</div>
            <div class="snb-paper">${p ? pageHtml(p, entries, marks) : ''}</div>
            <div class="snb-tabs">${tabs}</div>
        </div>
        ${at?.index >= 0 ? `<div class="snb-hint">As of reply #${at.index}${at.snap?.edited ? ' (edited by hand)' : ''}. <span class="snb-ins">Blue</span> is new this turn, <span class="snb-del">red</span> is gone.</div>` : '<div class="snb-hint">First version, built from the chat.</div>'}`;
}

function progress(goal) {
    const m = `${goal.title} ${goal.note}`.match(/(\d+)\s*(?:of|\/)\s*(\d+)/i);
    if (!m) return '';
    const have = Math.min(Number(m[1]), 20), want = Math.min(Number(m[2]), 20);
    if (!want || have > want) return '';
    return `<span class="snb-progress" aria-label="${have} of ${want}">${'<i class="snb-box snb-full"></i>'.repeat(have)}${'<i class="snb-box"></i>'.repeat(want - have)}<b>${have} / ${want}</b></span>`;
}

/** Text with tracked-change marks: new text blue and underlined, old text red and struck through. */
function tracked(field, e, mark) {
    const now = e[field] || '';
    if (e.removedNow) return now ? `<span class="snb-del">${esc(now)}</span>` : '';
    if (!mark) return esc(now);
    if (mark.kind === 'new') return now ? `<span class="snb-ins">${esc(now)}</span>` : '';
    const was = mark.before?.[field] || '';
    if (was === now) return esc(now);
    return `${was ? `<span class="snb-del">${esc(was)}</span> ` : ''}${now ? `<span class="snb-ins">${esc(now)}</span>` : ''}`;
}

const markOf = (e, marks) => (e.removedNow ? null : marks.get(keyOf(e)) || null);

function pageHtml(p, entries, marks) {
    const goal = entries.find(e => e.id === 'goal' && !e.removedNow);
    const margin = entries.find(e => e.id === 'margin' && !e.removedNow);
    const rest = entries.filter(e => e.id !== 'goal' && e.id !== 'margin');
    const order = [...p.statuses];
    for (const e of rest) if (!order.includes(e.status)) order.push(e.status);
    const groups = order.map(st => ({ st, list: rest.filter(e => e.status === st) })).filter(g => g.list.length);
    const head = `<div class="snb-page-head"><h3>${esc(p.name)}</h3>${goal ? `<span class="snb-goal">${tracked(goal.note ? 'note' : 'title', goal, markOf(goal, marks))}</span>${progress(goal)}` : ''}</div>`;
    const marginHtml = margin ? `<div class="snb-margin">${tracked('title', margin, markOf(margin, marks))}</div>` : '';
    if (!groups.length) return `${head}<div class="snb-empty">Nothing here yet.</div>${marginHtml}`;
    const body = groups.map(g => {
        const kind = kindOf(g.st);
        const label = groupLabel(g.st);
        // Small labels only for bare titles; anything with a note is written out in full.
        const rows = kind === 'chip' ? g.list.filter(e => e.note || markOf(e, marks)?.before?.note) : g.list;
        const bare = kind === 'chip' ? g.list.filter(e => !rows.includes(e)) : [];
        const items = rows.map(e => entryHtml(e, kind, markOf(e, marks))).join('')
            + (bare.length ? `<div class="snb-chips">${bare.map(e => chipHtml(e, markOf(e, marks))).join('')}</div>` : '');
        const count = kind === 'chip' ? g.list.filter(e => !e.removedNow).length : 0;
        return `<section class="snb-group snb-k-${kind}">${label ? `<div class="snb-group-label">${esc(label)}${kind === 'chip' ? ` · ${count}` : ''}</div>` : ''}${items}</section>`;
    }).join('');
    return `${head}<div class="snb-groups">${body}</div>${marginHtml}`;
}

function chipHtml(e, mark) {
    const cls = e.removedNow ? 'snb-del' : mark ? 'snb-ins' : '';
    return `<span class="snb-chip ${cls}">${tracked('title', e, mark)}</span>`;
}

function entryHtml(e, kind, mark) {
    const box = kind === 'tick' || kind === 'done' ? `<span class="snb-mark snb-mark-tick">${ICON.tick}</span>`
        : kind === 'cross' ? `<span class="snb-mark snb-mark-cross">${ICON.cross}</span>`
        : kind === 'wait' ? '<span class="snb-mark snb-mark-wait">?</span>'
        : kind === 'token' ? '<span class="snb-mark snb-mark-token"><i class="fa-solid fa-ticket"></i></span>'
        : kind === 'promise' ? '<span class="snb-mark snb-mark-promise"><i class="fa-regular fa-handshake"></i></span>'
        : kind === 'chip' ? '<span class="snb-mark snb-mark-empty"></span>'
        : '<span class="snb-dash">–</span>';
    const pill = kind.startsWith('pill-') ? `<span class="snb-pill snb-${kind}">${esc(e.status)}</span>` : '';
    const oldStatus = mark?.kind === 'updated' && mark.before?.status !== e.status
        ? `<span class="snb-oldstatus">${esc(mark.before.status)}</span>` : '';
    const note = tracked('note', e, mark);
    return `<div class="snb-entry ${e.removedNow ? 'snb-entry-removed' : ''}">${box}<div class="snb-entry-text"><div class="snb-title">${tracked('title', e, mark)}</div>${note ? `<div class="snb-note">${note}</div>` : ''}</div>${oldStatus}${pill}</div>`;
}

function editView() {
    if (editDraft === null) editDraft = currentText();
    const i = latestSnapIndex();
    return `<div class="snb-hint">One entry per line: <code>page | id | status | title | note</code>. Delete a line to remove that entry. Saving replaces the notebook ${i >= 0 ? `saved with reply #${i}` : 'first version'}; earlier replies keep theirs.</div>
        <textarea class="text_pole snb-editor" data-field="edit" spellcheck="false">${esc(editDraft)}</textarea>
        <div class="snb-row snb-end">
            <button type="button" class="menu_button" data-act="cancel">Cancel</button>
            <button type="button" class="menu_button" data-act="save-edit"><i class="fa-solid fa-floppy-disk"></i> Save</button>
        </div>`;
}

function setupView(s) {
    const st = settings();
    return `<div class="snb-hint">Setup is saved for <b>${esc(s.char)}</b> and used in all their chats.</div>
        <label class="snb-field">Notebook title<input class="text_pole" data-field="title" value="${esc(s.title)}"></label>
        <label class="snb-field">Lines the tracker keeps in IMPORTANT STRINGS (comma between them; empty means none)
            <input class="text_pole" data-field="keep" value="${esc(s.keep)}"></label>
        <label class="snb-field">Pages, one per line: <code>id | Name | statuses | what goes on it</code>
            <textarea class="text_pole snb-editor snb-short" data-field="pages" spellcheck="false">${esc(pagesToText(s.pages))}</textarea></label>
        <div class="snb-hint">Statuses that look special: ticked, crossed, waiting and untried (shown as small labels), open, claimed, settled, promise, token, planned, live, done, dropped. A line with id <code>goal</code> shows under the page title (with boxes for "4 of 6"); id <code>margin</code> is a handwritten note.</div>
        <label class="checkbox_label"><input type="checkbox" data-field="strips" ${st.showStrips ? 'checked' : ''}><span>Show what changed under each reply</span></label>
        <div class="snb-row snb-between">
            ${chatMeta() ? '<button type="button" class="menu_button snb-danger" data-act="remove">Remove notebook from this chat</button>' : '<span></span>'}
            <span class="snb-row">
                <button type="button" class="menu_button" data-act="cancel">Back</button>
                <button type="button" class="menu_button" data-act="save-setup"><i class="fa-solid fa-floppy-disk"></i> Save</button>
            </span>
        </div>`;
}

// ---------- actions ----------

async function onClick(e) {
    const tab = e.target.closest('[data-page]');
    if (tab) { page = tab.dataset.page; renderPanel(); return; }
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'INPUT') return;
    const act = b.dataset.act;
    if (act === 'build') { await buildFirstVersion(); view = 'pages'; renderPanel(); }
    else if (act === 'rebuild') {
        const ok = await ctx().Popup.show.confirm('Rebuild the notebook?', 'The model reads the whole chat again and writes a new first version. Hand edits and undo history are replaced.');
        if (ok) await buildFirstVersion();
    }
    else if (act === 'edit') { view = 'edit'; editDraft = null; renderPanel(); }
    else if (act === 'setup') { view = 'setup'; renderPanel(); }
    else if (act === 'cancel') { view = 'pages'; editDraft = null; renderPanel(); }
    else if (act === 'save-edit') {
        const text = win.body.querySelector('[data-field="edit"]').value;
        const warnings = await saveEdit(text);
        if (warnings.length) toastr.warning(warnings.slice(0, 3).join('\n'), `${warnings.length} line(s) skipped`);
        view = 'pages'; editDraft = null; renderPanel();
    }
    else if (act === 'save-setup') saveSetupForm();
    else if (act === 'remove') {
        const ok = await ctx().Popup.show.confirm('Remove the notebook from this chat?', 'The tracker goes back to normal from the next reply. This can\'t be undone, but you can build a new notebook later.');
        if (ok) { await removeNotebook(); view = 'pages'; renderPanel(); }
    }
}

async function onChange(e) {
    const t = e.target;
    if (t.dataset.act === 'toggle') { await setEnabled(t.checked); renderPanel(); }
    else if (t.dataset.field === 'edit') editDraft = t.value;
}

function saveSetupForm() {
    const q = (f) => win.body.querySelector(`[data-field="${f}"]`);
    const { pages, errors } = parsePages(q('pages').value);
    if (errors.length) { toastr.error(errors.join('\n'), 'Pages'); return; }
    saveSetup({ title: q('title').value.trim(), keep: q('keep').value.trim(), pages });
    settings().showStrips = q('strips').checked;
    saveSettings();
    view = 'pages';
    renderPanel();
    document.dispatchEvent(new CustomEvent('snb-strips'));
}
