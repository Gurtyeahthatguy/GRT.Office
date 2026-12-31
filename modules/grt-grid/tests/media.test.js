// @vitest-environment jsdom
// Insert › Media › Audio or Video: the file kept in the ODS as LibreOffice keeps it, or a link never followed, and never played.

import { describe, it, expect } from 'vitest';
import { readOds, writeOds } from '../src/js/core/formats/ods.js';
import { writeXlsx } from '../src/js/core/formats/xlsx.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { GridModel } from '../src/js/model.js';
import { cleanMedia, mediaHtml } from '../src/js/core/draw/media.js';
import { drawingPrimitives } from '../src/js/core/draw/print.js';

const through = (entries) => decodeBlock(encodeBlock(entries));
const WAV = 'data:audio/x-wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const sheetWith = (media) => new GridModel({ sheets: [{ id: 's1', name: 'Sheet1', cells: {} }], drawings: [{ id: 'm', kind: 'media', x: 20, y: 20, w: 200, h: 40, sheet: 's1', anchor: { type: 'page' }, media }] });

describe('Audio or Video', () => {
  it('goes into ODS as draw:plugin with the file in Media/, stored, and comes back the same', () => {
    const model = sheetWith({ resource: WAV, mime: 'audio/x-wav', name: 'tone.wav', loop: true, volume: -6 });
    const ods = writeOds(model.exportJSON());
    const content = ods.entries.find((e) => e.name === 'content.xml').data;
    expect(content).toContain('<draw:plugin xlink:href="Media/media1.wav" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad" draw:mime-type="audio/x-wav"><draw:param draw:name="Loop" draw:value="true"/><draw:param draw:name="Mute" draw:value="false"/><draw:param draw:name="VolumeDB" draw:value="-6"/></draw:plugin>');
    expect(ods.entries.find((e) => e.name === 'Media/media1.wav')).toMatchObject({ store: true });
    expect(ods.entries.find((e) => e.name === 'META-INF/manifest.xml').data).toContain('manifest:full-path="Media/media1.wav" manifest:media-type="audio/x-wav"');
    const back = readOds(through(ods.entries));
    expect(back.losses.lines()).toEqual([]);
    const media = new GridModel(back.document).drawings[0].media;
    expect(media).toMatchObject({ resource: WAV, mime: 'audio/x-wav', loop: true, mute: false, volume: -6 });
  });

  it('keeps a linked file as a link, and says what XLSX and a flat file leave out', () => {
    const linked = sheetWith({ link: '../tone.wav', mime: 'audio/x-wav' });
    const ods = writeOds(linked.exportJSON());
    expect(ods.entries.find((e) => e.name === 'content.xml').data).toContain('xlink:href="../tone.wav"');
    expect(ods.entries.some((e) => e.name.startsWith('Media/'))).toBe(false);
    expect(new GridModel(readOds(through(ods.entries)).document).drawings[0].media).toMatchObject({ link: '../tone.wav', name: 'tone.wav' });
    const embedded = sheetWith({ resource: WAV, name: 'tone.wav' });
    expect(writeXlsx(embedded.exportJSON()).losses.lines().join()).toMatch(/Sounds and films/);
    expect(writeOds(embedded.exportJSON(), { flat: true }).losses.lines().join()).toMatch(/Sounds and films/);
  });

  it('shows and prints its name, and refuses what is no sound or film', () => {
    const o = { kind: 'media', x: 0, y: 0, w: 200, h: 40, media: { resource: WAV, name: 'tone <1>.wav' } };
    expect(mediaHtml(o)).toContain('tone &lt;1&gt;.wav');
    expect(mediaHtml(o)).not.toMatch(/<audio|<video/);
    expect(drawingPrimitives(o).map((p) => p.type)).toEqual(['rect', 'ellipse', 'polyline', 'text']);
    expect(cleanMedia({ resource: 'data:text/html;base64,PGI+', name: 'x.html' }).resource).toBe(undefined);
  });
});
