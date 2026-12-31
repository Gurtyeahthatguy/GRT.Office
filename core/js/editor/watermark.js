/** Format › Watermark: words across every page, behind the text, turned and pale, as Writer puts them. */

const HEX = /^#[0-9a-f]{6}$/i;

/** A watermark as stored, or null when it says nothing. */
export function cleanWatermark(w) {
  if (!w || typeof w.text !== 'string' || !w.text.trim()) return null;
  const whole = (value, low, high, fallback) => (Number.isFinite(Number(value)) ? Math.max(low, Math.min(high, Math.round(Number(value)))) : fallback);
  const font = typeof w.font === 'string' && w.font.trim() && !/[<>{};"]/.test(w.font) ? w.font.trim().slice(0, 100) : null;
  return {
    text: w.text.replace(/[\n\r\t]+/g, ' ').trim().slice(0, 200),
    ...(font ? { font } : {}),
    angle: ((whole(w.angle, -360, 360, 45) % 360) + 360) % 360,
    transparency: whole(w.transparency, 0, 100, 50),
    color: HEX.test(w.color ?? '') ? w.color.toLowerCase() : '#c0c0c0',
  };
}

/** The size of the words, in millimetres, so that they run across most of a page of that size at their angle. */
export function watermarkSize(w, width, height) {
  const turn = (w.angle * Math.PI) / 180;
  const across = 0.8 * (Math.abs(Math.cos(turn)) * width + Math.abs(Math.sin(turn)) * height);
  return Math.max(4, Math.min(height / 4, across / (0.55 * Math.max(1, [...w.text].length))));
}

/**
 * The watermark drawn on one page, its middle at the point given.
 * @param {Object} w
 * @param {{left: string, top: string, width: number, height: number}} at the middle as CSS lengths, and the page's size in millimetres
 */
export function watermarkElement(w, at, doc = document) {
  const mark = doc.createElement('div');
  mark.className = 'watermark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = w.text;
  Object.assign(mark.style, {
    position: 'absolute', left: at.left, top: at.top, transform: `translate(-50%, -50%) rotate(${-w.angle}deg)`,
    fontSize: `${watermarkSize(w, at.width, at.height).toFixed(2)}mm`, lineHeight: '1', whiteSpace: 'pre',
    fontFamily: w.font ? `"${w.font}", sans-serif` : 'sans-serif', color: w.color, opacity: String(1 - w.transparency / 100),
    pointerEvents: 'none', userSelect: 'none', zIndex: '-1',
  });
  return mark;
}
