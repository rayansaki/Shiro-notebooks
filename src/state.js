// Settings, each character's setup, the chat's notebook, and the copy saved with each reply.
import { DEFAULT_PAGES, DEFAULT_KEEP } from './notebook.js';

export const KEY = 'shiro_notebooks';   // extension settings
export const META = 'shiro_notebook';   // chat metadata
export const SNAP = 'shiro_notebook';   // message extra

export const ctx = () => SillyTavern.getContext();

// ---------- settings ----------

const DEFAULTS = { enabled: true, showStrips: true, characters: {} };

export function settings() {
    const es = ctx().extensionSettings;
    if (!es[KEY] || typeof es[KEY] !== 'object') es[KEY] = {};
    for (const [k, v] of Object.entries(DEFAULTS)) if (es[KEY][k] === undefined) es[KEY][k] = structuredClone(v);
    return es[KEY];
}

export const saveSettings = () => ctx().saveSettingsDebounced();

// ---------- the current chat ----------

export function isSoloChat() {
    const c = ctx();
    return !c.groupId && c.characterId !== undefined && c.characterId !== null && !!c.characters[c.characterId] && !!c.getCurrentChatId?.();
}

export function currentCharacter() {
    const c = ctx();
    return isSoloChat() ? c.characters[c.characterId] : null;
}

/** The character's notebook setup: title, pages and the lines the tracker keeps. */
export function setup() {
    const ch = currentCharacter();
    const saved = ch ? settings().characters[ch.avatar] : null;
    return {
        title: saved?.title || `${ch?.name || 'Character'}'s notebook`,
        keep: saved?.keep ?? DEFAULT_KEEP,
        pages: Array.isArray(saved?.pages) && saved.pages.length ? saved.pages : structuredClone(DEFAULT_PAGES),
        char: ch?.name || 'the character',
    };
}

export function saveSetup(patch) {
    const ch = currentCharacter();
    if (!ch) return;
    const all = settings().characters;
    all[ch.avatar] = { ...(all[ch.avatar] || {}), ...patch };
    saveSettings();
}

export function chatMeta() {
    if (!isSoloChat()) return null;
    return ctx().chatMetadata?.[META] || null;
}

export async function setChatMeta(patch, { now = false } = {}) {
    const c = ctx();
    if (patch === null) delete c.chatMetadata[META];
    else c.chatMetadata[META] = { ...(c.chatMetadata[META] || {}), ...patch };
    if (now) await c.saveMetadata(); else c.saveMetadataDebounced();
}

/** True when this chat has a notebook and it's switched on. */
export function isActive() {
    const m = chatMeta();
    return !!(settings().enabled && m?.enabled && Array.isArray(m.seed?.notebook));
}

// ---------- the copy saved with each reply ----------

export const getSnap = (msg) => msg?.extra?.[SNAP] || null;

/** Writes the copy to the message and to its current swipe, so swiping away and back keeps it. */
export function writeSnap(index, snap) {
    const msg = ctx().chat[index];
    if (!msg) return;
    msg.extra = msg.extra && typeof msg.extra === 'object' ? msg.extra : {};
    msg.extra[SNAP] = snap;
    const info = Array.isArray(msg.swipe_info) ? msg.swipe_info[msg.swipe_id ?? 0] : null;
    if (info && typeof info === 'object') {
        info.extra = info.extra && typeof info.extra === 'object' ? info.extra : {};
        info.extra[SNAP] = structuredClone(snap);
    }
}

/** Puts new text in the message and its current swipe. */
export function writeText(index, text) {
    const msg = ctx().chat[index];
    if (!msg) return;
    msg.mes = text;
    if (Array.isArray(msg.swipes) && typeof msg.swipe_id === 'number' && msg.swipe_id < msg.swipes.length) msg.swipes[msg.swipe_id] = text;
}

/** A character reply with text (tool-call-only and picture messages have none). */
export function isReply(msg) {
    return !!msg && !msg.is_user && !msg.is_system && typeof msg.mes === 'string' && msg.mes.trim().length > 0;
}

/** Like isReply, but a reply hidden later (e.g. by Memory Books) still counts when it has a copy. */
export function isStoryReply(msg) {
    if (!msg || msg.is_user || typeof msg.mes !== 'string' || !msg.mes.trim()) return false;
    return !msg.is_system || !!getSnap(msg);
}

/** A swipe that has been started but not written yet still holds the previous swipe's data. */
export function isPendingSwipe(msg) {
    return !!msg && Array.isArray(msg.swipes) && typeof msg.swipe_id === 'number' && msg.swipe_id >= msg.swipes.length;
}

/** True when a copy belongs to this chat's current notebook (rebuilding starts a new one). */
export const snapMatches = (s) => !!s && !!chatMeta() && s.epoch === chatMeta().epoch;

/** The newest matching copy before `index` (exclusive). */
export function findSnapBefore(index) {
    const chat = ctx().chat;
    for (let i = Math.min(index, chat.length) - 1; i >= 0; i--) {
        if (isPendingSwipe(chat[i]) || !isStoryReply(chat[i])) continue;
        const s = getSnap(chat[i]);
        if (snapMatches(s)) return { index: i, snap: s };
    }
    return null;
}

/** The notebook as it stood before `upto` (exclusive): the newest copy, or the first version. */
export function notebookAt(upto = ctx().chat.length) {
    const meta = chatMeta();
    if (!meta?.seed) return null;
    const found = findSnapBefore(upto);
    if (found) return { notebook: found.snap.after, index: found.index, snap: found.snap };
    return { notebook: meta.seed.notebook, index: -1, snap: null };
}

/** The newest reply with a matching copy, or -1. Only that one can be undone or edited. */
export function latestSnapIndex() {
    return findSnapBefore(ctx().chat.length)?.index ?? -1;
}

/** The newest character reply in the chat (not a swipe still being written), or -1. */
export function lastReplyIndex() {
    const chat = ctx().chat;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (isPendingSwipe(chat[i])) continue;
        if (isStoryReply(chat[i])) return i;
    }
    return -1;
}
