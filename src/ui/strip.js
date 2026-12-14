// The strip under replies: what each reply changed in the notebook, with Undo/Redo on the newest
// reply. The newest reply always has one while the notebook is on, with an Open/Close button.
import { ctx, settings, setup, getSnap, snapMatches, latestSnapIndex, lastReplyIndex, isActive } from '../state.js';
import { undo, redo } from '../controller.js';
import { esc } from './window.js';

const mesEl = (index) => document.querySelector(`#chat .mes[mesid="${index}"]`);
let isOpen = () => false;

function describe(c) {
    const a = c.after, b = c.before;
    if (c.kind === 'removed') return { icon: 'fa-eraser', title: b.title, text: 'removed' };
    if (c.kind === 'new') return { icon: 'fa-plus', title: a.title, text: `new${a.status && a.status !== '-' ? ` · ${a.status}` : ''}${a.note ? `: ${a.note}` : ''}` };
    const parts = [];
    if (a.status !== b.status) parts.push(`${b.status} → ${a.status}`);
    if (a.title !== b.title) parts.push(`was "${b.title}"`);
    if (a.note !== b.note && a.note) parts.push(a.note);
    return { icon: 'fa-pen', title: a.title, text: parts.join(' · ') || 'updated' };
}

const toggleLabel = () => (isOpen() ? 'Close' : 'Open');

export function renderStrip(index) {
    const el = mesEl(index);
    if (!el) return;
    el.querySelector('.snb-strip')?.remove();
    if (!settings().enabled || !settings().showStrips) return;
    const msg = ctx().chat[index];
    const raw = getSnap(msg);
    const snap = snapMatches(raw) ? raw : null;
    const changes = snap?.changes || [];
    const warnings = snap?.warnings || [];
    const newest = isActive() && index === lastReplyIndex();
    if (!newest && !changes.length && !warnings.length && !snap?.edited) return;
    const s = setup();
    const name = (id) => s.pages.find(p => p.id === id)?.name || id;
    const editable = isActive() && snap && index === latestSnapIndex();
    const rows = changes.map((c, i) => {
        const d = describe(c);
        const btn = !editable ? (c.undone ? '<span class="snb-strip-muted">undone</span>' : '')
            : c.undone
                ? `<button type="button" class="menu_button snb-strip-btn" data-snb-redo="${i}" title="Put this change back in">Redo</button>`
                : `<button type="button" class="menu_button snb-strip-btn" data-snb-undo="${i}" title="Put this entry back the way it was">Undo</button>`;
        return `<div class="snb-strip-row ${c.undone ? 'snb-undone' : ''}">
            <span class="snb-strip-page">${esc(name(c.key.split('/')[0]))}</span>
            <i class="fa-solid ${d.icon}" aria-hidden="true"></i>
            <span class="snb-strip-text"><b>${esc(d.title)}</b> <span>${esc(d.text)}</span></span>
            ${btn}
        </div>`;
    }).join('');
    const summary = !snap ? 'first version' : changes.length ? `${changes.length} change${changes.length === 1 ? '' : 's'}` : 'no changes this turn';
    const box = document.createElement('div');
    box.className = `snb-strip${rows ? '' : ' snb-strip-quiet'}`;
    box.dataset.index = String(index);
    box.innerHTML = `<div class="snb-strip-head">
            <i class="fa-solid fa-book-open" aria-hidden="true"></i>
            <span class="snb-strip-name">${esc(s.title)}</span>
            <span class="snb-strip-muted">${summary}${snap?.edited ? ' · edited by hand' : ''}</span>
            <span class="snb-flex"></span>
            <button type="button" class="menu_button snb-strip-btn" data-snb-toggle="1" aria-label="${toggleLabel()} the notebook">${toggleLabel()}</button>
        </div>${rows}${warnings.length ? `<div class="snb-strip-muted">${warnings.length === 1 ? 'A line' : `${warnings.length} lines`} couldn't be read:</div>${warnings.map(w => `<div class="snb-strip-warn">${esc(w)}</div>`).join('')}` : ''}`;
    const text = el.querySelector('.mes_text');
    if (text) text.after(box); else el.querySelector('.mes_block')?.appendChild(box);
}

export function renderAllStrips() {
    document.querySelectorAll('#chat .snb-strip').forEach(x => x.remove());
    const chat = ctx().chat;
    const last = lastReplyIndex();
    for (let i = 0; i < chat.length; i++) if (getSnap(chat[i]) || i === last) renderStrip(i);
}

/** Updates every Open/Close button when the window opens or closes. */
export function updateToggles() {
    const label = toggleLabel();
    document.querySelectorAll('#chat [data-snb-toggle]').forEach(b => { b.textContent = label; b.setAttribute('aria-label', `${label} the notebook`); });
}

export function bindStripClicks({ toggle, open }) {
    isOpen = open;
    document.addEventListener('click', async (e) => {
        const u = e.target.closest('[data-snb-undo]');
        const r = e.target.closest('[data-snb-redo]');
        if (u || r) {
            const index = Number((u || r).closest('.snb-strip').dataset.index);
            if (u) await undo(index, Number(u.dataset.snbUndo)); else await redo(index, Number(r.dataset.snbRedo));
            return;
        }
        if (e.target.closest('[data-snb-toggle]')) toggle();
    });
}
