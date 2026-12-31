// @vitest-environment jsdom

/** Block references drawn: links that say which block, the id drawn faintly, and blocks shown inside other notes. */

import { describe, it, expect, beforeEach } from 'vitest';
import { NotesRenderer } from '../src/js/render-notes.js';
import { NoteDocument, makeTodo } from '../src/js/note.js';
import { makeBlock } from '../src/js/core/editor/model.js';
import { embedLoader } from '../src/js/extras.js';
import { fromDom, domPositionFor } from '../src/js/core/editor/selection.js';

const para = (text) => ({ ...makeBlock('paragraph'), runs: [{ text }] });
const embed = (target) => ({ ...makeBlock('embed'), target, wiki: true });

let surface;
let note;
let files;
let blocksKnown;

/** A renderer over a small vault, its notes read at once. */
function renderer({ current = null } = {}) {
  const paths = { kant: '/v/Kant.md', hume: '/v/Hume.md', loop: '/v/Loop.md', a: '/v/A.md', b: '/v/B.md', c: '/v/C.md', d: '/v/D.md' };
  const resolve = (title) => (title ? paths[title.toLowerCase()] ?? null : current);
  const loader = embedLoader({ resolve, read: async (path) => files[path], redraw: () => {} });
  const made = new NotesRenderer(surface, {
    resolveLink: (title) => paths[String(title).toLowerCase()] ?? null,
    embedContent: (target) => loader.content(target),
    embedKey: (target) => loader.key(target),
    currentKey: () => (current ? `${current}#` : null),
    hasBlock: (title, id) => blocksKnown.get(`${title}#${id}`.toLowerCase()) ?? null,
  });
  return { made, loader };
}

const draw = async (r, ...blocks) => {
  note.blocks = blocks;
  r.made.draw(note, new Map());
  // The first drawing starts the reads; the second shows what they found.
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  r.made.draw(note, new Map());
};

beforeEach(() => {
  document.body.innerHTML = '<div id="surface" contenteditable="true"></div>';
  surface = document.getElementById('surface');
  note = new NoteDocument();
  files = {
    '/v/Kant.md': { blocks: [para('Pure reason ^a1'), para('Practical reason ^b2')] },
    '/v/Loop.md': { blocks: [embed('Loop#^self'), para('^self'), embed('Loop')] },
    '/v/A.md': { blocks: [embed('B')] },
    '/v/B.md': { blocks: [embed('C')] },
    '/v/C.md': { blocks: [embed('D')] },
    '/v/D.md': { blocks: [para('the bottom')] },
  };
  blocksKnown = new Map([['kant#a1', true], ['kant#zz', false]]);
});

describe('a link to a block', () => {
  it('names the block it reaches, and keeps the note it names', async () => {
    const r = renderer();
    await draw(r, para('see [[Kant#^a1]] here'));
    const link = surface.querySelector('.note-link');
    expect(link.dataset).toMatchObject({ title: 'Kant', blockRef: 'a1', action: 'open-link' });
    expect(link.className).toBe('note-link');
    expect(link.title).toBe('Kant, block ^a1');
  });

  it('is marked when the note has no such block, and as unresolved when there is no such note', async () => {
    const r = renderer();
    await draw(r, para('[[Kant#^zz]] and [[Nobody#^a1]] and [[Kant#Ethics]]'));
    const [gone, nowhere, heading] = surface.querySelectorAll('.note-link');
    expect(gone.className).toBe('note-link broken');
    expect(gone.title).toContain('has no block ^zz');
    expect(nowhere.className).toBe('note-link unresolved');
    expect(heading.dataset.section).toBe('Ethics');
    expect(heading.dataset.blockRef).toBeUndefined();
  });

  it('reaches the note it is in when it names no note', async () => {
    const r = renderer({ current: '/v/Here.md' });
    await draw(r, para('back to [[#^a1]]'));
    const link = surface.querySelector('.note-link');
    expect(link.dataset.title).toBe('');
    expect(link.dataset.blockRef).toBe('a1');
    expect(link.className).toBe('note-link');
  });
});

describe('the id that ends a block', () => {
  it('is drawn faintly, as the last thing of its block only', async () => {
    const r = renderer();
    const list = makeBlock('list');
    list.items = [{ level: 0, runs: [{ text: 'item ^li1' }] }, { level: 0, runs: [{ text: 'not ^this one' }] }];
    const todo = makeTodo();
    todo.runs = [{ text: 'task ^td1' }];
    await draw(r, para('Text ^p1'), list, todo, para('^lone'), { ...makeBlock('code'), runs: [{ text: 'code ^no' }] });
    expect([...surface.querySelectorAll('.block-id')].map((n) => n.textContent)).toEqual(['^p1', '^li1', '^td1', '^lone']);
    expect(surface.querySelector('p').textContent).toBe('Text ^p1');
  });

  it('leaves the caret where the text says', async () => {
    const r = renderer();
    const block = para('Text ^p1');
    await draw(r, block);
    const mark = surface.querySelector('.block-id').firstChild;
    const read = fromDom(surface, { rangeCount: 1, anchorNode: mark, anchorOffset: 2, focusNode: mark, focusOffset: 2 });
    expect(read.anchor).toMatchObject({ blockId: block.id, offset: 7 });
  });
});

describe('a block shown inside another note', () => {
  it('shows the text of the original without its id, read only, under a head that goes there', async () => {
    const r = renderer();
    await draw(r, embed('Kant#^b2'));
    const box = surface.querySelector('.block.embed.transclusion');
    expect(box.getAttribute('contenteditable')).toBe('false');
    const head = box.querySelector('.embed-head');
    expect(head.dataset).toMatchObject({ action: 'open-embed', target: 'Kant#^b2' });
    expect(box.querySelector('.embed-shown p').textContent).toBe('Practical reason');
    expect(box.querySelectorAll('.embed-shown [data-block]')).toHaveLength(0);
  });

  it('follows the original: drawn again after a change, it shows the new text', async () => {
    const r = renderer();
    await draw(r, embed('Kant#^b2'));
    files['/v/Kant.md'] = { blocks: [para('Practical reason, second edition ^b2')] };
    r.loader.refresh();
    await draw(r, embed('Kant#^b2'));
    expect(surface.querySelector('.embed-shown p').textContent).toBe('Practical reason, second edition');
  });

  it('says plainly when the note or the block is not there, without an error', async () => {
    const r = renderer();
    await draw(r, embed('Nobody#^a1'), embed('Kant#^zz'), embed('Kant#No such heading'));
    const heads = [...surface.querySelectorAll('.embed-shown')];
    expect(heads.map((h) => h.className)).toEqual(['embed-shown broken', 'embed-shown broken', 'embed-shown broken']);
    expect(heads[0].textContent).toBe('Nobody#^a1 (no such note)');
    expect(heads[0].querySelector('[data-action]')).toBeNull();
    expect(heads[1].textContent).toBe('Kant#^zz (not in that note)');
    expect(heads[1].querySelector('.embed-head').dataset.action).toBe('open-embed');
  });

  it('is not shown inside itself: a note that shows itself stops at once', async () => {
    const r = renderer({ current: '/v/Loop.md' });
    await draw(r, ...files['/v/Loop.md'].blocks);
    const shown = [...surface.querySelectorAll('.embed-shown')];
    expect(shown[0].className).toBe('embed-shown');
    expect(shown.some((s) => s.textContent.includes('shown inside itself'))).toBe(true);
    const outer = [...surface.children].filter((child) => child.matches('.block.embed')).map((box) => box.firstElementChild);
    expect(outer).toHaveLength(2);
    expect(outer[1].textContent).toBe('Loop (shown inside itself, so not again)');
  });

  it('goes no deeper than three notes', async () => {
    const r = renderer();
    await draw(r, embed('A'));
    for (let i = 0; i < 4; i += 1) await draw(r, embed('A'));
    expect(surface.textContent).toContain('D (too deep to show here: open it)');
    expect(surface.textContent).not.toContain('the bottom');
  });

  it('shows at most so many blocks in one drawing, however many embeds ask', async () => {
    files['/v/Hume.md'] = { blocks: Array.from({ length: 400 }, (_, i) => para(`line ${i}`)) };
    const r = renderer();
    const many = Array.from({ length: 8 }, () => embed('Hume'));
    await draw(r, ...many);
    expect(surface.querySelectorAll('.embed-shown p:not(.embed-more)').length).toBe(2000);
    expect(surface.querySelector('.embed-more')).toBeTruthy();
  });

  it('cannot be ticked, edited or drawn on from inside the note showing it', async () => {
    const todo = makeTodo();
    todo.runs = [{ text: 'task ^t1' }];
    files['/v/Hume.md'] = { blocks: [todo] };
    const r = renderer();
    await draw(r, embed('Hume#^t1'));
    const box = surface.querySelector('.embed-shown');
    expect(box.querySelector('[data-action="toggle-todo"]')).toBeNull();
    expect(box.querySelector('.todo-text').textContent).toBe('task');
  });
});

describe('a line that is only an embed', () => {
  it('keeps its text to edit and shows the block under it', async () => {
    const r = renderer();
    const line = para('![[Kant#^a1]]');
    await draw(r, line);
    const element = surface.querySelector(`[data-block="${line.id}"]`);
    const preview = element.querySelector('.embed-preview');
    expect(preview.getAttribute('contenteditable')).toBe('false');
    expect(preview.querySelector('p').textContent).toBe('Pure reason');
    expect(element.querySelector('.note-link').dataset.blockRef).toBe('a1');
  });

  it('does not count the block it shows as its own text', async () => {
    const r = renderer();
    const line = para('![[Kant#^a1]]');
    await draw(r, line);
    const end = domPositionFor(surface, { blockId: line.id, offset: 13, itemIndex: null });
    expect(end.node.nodeValue).toBe('[[Kant#^a1]]');
    expect(end.node.parentElement.closest('.embed-preview')).toBeNull();
    const beyond = domPositionFor(surface, { blockId: line.id, offset: 40, itemIndex: null });
    expect(beyond.node.parentElement.closest('.embed-preview')).toBeNull();
  });

  it('shows nothing extra for an embed in the middle of a sentence', async () => {
    const r = renderer();
    await draw(r, para('see ![[Kant#^a1]] here'));
    expect(surface.querySelector('.embed-preview')).toBeNull();
  });
});
