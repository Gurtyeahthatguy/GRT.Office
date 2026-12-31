/** HTML, SVG, PNG and PDF. */

import { tableGrid, colShares, rowShares } from './tables.js';
import { chartSvg } from './core/charts.js';
import { ownChartSpec } from './core/formats/chart-object.js';
import { mathSvg } from './core/math.js';
import { SlidesModel, fontStack } from './model.js';
import { fontFaceRules } from './fonts.js';
import { splitParagraphs, parasFor, numbersFor, labelFor, indentOf, runCss } from './paragraphs.js';
import { drawingSvg, pagePaths } from './core/draw/render.js';
import { ungroup } from './core/draw/objects.js';
import { svgPrimitives } from './core/images/svg-print.js';
import { fromBase64, toBase64 } from './core/formats/odf.js';
import { naturalSize } from './core/images.js';
import { fieldShown } from './core/formats/slide-fields.js';
import { textBoxFill, textBoxLine } from './core/formats/slide-look.js';

/** A slide's background as CSS: its colour, and its picture over the colour when it has one. */
export function backgroundCss(model, slideId, images = new Map()) {
  const colour = model.slideBackground(slideId);
  const picture = model.slidePicture(slideId);
  const source = picture && images.get(picture);
  return source ? `${colour} url("${source}") center / 100% 100% no-repeat` : colour;
}

/** The kinds the drawing core draws in full: shapes, 3D objects, sounds and films as their frames, and form controls. */
const DRAWN = new Set(['shape', 'path', 'connector', 'group', 'scene3d', 'media', 'control']);

/** Whether a group holds a text box, a table, a line, a chart or a formula, which the program draws itself. */
const holdsOthers = (e) => e.kind === 'group' && (e.children ?? []).some((c) => (c.kind === 'group' ? holdsOthers(c) : !DRAWN.has(c.kind) && c.kind !== 'image'));

/** The list with such groups opened, for what draws one element at a time. */
const opened = (elements) => elements.flatMap((e) => (holdsOthers(e) ? opened(ungroup(e)) : [e]));

/** What a drawing object looks like when it has no line or area of its own: Slides' fill and outline, or the theme's. */
export function drawDefaults(element, model) {
  const fill = element.fill ?? model.theme.accent ?? '#1f6feb';
  const lined = element.kind === 'path' || element.kind === 'connector';
  return {
    fill: fill === 'none' ? { type: 'none' } : { type: 'solid', color: fill },
    line: element.stroke ? { color: element.stroke, width: element.strokeWidth ?? 2 } : lined ? { color: model.theme.text ?? '#333333', width: 4 } : { style: 'none' },
  };
}

/** Whether an image needs the drawing core: cropped, recoloured, flipped, outlined or shadowed. */
const drawnImage = (e) => e.kind === 'image' && (e.crop || e.adjust || e.flipH || e.flipV || e.line || e.shadow);

/** A colour with its transparency, as CSS. */
function cssColour(colour, transparency = 0) {
  if (!transparency) return colour;
  const n = parseInt(colour.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${round(1 - transparency / 100)})`;
}

/** A text box's area, outline and shadow as CSS: a colour, a gradient or a hatch, as Format, Area gives them. */
export function textBoxCss(element) {
  const out = [];
  const fill = textBoxFill(element);
  if (fill) {
    const a = cssColour(fill.color, fill.transparency);
    if (fill.type === 'gradient') {
      const b = cssColour(fill.color2, fill.transparency);
      out.push(fill.shape === 'radial' ? `background:radial-gradient(circle,${a},${b})` : `background:linear-gradient(${round(90 - fill.angle + 90)}deg,${a},${b})`);
    } else if (fill.type === 'hatch') {
      out.push(`background:repeating-linear-gradient(${round(fill.angle)}deg,${a} 0 1px,transparent 1px ${round(fill.spacing ?? 8)}px)`);
    } else out.push(`background:${a}`);
  }
  const line = textBoxLine(element);
  if (line) out.push(`outline:${round(line.width)}px ${line.style === 'solid' ? 'solid' : line.style === 'dot' ? 'dotted' : 'dashed'} ${cssColour(line.color, line.transparency)}`, `outline-offset:-${round(line.width)}px`);
  if (element.shadow) out.push('box-shadow:3px 3px 2px rgba(0,0,0,.35)');
  if (element.hyphenate) out.push('hyphens:auto', '-webkit-hyphens:auto');
  return out.join(';');
}

const escape = (value) => String(value ?? '')
  .replace(/[<>&"']/g, (c) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;',
  }[c]));

const round = (value) => Math.round(value * 100) / 100;

/** Inline CSS for one element's box. */
function boxStyle(element) {
  const parts = [
    `left:${round(element.x)}px`,
    `top:${round(element.y)}px`,
    `width:${round(element.w)}px`,
    `height:${round(element.h)}px`,
    `z-index:${element.z ?? 1}`,
  ];
  if (element.rotation) parts.push(`transform:rotate(${element.rotation}deg)`);
  return parts.join(';');
}

/** Font stack for a name. */
/** How an element's text looks: its named style, with what the element sets for itself. */
export function textLook(element, model) {
  const style = model.styles[element.style] ?? model.styles.body ?? {};
  return {
    size: element.size ?? style.size ?? 32,
    align: element.align ?? style.align ?? 'left',
    valign: element.valign ?? 'top',
    color: element.color ?? style.color ?? '#333333',
    bold: !!style.bold,
    italic: !!style.italic,
    font: element.font ?? style.font,
    stack: model.stackFor(element.font ?? style.font),
  };
}

const JUSTIFY = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };

/** Inline CSS for a text element. */
function textStyle(look) {
  return [
    `font-size:${look.size}px`,
    `color:${look.color}`,
    `text-align:${look.align}`,
    `font-weight:${look.bold ? '700' : '400'}`,
    `font-style:${look.italic ? 'italic' : 'normal'}`,
    `font-family:${look.stack ?? fontStack(look.font)}`,
    ...(look.valign !== 'top' ? ['display:flex', 'flex-direction:column', `justify-content:${JUSTIFY[look.valign] ?? 'flex-start'}`] : []),
  ].join(';');
}

/** A text box's paragraphs: each a block, list items with their bullet or number before them. */
function paragraphsMarkup(element) {
  const paras = parasFor(element);
  const numbers = numbersFor(paras);
  const spacing = [
    element.lineHeight ? `line-height:${element.lineHeight * 1.2}` : '',
    element.spaceBefore ? `margin-top:${element.spaceBefore}px` : '',
    element.spaceAfter ? `margin-bottom:${element.spaceAfter}px` : '',
  ].filter(Boolean).join(';');
  return splitParagraphs(element.content).map((runs, i) => {
    const para = paras[i];
    const inner = runs.map(runMarkup).join('') || '&#8203;';
    const label = labelFor(para, numbers[i]);
    const indent = indentOf(para.level, element) + (para.list ? 28 : 0);
    const marker = label ? `<span class="para-label" style="position:absolute;margin-left:-28px">${escape(label)}</span>` : '';
    return `<div style="position:relative;margin-left:${indent}px${spacing ? `;${spacing}` : ''}">${marker}${inner}</div>`;
  }).join('');
}

/** One run of text, with its own formatting. */
export function runMarkup(run) {
  let html = escape(run.object?.type === 'field' ? fieldShown(run.object) : run.text).replace(/\n/g, '<br>');
  if (run.bold) html = `<strong>${html}</strong>`;
  if (run.italic) html = `<em>${html}</em>`;
  if (run.underline && !run.double) html = `<u>${html}</u>`;
  // The other effects, which have no tag of their own, as inline style.
  const css = runCss({ ...run, bold: false, italic: false, underline: false });
  html = css ? `<span style="${escape(css)}">${html}</span>` : html;
  if (run.redact) html = `<span class="redacted">${html}</span>`;
  // A link is shown as one and never followed from the slide; Ctrl and a click shows where it goes.
  return run.link ? `<span class="text-link" data-href="${escape(run.link)}">${html}</span>` : html;
}

/**
 * One element as HTML.
 * @param {Object} element
 * @param {SlidesModel} model
 * @param {Map<string, string>} images resource path to data URL
 */
export function elementMarkup(element, model, images = new Map(), objects = null) {
  // A group holding what the drawing core does not draw is a box with its members in it, each drawn as on the slide.
  if (holdsOthers(element)) {
    const members = ungroup({ ...element, rotation: 0 }).map((c) => ({ ...c, x: c.x - element.x, y: c.y - element.y }));
    const label = element.description || element.name ? ` role="img" aria-label="${escape([element.name, element.description].filter(Boolean).join(': '))}"` : '';
    return `<div class="el group"${label} style="${boxStyle(element)}">${members.map((c) => elementMarkup(c, model, images, members)).join('')}</div>`;
  }
  if (DRAWN.has(element.kind) || drawnImage(element)) {
    const svg = drawingSvg(element, { objects: objects ?? model.slides.find((s) => s.elements.includes(element))?.elements ?? [], image: (o) => images.get(o.resource), defaults: drawDefaults(element, model), idPrefix: 'el', text: element.textPath ? element.pathText ?? '' : undefined });
    const label = element.description || element.name ? ` role="img" aria-label="${escape([element.name, element.description].filter(Boolean).join(': '))}"` : '';
    return `<div class="el drawn"${label} style="${boxStyle(element)}">${svg}</div>`;
  }
  if (element.kind === 'chart') {
    const svg = chartSvg(ownChartSpec(element), { width: element.w, height: element.h, text: model.theme.text ?? '#222222' });
    return `<div class="el chart" style="${boxStyle(element)}">${svg.replace('<svg ', '<svg preserveAspectRatio="xMidYMid meet" style="width:100%;height:100%;display:block" ')}</div>`;
  }

  if (element.kind === 'formula') {
    const svg = mathSvg({ tex: element.tex, mathml: element.mathml, display: true, format: element.format });
    const look = textLook({ ...element, style: element.style ?? 'body' }, model);
    // The formula fills its box, in the colour of the text it sits among.
    const body = svg ? svg.replace(/<svg ([^>]*?)width="[^"]*" height="[^"]*"/, '<svg $1width="100%" height="100%" preserveAspectRatio="xMidYMid meet"')
      : `<code style="font-size:28px">${escape(element.tex ?? '')}</code>`;
    return `<div class="el formula" style="${escape(`${boxStyle(element)};color:${look.color ?? '#222'};display:flex;align-items:center;justify-content:${{ left: 'flex-start', right: 'flex-end' }[element.format?.align] ?? 'center'}`)}">${body}</div>`;
  }

  if (element.kind === 'text') {
    const look = textLook(element, model);
    const runs = paragraphsMarkup(element);
    // Anchored text is one block, moved as a whole inside the box.
    const body = look.valign !== 'top' ? `<div class="text-body">${runs}</div>` : runs;
    // An empty placeholder says what it is for, on screen only.
    const hint = element.placeholder ? ` data-placeholder="${{ title: 'Click to add a title', subtitle: 'Click to add a subtitle' }[element.placeholder] ?? 'Click to add text'}"` : '';
    // Vertical text runs top to bottom, its lines from right to left, as in Impress.
    const vertical = element.vertical ? ';writing-mode:vertical-rl' : '';
    const area = textBoxCss(element);
    return `<div class="el text"${hint} style="${escape(`${boxStyle(element)};${textStyle(look)}${vertical}${area ? `;${area}` : ''}`)}">${body}</div>`;
  }

  if (element.kind === 'image') {
    const source = images.get(element.resource);
    if (!source) {
      // A missing image is shown as an empty frame rather than silently
      // dropped.
      return `<div class="el missing" style="${boxStyle(element)}"></div>`;
    }
    const fit = element.fit === 'cover' ? 'cover' : element.fit === 'fill' ? 'fill' : 'contain';
    return `<div class="el" style="${boxStyle(element)}">`
      + `<img src="${source}" style="width:100%;height:100%;object-fit:${fit}" alt=""></div>`;
  }


  if (element.kind === 'table') {
    const line = escape(model.theme.text ?? '#666666');
    const { cells } = tableGrid(element);
    const rowsOf = Array.from({ length: element.rows }, () => []);
    for (const cell of cells) {
      const weight = element.header && cell.row === 0 ? 'font-weight:700;' : '';
      const covered = element.redact?.includes(`${cell.row},${cell.col}`) ? ' class="redacted"' : '';
      rowsOf[cell.row].push(`<td data-row="${cell.row}" data-col="${cell.col}"${covered}`
        + `${cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}${cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : ''}`
        + ` style="border:1px solid ${line};padding:6px 10px;${weight}">${escape(cell.text).replace(/\n/g, '<br>')}</td>`);
    }
    const columns = colShares(element).map((share) => `<col style="width:${round(share * 100)}%">`).join('');
    const rows = rowShares(element).map((share, r) => `<tr style="height:${round(share * 100)}%">${rowsOf[r].join('')}</tr>`).join('');

    return `<div class="el table" style="${escape(`${boxStyle(element)};${textStyle({ ...textLook(element, model), valign: 'top' })}`)}">`
      + `<table style="width:100%;height:100%;border-collapse:collapse;table-layout:fixed"><colgroup>${columns}</colgroup>`
      + `${rows}</table></div>`;
  }

  if (element.kind === 'line') {
    const stroke = escape(element.fill ?? model.theme.accent ?? '#1f6feb');
    const thickness = element.thickness ?? 4;
    const marker = element.arrow
      ? `<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" `
        + `markerHeight="5" orient="auto-start-reverse">`
        + `<path d="M 0 0 L 10 5 L 0 10 z" fill="${stroke}"/></marker></defs>`
      : '';
    const [x1, y1, x2, y2] = lineEnds({ ...element, x: 0, y: 0 });
    return `<div class="el" style="${boxStyle(element)}">`
      + `<svg viewBox="0 0 ${round(element.w)} ${round(element.h)}" `
      + `style="width:100%;height:100%;display:block;overflow:visible">${marker}`
      + `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" `
      + `stroke="${stroke}" stroke-width="${thickness}"`
      + `${element.arrow ? ' marker-end="url(#ah)"' : ''}/></svg></div>`;
  }

  return `<div class="el" style="${boxStyle(element)}"></div>`;
}

/** Transitions the exported file knows how to play (few and sober). */
const TRANSITIONS = new Set(['none', 'fade', 'slide']);

/** Where a line starts and ends; a flipped line runs across its box the other way. */
export function lineEnds(element) {
  const { x, y, w, h } = element;
  return [
    element.flipH ? x + w : x, element.flipV ? y + h : y,
    element.flipH ? x : x + w, element.flipV ? y : y + h,
  ];
}

/**
 * The whole deck as a single HTML file.
 * @param {SlidesModel} model
 * @param {Map<string, string>} images resource path to data URL
 * @param {{title?: string}} [options]
 * @returns {string}
 */
export function toHtml(model, images = new Map(), options = {}) {
  const { w, h } = model.canvas;

  // Custom fonts are embedded only when asked for.
  const embed = options.embedFonts !== false;
  const faces = embed ? fontFaceRules(model.fonts ?? [], images) : '';

  const slides = model.slides.map((slide, index) => {
    const elements = model.renderList(slide.id)
      .map((element) => elementMarkup(element, model, images))
      .join('');
    const background = escape(backgroundCss(model, slide.id, images));
    const transition = TRANSITIONS.has(slide.transition) ? slide.transition : 'none';
    return `<section class="slide t-${transition}" data-index="${index}" `
      + `style="background:${background}">${elements}</section>`;
  }).join('\n');

  // A deliberately plain title.
  const title = escape(options.title ?? 'Presentation');

  return `<!DOCTYPE html>
<html lang="${model.language && model.language !== 'zxx' ? escape(model.language) : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
${faces}
html,body{margin:0;height:100%;background:#000;overflow:hidden;
  font-family:system-ui,sans-serif}
#stage{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
#deck{position:relative;width:${w}px;height:${h}px;transform-origin:center center;
  background:${escape(model.theme.background ?? '#ffffff')};overflow:hidden}
.slide{position:absolute;inset:0;display:none}
.slide.current{display:block}
/* Few and sober: an elaborate transition catalogue costs work,
   distracts the audience, and nobody uses one twice. */
.slide.t-fade.current{animation:fade .28s ease}
.slide.t-slide.current{animation:slide .28s ease}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes slide{from{transform:translateX(4%);opacity:.4}to{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){
  .slide.t-fade.current,.slide.t-slide.current{animation:none}
}
.el{position:absolute;box-sizing:border-box}
.el.text{white-space:pre-wrap;overflow:hidden;line-height:1.25}
.el.missing{border:2px dashed rgba(128,128,128,.6)}
#veil{position:absolute;inset:0;display:none;z-index:999}
#veil.on{display:block}
#count{position:absolute;right:14px;bottom:10px;color:rgba(128,128,128,.55);
  font-size:13px;z-index:998}
</style>
</head>
<body>
<div id="stage"><div id="deck">
${slides}
</div></div>
<div id="veil"></div>
<div id="count"></div>
<script>
(function(){
  var slides=[].slice.call(document.querySelectorAll('.slide'));
  var deck=document.getElementById('deck');
  var veil=document.getElementById('veil');
  var count=document.getElementById('count');
  var at=0, typed='';

  function fit(){
    var s=Math.min(innerWidth/${w}, innerHeight/${h});
    deck.style.transform='scale('+s+')';
  }
  function show(i){
    at=Math.max(0,Math.min(i,slides.length-1));
    slides.forEach(function(s,n){ s.className='slide'+(n===at?' current':''); });
    count.textContent=(at+1)+' / '+slides.length;
  }
  function veilWith(colour){
    if(veil.classList.contains('on') && veil.style.background===colour){
      veil.classList.remove('on'); return;
    }
    veil.style.background=colour; veil.classList.add('on');
  }

  addEventListener('resize',fit);
  addEventListener('keydown',function(e){
    var k=e.key;
    if(k==='ArrowRight'||k==='ArrowDown'||k===' '||k==='PageDown'){e.preventDefault();show(at+1);}
    else if(k==='ArrowLeft'||k==='ArrowUp'||k==='PageUp'){e.preventDefault();show(at-1);}
    else if(k==='Home'){show(0);}
    else if(k==='End'){show(slides.length-1);}
    else if(k==='b'||k==='B'){veilWith('#000');}
    else if(k==='w'||k==='W'){veilWith('#fff');}
    else if(k==='f'||k==='F'){
      if(document.fullscreenElement){document.exitFullscreen();}
      else{document.documentElement.requestFullscreen();}
    }
    else if(k>='0'&&k<='9'){
      typed+=k;
      clearTimeout(window.__t);
      window.__t=setTimeout(function(){ if(typed){show(parseInt(typed,10)-1);} typed=''; },700);
    }
  });
  addEventListener('click',function(e){ show(at + (e.clientX < innerWidth/3 ? -1 : 1)); });

  fit(); show(0);
})();
</script>
</body>
</html>
`;
}

/**
 * One slide as an SVG document, reusing the geometry the editor already has.
 */
export function slideToSvg(model, slideId, images = new Map()) {
  const { w, h } = model.canvas;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<rect width="${w}" height="${h}" fill="${escape(model.slideBackground(slideId))}"/>`,
  ];
  const picture = model.slidePicture(slideId);
  if (picture && images.get(picture)) parts.push(`<image width="${w}" height="${h}" href="${images.get(picture)}" preserveAspectRatio="none"/>`);

  const elements = opened(model.renderList(slideId));
  for (const element of elements) {
    // The drawing core turns its own objects; everything else is turned here, as the window turns it.
    const turned = element.rotation && !DRAWN.has(element.kind) && !drawnImage(element);
    if (turned) parts.push(`<g transform="rotate(${round(element.rotation)} ${round(element.x + element.w / 2)} ${round(element.y + element.h / 2)})">`);
    elementSvg(element, elements, model, images, parts);
    if (turned) parts.push('</g>');
  }

  parts.push('</svg>');
  return `${parts.join('\n')}\n`;
}

/** One element put into an SVG's parts, where it is on the slide and not yet turned. */
function elementSvg(element, elements, model, images, parts) {
  if (DRAWN.has(element.kind) || drawnImage(element)) {
    const inner = drawingSvg(element, { objects: elements, image: (o) => images.get(o.resource), defaults: drawDefaults(element, model), idPrefix: `s${parts.length}`, text: element.textPath ? element.pathText ?? '' : undefined });
    const turn = element.rotation ? ` rotate(${round(element.rotation)} ${round(element.w / 2)} ${round(element.h / 2)})` : '';
    parts.push(`<g transform="translate(${round(element.x)} ${round(element.y)})${turn}">${inner}</g>`);
    return;
  }
  if (element.kind === 'image') {
    const source = images.get(element.resource);
    if (source) {
      parts.push(`<image x="${round(element.x)}" y="${round(element.y)}" `
        + `width="${round(element.w)}" height="${round(element.h)}" href="${source}"${ASPECT[element.fit] ? ` preserveAspectRatio="${ASPECT[element.fit]}"` : ''}/>`);
    }
    return;
  }


  if (element.kind === 'table') {
    const look = textLook(element, model);
    const stroke = escape(model.theme.text ?? '#666666');
    const { cells } = tableGrid(element);
    // Each shown cell is a box of its own, so merged cells have no line through them.
    for (const cell of cells) {
      const size = Math.min(look.size, cell.h * 0.5);
      parts.push(`<rect x="${round(element.x + cell.x)}" y="${round(element.y + cell.y)}" width="${round(cell.w)}" height="${round(cell.h)}" fill="none" stroke="${stroke}"/>`);
      cellLines(cell, size).forEach(({ text, dy }) => parts.push(`<text x="${round(element.x + cell.x + 8)}" `
        + `y="${round(element.y + cell.y + cell.h / 2 + size / 3 + dy)}" `
        + `font-family="sans-serif" font-size="${round(size)}" `
        + `fill="${escape(look.color)}"`
        + `${element.header && cell.row === 0 ? ' font-weight="700"' : ''}>`
        + `${escape(text)}</text>`));
    }
    return;
  }

  if (element.kind === 'line') {
    const stroke = escape(element.fill ?? model.theme.accent ?? '#1f6feb');
    const [x1, y1, x2, y2] = lineEnds(element);
    parts.push(`<line x1="${round(x1)}" y1="${round(y1)}" `
      + `x2="${round(x2)}" y2="${round(y2)}" `
      + `stroke="${stroke}" stroke-width="${element.thickness ?? 4}"/>`);
    if (element.arrow) parts.push(`<polygon points="${arrowHead(element).map((p) => p.map(round).join(',')).join(' ')}" fill="${stroke}"/>`);
    return;
  }

  if (element.kind === 'chart' || element.kind === 'formula') {
    parts.push(objectSvg(element, model));
    return;
  }

  if (element.kind !== 'text') return;

  const area = textBoxFill(element);
  const edge = textBoxLine(element);
  if (area || edge) {
    parts.push(`<rect x="${round(element.x)}" y="${round(element.y)}" width="${round(element.w)}" height="${round(element.h)}" fill="${area ? escape(area.color) : 'none'}"${area?.transparency ? ` fill-opacity="${round(1 - area.transparency / 100)}"` : ''}${edge ? ` stroke="${escape(edge.color)}" stroke-width="${round(edge.width)}"` : ''}/>`);
  }
  const look = textLook(element, model);
  const { size } = look;
  const anchor = { left: 'start', center: 'middle', right: 'end' }[look.align] ?? 'start';
  const family = look.font === 'serif' ? 'serif' : look.font === 'mono' ? 'monospace' : 'sans-serif';

  for (const line of textLines(element, look)) {
    if (line.label) parts.push(`<text x="${round(element.x + line.indent - 28)}" y="${round(line.y + size)}" font-family="${family}" font-size="${size}" fill="${escape(look.color)}">${escape(line.label)}</text>`);
    parts.push(`<text x="${round(line.x)}" y="${round(line.y + size)}" text-anchor="${anchor}" `
      + `font-family="${family}" font-size="${size}" `
      + `fill="${escape(look.color)}"`
      + `${look.bold ? ' font-weight="700"' : ''}${look.italic ? ' font-style="italic"' : ''}>${line.runs ? line.runs.map((r) => `<tspan${r.bold ? ' font-weight="700"' : ''}${r.italic ? ' font-style="italic"' : ''}${r.color ? ` fill="${escape(r.color)}"` : ''} xml:space="preserve">${escape(r.text)}</tspan>`).join('') : escape(line.text)}</text>`);
  }
}

/** A chart or a formula as an SVG in its place on the slide; a formula whose engine has not loaded is written as its TeX. */
function objectSvg(element, model) {
  const place = `x="${round(element.x)}" y="${round(element.y)}" width="${round(element.w)}" height="${round(element.h)}"`;
  if (element.kind === 'chart') {
    const svg = chartSvg(ownChartSpec(element), { width: element.w, height: element.h, text: model.theme.text ?? '#222222' });
    return svg.replace(/<svg ([^>]*?)width="[^"]*" height="[^"]*"/, `<svg $1${place}`);
  }
  const colour = escape(textLook({ ...element, style: element.style ?? 'body' }, model).color);
  const svg = mathSvg({ tex: element.tex, mathml: element.mathml, display: true, format: element.format });
  if (!svg) return `<text x="${round(element.x)}" y="${round(element.y + element.h / 2)}" font-family="monospace" font-size="28" fill="${colour}">${escape(element.tex ?? '')}</text>`;
  const side = { left: 'xMinYMid', right: 'xMaxYMid' }[element.format?.align] ?? 'xMidYMid';
  return `<g color="${colour}">${svg.replace(/<svg ([^>]*?)width="[^"]*" height="[^"]*"/, `<svg $1${place} preserveAspectRatio="${side} meet"`)}</g>`;
}

/** How a picture sits in its box: whole, stretched over it, or covering it. */
const ASPECT = { fill: 'none', cover: 'xMidYMid slice' };

/** A text box's lines where they are drawn: list items with their bullet or number, indents and spacing kept. */
function textLines(element, look) {
  const { size } = look;
  if (!SlidesModel.plainText(element)) return [];
  const paras = parasFor(element);
  const numbers = numbersFor(paras);
  const step = size * (element.lineHeight ? element.lineHeight * 1.2 : 1.25);
  const lines = [];
  let y = 0;
  splitParagraphs(element.content).forEach((runs, i) => {
    const indent = indentOf(paras[i].level, element) + (paras[i].list ? 28 : 0);
    const label = labelFor(paras[i], numbers[i]);
    y += element.spaceBefore ?? 0;
    const x = element.x + (look.align === 'center' ? (element.w + indent) / 2 : look.align === 'right' ? element.w : indent);
    const words = runs.map((run) => run.text).join('');
    const take = runTaker(runs);
    (words ? wrapText(words, element.w - indent, size) : ['']).forEach((text, n) => {
      lines.push({ text, runs: take(text), x, y, indent, ...(label && n === 0 ? { label } : {}) });
      y += step;
    });
    y += element.spaceAfter ?? 0;
  });
  const top = look.valign === 'middle' ? (element.h - y) / 2 : look.valign === 'bottom' ? element.h - y : 0;
  return lines.map((line) => ({ ...line, y: element.y + top + line.y }));
}

/** Gives each wrapped line of a paragraph the runs its characters came from; lines without a look of their own give none. */
function runTaker(runs) {
  const letters = runs.flatMap((run) => [...run.text].map((ch) => ({ ch, run })));
  const plain = !runs.some((r) => r.bold || r.italic || r.color);
  let at = 0;
  return (line) => {
    if (plain) return undefined;
    const out = [];
    for (const ch of line) {
      // Wrapping makes one space of several, and none at a line's end.
      while (at < letters.length && letters[at].ch !== ch && /\s/.test(letters[at].ch)) at += 1;
      const { run } = letters[Math.min(at, letters.length - 1)];
      at += 1;
      const last = out[out.length - 1];
      if (last?.run === run) last.text += ch; else out.push({ run, text: ch });
    }
    return out.map(({ run, text }) => ({ text, bold: Boolean(run.bold), italic: Boolean(run.italic), color: run.color }));
  };
}

/** A table cell's lines, wrapped to its width, each with how far it stands from the middle of the cell. */
function cellLines(cell, size) {
  if (!cell.text) return [];
  const lines = wrapText(cell.text, cell.w - 16, size);
  return lines.map((text, i) => ({ text, dy: (i - (lines.length - 1) / 2) * size * 1.25 }));
}

/** The head at the end of an arrow, as large as the window draws it. */
function arrowHead(element) {
  const [x1, y1, x2, y2] = lineEnds(element);
  const long = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [ux, uy] = [(x2 - x1) / long, (y2 - y1) / long];
  const t = element.thickness ?? 4;
  const at = (along, across) => [x2 + ux * along * t - uy * across * t, y2 + uy * along * t + ux * across * t];
  return [at(0.5, 0), at(-4.5, 2.5), at(-4.5, -2.5)];
}

/** Wraps text by character count. */
export function wrapText(text, width, size) {
  if (!text) return [];
  const perLine = Math.max(Math.floor(width / (size * 0.55)), 4);
  const lines = [];

  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && (`${line} ${word}`).length > perLine) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
  }

  return lines;
}

/** The SVG the window shows for a picture, a Windows metafile's among them; null for a bitmap. */
function shownSvg(url) {
  const m = /^data:image\/svg\+xml;base64,(.*)$/.exec(url ?? '');
  return m ? new TextDecoder().decode(fromBase64(m[1])) : null;
}

/** The box of an SVG kept in proportion inside another, as the window fits a picture that is not stretched. */
function fittedBox(svg, box) {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  const view = /\bviewBox="([^"]+)"/.exec(root)?.[1].trim().split(/[\s,]+/).map(Number);
  const side = (name) => Number.parseFloat(new RegExp(`\\s${name}="([\\d.]+)(?:px|pt|mm|cm|in)?"`).exec(root)?.[1]);
  const w = view?.[2] || side('width');
  const h = view?.[3] || side('height');
  if (!(w > 0 && h > 0)) return box;
  const scale = Math.min(box.w / w, box.h / h);
  return { x: box.x + (box.w - w * scale) / 2, y: box.y + (box.h - h * scale) / 2, w: w * scale, h: h * scale };
}

/** The part of a picture that shows when it covers its box, as a crop. */
function covering(element, bytes) {
  const size = element.fit === 'cover' && !drawnImage(element) ? naturalSize(bytes) : null;
  if (!(size?.w > 0 && size.h > 0)) return {};
  const scale = Math.max(element.w / size.w, element.h / size.h);
  const x = Math.max(0, (1 - element.w / (size.w * scale)) / 2);
  const y = Math.max(0, (1 - element.h / (size.h * scale)) / 2);
  return { stretch: true, crop: { l: x, r: x, t: y, b: y } };
}

/** One slide as primitives for the shared print engine; `images`, what the window shows, gives the SVG of a vector picture. */
export function slideToPrintPage(model, slideId, imageBytes = new Map(), images = new Map()) {
  const { w, h } = model.canvas;
  const primitives = [{
    type: 'rect', x: 0, y: 0, w, h, fill: model.slideBackground(slideId),
  }];
  const picture = model.slidePicture(slideId);
  if (picture && imageBytes.get(picture)) primitives.push({ type: 'image', bytes: imageBytes.get(picture), x: 0, y: 0, w, h, stretch: true });

  const elements = opened(model.renderList(slideId));
  /** An element as the exported picture draws it, for what the page has no primitive of its own for. */
  const drawn = (element, sources) => {
    const parts = [];
    elementSvg(element, elements, model, sources, parts);
    const turn = `rotate(${element.rotation || 0} ${element.x + element.w / 2} ${element.y + element.h / 2})`;
    return svgPrimitives(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}"><g transform="${turn}">${parts.join('')}</g></svg>`, { x: 0, y: 0, w, h });
  };
  for (const element of elements) {
    if (element.kind === 'media' || element.kind === 'control') {
      // A sound, a film or a control prints as its frame and its name.
      primitives.push({ type: 'rect', x: element.x, y: element.y, w: element.w, h: element.h, fill: '#f4f4f4', stroke: '#999999', strokeWidth: 1 });
      const label = element.kind === 'media' ? element.media?.name ?? 'Media' : element.control?.label || element.control?.name || 'Control';
      primitives.push({ type: 'text', x: element.x + 6, y: element.y + Math.max(0, element.h / 2 - 7), text: label, size: 12, fill: '#000000' });
      continue;
    }
    if (DRAWN.has(element.kind)) {
      for (const p of pagePaths(element, elements, drawDefaults(element, model))) {
        primitives.push({ type: 'path', d: p.d, fill: p.fill, ...(p.stroke ? { stroke: p.stroke, strokeWidth: p.strokeWidth } : {}) });
      }
      continue;
    }
    if (element.kind === 'chart' || element.kind === 'formula') {
      primitives.push(...drawn(element, images));
      continue;
    }
    if (element.rotation && ['text', 'table', 'line'].includes(element.kind)) {
      primitives.push(...drawn(element, images));
      continue;
    }
    if (element.rotation && element.kind === 'image') {
      // The picture's own bytes, unless the window draws it as vectors.
      const bytes = imageBytes.get(element.resource);
      const vector = shownSvg(images.get(element.resource));
      if (vector) { primitives.push(...drawn(element, images)); continue; }
      if (bytes && !/^\s*</.test(new TextDecoder('latin1').decode(bytes.subarray(0, 64)))) {
        primitives.push(...drawn(element, new Map([[element.resource, `data:image/png;base64,${toBase64(bytes)}`]])));
        continue;
      }
    }

    if (element.kind === 'table') {
      const look = textLook(element, model);
      const { cells } = tableGrid(element);
      for (const cell of cells) {
        const x = element.x + cell.x;
        const y = element.y + cell.y;
        primitives.push({
          type: 'polyline',
          points: [[x, y], [x + cell.w, y], [x + cell.w, y + cell.h], [x, y + cell.h], [x, y]],
          stroke: model.theme.text ?? '#666666',
          strokeWidth: 1,
        });
        const size = Math.min(look.size, cell.h * 0.45);
        for (const { text, dy } of cellLines(cell, size)) {
          primitives.push({
            type: 'text', x: x + 8, y: y + cell.h / 2 - size / 2 + dy, text, size, fill: look.color,
            bold: element.header && cell.row === 0,
          });
        }
      }
      continue;
    }

    if (element.kind === 'line') {
      const [x1, y1, x2, y2] = lineEnds(element);
      primitives.push({
        type: 'polyline',
        points: [[x1, y1], [x2, y2]],
        stroke: element.fill ?? model.theme.accent ?? '#1f6feb',
        strokeWidth: element.thickness ?? 4,
      });
      if (element.arrow) primitives.push({ type: 'polygon', points: arrowHead(element), fill: element.fill ?? model.theme.accent ?? '#1f6feb' });
      continue;
    }

    if (element.kind === 'image') {
      const bytes = imageBytes.get(element.resource);
      const svg = shownSvg(images.get(element.resource));
      if (svg) {
        const box = { x: element.x, y: element.y, w: element.w, h: element.h };
        primitives.push(...svgPrimitives(svg, drawnImage(element) ? box : fittedBox(svg, box)));
        continue;
      }
      primitives.push(bytes
        ? {
          type: 'image', bytes,
          x: element.x, y: element.y, w: element.w, h: element.h,
          ...(element.crop ? { crop: element.crop } : {}), ...(drawnImage(element) || element.fit === 'fill' ? { stretch: true } : {}), ...covering(element, bytes),
        }
        : {
          // Only when the picture itself is missing.
          type: 'rect', x: element.x, y: element.y, w: element.w, h: element.h,
          stroke: '#bbbbbb', strokeWidth: 1,
        });
      continue;
    }

    if (element.kind !== 'text') continue;

    const area = textBoxFill(element);
    const edge = textBoxLine(element);
    if (area || edge) primitives.push({ type: 'rect', x: element.x, y: element.y, w: element.w, h: element.h, ...(area ? { fill: area.color } : {}), ...(edge ? { stroke: edge.color, strokeWidth: edge.width } : {}) });
    const look = textLook(element, model);
    const { size } = look;

    textLines(element, look).forEach((line) => {
      if (line.label) primitives.push({ type: 'text', x: element.x + line.indent - 28, y: line.y, text: line.label, size, fill: look.color });
      primitives.push({
        type: 'text',
        x: line.x,
        y: line.y,
        text: line.text,
        ...(line.runs ? { runs: line.runs.map((r) => ({ text: r.text, bold: r.bold || look.bold, italic: r.italic || look.italic, fill: r.color ?? look.color })) } : {}),
        size,
        align: look.align === 'center' || look.align === 'right' ? look.align : 'left',
        bold: look.bold,
        italic: look.italic,
        fill: look.color,
      });
    });
  }

  return { width: w, height: h, primitives };
}

