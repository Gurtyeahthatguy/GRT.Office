// @vitest-environment jsdom

/** Insert › Folder, View › Preview and Tools › Digital Signature, as a person uses them, with what a .odb keeps of them. */

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sqliteBackend, boot, until, choose, dialogOpen } from './sqlite-backend.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { writeOdb } from '../src/js/odb.js';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'src', 'index.html'), 'utf8');
const el = (id) => document.getElementById(id);

let backend;
beforeEach(async () => {
  sessionStorage.clear();
  backend = sqliteBackend();
  await boot(backend, html);
  backend.exec(`
    CREATE TABLE "People" ("id" INTEGER PRIMARY KEY, "name" TEXT);
    INSERT INTO "People" VALUES (1, 'Ann'), (2, 'Bruno');
    CREATE TABLE "_grt_objects" (kind TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (kind, name));
    INSERT INTO "_grt_objects" VALUES ('form', 'Invoices/Monthly', '{"table":"People","fields":["name"]}'), ('form', 'Everyone', '{"table":"People","fields":[]}'),
      ('query', 'names', '{"sql":"SELECT name FROM People"}'), ('query', 'wipe', '{"sql":"DELETE FROM People"}');
  `);
  choose('View', 'Refresh Tables');
  await until(() => document.querySelector('#form-list [data-name="Everyone"]'));
});
const formRows = () => [...el('form-list').children].map((b) => `${b.dataset.folder ? 'folder ' : ''}${b.textContent}`);

describe('Insert › Folder', () => {
  it('makes a folder for forms, lists each form in its folder, and a .odb nests them as Base does', async () => {
    expect(formRows()).toEqual(['folder Invoices/', 'Monthly', 'Everyone']);
    document.querySelector('.database-pane [data-category="forms"]').click();
    choose('Insert', 'Folder…');
    await until(dialogOpen);
    expect(document.querySelector('[data-field="kind"][value="form"]').checked).toBe(true);
    document.querySelector('[data-field="name"]').value = 'Archive';
    el('panel-confirm').click();
    await until(() => formRows().includes('folder Archive/'));
    expect(formRows()).toEqual(['folder Archive/', 'folder Invoices/', 'Monthly', 'Everyone']);

    backend.dialog.save.push('/home/me/folders.odb');
    choose('File', 'Save As…');
    await until(dialogOpen);
    document.querySelector('[data-field="as"][value="odb"]').checked = true;
    el('panel-confirm').click();
    await until(() => backend.files.has('/home/me/folders.odb'));
    const xml = new TextDecoder().decode(decodeBlock(backend.files.get('/home/me/folders.odb')).bytes('content.xml'));
    expect(xml).toMatch(/<db:forms><db:component-collection db:name="Archive"><\/db:component-collection><db:component-collection db:name="Invoices"><db:component db:name="Monthly" xlink:href="forms\/Obj\d+" db:as-template="false"\/><\/db:component-collection><db:component db:name="Everyone"/);

    backend.dialog.open.push('/home/me/folders.odb');
    backend.dialog.save.push('/home/me/back.sqlite');
    choose('File', 'Open…');
    await until(() => backend.databases.has('/home/me/back.sqlite'));
    await until(() => formRows().length === 4);
    expect(formRows()).toEqual(['folder Archive/', 'folder Invoices/', 'Monthly', 'Everyone']);
  });

  it('renames a folder with what is in it, and deletes it with what is in it once asked', async () => {
    document.querySelector('#form-list [data-folder="form/Invoices"]').click();
    choose('Edit', 'Rename…');
    await until(dialogOpen);
    document.querySelector('[data-field="name"]').value = 'Bills';
    el('panel-confirm').click();
    await until(() => formRows().includes('folder Bills/'));
    expect(backend.rows("SELECT name FROM _grt_objects WHERE kind = 'form' ORDER BY name")).toEqual([['Bills/Monthly'], ['Everyone']]);
    choose('Edit', 'Delete…');
    await until(() => backend.rows("SELECT COUNT(*) FROM _grt_objects WHERE kind = 'form'")[0][0] === 1);
    expect(backend.calls.filter((c) => c.command === 'plugin:dialog|message').at(-1).payload.message).toBe('Delete the folder “Bills” and the 1 form(s) in it?');
    expect(formRows()).toEqual(['Everyone']);
  });

  it('moves a form into a folder by its name', async () => {
    document.querySelector('.database-pane [data-category="forms"]').click();
    document.querySelector('#form-list [data-name="Everyone"]').click();
    expect(await until(() => el('form-list').querySelector('.current[data-name="Everyone"]'))).toBeTruthy();
    choose('Edit', 'Rename…');
    await until(dialogOpen);
    // The form shows a field called name too, so the dialog's is found inside the dialog.
    el('panel-body').querySelector('[data-field="name"]').value = 'Invoices/Everyone';
    el('panel-confirm').click();
    await until(() => formRows().join() === 'folder Invoices/,Everyone,Monthly');
    expect(formRows()).toEqual(['folder Invoices/', 'Everyone', 'Monthly']);
  });
});

describe('View › Preview', () => {
  const preview = () => el('preview');
  it('shows nothing at first, then the rows of what is chosen, or what it is', async () => {
    document.querySelector('#table-list [data-table="People"]').click();
    await until(() => backend.calls.some((c) => c.command === 'table_page'));
    expect(preview().hidden).toBe(true);
    choose('View', 'Preview', 'Document');
    await until(() => preview().querySelector('table'));
    expect(preview().textContent).toContain('Bruno');
    expect(backend.calls.filter((c) => c.command === 'write_settings').at(-1).payload.settings.preview).toBe('document');
    choose('View', 'Preview', 'Document Information');
    await until(() => preview().textContent.includes('Rows'));
    expect(preview().textContent).toMatch(/Columns\s*id, name/);
    expect(preview().textContent).toMatch(/Rows\s*2/);
    choose('View', 'Preview', 'None');
    expect(preview().hidden).toBe(true);
  });

  it('runs a saved SELECT for its first rows, and never a query that changes the database', async () => {
    choose('View', 'Preview', 'Document');
    // Opening a query runs it, after asking when it changes every row: the answer here is no.
    backend.dialog.answer = 'No';
    document.querySelector('.database-pane [data-category="queries"]').click();
    document.querySelector('#query-list [data-name="wipe"]').click();
    await until(() => preview().textContent.includes('changes the database'));
    expect(backend.rows('SELECT COUNT(*) FROM People')).toEqual([[2]]);
    document.querySelector('#query-list [data-name="names"]').click();
    await until(() => preview().querySelector('table'));
    expect(preview().textContent).toContain('Ann');
  });

  it('shows a form\'s first record and a folder\'s contents', async () => {
    choose('View', 'Preview', 'Document');
    document.querySelector('.database-pane [data-category="forms"]').click();
    document.querySelector('#form-list [data-name="Invoices/Monthly"]').click();
    await until(() => preview().textContent.includes('Ann'));
    expect(preview().textContent).toMatch(/name\s*Ann/);
    document.querySelector('#form-list [data-folder="form/Invoices"]').click();
    await until(() => preview().textContent.includes('Folder'));
    expect(preview().textContent).toMatch(/Forms\s*Monthly/);
  });
});

describe('Tools › Digital Signature', () => {
  it('says a database has no signatures when it was not read from a signed file', async () => {
    choose('Tools', 'Digital Signature…');
    await until(dialogOpen);
    expect(el('panel-body').textContent).toContain('This file has no digital signatures.');
  });

  it('shows the signature on the macros of a signed Base file, checked, and says GRT runs none', async () => {
    const table = { name: 'T', columns: [{ name: 'x', declared: 'INTEGER' }], primaryKey: [], foreignKeys: [], indexes: [], rows: [[1]] };
    const entries = writeOdb({ tables: [table], queries: [] });
    const DSIG = 'http://www.w3.org/2000/09/xmldsig#';
    entries.push({ name: 'Basic/Standard/Module1.xml', data: '<script:module xmlns:script="http://openoffice.org/2000/script" script:name="Module1">Sub Main\nEnd Sub</script:module>', mediaType: 'text/xml' });
    entries.push({ name: 'META-INF/macrosignatures.xml', mediaType: '', data: `<?xml version="1.0" encoding="UTF-8"?><document-signatures xmlns="urn:oasis:names:tc:opendocument:xmlns:digitalsignature:1.0"><Signature xmlns="${DSIG}" Id="s1"><SignedInfo><CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/><SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><Reference URI="Basic/Standard/Module1.xml"><DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><DigestValue>AAAA</DigestValue></Reference></SignedInfo><SignatureValue>AAAA</SignatureValue></Signature></document-signatures>` });
    backend.files.set('/home/me/signed.odb', encodeBlock(entries));
    backend.dialog.open.push('/home/me/signed.odb');
    backend.dialog.save.push('/home/me/signed.sqlite');
    choose('File', 'Open…');
    await until(() => backend.databases.has('/home/me/signed.sqlite'));
    await until(() => backend.calls.some((c) => c.command === 'plugin:dialog|message' && /is signed/.test(c.payload.message)));
    choose('Tools', 'Digital Signature…');
    await until(() => dialogOpen() && el('panel-title').textContent === 'Digital Signature');
    await until(() => el('panel-body').textContent.includes('on the macros'));
    expect(el('panel-body').textContent).toMatch(/on the macros: not valid/);
    expect(el('panel-body').textContent).toContain('GRT never runs macros, signed or not');
  });
});
