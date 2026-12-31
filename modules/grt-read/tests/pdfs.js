/** PDF files written by hand, with whatever the library would never write. */

export function pdf(objs, { trailer = '', root = 1 } = {}) {
  let out = '%PDF-1.7\n'; const at = [];
  for (const [n, body] of objs) { at[n] = out.length; out += `${n} 0 obj\n${body}\nendobj\n`; }
  const size = Math.max(...objs.map(([n]) => n)) + 1; const x = out.length;
  out += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i += 1) out += at[i] === undefined ? '0000000000 00000 f \n' : `${String(at[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${size} /Root ${root} 0 R ${trailer} >>\nstartxref\n${x}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 255);
}
export const stream = (s, d = '') => `<< /Length ${s.length} ${d} >>\nstream\n${s}\nendstream`;
export const FONT = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
/** pages: list of {text|content, box, extra, type} */
export function doc(pages, { kids, count } = {}) {
  const objs = [[1, '<< /Type /Catalog /Pages 2 0 R >>'], [3, FONT]];
  const refs = [];
  pages.forEach((p, i) => {
    const n = 10 + i * 2; refs.push(`${n} 0 R`);
    const c = p.content ?? `BT /F1 18 Tf 60 ${p.y ?? 700} Td (${p.text}) Tj ET`;
    objs.push([n, `<< ${p.type ?? '/Type /Page'} /Parent 2 0 R /MediaBox [${p.box ?? '0 0 595 842'}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${n + 1} 0 R ${p.extra ?? ''} >>`]);
    objs.push([n + 1, stream(c)]);
  });
  objs.push([2, `<< /Type /Pages /Kids [${kids ?? refs.join(' ')}] /Count ${count ?? pages.length} >>`]);
  return pdf(objs.sort((a, b) => a[0] - b[0]));
}
