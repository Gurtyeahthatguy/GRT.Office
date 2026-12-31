// @vitest-environment jsdom
// A save over a file another window changed since this one opened it asks first.

import { describe, it, expect, beforeEach } from 'vitest';
import { writeOver, CHANGED } from '../src/js/core/disk-changed.js';

describe('Saving over a file changed on disk', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="overlay" class="hidden"><div id="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
      <div class="actions"><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div></div>`;
  });
  const backend = () => {
    const calls = [];
    return { calls, write: async (overwrite) => { calls.push(overwrite); if (!overwrite) throw CHANGED; return 'written'; } };
  };

  it('writes at once when nothing changed', async () => {
    const calls = [];
    expect(await writeOver('/docs/a.odt', async (o) => { calls.push(o); return 'ok'; })).toBe('ok');
    expect(calls).toEqual([false]);
  });

  it('asks, and writes over the file only when told to', async () => {
    const { calls, write } = backend();
    const saving = writeOver('/docs/report.odt', write);
    await Promise.resolve();
    await Promise.resolve();
    expect(document.getElementById('panel-title').textContent).toBe('Changed on disk');
    expect(document.getElementById('panel-body').textContent).toContain('report.odt was changed by another window or program');
    document.querySelector('[data-choice="save"]').click();
    expect(await saving).toBe('written');
    expect(calls).toEqual([false, true]);
  });

  it('keeps the file as the other window left it on Cancel', async () => {
    const { calls, write } = backend();
    const saving = writeOver('/docs/report.odt', write);
    await Promise.resolve();
    await Promise.resolve();
    document.querySelector('[data-choice="cancel"]').click();
    await expect(saving).rejects.toThrow('Not saved: report.odt changed on disk. Save under another name to keep both.');
    expect(calls).toEqual([false]);
  });

  it('passes other errors on as they are', async () => {
    await expect(writeOver('/docs/a.odt', async () => { throw new Error('Cannot write /docs/a.odt: Permission denied'); })).rejects.toThrow('Permission denied');
  });
});
