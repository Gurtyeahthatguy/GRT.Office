/** Insert › Media › Audio or Video: a sound or a film kept in the document as LibreOffice keeps it, shown by its name and never played by GRT. */

export const MEDIA_TYPES = {
  mp3: 'audio/mpeg', wav: 'audio/x-wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mkv: 'video/x-matroska', mov: 'video/quicktime', avi: 'video/x-msvideo', mpg: 'video/mpeg', mpeg: 'video/mpeg', wmv: 'video/x-ms-wmv',
};
export const MEDIA_LIMIT = 50 * 1024 * 1024;
const MEDIA_URL = /^data:(audio|video)\/[\w.+-]+;base64,[A-Za-z0-9+/]*={0,2}$/;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The type a media file's name says, or null when it is no sound or film GRT knows. */
export const mediaType = (name) => MEDIA_TYPES[(/\.([a-z0-9]+)$/i.exec(String(name ?? ''))?.[1] ?? '').toLowerCase()] ?? null;

/** A media object's fields as GRT keeps them: the file inside the document, or a link GRT never follows, and how it plays. */
export function cleanMedia(m) {
  const out = {};
  if (typeof m?.resource === 'string' && m.resource.length <= MEDIA_LIMIT * 1.4 && MEDIA_URL.test(m.resource)) out.resource = m.resource;
  else if (typeof m?.link === 'string' && m.link.trim()) out.link = m.link.trim().slice(0, 2000);
  const type = /^(audio|video)\/[\w.+-]{1,60}$/.test(m?.mime ?? '') ? m.mime : out.resource ? /^data:([^;]+);/.exec(out.resource)[1] : mediaType(m?.name ?? out.link) ?? 'video/mp4';
  out.mime = type;
  out.name = String(m?.name ?? (out.link ? out.link.split(/[\\/]/).pop() : '') ?? '').slice(0, 200) || (type.startsWith('audio') ? 'Sound' : 'Video');
  out.loop = m?.loop === true;
  out.mute = m?.mute === true;
  out.volume = Number.isFinite(Number(m?.volume)) ? Math.max(-100, Math.min(20, Math.round(Number(m.volume)))) : 0;
  return out;
}

const kind = (m) => (m.mime.startsWith('audio') ? 'Audio' : 'Video');

/** What the sheet shows in a media object's place: its kind and its name. */
export function mediaHtml(o) {
  const m = cleanMedia(o.media);
  return `<div class="media-object" title="${esc(`${kind(m)}: ${m.name}${m.link ? ` (linked, ${m.link})` : ''}`)}"><span class="media-mark" aria-hidden="true">${m.mime.startsWith('audio') ? '♪' : '▶'}</span><span class="media-name">${esc(m.name)}</span></div>`;
}

/** The same for printing and the PDF: a frame, a mark and the name, drawn. */
export function mediaSvg(o) {
  const m = cleanMedia(o.media);
  const w = Math.max(1, o.w); const h = Math.max(1, o.h);
  const mid = h / 2;
  const mark = m.mime.startsWith('audio')
    ? `<circle cx="14" cy="${mid + 3}" r="4" fill="#555555"/><line x1="18" y1="${mid + 3}" x2="18" y2="${mid - 9}" stroke="#555555"/>`
    : `<polygon points="9,${mid - 7} 21,${mid} 9,${mid + 7}" fill="#555555"/>`;
  return `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" fill="#f4f4f4" stroke="#999999"/>${mark}<text x="28" y="${mid + 4}" font-size="12" font-family="sans-serif" fill="#000000">${esc(m.name)}</text>`;
}
