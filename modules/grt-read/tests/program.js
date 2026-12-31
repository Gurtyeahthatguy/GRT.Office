/** The real program driven through its own buttons, over a machine kept in memory. */

import { vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const html = readFileSync('src/index.html', 'utf8');
export const el = (id) => document.getElementById(id);
export const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const until = async (p, ms = 6000) => { const t = Date.now() + ms; while (Date.now() < t) { if (p()) return true; await wait(5); } return Boolean(p()); };
export let S;
export let toasts;
export const calls = (c) => S.calls.filter((x) => x.command === c);
export const pathOf = (c) => decodeURIComponent(c.options.headers['x-grt-path']);
export const passOf = (c) => c.options.headers['x-grt-password'] ?? null;
export const panel = () => !el('overlay').classList.contains('hidden');
export const title = () => el('panel-title').textContent;
export const choose = (id) => document.querySelector(`[data-choice="${id}"]`).click();
export const latin = (b) => Buffer.from(b).toString('latin1');

export async function boot({ stored = {}, files, first, passwords = {}, settings = {}, orphans = [] }) {
  vi.resetModules();
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  document.body.className = '';
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView = () => {};
  S = { calls: [], files: { ...files }, listeners: {}, settings, orphans, open: [], save: [], dir: [], initial: first, stored };
  window.__TAURI__ = {
    core: { invoke: async (command, payload, options) => {
      S.calls.push({ command, payload, options });
      const H = options?.headers;
      switch (command) {
        case 'runtime_info': return { ephemeral: false, version: 't', initialFile: S.initial ?? null };
        case 'read_settings': return S.settings;
        case 'write_settings': S.settings = payload.settings; return true;
        case 'read_pdf': {
          const need = passwords[payload.path];
          if (need && payload.password === null) throw new Error('grt:password-needed:pdf');
          if (need && payload.password !== need) throw new Error('grt:password-wrong');
          return S.files[payload.path];
        }
        case 'read_file': if (S.stored?.[payload.path]) return S.stored[payload.path]; return passwords[payload.path] ? Uint8Array.from(Buffer.from('%PDF-1.7 sealed /Encrypt')) : S.files[payload.path];
        case 'write_pdf': case 'write_file_atomic': S.files[decodeURIComponent(H['x-grt-path'])] = payload; return undefined;
        case 'file_exists': return payload.path in S.files;
        case 'recovery_begin': return { id: '0123456789abcdef', path: '/recovery/0123456789abcdef.session' };
        case 'recovery_list': return S.orphans;
        case 'plugin:dialog|open': return payload.options.directory ? S.dir.shift() ?? null : S.open.shift() ?? null;
        case 'plugin:dialog|save': return S.save.shift() ?? null;
        default: return null;
      }
    } },
    event: { listen: async (n, h) => { S.listeners[n] = h; return () => {}; } },
  };
  const pdfjs = await import('../src/vendor/pdf.mjs');
  Object.defineProperty(pdfjs.GlobalWorkerOptions, 'workerSrc', { configurable: true, get: () => resolve('src/vendor/pdf.worker.mjs'), set: () => {} });
  toasts = [];
  new MutationObserver(() => { const t = el('toast').textContent; if (t && t !== toasts.at(-1)) toasts.push(t); }).observe(el('toast'), { childList: true, characterData: true, subtree: true });
  await import('../src/js/main.js');
  await wait(60);
}
export const thumbs = () => document.querySelectorAll('#thumbnails .thumb').length;
export const pages = () => document.querySelectorAll('#pages .page').length;
export const givePassword = async (p) => { await until(() => panel() && document.querySelector('[data-field="password"]')); document.querySelector('[data-field="password"]').value = p; el('panel-confirm').click(); };
export const UNASKED = { fingerprintBeforeSave: false };
export const click = (n, o = {}) => document.querySelectorAll('#thumbnails .thumb')[n].dispatchEvent(new window.MouseEvent('click', { bubbles: true, ...o }));
