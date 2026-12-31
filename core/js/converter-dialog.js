/** File › Wizards › Document Converter: chosen files written again in one format into a folder, none overwritten, each with what it lost. */

import { showPanel, readFields, escapeHtml } from './panel.js';

const SPREADSHEETS = { what: 'Spreadsheets', formats: [{ value: 'ods', label: 'OpenDocument spreadsheet (.ods)' }, { value: 'xlsx', label: 'Excel workbook (.xlsx)' }] };

/**
 * @param {{pickFiles: () => Promise<string[]>, pickFolder: () => Promise<?string>, convert: (path, folder, format) => Promise<{name: string, written: boolean, losses: string[], error?: string}>,
 *   what?: string, formats?: {value: string, label: string}[]}} host what the files are, and the formats to write, the first chosen
 */
export async function documentConverterDialog(host) {
  const { what, formats } = { ...SPREADSHEETS, ...host };
  const files = [];
  let folder = null;
  const html = `<div class="panel-form">
    <p>${escapeHtml(what)} in other formats written again in one, into a folder; a file already there is left as it is.</p>
    <div><button type="button" data-pick="files">Choose Files…</button> <span class="converter-files">No files chosen</span></div>
    <div><button type="button" data-pick="folder">Target Folder…</button> <span class="converter-folder">No folder chosen</span></div>
    <label>Write as <select data-field="format">${formats.map((f, i) => `<option value="${escapeHtml(f.value)}"${i ? '' : ' selected'}>${escapeHtml(f.label)}</option>`).join('')}</select></label>
  </div>`;
  const shown = showPanel('Document Converter', html, 'Convert');
  const body = document.getElementById('panel-body');
  body.querySelector('[data-pick="files"]').addEventListener('click', async () => {
    const picked = await host.pickFiles();
    for (const path of picked) if (!files.includes(path)) files.push(path);
    body.querySelector('.converter-files').textContent = files.length ? `${files.length} file${files.length === 1 ? '' : 's'}: ${files.map((f) => f.split(/[\\/]/).pop()).join(', ')}` : 'No files chosen';
  });
  body.querySelector('[data-pick="folder"]').addEventListener('click', async () => {
    folder = (await host.pickFolder()) ?? folder;
    body.querySelector('.converter-folder').textContent = folder ?? 'No folder chosen';
  });
  if (!(await shown)) return null;
  const format = formats.find((f) => f.value === readFields().format)?.value ?? formats[0].value;
  if (!files.length || !folder) return null;
  const results = [];
  for (const path of files) {
    try {
      results.push(await host.convert(path, folder, format));
    } catch (error) {
      results.push({ name: path.split(/[\\/]/).pop(), written: false, losses: [], error: String(error?.message ?? error) });
    }
  }
  const rows = results.map((r) => `<li><b>${escapeHtml(r.name)}</b>: ${r.written ? 'written' : escapeHtml(r.error ?? 'not written')}${r.losses.length ? `<ul>${r.losses.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : ''}</li>`).join('');
  await showPanel('Document Converter', `<p>${results.filter((r) => r.written).length} of ${results.length} written into ${escapeHtml(folder)}.</p><ul class="converter-log">${rows}</ul>`, null);
  return results;
}
