// Shiro Notebooks: a character's ongoing threads kept as notebook pages instead of in the tracker.
import { ctx, isSoloChat, chatMeta } from './src/state.js';
import {
    bus, onGenerationStarted, onGenerationEnded, onPromptReady, onMessageReceived, ensureProcessed,
    buildFirstVersion, setEnabled,
} from './src/controller.js';
import { createPanel, renderPanel, openPanel, panel } from './src/ui/panel.js';
import { renderStrip, renderAllStrips, bindStripClicks } from './src/ui/strip.js';

const LOG = '[Notebook]';

function refreshAll() {
    renderPanel();
    renderAllStrips();
}

function addMenuButton() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;
    const item = document.createElement('div');
    item.id = 'snb_wand';
    item.className = 'list-group-item flex-container flexGap5';
    item.innerHTML = '<div class="fa-solid fa-book-open extensionsMenuExtensionButton"></div><span>Notebook</span>';
    item.addEventListener('click', openPanel);
    menu.appendChild(item);
}

function registerCommand() {
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = ctx();
    if (!SlashCommandParser?.addCommandObject) return;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'notebook',
        helpString: 'Notebook: <code>/notebook</code> opens the window; also <code>close</code>, <code>on</code>, <code>off</code> (for this chat) and <code>build</code> (build or rebuild from the chat).',
        unnamedArgumentList: [SlashCommandArgument.fromProps({
            description: 'open, close, on, off or build',
            typeList: [ARGUMENT_TYPE.STRING],
            isRequired: false,
            enumList: ['open', 'close', 'on', 'off', 'build'],
        })],
        callback: async (_args, value) => {
            const v = String(value || 'open').trim().toLowerCase();
            if (v === 'open') openPanel();
            else if (v === 'close') panel().close();
            else if (v === 'on' || v === 'off') await setEnabled(v === 'on');
            else if (v === 'build') { openPanel(); await buildFirstVersion(); }
            return '';
        },
    }));
}

function onRendered(i) {
    const index = Number(i);
    // A streamed reply can still hold its block when it's first drawn.
    if (ensureProcessed(index)) {
        const c = ctx();
        c.saveChat();
        c.updateMessageBlock(index, c.chat[index]);
    }
    renderStrip(index);
}

jQuery(async () => {
    try {
        createPanel();
        addMenuButton();
        registerCommand();
        bindStripClicks(openPanel);
        bus.addEventListener('change', (e) => {
            renderPanel();
            if (Number.isInteger(e.detail?.index)) renderStrip(e.detail.index); else renderAllStrips();
        });
        document.addEventListener('snb-strips', renderAllStrips);

        const { eventSource, eventTypes: et } = ctx();
        eventSource.on(et.CHAT_CHANGED, () => { refreshAll(); if (chatMeta() && isSoloChat() && panel().wasOpen()) panel().open(); });
        eventSource.on(et.GENERATION_STARTED, onGenerationStarted);
        eventSource.on(et.GENERATION_ENDED, onGenerationEnded);
        eventSource.on(et.GENERATION_STOPPED, onGenerationEnded);
        eventSource.on(et.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
        eventSource.on(et.MESSAGE_RECEIVED, onMessageReceived);
        eventSource.on(et.CHARACTER_MESSAGE_RENDERED, onRendered);
        eventSource.on(et.MESSAGE_SWIPED, (i) => { renderStrip(Number(i)); renderPanel(); });
        eventSource.on(et.MESSAGE_DELETED, refreshAll);
        eventSource.on(et.MESSAGE_UPDATED, (i) => renderStrip(Number(i)));
        eventSource.on(et.MORE_MESSAGES_LOADED, renderAllStrips);

        if (panel().wasOpen() && isSoloChat()) panel().open();
        refreshAll();
        console.log(`${LOG} ready`);
    } catch (err) {
        console.error(`${LOG} failed to start`, err);
        toastr.error(`Notebook failed to start: ${err.message}`);
    }
});
