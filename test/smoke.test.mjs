// Runs the whole extension against a pretend SillyTavern (needs jsdom: npm install --no-save jsdom).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let JSDOM;
try { ({ JSDOM } = await import('jsdom')); } catch { /* not installed */ }

const seedRaw = readFileSync(new URL('./sample-seed.txt', import.meta.url), 'utf8');

function makeST() {
    const dom = new JSDOM('<!doctype html><body><div id="extensionsMenu"></div><div id="chat"></div></body>', { pretendToBeVisual: true, url: 'http://localhost/' });
    const g = globalThis;
    g.window = dom.window; g.document = dom.window.document; g.CustomEvent = dom.window.CustomEvent; g.EventTarget = dom.window.EventTarget;
    g.localStorage = dom.window.localStorage; g.getComputedStyle = dom.window.getComputedStyle;
    const toasts = [];
    g.toastr = { success: (m) => toasts.push(['ok', m]), error: (m) => toasts.push(['err', m]), warning: (m) => toasts.push(['warn', m]) };
    const handlers = {};
    const eventTypes = Object.fromEntries(['CHAT_CHANGED', 'GENERATION_STARTED', 'GENERATION_ENDED', 'GENERATION_STOPPED', 'CHAT_COMPLETION_PROMPT_READY', 'MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_UPDATED', 'MORE_MESSAGES_LOADED'].map(k => [k, k]));
    const eventSource = {
        on: (t, f) => (handlers[t] ||= []).push(f),
        emit: async (t, ...a) => { for (const f of handlers[t] || []) await f(...a); },
    };
    const chat = [
        { name: 'Mara Lin', is_user: false, mes: 'Greeting', swipes: ['Greeting'], swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} },
        { name: 'Sam', is_user: true, mes: 'hi', extra: {} },
        { name: 'Mara Lin', is_user: false, mes: 'Old reply', swipes: ['Old reply'], swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} },
    ];
    const st = {
        chat, chatMetadata: {}, extensionSettings: {}, characters: [{ name: 'Mara Lin', avatar: 'mara.png' }], characterId: 0, groupId: null,
        getCurrentChatId: () => 'chat-1', saveSettingsDebounced() {}, saveMetadataDebounced() {}, async saveMetadata() {}, async saveChat() { st.saves++; },
        saves: 0, eventSource, eventTypes, quietResult: seedRaw, quietCalls: [],
        async generateQuietPrompt({ quietPrompt }) {
            st.quietCalls.push(quietPrompt);
            // SillyTavern builds the prompt and fires the prompt-ready event during a quiet request too.
            await eventSource.emit('GENERATION_STARTED', 'quiet', {}, false);
            const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'Post History' }, { role: 'system', content: quietPrompt }];
            await eventSource.emit('CHAT_COMPLETION_PROMPT_READY', { chat: msgs, dryRun: false });
            st.lastQuietMessages = msgs;
            await eventSource.emit('GENERATION_ENDED');
            return st.quietResult;
        },
        updateMessageBlock(i, m) { const el = document.querySelector(`#chat .mes[mesid="${i}"] .mes_text`); if (el) el.textContent = m.mes; },
        Popup: { show: { confirm: async () => true } },
        SlashCommandParser: null,
    };
    g.SillyTavern = { getContext: () => st };
    g.jQuery = (f) => f();
    st.toasts = toasts;
    st.render = (i) => {
        let el = document.querySelector(`#chat .mes[mesid="${i}"]`);
        if (!el) { el = document.createElement('div'); el.className = 'mes'; el.setAttribute('mesid', String(i)); el.innerHTML = '<div class="mes_block"><div class="mes_text"></div></div>'; document.getElementById('chat').appendChild(el); }
        el.querySelector('.mes_text').textContent = chat[i].mes;
    };
    chat.forEach((_, i) => st.render(i));
    return st;
}

/** Pretends to run one generation: start, prompt ready, reply saved and drawn. */
async function generate(st, type, replyText) {
    const { eventSource: es, chat } = st;
    await es.emit('GENERATION_STARTED', type, {}, false);
    if (type !== 'swipe' && type !== 'continue') chat.push({ name: 'Sam', is_user: true, mes: 'next', extra: {} });
    const msgs = [{ role: 'system', content: 'sys' }, { role: 'assistant', content: 'story' }, { role: 'user', content: 'Tracker\n\nPost History' }];
    await es.emit('CHAT_COMPLETION_PROMPT_READY', { chat: msgs, dryRun: false });
    let index;
    if (type === 'swipe') {
        index = chat.length - 1;
        const m = chat[index];
        m.swipes.push(replyText); m.swipe_id = m.swipes.length - 1; m.mes = replyText;
        m.swipe_info.push({ extra: structuredClone(m.extra) }); // SillyTavern copies the old extra first
    } else if (type === 'continue') {
        index = chat.length - 1;
        chat[index].mes += replyText; chat[index].swipes[chat[index].swipe_id] = chat[index].mes;
    } else {
        chat.push({ name: 'Mara Lin', is_user: false, mes: replyText, swipes: [replyText], swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
        index = chat.length - 1;
    }
    await es.emit('MESSAGE_RECEIVED', index, type);
    st.render(index);
    await es.emit('CHARACTER_MESSAGE_RENDERED', index, type);
    await es.emit('GENERATION_ENDED');
    return { index, prompt: msgs };
}

const TRACKER = '<details>\n\nTracker=\n[Mara Lin : hoodie]\n\n[IMPORTANT STRINGS:\nCooldown: x\nCurrent activity: y]\n</details>';

test('the whole flow in a pretend SillyTavern', { skip: !JSDOM && 'jsdom not installed' }, async () => {
    const st = makeST();
    await import('../index.js');
    await new Promise(r => setTimeout(r, 0));
    const { getSnap } = await import('../src/state.js');
    const ctrl = await import('../src/controller.js');
    const { saveSetup } = await import('../src/state.js');
    saveSetup({ keep: 'Cooldown, Current activity' });

    // Off by default: a normal turn adds nothing.
    let r = await generate(st, 'normal', 'Plain reply');
    assert.equal(r.prompt.at(-1).content, 'Tracker\n\nPost History');
    assert.equal(getSnap(st.chat[r.index]), null);

    // Build the first version.
    await ctrl.buildFirstVersion();
    assert.equal(st.quietCalls.length, 1);
    assert.equal(st.lastQuietMessages.at(-1).role, 'user', 'the seed request is sent as the user, not system');
    assert.equal(st.chatMetadata.shiro_notebook.seed.notebook.length, 21);
    assert.equal(st.chatMetadata.shiro_notebook.enabled, true);

    // A normal turn: the notebook goes at the very end, after Post History.
    r = await generate(st, 'normal', `Story.\n\n${TRACKER}\n\n<notebook>\nmilestones | c | ticked | Learn a song on guitar | He loved it.\ndeals | pub_bet | open | Pub quiz bet | Loser buys chips.\n</notebook>`);
    const last = r.prompt.at(-1);
    assert.equal(last.role, 'user');
    assert.ok(last.content.startsWith('Tracker\n\nPost History\n\n[MARA LIN\'S NOTEBOOK'));
    assert.match(last.content, /IMPORTANT STRINGS holds only these lines: Cooldown, Current activity/);
    assert.match(last.content, /milestones \| c \| waiting \| Learn a song on guitar/);
    const m = st.chat[r.index];
    assert.ok(!m.mes.includes('<notebook>'), 'block taken out of the text');
    assert.ok(!m.swipes[0].includes('<notebook>'), 'and out of the swipe');
    assert.ok(m.mes.endsWith('</details>'));
    const snap = getSnap(m);
    assert.deepEqual(snap.changes.map(c => c.kind), ['updated', 'new']);
    assert.equal(m.swipe_info[0].extra.shiro_notebook.changes.length, 2, 'saved on the swipe too');
    const strip = document.querySelector(`#chat .mes[mesid="${r.index}"] .snb-strip`);
    assert.ok(strip, 'strip drawn');
    assert.equal(strip.querySelectorAll('[data-snb-undo]').length, 2);
    assert.equal(strip.querySelector('[data-snb-toggle]').textContent, 'Open');
    const firstReply = r.index;

    // The next turn sees the updated notebook.
    r = await generate(st, 'normal', `Story two.\n\n${TRACKER}`);
    assert.match(r.prompt.at(-1).content, /milestones \| c \| ticked \| Learn a song on guitar/);
    assert.match(r.prompt.at(-1).content, /deals \| pub_bet \| open/);
    assert.equal(getSnap(st.chat[r.index]).changes.length, 0);
    const quiet = document.querySelector(`#chat .mes[mesid="${r.index}"] .snb-strip`);
    assert.ok(quiet, 'the newest reply always has a strip');
    assert.match(quiet.textContent, /no changes this turn/);
    // The older reply's strip stays (it has changes) but no longer offers Undo.
    assert.ok(document.querySelector(`#chat .mes[mesid="${firstReply}"] .snb-strip`));
    assert.equal(document.querySelectorAll(`#chat .mes[mesid="${firstReply}"] [data-snb-undo]`).length, 0);
    // Open/Close: the button toggles the window and its label follows.
    quiet.querySelector('[data-snb-toggle]').click();
    await new Promise(r => setTimeout(r, 0));
    assert.equal(document.querySelector(`#chat .mes[mesid="${r.index}"] [data-snb-toggle]`).textContent, 'Close');
    document.querySelector(`#chat .mes[mesid="${r.index}"] [data-snb-toggle]`).click();
    await new Promise(r => setTimeout(r, 0));
    assert.equal(document.querySelector(`#chat .mes[mesid="${r.index}"] [data-snb-toggle]`).textContent, 'Open');
    const quietIndex = r.index;

    // A swipe starts from the notebook before that reply, not from the reply's own copy.
    r = await generate(st, 'swipe', `Swiped.\n\n${TRACKER}\n\n<notebook>\nnotes | hoodie | - | Sam's grey hoodie | Mara spilled tea on it.\nweather | rain | - | Rain\n</notebook>`);
    assert.match(document.querySelector(`#chat .mes[mesid="${r.index}"] .snb-strip-warn`).textContent, /Unknown page "weather"/, 'unreadable lines are written out');
    assert.match(r.prompt.at(-1).content, /milestones \| c \| ticked/);
    const sw = getSnap(st.chat[r.index]);
    assert.deepEqual(sw.changes.map(c => c.key), ['notes/hoodie']);
    assert.ok(sw.after.some(e => e.id === 'pub_bet'));

    // Undo on the newest reply.
    await ctrl.undo(r.index, 0);
    const undone = getSnap(st.chat[r.index]);
    assert.equal(undone.changes[0].undone, true);
    assert.match(undone.after.find(e => e.id === 'hoodie').note, /courier Davit/);
    assert.equal(document.querySelectorAll(`#chat .mes[mesid="${r.index}"] [data-snb-redo]`).length, 1, 'Redo offered');
    // A swipe replaced the quiet reply's text, so the reply before it shows no stale strip.
    assert.equal(quietIndex, r.index);
    // Redo puts it back.
    document.querySelector(`#chat .mes[mesid="${r.index}"] [data-snb-redo]`).click();
    await new Promise(r => setTimeout(r, 0));
    const redone = getSnap(st.chat[r.index]);
    assert.equal(redone.changes[0].undone, undefined);
    assert.match(redone.after.find(e => e.id === 'hoodie').note, /spilled tea/);

    // Continue adds to the same reply's changes.
    r = await generate(st, 'continue', '\n<notebook>\nprojects | auntie_brenda | live | Operation Auntie Brenda | Comments posting since 21:00.\ndeals | dishes | remove\nmilestones | d | untried | Visit Skye | Sam suggested going in spring.\n</notebook>');
    const cont = getSnap(st.chat[r.index]);
    assert.deepEqual(cont.changes.map(c => c.key), ['notes/hoodie', 'projects/auntie_brenda', 'deals/dishes', 'milestones/d']);
    assert.ok(!st.chat[r.index].mes.includes('<notebook>'));

    // Hand edit saves to the newest copy.
    const text = ctrl.currentText().split('\n').filter(l => !l.startsWith('notes | mrs_aitken')).join('\n');
    await ctrl.saveEdit(text);
    assert.ok(!getSnap(st.chat[r.index]).after.some(e => e.id === 'mrs_aitken'));
    assert.equal(getSnap(st.chat[r.index]).edited, true);

    // Impersonate and quiet requests are left alone.
    await st.eventSource.emit('GENERATION_STARTED', 'impersonate', {}, false);
    const imp = [{ role: 'user', content: 'x' }];
    await st.eventSource.emit('CHAT_COMPLETION_PROMPT_READY', { chat: imp, dryRun: false });
    assert.equal(imp[0].content, 'x');
    await st.eventSource.emit('GENERATION_ENDED');

    // Switching off: the next reply gets the hand-back request once, then nothing.
    await ctrl.setEnabled(false);
    r = await generate(st, 'normal', `Back to normal.\n\n${TRACKER}`);
    assert.match(r.prompt.at(-1).content, /NOTEBOOK SWITCHED OFF/);
    assert.equal(st.chatMetadata.shiro_notebook.handback, false);
    r = await generate(st, 'normal', 'Again.');
    assert.equal(r.prompt.at(-1).content, 'Tracker\n\nPost History');

    // The window renders its pages.
    await ctrl.setEnabled(true);
    const { openPanel } = await import('../src/ui/panel.js');
    openPanel();
    const body = document.querySelector('#snb_win_notebook .snb-win-body');
    assert.ok(body.querySelector('.snb-paper h3').textContent === 'Milestones');
    assert.equal(body.querySelectorAll('.snb-tab').length, 4);
    assert.equal(body.querySelectorAll('.snb-chip').length, 2, 'bare titles stay as labels');
    assert.equal(body.querySelectorAll('.snb-paper [title]').length, 0, 'nothing hidden behind a hover');
    const skye = [...body.querySelectorAll('.snb-k-chip .snb-entry')].find(x => /Visit Skye/.test(x.textContent));
    assert.ok(skye, 'an untried entry with a note is written out as a row');
    assert.equal(skye.querySelector('.snb-note .snb-ins')?.textContent, 'Sam suggested going in spring.');
    assert.match(body.querySelector('.snb-margin').textContent, /smoke alarm/);
    assert.ok(body.querySelector('.snb-progress'), 'goal boxes');
    body.querySelector('[data-page="deals"]').click();
    assert.equal(body.querySelector('.snb-paper h3').textContent, 'Deals & debts');
    assert.ok(body.querySelectorAll('.snb-pill-orange').length >= 2);
    const gone = body.querySelector('.snb-entry-removed .snb-title .snb-del');
    assert.equal(gone?.textContent, 'Dishes rota', 'a removed entry shows struck through this turn');
    assert.match(body.querySelector('[data-page="deals"]').textContent, /changed/);
    body.querySelector('[data-page="projects"]').click();
    const ins = [...body.querySelectorAll('.snb-paper .snb-ins')].map(x => x.textContent);
    const del = [...body.querySelectorAll('.snb-paper .snb-del')].map(x => x.textContent);
    assert.ok(ins.includes('Comments posting since 21:00.'), ins.join(' / '));
    assert.ok(del.some(t => /Monday night/.test(t)), 'old note struck through');
    assert.equal(body.querySelector('.snb-oldstatus')?.textContent, 'planned');
    // Toggle from the strip closes the open window.
    document.querySelector('#chat [data-snb-toggle]').click();
    assert.equal(document.querySelector('#snb_win_notebook').classList.contains('snb-open'), false);
    assert.equal(st.toasts.filter(t => t[0] === 'err').length, 0, JSON.stringify(st.toasts));
});
