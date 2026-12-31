/** Slides' own fill and outline as the drawing core's line and area, for the writers of every format. */

import { cleanFill, cleanLine } from '../draw/objects.js';

/**
 * A drawing element with a line and an area of its own: its own when it has them, else Slides' fill and outline, else the theme's.
 * @param {Object} element
 * @param {{accent?: string, text?: string}} theme
 */
export function slidesLook(element, theme = {}) {
  // A sound, a film or a control is a frame with nothing painted on it by the file.
  if (element.kind === 'media' || element.kind === 'control') return { ...element, line: { style: 'none' }, fillLook: { type: 'none' } };
  const fill = element.fill ?? theme.accent ?? '#1f6feb';
  const lined = element.kind === 'path' || element.kind === 'connector';
  return {
    ...element,
    line: element.line ?? (element.stroke ? { color: element.stroke, width: element.strokeWidth ?? 2 } : lined ? { color: theme.text ?? '#333333', width: 4 } : { style: 'none' }),
    fillLook: element.fillLook ?? (fill === 'none' ? { type: 'none' } : { type: 'solid', color: fill }),
    ...(element.kind === 'group' ? { children: (element.children ?? []).map((c) => (isDrawing(c) || c.kind === 'image' ? slidesLook(c, theme) : c)) } : {}),
  };
}

/** Whether a slide element is one the drawing core writes: a shape, a path, a connector, a group, a sound or film, or a picture with a drawing's settings. */
export const isDrawing = (e) => ['shape', 'path', 'connector', 'group', 'scene3d', 'media'].includes(e.kind)
  || (e.kind === 'image' && Boolean(e.crop || e.adjust || e.flipH || e.flipV || e.line || e.name || e.description || e.imageMap?.length || e.shadow));

/** A text box's area: the one Format, Area gave it, else the colour it was given, else none. */
export function textBoxFill(element) {
  const fill = element.fillLook ? cleanFill(element.fillLook) : /^#[0-9a-f]{6}$/i.test(element.fill ?? '') ? cleanFill({ type: 'solid', color: element.fill }) : null;
  return fill && fill.type !== 'none' ? fill : null;
}

/** A text box's outline, when Format, Line gave it one. */
export function textBoxLine(element) {
  const line = element.line ? cleanLine(element.line) : null;
  return line && line.style !== 'none' && line.width > 0 ? line : null;
}
