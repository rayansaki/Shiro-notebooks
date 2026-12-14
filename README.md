# Shiro Notebooks

A SillyTavern extension that keeps a character's ongoing threads (deals, plans, milestones, loose ends) as notebook pages instead of in the tracker's IMPORTANT STRINGS. Each reply writes only what changed, so the model stops rewriting the same threads every turn.

Made for the Stitch preset's tracker, but it doesn't change the preset: everything it adds is added by the extension, and only in chats where the notebook is on.

## Using it

1. Open the notebook from the wand menu (**Notebook**) or with `/notebook` (also `/notebook toggle`, `close`, `on`, `off`, `build`).
2. In a chat, press **Build the first version**. Your current model reads the chat so far and writes every thread into the pages. This is one extra request.
3. From then on, each reply:
   - gets the notebook at the very end of the prompt (after the Tracker and Post History), with the rule that IMPORTANT STRINGS keeps only the lines you chose in Setup;
   - ends with a short `<notebook>` block listing only what changed. The extension takes the block out of the reply, applies it, and shows a strip under the reply with each change. On the newest reply each change has **Undo**, and an undone change has **Redo**.
4. The newest reply always has the strip while the notebook is on (it says "no changes this turn" on a quiet turn), with an **Open/Close** button for the notebook window.
5. In the notebook, the newest reply's changes show like tracked changes: new text in blue and underlined, old or removed text in red and struck through. The marks go once the next reply arrives.
6. **Edit** changes the notebook by hand. **Rebuild** starts again from the whole chat.
7. Switching it **off** for a chat asks the next reply to put the threads back into IMPORTANT STRINGS, then the tracker works exactly as before.

Swipes, regenerates, continues and deleted replies are handled: every reply keeps its own copy of the notebook, so the notebook always matches the reply you're looking at.

## Setup (per character)

- **Title**, e.g. "Mara's notebook".
- **Lines the tracker keeps** in IMPORTANT STRINGS, e.g. `Cooldown, Current activity`. Things that change every turn belong there.
- **Pages**, one per line: `id | Name | statuses | what goes on it`. The defaults are Milestones, Deals & debts, Projects and Notes. The "what goes on it" text is what the model reads, so be specific (e.g. "every goal on Mara's list in the card, including ones not started yet").

Statuses with their own look: ticked, crossed, waiting, untried (small labels, unless the entry has a note), open, claimed, settled, promise, token, planned, live, done, dropped. An entry with id `goal` shows under the page title, with boxes when it says something like "4 of 6". An entry with id `margin` is a handwritten note in the character's voice.

## The line format

```
page | id | status | title | note
```

`page | id | remove` takes an entry out. A line that leaves out the title or note keeps the old one.

## Tests

```
npm test
```

The smoke test needs jsdom: `npm install --no-save jsdom`.
