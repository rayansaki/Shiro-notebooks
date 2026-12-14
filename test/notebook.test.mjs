import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_PAGES, extractBlock, parseLines, applyItems, undoChange, redoChange, notebookFromLines, notebookToText,
    parsePages, pagesToText, turnPrompt, seedPrompt, keyOf,
} from '../src/notebook.js';

const seedRaw = readFileSync(new URL('./sample-seed.txt', import.meta.url), 'utf8');
const seed = () => notebookFromLines(extractBlock(seedRaw).lines, DEFAULT_PAGES).notebook;

test('reads a seed run', () => {
    const { notebook, warnings } = notebookFromLines(extractBlock(seedRaw).lines, DEFAULT_PAGES);
    assert.equal(warnings.length, 0, warnings.join('\n'));
    assert.equal(notebook.length, 21);
    const c = notebook.find(e => keyOf(e) === 'milestones/c');
    assert.equal(c.status, 'waiting');
    assert.equal(c.title, 'Learn a song on guitar');
    assert.equal(notebook.filter(e => e.id === 'margin').length, 4);
    assert.equal(notebook.find(e => keyOf(e) === 'deals/twenty_quid').note, 'Sam owes Mara £20 from Thursday; insists on cash in person.');
    // pages stay in order
    const pages = notebook.map(e => e.page);
    assert.deepEqual([...new Set(pages)], ['milestones', 'deals', 'projects', 'notes']);
});

test('round trip through text keeps everything', () => {
    const nb = seed();
    const again = notebookFromLines(notebookToText(nb).split('\n'), DEFAULT_PAGES).notebook;
    assert.deepEqual(again, nb);
});

test('a reply block is found after the tracker and taken out of the text', () => {
    const reply = `Story text here.\n\n<details>\n\nTracker=\n[Mara Lin : hoodie]\n</details>\n\n<notebook>\nmilestones | c | ticked | Learn a song on guitar | He loved it, Saturday 13:40.\ndeals | twenty_quid | settled | £20 quiz bet | Paid in cash on the landing.\n</notebook>`;
    const b = extractBlock(reply);
    assert.equal(b.found, true);
    assert.equal(b.lines.length, 2);
    assert.ok(b.text.endsWith('</details>'));
    assert.ok(!b.text.includes('notebook'));
});

test('an unclosed block or one in a code fence still works', () => {
    const a = extractBlock('Text\n<notebook>\nnotes | hoodie | - | Grey hoodie | Washed it');
    assert.equal(a.found, true);
    assert.equal(a.text, 'Text');
    const b = extractBlock('Text\n```\n<notebook>\nnotes | hoodie | - | Grey hoodie\n</notebook>\n```\n');
    assert.equal(b.text, 'Text');
    assert.equal(b.lines.length, 1);
});

test('the <notebook_now> echo is not mistaken for a block', () => {
    assert.equal(extractBlock('<notebook_now>\nnotes | a | - | x\n</notebook_now>').found, false);
});

test('changes: new, updated, removed, unchanged and partial lines', () => {
    const before = seed();
    const { items, warnings } = parseLines([
        'milestones | c | ticked | Learn a song on guitar | He loved it.',      // status change
        'Projects | auntie_brenda | live',                                       // page by name, no title: keeps old
        'deals | new_bet | open | Pub quiz bet | Loser buys chips.',              // new
        'notes | mrs_aitken | remove',                                            // removed
        'notes | hoodie | - | Sam’s grey hoodie | Sam sent it via courier Davit Friday night; Mara wears it now.', // unchanged
        'Some stray sentence',
        'weather | rain | - | Rain',
    ], DEFAULT_PAGES);
    assert.equal(warnings.length, 2);
    const { after, changes } = applyItems(before, items);
    assert.deepEqual(changes.map(c => [c.key, c.kind]), [
        ['milestones/c', 'updated'], ['projects/auntie_brenda', 'updated'], ['deals/new_bet', 'new'], ['notes/mrs_aitken', 'removed'],
    ]);
    const ab = after.find(e => keyOf(e) === 'projects/auntie_brenda');
    assert.equal(ab.title, 'Operation Auntie Brenda');
    assert.match(ab.note, /Monday night/);
    assert.equal(after.length, before.length);  // one added, one removed
    // before is untouched
    assert.equal(before.find(e => keyOf(e) === 'milestones/c').status, 'waiting');
});

test('undo puts each kind of change back', () => {
    const before = seed();
    const { items } = parseLines(['milestones | c | ticked | Learn a song on guitar | Yes.', 'deals | new_bet | open | Bet | x', 'notes | mrs_aitken | remove'], DEFAULT_PAGES);
    let { after, changes } = applyItems(before, items);
    for (const ch of changes) after = undoChange(after, ch);
    const sort = (nb) => [...nb].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    assert.deepEqual(sort(after), sort(before));
});

test('redo after undo gives the changed notebook again', () => {
    const before = seed();
    const { items } = parseLines(['milestones | c | ticked | Learn a song on guitar | Yes.', 'deals | new_bet | open | Bet | x', 'notes | mrs_aitken | remove'], DEFAULT_PAGES);
    const { after, changes } = applyItems(before, items);
    let nb = after;
    for (const ch of changes) nb = undoChange(nb, ch);
    for (const ch of changes) nb = redoChange(nb, ch);
    const sort = (x) => [...x].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
    assert.deepEqual(sort(nb), sort(after));
});

test('the same entry twice in one block counts once', () => {
    const { items } = parseLines(['notes | x | - | A | one', 'notes | x | - | A | two'], DEFAULT_PAGES);
    const { changes, after } = applyItems([], items);
    assert.equal(changes.length, 1);
    assert.equal(after[0].note, 'two');
});

test('setup pages round trip and errors', () => {
    const { pages, errors } = parsePages(pagesToText(DEFAULT_PAGES));
    assert.equal(errors.length, 0);
    assert.deepEqual(pages, DEFAULT_PAGES);
    assert.ok(parsePages('').errors.length);
    assert.ok(parsePages('a | A\na | B').errors.length);
});

test('prompts carry the notebook, the pages and the kept lines', () => {
    const nb = seed();
    const t = turnPrompt({ title: "Mara's notebook", char: 'Mara', pages: DEFAULT_PAGES, keep: 'Cooldown, Current activity', notebook: nb });
    assert.match(t, /IMPORTANT STRINGS holds only these lines: Cooldown, Current activity/);
    assert.match(t, /milestones \| c \| waiting \| Learn a song on guitar/);
    assert.ok(!/<notebook>\n[\s\S]*milestones \| c/.test(t), 'the current notebook is not inside a <notebook> block');
    const s = seedPrompt({ title: "Mara's notebook", char: 'Mara', pages: DEFAULT_PAGES, keep: '' });
    assert.match(s, /page: one of milestones, deals, projects, notes/);
    assert.ok(!s.includes('except'));
});

test('a turn prompt is a sensible size', () => {
    const t = turnPrompt({ title: "Mara's notebook", char: 'Mara', pages: DEFAULT_PAGES, keep: 'Cooldown, Current activity', notebook: seed() });
    // roughly 4 characters a token
    assert.ok(t.length / 4 < 2200, `about ${Math.round(t.length / 4)} tokens`);
});
