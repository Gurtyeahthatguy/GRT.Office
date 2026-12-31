/** Block references: ids at the end of blocks, links and embeds that reach them, and what follows a change. */

import { describe, it, expect, vi } from 'vitest';
import {
  blockIdOf, loneIdOf, isBlockId, findBlock, blockContent, withoutId, newBlockId, existingTarget, addBlockId,
  canTakeId, referenceText, lineWithId, idsInText, EMBED_LINE,
} from '../src/js/block-refs.js';
import { linkParts, blockRefsIn, linksInNote, linksIn, buildTitleIndex, backlinksTo } from '../src/js/links.js';
import { embedLoader, splitTarget } from '../src/js/extras.js';
import { renameLinks } from '../src/js/notes-tools.js';
import { NoteDocument, fromMarkdown, toMarkdown } from '../src/js/note.js';
import { makeBlock, runsText } from '../src/js/core/editor/model.js';

const para = (text, extra = {}) => ({ ...makeBlock('paragraph'), runs: [{ text }], ...extra });
const list = (...items) => ({ ...makeBlock('list'), items: items.map(([level, text]) => ({ level, runs: [{ text }] })) });
const textOf = (block) => runsText(block.runs ?? []);
const fixed = (...bytes) => () => new Uint8Array(bytes);

describe('reading a block id', () => {
  it('takes the id that ends a line, after a space', () => {
    expect(blockIdOf('Kant wrote this. ^ab12cd')).toBe('ab12cd');
    expect(blockIdOf('dash-ed ^my-id  ')).toBe('my-id');
    expect(blockIdOf('^alone')).toBe('alone');
  });

  it('takes nothing glued to a word, in the middle, or out of the letters Obsidian allows', () => {
    expect(blockIdOf('x^ab12cd')).toBeNull();
    expect(blockIdOf('^ab12cd and more')).toBeNull();
    expect(blockIdOf('wrong ^ab_cd')).toBeNull();
    expect(blockIdOf('wrong ^àbc')).toBeNull();
    expect(blockIdOf(`long ^${'a'.repeat(65)}`)).toBeNull();
    expect(blockIdOf(null)).toBeNull();
  });

  it('knows a paragraph that is only an id', () => {
    expect(loneIdOf(para('  ^tab1  '))).toBe('tab1');
    expect(loneIdOf(para('text ^tab1'))).toBeNull();
    expect(loneIdOf({ kind: 'code', runs: [{ text: '^tab1' }] })).toBeNull();
    expect(isBlockId('ok-1')).toBe(true);
    expect(isBlockId('no way')).toBe(false);
  });
});

describe('finding the block an id names', () => {
  const quote = { ...makeBlock('quote'), runs: [{ text: 'A quotation' }] };
  const table = makeBlock('table', { rows: 2, cols: 2 });
  const code = { ...makeBlock('code'), runs: [{ text: 'let x = y ^notid' }] };
  const blocks = [
    para('First ^one'),
    list([0, 'item a ^two'], [1, 'under a'], [0, 'item b']),
    quote, para('^three'),
    table, para('^four'),
    code,
  ];

  it('finds a paragraph, a list item, and the block before a lone id', () => {
    expect(findBlock(blocks, 'one').block).toBe(blocks[0]);
    expect(findBlock(blocks, 'two')).toMatchObject({ block: blocks[1], itemIndex: 0 });
    expect(findBlock(blocks, 'three').block).toBe(quote);
    expect(findBlock(blocks, 'four').block).toBe(table);
  });

  it('ignores case, as links are typed by hand', () => {
    expect(findBlock(blocks, 'ONE').block).toBe(blocks[0]);
  });

  it('finds nothing in code, for an id that is not there, or for a malformed one', () => {
    expect(findBlock(blocks, 'notid')).toBeNull();
    expect(findBlock(blocks, 'five')).toBeNull();
    expect(findBlock(blocks, '"><script>')).toBeNull();
    expect(findBlock(null, 'one')).toBeNull();
  });

  it('shows a block without its id, and a list item with the items under it', () => {
    expect(textOf(blockContent(blocks, 'one')[0])).toBe('First');
    const [item] = blockContent(blocks, 'two');
    expect(item.kind).toBe('list');
    expect(item.items.map((i) => [i.level, runsText(i.runs)])).toEqual([[0, 'item a'], [1, 'under a']]);
    expect(blockContent(blocks, 'three')[0].kind).toBe('quote');
    expect(blockContent(blocks, 'nothing')).toBeNull();
  });

  it('copies what it shows, so the original is never changed through an embed', () => {
    const [shown] = blockContent(blocks, 'one');
    shown.runs[0].text = 'changed';
    expect(textOf(blocks[0])).toBe('First ^one');
  });

  it('keeps the formatting of the text before the id', () => {
    const runs = [{ text: 'bold', bold: true }, { text: ' plain ^xy12' }];
    expect(withoutId(runs)).toEqual([{ text: 'bold', bold: true }, { text: ' plain' }]);
    expect(withoutId([{ text: 'no id' }])).toEqual([{ text: 'no id' }]);
  });

  it('finds the line of indexed text a block id ends, for a preview', () => {
    const body = 'First line ^one\nA table row\n^four\nlast';
    expect(lineWithId(body, 'one')).toBe('First line');
    expect(lineWithId(body, 'four')).toBe('A table row');
    expect(lineWithId(body, 'none')).toBeNull();
    expect([...idsInText(body)].sort()).toEqual(['four', 'one']);
  });
});

describe('giving a block an id', () => {
  it('makes six letters and digits, never one the note uses', () => {
    const id = newBlockId([para('x')]);
    expect(id).toMatch(/^[a-z0-9]{6}$/);
    const random = vi.fn().mockReturnValueOnce(new Uint8Array([0, 0, 0, 0, 0, 0])).mockReturnValue(new Uint8Array([1, 1, 1, 1, 1, 1]));
    expect(newBlockId([para('taken ^aaaaaa')], random)).toBe('bbbbbb');
  });

  it('puts the id at the end of a paragraph, after one space', () => {
    const note = new NoteDocument({ blocks: [para('Kant wrote this.'), para('Ends in a space ')] });
    expect(addBlockId(note, note.blocks[0].id, null, fixed(0, 1, 2, 3, 4, 5))).toEqual({ id: 'abcdef' });
    expect(textOf(note.blocks[0])).toBe('Kant wrote this. ^abcdef');
    addBlockId(note, note.blocks[1].id, null, fixed(6, 7, 8, 9, 10, 11));
    expect(textOf(note.blocks[1])).toBe('Ends in a space ^ghijkl');
    expect(note.dirty).toBe(true);
  });

  it('puts it at the end of the list item the caret is in', () => {
    const note = new NoteDocument({ blocks: [list([0, 'one'], [0, 'two'])] });
    addBlockId(note, note.blocks[0].id, 1, fixed(0, 0, 0, 0, 0, 0));
    expect(note.blocks[0].items.map((i) => runsText(i.runs))).toEqual(['one', 'two ^aaaaaa']);
  });

  it('puts it on a line of its own after a quote, a table or code, as Obsidian asks', () => {
    const quote = { ...makeBlock('quote'), runs: [{ text: 'Said' }] };
    const note = new NoteDocument({ blocks: [quote, para('after')] });
    addBlockId(note, quote.id, null, fixed(0, 0, 0, 0, 0, 0));
    expect(note.blocks.map(textOf)).toEqual(['Said', '^aaaaaa', 'after']);
    expect(findBlock(note.blocks, 'aaaaaa').block).toBe(note.blocks[0]);
  });

  it('refuses an empty paragraph, which has nothing to name', () => {
    const note = new NoteDocument({ blocks: [para('   ')] });
    expect(canTakeId(note.blocks, note.blocks[0].id)).toBe(false);
    expect(addBlockId(note, note.blocks[0].id)).toBeNull();
    expect(textOf(note.blocks[0])).toBe('   ');
    expect(canTakeId(note.blocks, 'no-such-block')).toBe(false);
  });

  it('reuses an id already there: at the end, or on the line after', () => {
    const table = makeBlock('table', { rows: 1, cols: 1 });
    const blocks = [para('Has one ^old1'), table, para('^tab2'), list([0, 'x ^it3'])];
    expect(existingTarget(blocks, blocks[0].id)).toEqual({ id: 'old1' });
    expect(existingTarget(blocks, table.id)).toEqual({ id: 'tab2' });
    expect(existingTarget(blocks, blocks[2].id)).toEqual({ id: 'tab2' });
    expect(existingTarget(blocks, blocks[3].id, 0)).toEqual({ id: 'it3' });
    expect(existingTarget([para('none')], 'x')).toBeNull();
  });

  it('reaches a heading by its text, unless its text cannot stand in a link', () => {
    const heading = { ...makeBlock('heading', { level: 2 }), level: 2, runs: [{ text: 'Second  part' }] };
    const odd = { ...makeBlock('heading', { level: 2 }), level: 2, runs: [{ text: 'C# notes' }] };
    expect(existingTarget([heading], heading.id)).toEqual({ heading: 'Second part' });
    expect(existingTarget([odd], odd.id)).toBeNull();
    expect(referenceText('Kant', { heading: 'Second part' })).toBe('[[Kant#Second part]]');
  });

  it('writes the reference and the embed Obsidian reads', () => {
    expect(referenceText('Kant', { id: 'ab12cd' })).toBe('[[Kant#^ab12cd]]');
    expect(referenceText('Kant', { id: 'ab12cd' }, { embed: true })).toBe('![[Kant#^ab12cd]]');
  });
});

describe('ids through a Markdown file', () => {
  it('are written where Obsidian looks for them and read back to the same blocks', () => {
    const note = fromMarkdown('A paragraph.\n\n> A quote\n\n- [ ] a task\n', 'Note');
    addBlockId(note, note.blocks[0].id, null, fixed(0, 0, 0, 0, 0, 0));
    addBlockId(note, note.blocks[1].id, null, fixed(1, 1, 1, 1, 1, 1));
    addBlockId(note, note.blocks.find((b) => b.kind === 'todo').id, null, fixed(2, 2, 2, 2, 2, 2));
    const text = toMarkdown(note);
    expect(text).toBe('A paragraph. ^aaaaaa\n\n> A quote\n\n^bbbbbb\n\n- [ ] a task ^cccccc\n');
    const again = fromMarkdown(text, 'Note');
    expect(textOf(findBlock(again.blocks, 'aaaaaa').block)).toBe('A paragraph. ^aaaaaa');
    expect(findBlock(again.blocks, 'bbbbbb').block.kind).toBe('quote');
    expect(findBlock(again.blocks, 'cccccc').block.kind).toBe('todo');
  });

  it('read a line that is only an embed of a block as an embed', () => {
    const note = fromMarkdown('![[Kant#^ab12cd]]\n', 'Note');
    expect(note.blocks[0]).toMatchObject({ kind: 'embed', wiki: true, target: 'Kant#^ab12cd' });
    expect(toMarkdown(note)).toBe('![[Kant#^ab12cd]]\n');
    expect(EMBED_LINE.exec('![[Kant#^ab12cd|shown]]')[1]).toBe('Kant#^ab12cd');
    expect(EMBED_LINE.test('see ![[Kant#^ab12cd]]')).toBe(false);
  });
});

describe('links to blocks', () => {
  it('say which note, heading and block they reach', () => {
    expect(linkParts('Kant#^ab12cd')).toEqual({ title: 'Kant', section: null, blockId: 'ab12cd' });
    expect(linkParts('Folder/Kant.md#Ethics|shown')).toEqual({ title: 'Kant', section: 'Ethics', blockId: null });
    expect(linkParts('#^here')).toEqual({ title: '', section: null, blockId: 'here' });
    expect(linkParts('Kant')).toEqual({ title: 'Kant', section: null, blockId: null });
    expect(linkParts('Kant#^bad id')).toEqual({ title: 'Kant', section: '^bad id', blockId: null });
  });

  it('are found in text, links and embeds alike', () => {
    expect(blockRefsIn('see [[Kant#^a1]] and ![[Hume#^b2]], [[#^c3]] and [[Kant]]')).toEqual([
      { title: 'Kant', id: 'a1' }, { title: 'Hume', id: 'b2' }, { title: '', id: 'c3' },
    ]);
    expect(linksIn('a ![[Hume#^b2]] b')).toEqual(['Hume']);
  });

  it('count a note shown inside another as a link to it', () => {
    const note = new NoteDocument({ blocks: [para('x'), { ...makeBlock('embed'), target: 'Hume#^b2', wiki: true }, { ...makeBlock('embed'), target: '/a/file.grt' }] });
    expect(linksInNote(note)).toEqual(['Hume']);
    expect(note.plainText()).toContain('![[Hume#^b2]]');
    expect(note.plainText()).toContain('/a/file.grt');
  });

  it('are counted in the backlinks of the note whose blocks they reach', () => {
    const catalogue = [
      { path: '/v/Kant.md', title: 'Kant', links: [], body: 'A ^a1\nB ^b2' },
      { path: '/v/Essay.md', title: 'Essay', links: ['Kant'], body: 'see [[Kant#^a1]] and ![[Kant#^b2]] and [[Kant]] and [[#^own]] and [[Kant#^gone]]' },
      { path: '/v/Other.md', title: 'Other', links: ['Kant'], body: 'only [[Kant]]' },
    ];
    const found = backlinksTo('/v/Kant.md', catalogue, buildTitleIndex(catalogue));
    expect(found.map((f) => [f.title, f.blocks])).toEqual([['Essay', 2], ['Other', 0]]);
  });

  it('follow a rename, in text and in embeds, keeping the block', () => {
    const embed = { ...makeBlock('embed'), target: 'Kant#^b2', wiki: true };
    const note = new NoteDocument({ blocks: [para('see [[Kant#^a1|this]]'), embed, { ...makeBlock('embed'), target: 'Hume#^x', wiki: true }] });
    expect(renameLinks(note, 'Kant', 'Immanuel Kant')).toBe(2);
    expect(textOf(note.blocks[0])).toBe('see [[Immanuel Kant#^a1|this]]');
    expect(note.blocks[1].target).toBe('Immanuel Kant#^b2');
    expect(note.blocks[2].target).toBe('Hume#^x');
  });
});

describe('the embeds of blocks', () => {
  const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  const notes = {
    '/v/Kant.md': { blocks: [para('Pure reason ^a1'), list([0, 'item ^b2'], [1, 'child'])] },
  };
  const setup = (extra = {}) => {
    const redraw = vi.fn();
    const read = vi.fn(async (path) => structuredClone(notes[path]) ?? Promise.reject(new Error('gone')));
    const resolve = (title) => ({ kant: '/v/Kant.md', gone: '/v/Gone.md', locked: '/v/Locked.md' }[title.toLowerCase()] ?? null);
    return { redraw, read, loader: embedLoader({ resolve, read, redraw, ...extra }) };
  };

  it('show the block named, without its id, once read', async () => {
    const { loader, redraw } = setup();
    expect(loader.content('Kant#^a1')).toBeNull();
    await tick();
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(textOf(loader.content('Kant#^a1')[0])).toBe('Pure reason');
    expect(loader.content('Kant#^B2')[0].items).toHaveLength(2);
  });

  it('say why a block is not shown, and never throw', async () => {
    const { loader } = setup({ read: async (path) => (path === '/v/Locked.md' ? null : Promise.reject(new Error('unreadable'))) });
    loader.content('Locked#^a1');
    loader.content('Gone#^a1');
    await tick();
    expect(loader.content('Nobody#^a1')).toBe('missing');
    expect(loader.content('Locked#^a1')).toBe('locked');
    expect(loader.content('Gone#^a1')).toBe('missing');
    const { loader: kant } = setup();
    kant.content('Kant');
    await tick();
    expect(kant.content('Kant#^zz9')).toBe('no-part');
    expect(kant.content('Kant#No heading')).toBe('no-part');
  });

  it('take the note being written as it stands, without reading it', () => {
    const live = [para('typed just now ^a1')];
    const { loader, read } = setup({ live: (path) => (path === '/v/Kant.md' ? live : null) });
    expect(textOf(loader.content('Kant#^a1')[0])).toBe('typed just now');
    live[0].runs = [{ text: 'and changed ^a1' }];
    expect(textOf(loader.content('Kant#^a1')[0])).toBe('and changed');
    expect(read).not.toHaveBeenCalled();
  });

  it('read a note again when it is forgotten, and drop an answer that came too late', async () => {
    const { loader, read } = setup();
    loader.content('Kant#^a1');
    loader.forget('/v/Kant.md');
    notes['/v/Kant.md'].blocks[0] = para('Second edition ^a1');
    await tick();
    expect(loader.content('Kant#^a1')).toBeNull();
    await tick();
    expect(textOf(loader.content('Kant#^a1')[0])).toBe('Second edition');
    expect(read).toHaveBeenCalledTimes(2);
    notes['/v/Kant.md'].blocks[0] = para('Pure reason ^a1');
  });

  it('read every note shown again on refresh, drawing again only when one changed', async () => {
    const { loader, redraw } = setup();
    loader.content('Kant#^a1');
    await tick();
    expect(redraw).toHaveBeenCalledTimes(1);
    loader.refresh();
    expect(textOf(loader.content('Kant#^a1')[0])).toBe('Pure reason');
    await tick();
    expect(redraw).toHaveBeenCalledTimes(1);
    notes['/v/Kant.md'].blocks[0] = para('Revised ^a1');
    loader.refresh();
    await tick();
    expect(redraw).toHaveBeenCalledTimes(2);
    expect(textOf(loader.content('Kant#^a1')[0])).toBe('Revised');
    notes['/v/Kant.md'].blocks[0] = para('Pure reason ^a1');
  });

  it('keep only so many notes', async () => {
    const read = vi.fn(async () => ({ blocks: [para('x ^a1')] }));
    const loader = embedLoader({ resolve: (title) => `/v/${title}.md`, read, redraw: () => {}, limit: 3 });
    for (const name of ['A', 'B', 'C', 'D', 'E']) loader.content(`${name}#^a1`);
    await tick();
    loader.content('A#^a1');
    expect(read).toHaveBeenCalledTimes(6);
  });

  it('name what each embed stands for, to catch one shown inside itself', () => {
    const { loader } = setup();
    expect(loader.key('Kant#^A1')).toBe('/v/Kant.md#^a1');
    expect(loader.key('Kant')).toBe('/v/Kant.md#');
    expect(loader.key('Nobody#^a1')).toBeNull();
    expect(splitTarget(' Kant # ^a1 ')).toEqual({ title: 'Kant', part: '^a1' });
  });
});
