/**
 * View › Sheet Views, after OnlyOffice: filters and sorting kept under a name. The sheet everyone else
 * opens is the Default view, so a named view changes only how its rows are shown and in what order.
 */

import { cleanAdvanced } from './model.js';

export const SHEET_VIEW_LIMITS = { perSheet: 50, name: 100 };

const whole = (v) => Number.isInteger(v) && v >= 0;
const isArea = (a) => a && whole(a.top) && whole(a.left) && whole(a.bottom) && whole(a.right) && a.bottom >= a.top && a.right >= a.left;
const plainArea = (a) => ({ top: a.top, left: a.left, bottom: a.bottom, right: a.right });

/** A filter as the sheet keeps one, or null. */
function cleanFilter(filter) {
  if (!filter || !isArea(filter.area)) return null;
  return { area: plainArea(filter.area), columns: structuredClone(filter.columns ?? {}), ...cleanAdvanced(filter.advanced) };
}

/** A sort as Data › Sort plans one, or null. */
function cleanSort(sort) {
  if (!sort || !isArea(sort.area) || !Array.isArray(sort.keys)) return null;
  const keys = sort.keys.filter((k) => whole(k?.index)).slice(0, 3).map((k) => ({ index: k.index, order: k.order === -1 ? -1 : 1 }));
  return keys.length ? { area: plainArea(sort.area), keys, header: Boolean(sort.header), caseSensitive: Boolean(sort.caseSensitive) } : null;
}

/** The named views of a sheet as a file or the program gave them, each sound or left out. */
export function cleanSheetViews(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || out.length >= SHEET_VIEW_LIMITS.perSheet) continue;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, SHEET_VIEW_LIMITS.name) : '';
    if (!name || typeof raw.id !== 'string' || !/^[\w-]{1,64}$/.test(raw.id) || out.some((v) => v.id === raw.id)) continue;
    out.push({ id: raw.id, name, filter: cleanFilter(raw.filter), sort: cleanSort(raw.sort) });
  }
  return out;
}

/**
 * The view a sheet shows, with what it needs to go back to Default: the Default filter, and each sort made in the view
 * as the row each moved row came from.
 */
export function cleanActiveView(active, views) {
  if (!active || typeof active !== 'object' || !views.some((v) => v.id === active.id)) return null;
  const orders = Array.isArray(active.orders) ? active.orders.filter((o) => whole(o?.left) && whole(o?.right) && Array.isArray(o.origin)).map((o) => ({
    left: o.left, right: o.right, origin: o.origin.filter((pair) => Array.isArray(pair) && whole(pair[0]) && whole(pair[1])).map(([a, b]) => [a, b]),
  })) : [];
  return { id: active.id, base: cleanFilter(active.base), orders };
}

/** A new view's id. */
export const newViewId = () => `view-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

/**
 * Adds a sort's moves to what a view has moved, so the rows can be put back: each pair is a row now and the
 * row it held in Default. A sort over other columns starts a new entry, undone after the ones before it.
 */
export function noteOrder(orders, area, moves) {
  let last = orders[orders.length - 1];
  if (!last || last.left !== area.left || last.right !== area.right) {
    last = { left: area.left, right: area.right, origin: [] };
    orders.push(last);
  }
  const origin = new Map(last.origin);
  const next = new Map(origin);
  for (const { from, to } of moves) next.set(to, origin.get(from) ?? from);
  last.origin = [...next].filter(([now, was]) => now !== was).sort((a, b) => a[0] - b[0]);
  return orders;
}

/** The moves that put an entry's rows back where Default has them. */
export const movesBack = (order) => order.origin.filter(([now, was]) => now !== was).map(([now, was]) => ({ from: now, to: was }));

/** The moves that make an entry again after its rows were put back. */
export const movesAgain = (order) => order.origin.filter(([now, was]) => now !== was).map(([now, was]) => ({ from: was, to: now }));
