/** Save pipeline. */

import { PDFDocument, PDFPage, PDFObjectCopier, PDFArray, PDFDict, PDFName, PDFPageLeaf, PDFPageTree, degrees } from '../vendor/pdf-lib.esm.js';
import { stripMetadata, auditBytes } from './core/metadata.js';
import {
  applyCrops, applyWatermark, applyPageNumbers, applyMetadata, applyMarks, applyAdditions, turnOf,
} from './operations.js';
import { recompressImages } from './compress.js';
import { fillAndFlatten } from './forms.js';
import {
  removeActiveContent, stripPartMetadata, markLayers, listLayers, placeNamedLinks, relinkPages, cutLooseEnds, dropUnreachable,
} from './clean.js';
import { carryOver, leftBehind, carryLabels, carryForm } from './carry.js';
import { writeOver, overwriteHeader } from './core/disk-changed.js';

/** Pages and groups of pages that do not say which they are, which the viewer shows and pdf-lib would skip, moving every page after them. */
export function namePages(doc) {
  const { context } = doc;
  const type = PDFName.of('Type');
  const seen = new Set();
  const stack = [doc.catalog.get(PDFName.of('Pages'))];
  while (stack.length) {
    const ref = stack.pop();
    const node = context.lookup(ref);
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const kids = context.lookup(node.get(PDFName.of('Kids')));
    const Kind = kids instanceof PDFArray ? PDFPageTree : PDFPageLeaf;
    if (!(node instanceof Kind)) {
      const named = Kind.fromMapWithContext(new Map(node.entries()), context);
      named.set(type, PDFName.of(Kind === PDFPageTree ? 'Pages' : 'Page'));
      context.assign(ref, named);
    }
    if (kids instanceof PDFArray) stack.push(...kids.asArray());
  }
}

/**
 * Builds the final PDF bytes from an explicit page plan.
 * @param {DocumentModel} model
 * @param {{sourceId: number, originalIndex: number, rotation: number}[]} plan
 * @param {Object} [options]
 * @param {boolean} [options.audit=true]
 * @param {Object} [options.watermark] {text, opacity, size}
 * @param {Object} [options.pageNumbers] {start, position, format, size}
 * @param {Object} [options.metadata] fields the user asked to set deliberately
 * @param {Object} [options.compress] {quality, maxSide}: pictures encoded again, smaller
 * @param {Function} [options.encode] how a picture is encoded again; the webview's canvas unless a test says otherwise
 * @param {boolean} [options.clean] also take out attached files and links that lead outside the file
 * @param {Function} [options.onRemoved] told what active content was taken out
 * @param {Function} [options.onLeftBehind] told which bookmarks and attached files a covering box kept out
 * @param {Function} [options.onPictures] told on which pages a box took out a whole picture by covering part of it
 * @returns {Promise<Uint8Array>}
 */
export async function buildBytesFromPlan(model, plan, options = {}) {
  const { audit = true, watermark, pageNumbers, metadata, compress, encode } = options;

  if (plan.length === 0) {
    throw new Error('No pages to save');
  }

  // Destination document: new and empty.
  const output = await PDFDocument.create({ updateMetadata: false });

  // Plan positions grouped by the source they read from.
  const positionsBySource = new Map();
  plan.forEach((step, position) => {
    const list = positionsBySource.get(step.sourceId);
    if (list) list.push(position);
    else positionsBySource.set(step.sourceId, [position]);
  });

  const copiedByPosition = new Array(plan.length);
  const parts = [];

  for (const [sourceId, positions] of positionsBySource) {
    const source = model.sources[sourceId];
    if (!source) throw new Error(`Unknown page source ${sourceId}`);

    // updateMetadata: false stops pdf-lib from rewriting /Producer and
    // /ModDate as early as load time.
    const sourceDoc = await PDFDocument.load(source.bytes, {
      updateMetadata: false,
      ignoreEncryption: true,
    });
    namePages(sourceDoc);
    // The pages are counted as the viewer counted them, or what was done to one would land on another.
    const shown = model.pages?.filter((page) => page.sourceId === sourceId).length;
    if (shown && sourceDoc.getPageCount() !== shown) throw new Error('This PDF lists its pages in a way GRT Read cannot save safely, so nothing was written');
    // A filled form's answers become part of its pages before they are copied.
    const answers = (options.forms ?? model.forms)?.[sourceId];
    if (answers && Object.keys(answers).length) {
      const result = fillAndFlatten(sourceDoc, answers);
      if (result.refused.length) options.onRefused?.(result.refused);
    }

    // copyPages copies only the objects actually referenced by the requested
    // pages.
    const indices = positions.map((position) => plan[position].originalIndex);
    const place = placeNamedLinks(sourceDoc, indices.map((index) => sourceDoc.getPage(index)));
    markLayers(sourceDoc);
    // As copyPages does, with the copier kept: what belongs to the whole document must find the objects its pages brought.
    await sourceDoc.flush();
    const copier = PDFObjectCopier.for(sourceDoc.context, output.context);
    const copied = indices.map((index) => {
      const node = copier.copy(sourceDoc.getPage(index).node);
      return PDFPage.of(node, output.context.register(node), output);
    });
    const places = new Map();
    positions.forEach((position, i) => { if (!places.has(indices[i])) places.set(indices[i], position); });
    parts.push({ sourceId, doc: sourceDoc, copier, places, place });

    copied.forEach((page, i) => {
      copiedByPosition[positions[i]] = page;
    });
  }

  copiedByPosition.forEach((page, i) => {
    const { rotation } = plan[i];
    if (rotation !== 0) {
      // The rotation must be added to whatever the original page already had.
      const current = turnOf(page);
      page.setRotation(degrees((current + rotation) % 360));
    }
    output.addPage(page);
  });
  // While every page still looks as it was copied, or a page written on would no longer be found by its links.
  relinkPages(output);
  // A bookmark or a file attached may repeat the words a box covers: with one, neither is kept.
  const covered = plan.some((step) => step.marks?.some((mark) => mark.type === 'redact'));
  carryOver(output, parts, { files: !options.clean && !covered, words: !covered });
  if (covered) options.onLeftBehind?.(leftBehind(parts));
  carryLabels(output, parts, plan);
  listLayers(output);
  for (const page of copiedByPosition) {
    // Pages may share one list of content or of notes: each gets its own, so what is added to one is not on the other.
    for (const key of ['Contents', 'Annots']) {
      const list = output.context.lookup(page.node.get(PDFName.of(key)));
      if (list instanceof PDFArray) page.node.set(PDFName.of(key), output.context.obj(list.asArray()));
    }
  }

  // Redaction rewrites content streams, so it runs before anything is drawn
  // on top and before the crop box narrows what is visible.
  const marks = applyMarks(output, copiedByPosition, plan);
  if (marks.leaked.length > 0) {
    // Refusing to produce the file is the only safe outcome.
    throw new Error(
      `Redaction incomplete: ${marks.leaked.length} passage(s) survived the `
      + 'rewrite, so the file was not written. Please report the document.',
    );
  }

  if (marks.pictures.length) options.onPictures?.(marks.pictures);

  const additions = await applyAdditions(output, copiedByPosition, plan);
  let { dropped } = additions;

  applyCrops(copiedByPosition, plan);

  // Decorations are drawn onto the pages already in the output document, so
  // they go through exactly the same serialisation as everything else.
  if (watermark?.text) dropped += await applyWatermark(output, copiedByPosition, watermark);
  if (pageNumbers) dropped += await applyPageNumbers(output, copiedByPosition, pageNumbers);
  if (dropped) options.onDropped?.(dropped);
  if (compress) await recompressImages(output, compress, encode);

  carryForm(output, parts);

  // Scripts and programs to start never leave GRT; a clean copy also drops attached files and links outside.
  const removed = removeActiveContent(output, { clean: Boolean(options.clean) });
  options.onRemoved?.(removed);

  // Metadata stripping AFTER construction.
  stripMetadata(output);
  stripPartMetadata(output);
  applyMetadata(output, metadata);
  // Whatever was taken out above, and any object left behind by a rewrite, is not written.
  cutLooseEnds(output);
  dropUnreachable(output);

  const bytes = await output.save({
    useObjectStreams: true,   // reduces file size.
    addDefaultPage: false,
  });

  if (audit) {
    const found = auditBytes(bytes);
    if (found.length > 0) {
      // Not fatal: the fingerprint panel is what shows this to the user
      // before saving.
      console.warn('[GRT] Residual fingerprints in the saved file:', found);
    }
  }

  return bytes;
}

/**
 * Builds the final PDF bytes for the whole document.
 * @param {DocumentModel} model
 * @param {Object} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function buildOutputBytes(model, options = {}) {
  return buildBytesFromPlan(model, model.buildPlan(), options);
}

/**
 * Writes bytes to disk through the Rust backend.
 * @param {Uint8Array} bytes
 * @param {string} path
 */
export async function writeBytes(bytes, path) {
  const { invoke } = window.__TAURI__.core;

  await writeOver(path, (overwrite) => invoke('write_file_atomic', bytes, {
    headers: { 'x-grt-path': encodeURIComponent(path), ...overwriteHeader(overwrite) },
  }));
}

/**
 * Saves the document to disk.
 * @param {DocumentModel} model
 * @param {string} path
 */
export async function saveToFile(model, path) {
  const bytes = await buildOutputBytes(model);
  await writeBytes(bytes, path);
  model.path = path;
  model.dirty = false;
}
