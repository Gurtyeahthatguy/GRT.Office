/** Slides' document as a PowerPoint presentation. */

import { NS, tag, xmlDocument } from '../xml.js';
import { Losses } from '../losses.js';
import { REL, relsXml, contentTypesXml } from './ooxml.js';
import { naturalSize } from '../images.js';
import { EMU_PER_PX } from './drawingml.js';
import { footerBoxes } from './slide-footer.js';
import { fieldShown } from './slide-fields.js';
import { writePptxDrawing, fillXml, lineXml, effectsXml } from './draw-ooxml.js';
import { connectorPoints } from '../draw/render.js';
import { slidesLook, isDrawing, textBoxFill, textBoxLine } from './slide-look.js';
import { cleanTheme } from '../color-themes.js';
import { ooxmlChartPart, OOXML_CHART_TYPE, REL_CHART, C as CHART_NS } from './chart-object.js';

const PML = 'application/vnd.openxmlformats-officedocument.presentationml';
const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RELS = {
  ...REL,
  presProps: `${REL_BASE}/presProps`,
  viewProps: `${REL_BASE}/viewProps`,
  tableStyles: `${REL_BASE}/tableStyles`,
  comments: `${REL_BASE}/comments`,
  commentAuthors: `${REL_BASE}/commentAuthors`,
  notesMaster: `${REL_BASE}/notesMaster`,
};
const P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
/** Comment places are in PowerPoint's master units, 576 to the inch; a slide pixel is 1/96 inch. */
const COMMENT_UNITS = 576 / 96;
const TABLE_URI = 'http://schemas.openxmlformats.org/drawingml/2006/table';

const PICTURES = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };
// The faces whose metrics match what Slides draws, and that every Office has.
const TYPEFACES = { sans: 'Arial', serif: 'Times New Roman', mono: 'Courier New' };

const emu = (px) => String(Math.round(Number(px ?? 0) * EMU_PER_PX));
const hex = (color, fallback = '000000') => {
  const value = String(color ?? '').replace('#', '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(value)) return value.toUpperCase();
  if (/^[0-9a-f]{3}$/.test(value)) return [...value].map((c) => c + c).join('').toUpperCase();
  return fallback;
};
const solid = (color) => tag('a:solidFill', {}, tag('a:srgbClr', { val: hex(color) }));

/**
 * @param {object} document Slides' toJSON()
 * @param {Map<string, Uint8Array>} images resource path to bytes
 * @returns {{entries: object[], losses: Losses}}
 */
export function writePptx(document, images = new Map()) {
  const out = new PptxWriter(document, images).write();
  if (hasCovered(document)) out.losses.add(COVERED);
  return out;
}

/** Whether a presentation has text or cells marked to be covered, which a file of it holds in full. */
export function hasCovered(document) {
  return (document.slides ?? []).some((slide) => (slide.elements ?? []).some((e) => (e.kind === 'table' && e.redact?.length) || (e.content ?? []).some((r) => r.redact)));
}
const COVERED = 'Text marked to be covered, written in full: File, Export As, Redacted Export makes a copy without it';


class PptxWriter {
  constructor(document, images) {
    this.doc = document;
    this.images = images;
    this.losses = new Losses();
    this.media = new Map();
    this.canvas = document.canvas ?? { w: 1920, h: 1080 };
    this.theme = { background: '#ffffff', accent: '#1f6feb', text: '#222222', ...(document.theme ?? {}) };
    this.styles = document.styles ?? {};
    this.fonts = new Map((document.fonts ?? []).map((font) => [font.id, font]));
  }

  write() {
    const slides = this.doc.slides ?? [];
    if (this.doc.versions?.length) this.losses.add('Versions, which PowerPoint files cannot hold');
    const masters = this.doc.masters ?? [];
    const withNotes = slides.some((slide) => (slide.notes ?? '').trim() !== '');

    // One layout for slides of no master, then one for each of the document's masters.
    const layouts = [{ name: 'Blank', elements: [], id: null }, ...masters.map((m) => ({ name: m.name ?? 'Master', elements: m.elements ?? [], id: m.id }))];
    const layoutOf = new Map(layouts.map((layout, i) => [layout.id, i + 1]));
    // Known before the layouts are written, as an object of a master may lead to a slide too.
    this.slideNumbers = new Map(slides.map((slide, i) => [slide.id, i + 1]));
    const entries = [];
    const overrides = [['ppt/presentation.xml', `${PML}.presentation.main+xml`]];

    layouts.forEach((layout, i) => {
      const rels = [{ id: 'rId1', type: REL.slideMaster, target: '../slideMasters/slideMaster1.xml' }];
      const tree = this.tree(layout.elements, rels, '../media/');
      entries.push({
        name: `ppt/slideLayouts/slideLayout${i + 1}.xml`,
        data: xmlDocument(tag('p:sldLayout', { ...this.namespaces(), type: i === 0 ? 'blank' : 'cust', preserve: '1', userDrawn: i === 0 ? null : '1' },
          tag('p:cSld', { name: layout.name }, tree),
          tag('p:clrMapOvr', {}, tag('a:masterClrMapping')))),
      });
      entries.push({ name: `ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, data: relsXml(rels) });
      overrides.push([`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${PML}.slideLayout+xml`]);
    });

    entries.push({ name: 'ppt/slideMasters/slideMaster1.xml', data: this.masterXml(layouts.length) });
    entries.push({
      name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: relsXml([
        ...layouts.map((_, i) => ({ id: `rId${i + 1}`, type: REL.slideLayout, target: `../slideLayouts/slideLayout${i + 1}.xml` })),
        { id: `rId${layouts.length + 1}`, type: REL.theme, target: '../theme/theme1.xml' },
      ]),
    });
    overrides.push(['ppt/slideMasters/slideMaster1.xml', `${PML}.slideMaster+xml`]);
    entries.push({ name: 'ppt/theme/theme1.xml', data: this.themeXml('Slides') });
    overrides.push(['ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml']);

    let commentCount = 0;
    slides.forEach((slide, i) => {
      const n = i + 1;
      const rels = [{ id: 'rId1', type: REL.slideLayout, target: `../slideLayouts/slideLayout${layoutOf.get(slide.master) ?? 1}.xml` }];
      const notes = (slide.notes ?? '').trim() !== '';
      if (notes) rels.push({ id: 'rId2', type: REL.notesSlide, target: `../notesSlides/notesSlide${n}.xml` });
      // The footer goes as PowerPoint's footer, number and date placeholders.
      const footer = footerBoxes(slide.footer ?? null, this.canvas, n).map((box) => ({ ...box, kind: 'footer', z: 100000 }));
      this.fieldsAt = { number: n, count: slides.length, name: slide.name ?? `Slide ${n}`, fileName: this.doc.fileName ?? '' };
      const tree = this.tree([...(slide.elements ?? []), ...footer], rels, '../media/');
      entries.push({
        name: `ppt/slides/slide${n}.xml`,
        data: xmlDocument(tag('p:sld', { ...this.namespaces(), ...(slide.hidden ? { show: '0' } : {}), ...(slide.hideMaster ? { showMasterSp: '0' } : {}) },
          tag('p:cSld', { name: slide.name ?? null }, this.slideBackground(slide, rels), tree),
          tag('p:clrMapOvr', {}, tag('a:masterClrMapping')),
          transition(slide.transition, slide.duration),
          timingXml(slide.animations ?? [], this.spIds))),
      });
      // Comments, with one author whose name is left empty: GRT keeps no names with them.
      const comments = (slide.comments ?? []).filter((c) => typeof c?.text === 'string' && c.text !== '');
      if (comments.length) {
        rels.push({ id: 'rIdComments', type: RELS.comments, target: `../comments/comment${n}.xml` });
        entries.push({
          name: `ppt/comments/comment${n}.xml`,
          data: xmlDocument(tag('p:cmLst', this.namespaces(), comments.map((c, k) => tag('p:cm', { authorId: '0', idx: String(k + 1) },
            tag('p:pos', { x: String(Math.round((c.x ?? 0) * COMMENT_UNITS)), y: String(Math.round((c.y ?? 0) * COMMENT_UNITS)) }),
            tag('p:text', {}, c.text))))),
        });
        overrides.push([`ppt/comments/comment${n}.xml`, `${PML}.comments+xml`]);
        commentCount = Math.max(commentCount, comments.length);
      }
      entries.push({ name: `ppt/slides/_rels/slide${n}.xml.rels`, data: relsXml(rels) });
      overrides.push([`ppt/slides/slide${n}.xml`, `${PML}.slide+xml`]);
      if (notes) {
        entries.push({ name: `ppt/notesSlides/notesSlide${n}.xml`, data: this.notesXml(slide.notes) });
        entries.push({
          name: `ppt/notesSlides/_rels/notesSlide${n}.xml.rels`,
          data: relsXml([
            { id: 'rId1', type: RELS.notesMaster, target: '../notesMasters/notesMaster1.xml' },
            { id: 'rId2', type: REL.slide, target: `../slides/slide${n}.xml` },
          ]),
        });
        overrides.push([`ppt/notesSlides/notesSlide${n}.xml`, `${PML}.notesSlide+xml`]);
      }
    });

    for (const chart of this.charts ?? []) {
      entries.push({ name: `ppt/charts/${chart.name}`, data: chart.xml });
      overrides.push([`ppt/charts/${chart.name}`, OOXML_CHART_TYPE]);
    }

    if (withNotes) {
      entries.push({ name: 'ppt/notesMasters/notesMaster1.xml', data: this.notesMasterXml() });
      entries.push({
        name: 'ppt/notesMasters/_rels/notesMaster1.xml.rels',
        data: relsXml([{ id: 'rId1', type: REL.theme, target: '../theme/theme2.xml' }]),
      });
      entries.push({ name: 'ppt/theme/theme2.xml', data: this.themeXml('Notes') });
      overrides.push(['ppt/notesMasters/notesMaster1.xml', `${PML}.notesMaster+xml`]);
      overrides.push(['ppt/theme/theme2.xml', 'application/vnd.openxmlformats-officedocument.theme+xml']);
    }

    // The presentation and its relationships, ids in a fixed order.
    const presentationRels = [{ id: 'rId1', type: REL.slideMaster, target: 'slideMasters/slideMaster1.xml' }];
    slides.forEach((_, i) => presentationRels.push({ id: `rId${i + 2}`, type: REL.slide, target: `slides/slide${i + 1}.xml` }));
    let next = slides.length + 2;
    const add = (type, target) => {
      const id = `rId${next}`;
      next += 1;
      presentationRels.push({ id, type, target });
      return id;
    };
    const notesMasterId = withNotes ? add(RELS.notesMaster, 'notesMasters/notesMaster1.xml') : null;
    add(RELS.presProps, 'presProps.xml');
    add(RELS.viewProps, 'viewProps.xml');
    add(REL.theme, 'theme/theme1.xml');
    add(RELS.tableStyles, 'tableStyles.xml');
    if (commentCount) {
      add(RELS.commentAuthors, 'commentAuthors.xml');
      entries.push({
        name: 'ppt/commentAuthors.xml',
        data: xmlDocument(tag('p:cmAuthorLst', this.namespaces(), tag('p:cmAuthor', { id: '0', name: '', initials: '', lastIdx: String(commentCount), clrIdx: '0' }))),
      });
      overrides.push(['ppt/commentAuthors.xml', `${PML}.commentAuthors+xml`]);
    }

    const marked = (m) => Boolean(m) && ['header', 'footer', 'date', 'number'].some((key) => m[key] !== undefined);
    if (marked(this.doc.notesMaster) || marked(this.doc.handout) || (this.doc.handout?.perPage ?? 6) !== 6) {
      this.losses.add('Headers and footers of notes pages and handouts, and the handout layout');
    }
    const slideIndex = new Map(slides.map((slide, i) => [slide.id, i]));
    const customShows = (this.doc.customShows ?? []).filter((x) => x?.name);
    const presentation = xmlDocument(tag('p:presentation', { ...this.namespaces(), saveSubsetFonts: '1' },
      tag('p:sldMasterIdLst', {}, tag('p:sldMasterId', { id: '2147483648', 'r:id': 'rId1' })),
      notesMasterId ? tag('p:notesMasterIdLst', {}, tag('p:notesMasterId', { 'r:id': notesMasterId })) : null,
      tag('p:sldIdLst', {}, slides.map((_, i) => tag('p:sldId', { id: String(256 + i), 'r:id': `rId${i + 2}` }))),
      tag('p:sldSz', { cx: emu(clampSize(this.canvas.w)), cy: emu(clampSize(this.canvas.h)) }),
      tag('p:notesSz', { cx: '6858000', cy: '9144000' }),
      // Slide Show, Custom Slide Show: each show names its slides by their relationships.
      customShows.length ? tag('p:custShowLst', {}, customShows.map((x, n) => tag('p:custShow', { name: x.name, id: String(n) },
        tag('p:sldLst', {}, x.slides.map((id) => slideIndex.get(id)).filter((i) => i !== undefined).map((i) => tag('p:sld', { 'r:id': `rId${i + 2}` })))))) : null,
      // Tools, Language, For All Text: the language every run takes unless it says another, as PowerPoint writes it.
      /^([a-z]{2,3}(-[A-Z]{2})?)$/.test(this.doc.language ?? '') ? tag('p:defaultTextStyle', {}, tag('a:defPPr', {}, tag('a:defRPr', { lang: this.doc.language }))) : null,
      sectionsXml(slides)));

    const media = [...this.media.values()].map((item) => ({ name: `ppt/media/${item.name}`, data: item.bytes }));
    const types = { rels: 'application/vnd.openxmlformats-package.relationships+xml', xml: 'application/xml' };
    for (const item of this.media.values()) types[item.extension] = PICTURES[item.extension];
    const presProps = xmlDocument(tag('p:presentationPr', this.namespaces(), this.showProperties(slideIndex, customShows)));
    const viewProps = xmlDocument(tag('p:viewPr', this.namespaces()));
    const tableStyles = xmlDocument(tag('a:tblStyleLst', { 'xmlns:a': NS.a, def: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}' }));
    overrides.push(
      ['ppt/presProps.xml', `${PML}.presProps+xml`],
      ['ppt/viewProps.xml', `${PML}.viewProps+xml`],
      ['ppt/tableStyles.xml', `${PML}.tableStyles+xml`],
    );

    return {
      entries: [
        { name: '[Content_Types].xml', data: contentTypesXml(types, overrides) },
        { name: '_rels/.rels', data: relsXml([{ id: 'rId1', type: REL.officeDocument, target: 'ppt/presentation.xml' }]) },
        { name: 'ppt/presentation.xml', data: presentation },
        { name: 'ppt/_rels/presentation.xml.rels', data: relsXml(presentationRels) },
        { name: 'ppt/presProps.xml', data: presProps },
        { name: 'ppt/viewProps.xml', data: viewProps },
        { name: 'ppt/tableStyles.xml', data: tableStyles },
        ...entries,
        ...media,
      ],
      losses: this.losses,
    };
  }

  namespaces() {
    return { 'xmlns:a': NS.a, 'xmlns:r': NS.r, 'xmlns:p': NS.p };
  }

  // Shapes

  /** The id of a slide's relationship to a web address, added the first time it is named. */
  linkRel(href) {
    const rels = this.currentRels;
    if (!rels) return null;
    const found = rels.find((rel) => rel.external && rel.target === href);
    if (found) return found.id;
    const id = `rIdLink${rels.filter((rel) => rel.external).length + 1}`;
    rels.push({ id, type: REL.hyperlink, target: href, external: true });
    return id;
  }

  tree(elements, rels, mediaPath) {
    this.currentRels = rels;
    this.currentElements = elements;
    this.drawIds = new Map();
    let id = 1;
    const nextId = () => {
      id += 1;
      return String(id);
    };
    // Each shape's id, which the slide's animations name it by.
    this.spIds = new Map();
    const shapes = [...elements].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
      .map((element) => {
        const out = this.withAction(this.element(element, nextId, rels, mediaPath), element, rels);
        const id = shapeIdOf(out);
        if (id) this.spIds.set(element.id, id);
        return out;
      }).filter(Boolean);
    return tag('p:spTree', {},
      tag('p:nvGrpSpPr', {}, tag('p:cNvPr', { id: '1', name: '' }), tag('p:cNvGrpSpPr'), tag('p:nvPr')),
      tag('p:grpSpPr', {}, tag('a:xfrm', {}, tag('a:off', { x: '0', y: '0' }), tag('a:ext', { cx: '0', cy: '0' }),
        tag('a:chOff', { x: '0', y: '0' }), tag('a:chExt', { cx: '0', cy: '0' }))),
      shapes);
  }

  /** Format, Interaction as PowerPoint keeps it: a:hlinkClick in the shape's cNvPr. */
  withAction(node, element, rels) {
    const action = element.action;
    if (!node || !action) return node;
    const find = (n) => (n?.name === 'p:cNvPr' ? n : (n?.children ?? []).map(find).find(Boolean));
    const props = find(node);
    if (!props) return node;
    const jump = { next: 'nextslide', previous: 'previousslide', first: 'firstslide', last: 'lastslide', end: 'endshow' }[action.type];
    let link = null;
    if (jump) link = tag('a:hlinkClick', { 'r:id': '', action: `ppaction://hlinkshowjump?jump=${jump}` });
    else if (action.type === 'slide' && this.slideNumbers.has(action.target)) {
      const id = `rIdJump${rels.filter((r) => /^rIdJump/.test(r.id)).length + 1}`;
      rels.push({ id, type: REL.slide, target: `../slides/slide${this.slideNumbers.get(action.target)}.xml` });
      link = tag('a:hlinkClick', { 'r:id': id, action: 'ppaction://hlinksldjump' });
    } else if (action.type === 'url') link = tag('a:hlinkClick', { 'r:id': this.linkRel(action.target) });
    if (link) props.children.push(link);
    return node;
  }

  /** Slide Show Settings as p:showPr: what PowerPoint has a place for; the rest is said to be lost. */
  showProperties(slideIndex, customShows) {
    const s = this.doc.show ?? {};
    if (!Object.keys(s).length) return null;
    if (s.pointer === false || s.pen || s.navigator || s.clickChanges === false || s.onTop || s.logo || s.pause > 0) {
      this.losses.add('Slide show settings PowerPoint has no place for: the pointer, the pen, the navigator, clicks, the pause and the logo');
    }
    const custom = s.range === 'custom' ? customShows.findIndex((x) => x.name === s.custom) : -1;
    const from = s.range === 'from' ? slideIndex.get(s.from) : undefined;
    return tag('p:showPr', {
      loop: s.mode === 'loop' ? '1' : null, showNarration: '1', showAnimation: s.animations === false ? '0' : null, useTimings: s.manual ? '0' : null,
    },
    s.mode === 'window' ? tag('p:browse') : tag('p:present'),
    custom >= 0 ? tag('p:custShow', { id: String(custom) }) : from !== undefined ? tag('p:sldRg', { st: String(from + 1), end: String(slideIndex.size) }) : tag('p:sldAll'));
  }

  /** A slide's own background: its picture stretched over it, as the window shows it, or its colour. */
  slideBackground(slide, rels) {
    // A master's own background goes on each slide that shows it.
    const master = slide.background || slide.backgroundImage ? null : (this.doc.masters ?? []).find((m) => m.id === slide.master);
    if (master?.background || master?.backgroundImage) slide = { ...slide, background: master.background, backgroundImage: master.backgroundImage };
    const bytes = slide.backgroundImage ? this.images.get(slide.backgroundImage) : null;
    const kind = bytes ? pictureKind(bytes) : null;
    if (kind) {
      const id = `rId${rels.length + 1}`;
      rels.push({ id, type: REL.image, target: `../media/${this.mediaFor(slide.backgroundImage, bytes, kind).name}` });
      return tag('p:bg', {}, tag('p:bgPr', {}, tag('a:blipFill', { dpi: '0', rotWithShape: '1' }, tag('a:blip', { 'r:embed': id }), tag('a:srcRect'), tag('a:stretch', {}, tag('a:fillRect'))), tag('a:effectLst')));
    }
    if (slide.backgroundImage) this.losses.add('Background pictures PowerPoint cannot show, left out');
    return slide.background ? background(slide.background) : null;
  }

  element(element, nextId, rels, mediaPath) {
    if (element.kind === 'media') { this.losses.add('Sounds and films, which Slides keeps only in OpenDocument files'); return null; }
    if (element.kind === 'control') { this.losses.add('Form controls, which PowerPoint keeps only as ActiveX'); return null; }
    if (element.textPath && element.pathText) this.losses.add('Text along a path, written as the shape alone');
    if (element.hyphenate) this.losses.add('Hyphenation, which PowerPoint does not do');
    if (isDrawing(element)) {
      const o = slidesLook(element, this.theme);
      return writePptxDrawing(o, {
        emu: (px) => Number(px ?? 0) * EMU_PER_PX,
        nextId: () => Number(nextId()),
        ids: this.drawIds,
        member: (c) => (isDrawing(c) ? null : this.element({ ...c, placeholder: undefined }, nextId, rels, mediaPath)),
        connectorPoints: (c) => connectorPoints(c, this.currentElements ?? []),
        picture: (x) => {
          const bytes = this.images.get(x.resource);
          const kind = pictureKind(bytes);
          if (!bytes || !kind) { this.losses.add(bytes ? 'Pictures in formats PowerPoint does not show (SVG, WebP), left out' : 'Pictures whose file is missing, left out'); return null; }
          const item = this.mediaFor(x.resource, bytes, kind);
          const relId = `rId${rels.length + 1}`;
          rels.push({ id: relId, type: REL.image, target: `${mediaPath}${item.name}` });
          return relId;
        },
      });
    }
    if (element.kind === 'footer') return this.footerShape(element, nextId());
    if (element.kind === 'text') return this.textShape(element, nextId());
    if (element.kind === 'shape') return this.shape(element, nextId());
    if (element.kind === 'line') return this.line(element, nextId());
    if (element.kind === 'image') return this.picture(element, nextId(), rels, mediaPath);
    if (element.kind === 'table') return this.table(element, nextId());
    if (element.kind === 'chart') return this.chart(element, nextId(), rels);
    if (element.kind === 'formula') {
      // PowerPoint keeps formulas in an extension LibreOffice does not read, so the TeX goes as text.
      this.losses.add('Formulas, kept as their TeX in PowerPoint files');
      return this.textShape({ ...element, kind: 'text', content: [{ text: element.tex ?? '' }] }, nextId());
    }
    return null;
  }

  /** A chart: its part with the values cached, framed on the slide. */
  chart(element, id, rels) {
    this.charts ??= [];
    const name = `chart${this.charts.length + 1}.xml`;
    this.charts.push({ name, xml: ooxmlChartPart(element) });
    const relId = `rId${rels.length + 1}`;
    rels.push({ id: relId, type: REL_CHART, target: `../charts/${name}` });
    return tag('p:graphicFrame', {},
      tag('p:nvGraphicFramePr', {}, tag('p:cNvPr', { id, name: element.title || `Chart ${id}` }), tag('p:cNvGraphicFramePr'), tag('p:nvPr')),
      tag('p:xfrm', {}, tag('a:off', { x: emu(element.x), y: emu(element.y) }), tag('a:ext', { cx: emu(Math.max(0, element.w)), cy: emu(Math.max(0, element.h)) })),
      tag('a:graphic', {}, tag('a:graphicData', { uri: CHART_NS }, tag('c:chart', { 'xmlns:c': CHART_NS, 'r:id': relId }))));
  }

  textShape(element, id) {
    const look = this.look(element);
    return tag('p:sp', {},
      tag('p:nvSpPr', {}, tag('p:cNvPr', { id, name: `Text ${id}` }), tag('p:cNvSpPr', element.placeholder ? {} : { txBox: '1' }),
        tag('p:nvPr', {}, element.placeholder ? tag('p:ph', {
          type: /^body\d*$/.test(element.placeholder) ? 'body' : { title: 'title', subtitle: 'subTitle' }[element.placeholder],
          idx: element.placeholder === 'subtitle' ? '1' : /^body(\d*)$/.test(element.placeholder) ? String(Number(/^body(\d*)$/.exec(element.placeholder)[1] || 1)) : null,
        }) : null)),
      // A text box's own area, outline and shadow, as Format, Area and Line give them.
      tag('p:spPr', {}, xfrm(element), geometry('rect'), textBoxFill(element) ? fillXml(textBoxFill(element)) : tag('a:noFill'),
        textBoxLine(element) ? lineXml(textBoxLine(element), (px) => Number(px ?? 0) * EMU_PER_PX) : null, effectsXml(element)),
      tag('p:txBody', {},
        tag('a:bodyPr', {
          wrap: 'square', lIns: '0', tIns: '0', rIns: '0', bIns: '0',
          anchor: { middle: 'ctr', bottom: 'b' }[element.valign] ?? 't',
          vert: element.vertical ? 'eaVert' : null,
        }, tag('a:noAutofit')),
        tag('a:lstStyle'),
        paragraphs(element.content ?? [], look, element, this.losses, (href) => this.linkRel(href), this.fieldsAt ?? {})));
  }

  /** A footer, slide number or date placeholder; the number and a date that follows the day are fields. */
  footerShape(box, id) {
    const look = this.look({ style: 'caption', align: box.align });
    const [type, idx, field] = { footer: ['ftr', '11', null], number: ['sldNum', '12', 'slidenum'], date: ['dt', '10', 'datetime1'] }[box.part];
    const size = String(Math.round(look.size * 75));
    const props = tag('a:rPr', { lang: 'en-US', sz: size, dirty: '0' }, solid(look.color), tag('a:latin', { typeface: look.typeface }));
    const content = field && box.auto
      ? tag('a:fld', { id: `{B6F15528-21DE-4FAA-801E-634DDDAF4B2${idx.slice(-1)}}`, type: field }, props, tag('a:t', {}, box.text))
      : tag('a:r', {}, props, tag('a:t', {}, box.text));
    return tag('p:sp', {},
      tag('p:nvSpPr', {}, tag('p:cNvPr', { id, name: `${{ ftr: 'Footer', sldNum: 'Slide Number', dt: 'Date' }[type]} Placeholder ${id}` }),
        tag('p:cNvSpPr', {}, tag('a:spLocks', { noGrp: '1' })), tag('p:nvPr', {}, tag('p:ph', { type, sz: 'quarter', idx }))),
      tag('p:spPr', {}, xfrm(box), geometry('rect'), tag('a:noFill')),
      tag('p:txBody', {}, tag('a:bodyPr', { lIns: '0', tIns: '0', rIns: '0', bIns: '0', anchor: 'ctr' }), tag('a:lstStyle'),
        tag('a:p', {}, tag('a:pPr', { algn: { center: 'ctr', right: 'r' }[box.align] ?? 'l' }), content)));
  }

  /** What an element's text looks like, its own settings over its named style. */
  look(element) {
    const style = this.styles[element.style] ?? this.styles.body ?? {};
    const font = element.font ?? style.font ?? 'sans';
    const custom = this.fonts.get(font);
    if (custom) this.losses.add('Fonts the presentation carries, named but not embedded');
    return {
      size: element.size ?? style.size ?? 32,
      align: element.align ?? style.align ?? 'left',
      color: element.color ?? style.color ?? '#333333',
      bold: !!style.bold,
      italic: !!style.italic,
      typeface: custom?.name ?? TYPEFACES[font] ?? TYPEFACES.sans,
    };
  }

  line(element, id) {
    return tag('p:cxnSp', {},
      tag('p:nvCxnSpPr', {}, tag('p:cNvPr', { id, name: `Line ${id}` }), tag('p:cNvCxnSpPr'), tag('p:nvPr')),
      tag('p:spPr', {}, xfrm(element, { flipH: element.flipH, flipV: element.flipV }), geometry('line'),
        tag('a:ln', { w: emu(element.thickness ?? 4) }, solid(element.fill ?? this.theme.accent),
          element.arrow ? tag('a:tailEnd', { type: 'triangle' }) : null)));
  }

  picture(element, id, rels, mediaPath) {
    const bytes = this.images.get(element.resource);
    const kind = pictureKind(bytes);
    if (!bytes || !kind) {
      this.losses.add(bytes ? 'Pictures in formats PowerPoint does not show (SVG, WebP), left out' : 'Pictures whose file is missing, left out');
      return null;
    }
    const item = this.mediaFor(element.resource, bytes, kind);
    const relId = `rId${rels.length + 1}`;
    rels.push({ id: relId, type: REL.image, target: `${mediaPath}${item.name}` });

    let box = element;
    let crop = null;
    const size = naturalSize(bytes);
    if (size && size.w > 0 && size.h > 0 && element.w > 0 && element.h > 0 && element.fit !== 'fill') {
      const scale = element.fit === 'cover'
        ? Math.max(element.w / size.w, element.h / size.h)
        : Math.min(element.w / size.w, element.h / size.h);
      const w = size.w * scale;
      const h = size.h * scale;
      if (element.fit === 'cover') {
        const cutX = Math.round(((w - element.w) / 2 / w) * 100000);
        const cutY = Math.round(((h - element.h) / 2 / h) * 100000);
        if (cutX > 0 || cutY > 0) crop = { l: String(cutX), r: String(cutX), t: String(cutY), b: String(cutY) };
      } else {
        box = { ...element, x: element.x + (element.w - w) / 2, y: element.y + (element.h - h) / 2, w, h };
      }
    }
    return tag('p:pic', {},
      tag('p:nvPicPr', {}, tag('p:cNvPr', { id, name: `Picture ${id}` }),
        tag('p:cNvPicPr', {}, tag('a:picLocks', { noChangeAspect: '1' })), tag('p:nvPr')),
      tag('p:blipFill', {}, tag('a:blip', { 'r:embed': relId }), crop ? tag('a:srcRect', crop) : null,
        tag('a:stretch', {}, tag('a:fillRect'))),
      tag('p:spPr', {}, xfrm(box), geometry('rect')));
  }

  mediaFor(resource, bytes, kind) {
    if (!this.media.has(resource)) {
      const extension = kind === 'jpeg' ? 'jpeg' : kind;
      this.media.set(resource, { name: `image${this.media.size + 1}.${extension}`, bytes, extension });
    }
    return this.media.get(resource);
  }

  table(element, id) {
    const look = { ...this.look(element), align: 'left' };
    const rows = element.cells ?? [];
    const cols = Math.max(1, element.cols ?? rows[0]?.length ?? 1);
    const share = (list, count, i) => (Array.isArray(list) && list.length === count ? list[i] : 1 / count);
    const merges = element.merges ?? [];
    const mergeAt = (r, c) => merges.find((m) => r >= m.top && r <= m.bottom && c >= m.left && c <= m.right);
    // The first cell of a merged block says how far it reaches; the others say whom they belong to.
    const spans = (r, c) => {
      const m = mergeAt(r, c);
      if (!m) return {};
      if (m.top === r && m.left === c) return { gridSpan: m.right > m.left ? String(m.right - m.left + 1) : null, rowSpan: m.bottom > m.top ? String(m.bottom - m.top + 1) : null };
      return { hMerge: c > m.left ? '1' : null, vMerge: r > m.top ? '1' : null };
    };
    const border = (name) => tag(`a:${name}`, { w: '12700' }, solid(this.theme.text));
    return tag('p:graphicFrame', {},
      tag('p:nvGraphicFramePr', {}, tag('p:cNvPr', { id, name: `Table ${id}` }),
        tag('p:cNvGraphicFramePr', {}, tag('a:graphicFrameLocks', { noGrp: '1' })), tag('p:nvPr')),
      tag('p:xfrm', {}, tag('a:off', { x: emu(element.x), y: emu(element.y) }), tag('a:ext', { cx: emu(element.w), cy: emu(element.h) })),
      tag('a:graphic', {}, tag('a:graphicData', { uri: TABLE_URI },
        tag('a:tbl', {},
          tag('a:tblPr', { firstRow: element.header ? '1' : null }),
          tag('a:tblGrid', {}, Array.from({ length: cols }, (_, c) => tag('a:gridCol', { w: emu(element.w * share(element.colW, cols, c)) }))),
          rows.map((row, r) => tag('a:tr', { h: emu(element.h * share(element.rowH, rows.length, r)) },
            Array.from({ length: cols }, (_, c) => tag('a:tc', spans(r, c),
              tag('a:txBody', {}, tag('a:bodyPr'), tag('a:lstStyle'),
                paragraphs([{ text: row[c] ?? '', ...(element.header && r === 0 ? { bold: true } : {}) }], look)),
              tag('a:tcPr', {}, border('lnL'), border('lnR'), border('lnT'), border('lnB'), tag('a:noFill'))))))))));
  }

  // Parts

  masterXml(layoutCount) {
    return xmlDocument(tag('p:sldMaster', this.namespaces(),
      tag('p:cSld', {}, background(this.theme.background), this.tree([], [], '')),
      tag('p:clrMap', {
        bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3',
        accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hlink: 'hlink', folHlink: 'folHlink',
      }),
      tag('p:sldLayoutIdLst', {}, Array.from({ length: layoutCount }, (_, i) => tag('p:sldLayoutId', { id: String(2147483649 + i), 'r:id': `rId${i + 1}` })))));
  }

  notesXml(text) {
    const lines = String(text).split('\n');
    return xmlDocument(tag('p:notes', this.namespaces(),
      tag('p:cSld', {}, tag('p:spTree', {},
        tag('p:nvGrpSpPr', {}, tag('p:cNvPr', { id: '1', name: '' }), tag('p:cNvGrpSpPr'), tag('p:nvPr')),
        tag('p:grpSpPr'),
        tag('p:sp', {},
          tag('p:nvSpPr', {}, tag('p:cNvPr', { id: '2', name: 'Slide Image' }),
            tag('p:cNvSpPr', {}, tag('a:spLocks', { noGrp: '1', noRot: '1', noChangeAspect: '1' })),
            tag('p:nvPr', {}, tag('p:ph', { type: 'sldImg' }))),
          tag('p:spPr')),
        tag('p:sp', {},
          tag('p:nvSpPr', {}, tag('p:cNvPr', { id: '3', name: 'Notes' }),
            tag('p:cNvSpPr', {}, tag('a:spLocks', { noGrp: '1' })),
            tag('p:nvPr', {}, tag('p:ph', { type: 'body', idx: '1' }))),
          tag('p:spPr'),
          tag('p:txBody', {}, tag('a:bodyPr'), tag('a:lstStyle'),
            lines.map((line) => tag('a:p', {}, line === '' ? tag('a:endParaRPr', { lang: 'en-US' })
              : tag('a:r', {}, tag('a:rPr', { lang: 'en-US', dirty: '0' }), tag('a:t', {}, line)))))))),
      tag('p:clrMapOvr', {}, tag('a:masterClrMapping'))));
  }

  notesMasterXml() {
    const placeholder = (id, name, type, idx, box) => tag('p:sp', {},
      tag('p:nvSpPr', {}, tag('p:cNvPr', { id, name }), tag('p:cNvSpPr', {}, tag('a:spLocks', { noGrp: '1' })),
        tag('p:nvPr', {}, tag('p:ph', { type, idx }))),
      tag('p:spPr', {}, tag('a:xfrm', {}, tag('a:off', { x: box[0], y: box[1] }), tag('a:ext', { cx: box[2], cy: box[3] })),
        geometry('rect')),
      type === 'body' ? tag('p:txBody', {}, tag('a:bodyPr'), tag('a:lstStyle'), tag('a:p', {}, tag('a:endParaRPr', { lang: 'en-US' }))) : null);
    return xmlDocument(tag('p:notesMaster', this.namespaces(),
      tag('p:cSld', {},
        tag('p:bg', {}, tag('p:bgRef', { idx: '1001' }, tag('a:schemeClr', { val: 'bg1' }))),
        tag('p:spTree', {},
          tag('p:nvGrpSpPr', {}, tag('p:cNvPr', { id: '1', name: '' }), tag('p:cNvGrpSpPr'), tag('p:nvPr')),
          tag('p:grpSpPr'),
          placeholder('2', 'Slide Image', 'sldImg', '2', ['685800', '1143000', '5486400', '3086100']),
          placeholder('3', 'Notes', 'body', '3', ['685800', '4400550', '5486400', '3600450']))),
      tag('p:clrMap', {
        bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3',
        accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hlink: 'hlink', folHlink: 'folHlink',
      })));
  }

  themeXml(name) {
    const color = (n, value) => tag(`a:${n}`, {}, tag('a:srgbClr', { val: value }));
    // Format, Theme: the twelve colours chosen, by PowerPoint's names for them.
    const chosen = cleanTheme(this.doc.colorTheme);
    if (chosen && name === 'Slides') {
      const c = chosen.colors;
      const scheme = [['dk1', 'dark1'], ['lt1', 'light1'], ['dk2', 'dark2'], ['lt2', 'light2'], ['accent1', 'accent1'], ['accent2', 'accent2'], ['accent3', 'accent3'],
        ['accent4', 'accent4'], ['accent5', 'accent5'], ['accent6', 'accent6'], ['hlink', 'hyperlink'], ['folHlink', 'followed-hyperlink']];
      return this.themeDocument(chosen.name, tag('a:clrScheme', { name: chosen.name }, scheme.map(([n, slot]) => color(n, hex(c[slot])))));
    }
    return this.themeDocument(name, tag('a:clrScheme', { name },
      color('dk1', hex(this.theme.text, '000000')), color('lt1', 'FFFFFF'), color('dk2', '44546A'), color('lt2', 'E7E6E6'),
      color('accent1', hex(this.theme.accent, '1F6FEB')), color('accent2', 'ED7D31'), color('accent3', 'A5A5A5'),
      color('accent4', 'FFC000'), color('accent5', '5B9BD5'), color('accent6', '70AD47'),
      color('hlink', '0563C1'), color('folHlink', '954F72')));
  }

  themeDocument(name, scheme) {
    const fill = () => tag('a:solidFill', {}, tag('a:schemeClr', { val: 'phClr' }));
    const line = (w) => tag('a:ln', { w }, fill());
    return xmlDocument(tag('a:theme', { 'xmlns:a': NS.a, name },
      tag('a:themeElements', {},
        scheme,
        tag('a:fontScheme', { name },
          tag('a:majorFont', {}, tag('a:latin', { typeface: 'Arial' }), tag('a:ea', { typeface: '' }), tag('a:cs', { typeface: '' })),
          tag('a:minorFont', {}, tag('a:latin', { typeface: 'Arial' }), tag('a:ea', { typeface: '' }), tag('a:cs', { typeface: '' }))),
        tag('a:fmtScheme', { name },
          tag('a:fillStyleLst', {}, fill(), fill(), fill()),
          tag('a:lnStyleLst', {}, line('6350'), line('12700'), line('19050')),
          tag('a:effectStyleLst', {}, [0, 1, 2].map(() => tag('a:effectStyle', {}, tag('a:effectLst')))),
          tag('a:bgFillStyleLst', {}, fill(), fill(), fill()))),
      tag('a:objectDefaults'),
      tag('a:extraClrSchemeLst')));
  }
}

function clampSize(px) {
  // PowerPoint's slides are between one inch and 56 inches on a side.
  return Math.min(Math.max(px, 96), 5376);
}

function xfrm(element, { flipH = false, flipV = false } = {}) {
  return tag('a:xfrm', {
    rot: element.rotation ? String(Math.round(element.rotation * 60000)) : null,
    flipH: flipH ? '1' : null,
    flipV: flipV ? '1' : null,
  }, tag('a:off', { x: emu(element.x), y: emu(element.y) }), tag('a:ext', { cx: emu(Math.max(0, element.w)), cy: emu(Math.max(0, element.h)) }));
}

function geometry(prst) {
  return tag('a:prstGeom', { prst }, tag('a:avLst'));
}


function background(color) {
  return tag('p:bg', {}, tag('p:bgPr', {}, solid(color), tag('a:effectLst')));
}

/** The id of a shape's cNvPr, the first one in it. */
function shapeIdOf(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const id = shapeIdOf(n); if (id) return id; } return null; }
  if (String(node.name ?? '').endsWith(':cNvPr')) return node.attrs?.id ?? null;
  return shapeIdOf(node.children ?? []);
}

/** GRT's effects by PowerPoint's preset and subtype, and the behaviours that make each. */
const MOVE_FROM = { 'from-bottom': ['#ppt_x', '1+#ppt_h/2'], 'from-top': ['#ppt_x', '0-#ppt_h/2'], 'from-left': ['0-#ppt_w/2', '#ppt_y'], 'from-right': ['1+#ppt_w/2', '#ppt_y'] };
const SIDE = { 'from-bottom': '4', 'from-left': '8', 'from-right': '2', 'from-top': '1' };
const WIPE_TO = { 'from-bottom': 'wipe(up)', 'from-left': 'wipe(right)', 'from-right': 'wipe(left)', 'from-top': 'wipe(down)' };
export const PPTX_PRESETS = {
  'entrance:appear': '1', 'entrance:fly-in': '2', 'entrance:fade': '10', 'entrance:wipe': '22', 'entrance:zoom': '23',
  'emphasis:grow': '6', 'emphasis:spin': '8', 'emphasis:transparency': '9', 'emphasis:blink': '35',
  'exit:disappear': '1', 'exit:fly-out': '2', 'exit:fade': '10', 'exit:wipe': '22', 'exit:zoom': '23',
};

/** View › Animation as PowerPoint's p:timing: the main sequence, a par for each click, one for each run after the one before, an effect in each. */
function timingXml(animations, spIds) {
  let count = 2;
  const id = () => String(++count);
  const steps = [];
  for (const a of animations) {
    const spid = spIds.get(a.element);
    if (!spid || !PPTX_PRESETS[`${a.type}:${a.effect}`]) continue;
    if (a.start === 'click' || !steps.length) steps.push([]);
    const step = steps[steps.length - 1];
    if (a.start === 'after' || !step.length) step.push({ begin: step.length ? step[step.length - 1].end : 0, end: 0, effects: [] });
    const group = step[step.length - 1];
    group.effects.push({ a, spid });
    group.end = Math.max(group.end, group.begin + a.delay + a.duration * (a.repeat ?? 1));
  }
  if (!steps.length) return null;
  const ms = (seconds) => String(Math.round(seconds * 1000));
  const when = (delay, extra = null) => tag('p:stCondLst', {}, tag('p:cond', { delay }), extra);
  const target = (spid) => tag('p:tgtEl', {}, tag('p:spTgt', { spid }));
  const behaviour = (spid, dur, attrs = {}, names = []) => tag('p:cBhvr', attrs, tag('p:cTn', { id: id(), dur, fill: 'hold' }), target(spid),
    names.length ? tag('p:attrNameLst', {}, names.map((n) => tag('p:attrName', {}, n))) : null);
  const visibility = (spid, to, delay) => tag('p:set', {}, tag('p:cBhvr', {}, tag('p:cTn', { id: id(), dur: '1', fill: 'hold' }, when(delay)), target(spid),
    tag('p:attrNameLst', {}, tag('p:attrName', {}, 'style.visibility'))), tag('p:to', {}, tag('p:strVal', { val: to })));
  const move = (spid, dur, name, from, to) => tag('p:anim', { calcmode: 'lin', valueType: 'num' }, behaviour(spid, dur, { additive: 'base' }, [name]),
    tag('p:tavLst', {}, tag('p:tav', { tm: '0' }, tag('p:val', {}, tag('p:strVal', { val: from }))), tag('p:tav', { tm: '100000' }, tag('p:val', {}, tag('p:strVal', { val: to })))));
  const effect = ({ a, spid }) => {
    const dur = ms(Math.max(0.001, a.duration));
    const dir = a.direction ?? 'from-bottom';
    const into = a.type === 'entrance';
    const behaviours = {
      appear: () => [], disappear: () => [],
      fade: () => [tag('p:animEffect', { transition: into ? 'in' : 'out', filter: 'fade' }, behaviour(spid, dur))],
      wipe: () => [tag('p:animEffect', { transition: into ? 'in' : 'out', filter: WIPE_TO[dir] }, behaviour(spid, dur))],
      'fly-in': () => [move(spid, dur, 'ppt_x', MOVE_FROM[dir][0], '#ppt_x'), move(spid, dur, 'ppt_y', MOVE_FROM[dir][1], '#ppt_y')],
      'fly-out': () => [move(spid, dur, 'ppt_x', '#ppt_x', MOVE_FROM[dir][0]), move(spid, dur, 'ppt_y', '#ppt_y', MOVE_FROM[dir][1])],
      zoom: () => (into ? [move(spid, dur, 'ppt_w', '0', '#ppt_w'), move(spid, dur, 'ppt_h', '0', '#ppt_h')] : [move(spid, dur, 'ppt_w', '#ppt_w', '0'), move(spid, dur, 'ppt_h', '#ppt_h', '0')]),
      transparency: () => [tag('p:set', {}, behaviour(spid, dur, {}, ['style.opacity']), tag('p:to', {}, tag('p:strVal', { val: '0.5' })))],
      spin: () => [tag('p:animRot', { by: '21600000' }, behaviour(spid, dur, {}, ['r']))],
      grow: () => [tag('p:animScale', {}, behaviour(spid, dur), tag('p:by', { x: '150000', y: '150000' }))],
      blink: () => [tag('p:anim', { calcmode: 'discrete', valueType: 'str' }, behaviour(spid, dur, {}, ['style.visibility']),
        tag('p:tavLst', {}, tag('p:tav', { tm: '0' }, tag('p:val', {}, tag('p:strVal', { val: 'hidden' }))), tag('p:tav', { tm: '50000' }, tag('p:val', {}, tag('p:strVal', { val: 'visible' })))))],
    }[a.effect]();
    return tag('p:par', {}, tag('p:cTn', {
      id: id(), presetID: PPTX_PRESETS[`${a.type}:${a.effect}`], presetClass: { entrance: 'entr', emphasis: 'emph', exit: 'exit' }[a.type],
      presetSubtype: ['fly-in', 'fly-out', 'wipe'].includes(a.effect) ? SIDE[dir] : a.effect === 'zoom' ? (into ? '16' : '32') : '0',
      repeatCount: a.repeat > 1 ? String(a.repeat * 1000) : null, fill: 'hold',
      nodeType: { click: 'clickEffect', with: 'withEffect', after: 'afterEffect' }[a.start] ?? 'clickEffect',
    }, when(ms(a.delay)), tag('p:childTnLst', {},
      into ? visibility(spid, 'visible', '0') : null,
      behaviours,
      a.type === 'exit' ? visibility(spid, 'hidden', String(Math.max(0, Number(dur) - 1))) : null)));
  };
  // A first step that starts with the slide begins on its own, not on a click.
  const clicks = steps.map((step, i) => tag('p:par', {}, tag('p:cTn', { id: id(), fill: 'hold' },
    when('indefinite', i === 0 && step[0].effects[0].a.start !== 'click' ? tag('p:cond', { evt: 'onBegin', delay: '0' }, tag('p:tn', { val: '2' })) : null),
    tag('p:childTnLst', {}, step.map((group) => tag('p:par', {}, tag('p:cTn', { id: id(), fill: 'hold' }, when(ms(group.begin)),
      tag('p:childTnLst', {}, group.effects.map(effect)))))))));
  const slideTarget = (evt) => tag('p:cond', { evt, delay: '0' }, tag('p:tgtEl', {}, tag('p:sldTgt')));
  return tag('p:timing', {}, tag('p:tnLst', {}, tag('p:par', {}, tag('p:cTn', { id: '1', dur: 'indefinite', restart: 'never', nodeType: 'tmRoot' },
    tag('p:childTnLst', {}, tag('p:seq', { concurrent: '1', nextAc: 'seek' },
      tag('p:cTn', { id: '2', dur: 'indefinite', nodeType: 'mainSeq' }, tag('p:childTnLst', {}, clicks)),
      tag('p:prevCondLst', {}, slideTarget('onPrev')), tag('p:nextCondLst', {}, slideTarget('onNext'))))))));
}

/** A slide's transition, and the time after which it changes by itself, in milliseconds as PowerPoint keeps it. */
function transition(kind, seconds = 0) {
  const advance = seconds > 0 ? { advTm: String(Math.round(seconds * 1000)) } : {};
  if (kind === 'fade') return tag('p:transition', { spd: 'med', ...advance }, tag('p:fade'));
  if (kind === 'slide') return tag('p:transition', { spd: 'med', ...advance }, tag('p:push', { dir: 'l' }));
  if (seconds > 0) return tag('p:transition', advance);
  return null;
}

const BULLETS = ['•', '–', '▪', '◦', '•', '–', '▪', '◦', '•'];
const NUMBERING = ['arabicPeriod', 'alphaLcPeriod', 'romanLcPeriod'];

/** Runs as paragraphs, a new one at each line break, each with its list level and bullet or number. */
function paragraphs(runs, look, element = {}, losses = null, linkId = null, at = {}) {
  const out = [[]];
  for (const run of runs) {
    const pieces = String(run.text ?? '').split('\n');
    pieces.forEach((piece, i) => {
      if (i > 0) out.push([]);
      if (piece !== '') out[out.length - 1].push({ ...run, text: piece });
    });
  }
  const size = String(Math.round(look.size * 75));
  const props = (run) => {
    if (run.overline) losses?.add('Overlined text, which PowerPoint cannot show, kept plain');
    return tag('a:rPr', {
      lang: 'en-US', sz: run.size ? String(Math.round(run.size * 75)) : size,
      b: run.bold || look.bold ? '1' : null,
      i: run.italic || look.italic ? '1' : null,
      u: run.double ? 'dbl' : run.underline ? 'sng' : null,
      strike: run.strike ? 'sngStrike' : null,
      cap: run.smallcaps ? 'small' : null,
      baseline: run.sup ? '30000' : run.sub ? '-25000' : null,
      dirty: '0',
    },
    run.outline ? tag('a:ln', { w: '6350' }, solid(run.color ?? look.color)) : null,
    run.outline ? tag('a:noFill') : solid(run.color ?? look.color),
    run.shadow ? tag('a:effectLst', {}, tag('a:outerShdw', { blurRad: '0', dist: '19050', dir: '2700000', algn: 'tl' }, tag('a:srgbClr', { val: '000000' }, tag('a:alpha', { val: '35000' })))) : null,
    run.highlight ? tag('a:highlight', {}, tag('a:srgbClr', { val: run.highlight.replace('#', '').toUpperCase() })) : null,
    tag('a:latin', { typeface: look.typeface }),
    run.link && linkId && !run.link.startsWith('#') ? tag('a:hlinkClick', { 'r:id': linkId(run.link) }) : null);
  };
  const lineSpacing = String(Math.round((element.lineHeight ?? 0.87) * 120000));
  const emu = (pxValue) => String(Math.round(pxValue * 9525));
  const spacing = (name, value) => (value ? tag(name, {}, tag('a:spcPts', { val: String(Math.round(value * 75)) })) : null);
  return out.map((line, i) => {
    const para = element.paras?.[i] ?? { level: 0 };
    const indent = (para.level ?? 0) * (element.indent ?? 36) + (para.list ? 28 : 0);
    const bullet = para.list === 'bullet' ? tag('a:buChar', { char: BULLETS[para.level ?? 0] })
      : para.list === 'number' ? tag('a:buAutoNum', { type: NUMBERING[(para.level ?? 0) % 3] }) : tag('a:buNone');
    return tag('a:p', {},
      tag('a:pPr', {
        lvl: para.level ? String(para.level) : null, algn: { center: 'ctr', right: 'r' }[look.align] ?? 'l',
        marL: indent ? emu(indent) : '0', indent: para.list ? emu(-28) : '0',
      },
      tag('a:lnSpc', {}, tag('a:spcPct', { val: lineSpacing })), spacing('a:spcBef', element.spaceBefore), spacing('a:spcAft', element.spaceAfter), bullet),
      line.map((run) => {
        if (run.object?.type !== 'field') return tag('a:r', {}, props(run), tag('a:t', {}, run.text));
        // PowerPoint has the slide's number and a date or time that follows the day; the rest are written as their text.
        const type = { page: 'slidenum', date: 'datetime1', time: 'datetime11' }[run.object.field];
        if (type && !run.object.fixed) {
          at.fieldCount = (at.fieldCount ?? 0) + 1;
          const id = `{5D3A9C21-7B4E-4F10-9C2B-${String(at.fieldCount).padStart(12, '0')}}`;
          return tag('a:fld', { id, type }, props(run), tag('a:t', {}, fieldShown(run.object, at)));
        }
        if (!run.object.fixed) losses?.add('Slide Title, Slide Count and File Name fields, which PowerPoint does not have, written as their text');
        return tag('a:r', {}, props(run), tag('a:t', {}, fieldShown(run.object, at)));
      }),
      tag('a:endParaRPr', { lang: 'en-US', sz: size }));
  });
}

function pictureKind(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png';
  if (bytes[0] === 0xFF && bytes[1] === 0xD8) return 'jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'gif';
  if (bytes[0] === 0x42 && bytes[1] === 0x4D) return 'bmp';
  return null;
}

/** Sections, as PowerPoint 2010 keeps them. */
function sectionsXml(slides) {
  if (!slides.some((slide) => slide.section)) return null;
  const groups = [];
  slides.forEach((slide, i) => {
    if (slide.section || groups.length === 0) groups.push({ name: slide.section ?? 'Default Section', ids: [] });
    groups[groups.length - 1].ids.push(256 + i);
  });
  return tag('p:extLst', {}, tag('p:ext', { uri: '{521415D9-36F7-43E2-AB2F-B90AF26B5E84}' },
    tag('p14:sectionLst', { 'xmlns:p14': P14 }, groups.map((group, i) => tag('p14:section', {
      name: group.name, id: `{00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}}`,
    }, tag('p14:sldIdLst', {}, group.ids.map((id) => tag('p14:sldId', { id: String(id) }))))))));
}
