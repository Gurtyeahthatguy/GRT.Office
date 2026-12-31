/** View menu switches that change only how the document shows, kept in the settings for next time. */

/** Each switch and how LibreOffice starts it. */
export const VIEW_DEFAULTS = {
  web: false,
  hScroll: true,
  vScroll: true,
  formattingMarks: false,
  images: true,
  whitespace: true,
  fieldShadings: true,
  fieldNames: false,
  hiddenParagraphs: false,
  spotDirect: false,
  spotParagraph: false,
  spotChar: false,
};

/** The switches as stored, unknown keys dropped and each one a boolean. */
export function cleanViewOptions(raw) {
  const out = { ...VIEW_DEFAULTS };
  for (const key of Object.keys(VIEW_DEFAULTS)) if (typeof raw?.[key] === 'boolean') out[key] = raw[key];
  return out;
}

/** The classes each switch puts on the page, and whether it is the switch on or off that puts them there. */
const CLASSES = [
  ['web', 'web-view', true],
  ['formattingMarks', 'show-marks', true],
  ['images', 'hide-images', false],
  ['whitespace', 'hide-whitespace', false],
  ['fieldShadings', 'no-field-shadings', false],
  ['fieldNames', 'field-names', true],
  ['hiddenParagraphs', 'show-hidden-paragraphs', true],
  ['spotDirect', 'spot-direct', true],
  ['spotParagraph', 'spot-paragraph', true],
  ['spotChar', 'spot-char', true],
];

/**
 * @param {{settings: () => Object, save: () => void, sheet: HTMLElement, scroll: HTMLElement, renderer: Object, redraw: () => void, layoutChanged: () => void, toast: Function}} app
 */
export function viewOptions(app) {
  const options = () => {
    const settings = app.settings();
    settings.view = cleanViewOptions(settings.view);
    return settings.view;
  };

  /** Puts the classes on the page, and tells the renderer whether to draw the marks. */
  function apply() {
    const o = options();
    for (const [key, name, when] of CLASSES) app.sheet.classList.toggle(name, o[key] === when);
    app.scroll.classList.toggle('no-hscroll', !o.hScroll);
    app.scroll.classList.toggle('no-vscroll', !o.vScroll);
    const marks = o.formattingMarks;
    if (app.renderer.marks !== marks) {
      app.renderer.marks = marks;
      app.redraw();
    }
  }

  function toggle(key) {
    const o = options();
    o[key] = !o[key];
    app.save();
    apply();
    if (key === 'web' || key === 'whitespace' || key === 'images') app.layoutChanged();
  }

  async function fullScreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      app.toast('The window cannot go full screen here');
    }
  }

  const on = (key) => () => options()[key];
  const item = (label, key, extra = {}) => ({ label, run: () => toggle(key), checked: on(key), ...extra });

  return {
    apply,
    toggle,
    on: (key) => options()[key],
    fullScreen,
    menus: {
      normal: () => ({ label: 'Normal', run: () => { if (options().web) toggle('web'); }, checked: () => !options().web, aliases: ['Print Layout', 'Print layout', 'Page view'] }),
      web: () => item('Web', 'web', { aliases: ['Web Layout', 'Web view', 'Browser view'] }),
      scrollbars: () => ({ label: 'Scrollbars', items: [
        item('Horizontal Scroll Bar', 'hScroll', { aliases: ['Horizontal scrollbar'] }),
        item('Vertical Scroll Bar', 'vScroll', { aliases: ['Vertical scrollbar'] }),
      ] }),
      marks: () => [
        item('Formatting Marks', 'formattingMarks', { shortcut: 'Ctrl+F10', aliases: ['Show formatting marks', 'Pilcrow', 'Show paragraph marks', 'Nonprinting characters'] }),
        item('Images and Charts', 'images', { aliases: ['Show images', 'Hide pictures', 'Image placeholders'] }),
        item('Whitespace', 'whitespace', { aliases: ['Hide whitespace', 'Show whitespace', 'Space between pages'] }),
      ],
      fields: () => [
        item('Field Shadings', 'fieldShadings', { shortcut: 'Ctrl+F8', aliases: ['Field shading', 'Shade fields'] }),
        item('Field Names', 'fieldNames', { shortcut: 'Ctrl+F9', aliases: ['Field codes', 'Show field codes'] }),
        item('Field Hidden Paragraphs', 'hiddenParagraphs', { aliases: ['Hidden paragraphs', 'Show hidden paragraphs'] }),
      ],
      spotlight: () => ({ label: 'Spotlight', items: [
        item('Character Direct Formatting', 'spotDirect', { aliases: ['Show direct formatting', 'Highlight manual formatting'] }),
        item('Paragraph Styles', 'spotParagraph', { aliases: ['Show paragraph styles', 'Highlight paragraph styles'] }),
        item('Character Styles', 'spotChar', { aliases: ['Show character styles', 'Highlight character styles'] }),
      ] }),
      fullScreen: () => ({ label: 'Full Screen', shortcut: 'Ctrl+Shift+J', run: fullScreen, checked: () => Boolean(document.fullscreenElement), aliases: ['Full screen', 'Fullscreen', 'Hide everything but the page'] }),
    },
  };
}
