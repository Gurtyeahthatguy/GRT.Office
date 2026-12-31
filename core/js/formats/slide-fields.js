/** The fields Impress puts in slide text: date and time, fixed or not, the slide's number, name and count, and the file's name. */

import { OBJECT } from '../editor/model.js';
import { localStamp, fieldShown } from './text-fields.js';

/** The kinds, in the order Insert › Field lists them. */
export const SLIDE_FIELDS = ['date', 'time', 'page', 'slide-name', 'pages', 'filename'];

export const SLIDE_FIELD_LABELS = {
  date: 'Date', time: 'Time', page: 'Slide Number', 'slide-name': 'Slide Title', pages: 'Slide Count', filename: 'File Name',
};

export { localStamp, fieldShown };

/** A new field of a kind; a fixed date or time keeps the moment it was put in. */
export function makeField(field, { fixed = false, now = new Date() } = {}) {
  if (!SLIDE_FIELDS.includes(field)) return null;
  return { type: 'field', field, ...(fixed && (field === 'date' || field === 'time') ? { fixed: localStamp(now) } : {}) };
}

/** Whether runs hold a field. */
export const hasFields = (runs) => (runs ?? []).some((run) => run.object?.type === 'field');

/** Runs with each field turned into its text, its formatting kept, for drawing and for formats that have no such field. */
export function resolveFields(runs, at = {}) {
  return (runs ?? []).map((run) => {
    if (run.object?.type !== 'field') return run;
    const { object, ...rest } = run;
    return { ...rest, text: fieldShown(object, at) };
  });
}

/** The same text box with its fields shown as text; one with none is returned as it is. */
export function resolvedElement(element, at) {
  if (element.kind !== 'text' || !hasFields(element.content)) return element;
  return { ...element, content: resolveFields(element.content, at) };
}

/** The slide name a field shows and Rename Slide gives: its own, or Slide and its number. */
export const slideName = (slide, number) => (typeof slide?.name === 'string' && slide.name ? slide.name : `Slide ${number}`);

export { OBJECT };
