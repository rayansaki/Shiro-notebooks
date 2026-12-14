// The strip under each reply that lists what it changed in the notebook.
import { ctx, settings, setup, getSnap, snapMatches, latestSnapIndex, isActive } from '../state.js';
import { undo } from '../controller.js';
import { esc } from './window.js';

const mesEl = (index) => document.querySelector(`#chat .mes[mesid="${index}"]`);

function describe(c, pageName) {
    const a = c.after, b = c.before;
    if (c.kind === 'removed') return { icon: 'fa-eraser', title: b.title, text: 'removed' };
    if (c.kind === 'new') return { icon: 'fa-plus', title: a.title, text: `new${a.status && a.status !== '-' ? ` · ${a.status}` : ''}${a.note ? `: ${a.note}` : ''}` };
    const parts = [];
    if (a.status !== b.status) parts.push(`${b.status} → ${a.status}`);
    if (a.title !== b.title) parts.push(`was "${b.title}"`);
    if (a.note !== b.note && a.note) parts.push(a.note);
    return { icon: 'fa-pen', title: a.title, text: parts.join(' · ') || 'updated', page: pageName };
}

export function renderStrip(index) {
    const el = mesEl(index);
    if (!el) return;
    el.querySelector('.snb-strip')?.remove();
    if (!settings().enabled || !settings().showStrips) return;
    const msg = ctx().chat[index];
    const snap = getSnap(msg);
    if (!snapMatches(snap)) return;
    const changes = snap.changes || [];
    const warnings = snap.warnings || [];
    if (!changes.length && !warnings.length && !snap.edited) return;
    const s = setup();
    const name = (id) => s.pages.find(p => p.id === id)?.name || id;
    const editable = isActive() && index === latestSnapIndex();
    const rows = changes.map((c, i) => {
        const d = describe(c, name(c.key.split('/')[0]));
        return `<div class="snb-strip-row ${c.undone ? 'snb-undone' : ''}">
            <span class="snb-strip-page">${esc(name(c.key.split('/')[0]))}</span>
            <i class="fa-solid ${d.icon}" aria-hidden="true"></i>
            <span class="snb-strip-text"><b>${esc(d.title)}</b> <span>${esc(d.text)}</span></span>
            ${c.undone ? '<span class="snb-strip-muted">undone</span>' : editable ? `<button type="button" class="menu_button snb-strip-undo" data-snb-undo="${i}" title="Put this entry back the way it was">Undo</button>` : ''}
        </div>`;
    }).join('');
    const box = document.createElement('div');
    box.className = 'snb-strip';
    box.dataset.index = String(index);
    box.innerHTML = `<div class="snb-strip-head">
            <i class="fa-solid fa-book-open" aria-hidden="true"></i>
            <span class="snb-strip-name">${esc(s.title)}</span>
            <span class="snb-strip-muted">${changes.length} change${changes.length === 1 ? '' : 's'}${snap.edited ? ' · edited by hand' : ''}</span>
            <span class="snb-flex"></span>
            <button type="button" class="menu_button" data-snb-open="1">Open</button>
        </div>${rows}${warnings.length ? `<div class="snb-strip-muted" title="${esc(warnings.join('\n'))}">${warnings.length} line${warnings.length === 1 ? '' : 's'} couldn't be read (hover to see)</div>` : ''}`;
    const text = el.querySelector('.mes_text');
    if (text) text.after(box); else el.querySelector('.mes_block')?.appendChild(box);
}

export function renderAllStrips() {
    document.querySelectorAll('#chat .snb-strip').forEach(x => x.remove());
    const chat = ctx().chat;
    for (let i = 0; i < chat.length; i++) if (getSnap(chat[i])) renderStrip(i);
}

export function bindStripClicks(openPanel) {
    document.addEventListener('click', async (e) => {
        const u = e.target.closest('[data-snb-undo]');
        if (u) {
            const box = u.closest('.snb-strip');
            await undo(Number(box.dataset.index), Number(u.dataset.snbUndo));
            return;
        }
        if (e.target.closest('[data-snb-open]')) openPanel();
    });
}
