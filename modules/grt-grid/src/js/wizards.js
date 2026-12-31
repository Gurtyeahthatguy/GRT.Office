/** File › Wizards: the Euro Converter and the Document Converter, as Calc has them. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';

/** The rates fixed when each currency joined the euro: so many of it to one euro. */
export const EURO_RATES = [
  { code: 'ATS', name: 'Austrian schilling', rate: 13.7603, symbol: 'öS', decimals: 2 },
  { code: 'BEF', name: 'Belgian franc', rate: 40.3399, symbol: 'BEF', decimals: 0 },
  { code: 'BGN', name: 'Bulgarian lev', rate: 1.95583, symbol: 'лв.', decimals: 2 },
  { code: 'HRK', name: 'Croatian kuna', rate: 7.5345, symbol: 'kn', decimals: 2 },
  { code: 'CYP', name: 'Cypriot pound', rate: 0.585274, symbol: '£', decimals: 2 },
  { code: 'NLG', name: 'Dutch guilder', rate: 2.20371, symbol: 'f', decimals: 2 },
  { code: 'EEK', name: 'Estonian kroon', rate: 15.6466, symbol: 'kr', decimals: 2 },
  { code: 'FIM', name: 'Finnish markka', rate: 5.94573, symbol: 'mk', decimals: 2 },
  { code: 'FRF', name: 'French franc', rate: 6.55957, symbol: 'F', decimals: 2 },
  { code: 'DEM', name: 'German mark', rate: 1.95583, symbol: 'DM', decimals: 2 },
  { code: 'GRD', name: 'Greek drachma', rate: 340.75, symbol: 'Δρχ.', decimals: 0 },
  { code: 'IEP', name: 'Irish pound', rate: 0.787564, symbol: 'IR£', decimals: 2 },
  { code: 'ITL', name: 'Italian lira', rate: 1936.27, symbol: 'L.', decimals: 0 },
  { code: 'LVL', name: 'Latvian lats', rate: 0.702804, symbol: 'Ls', decimals: 2 },
  { code: 'LTL', name: 'Lithuanian litas', rate: 3.4528, symbol: 'Lt', decimals: 2 },
  { code: 'LUF', name: 'Luxembourg franc', rate: 40.3399, symbol: 'LUF', decimals: 0 },
  { code: 'MTL', name: 'Maltese lira', rate: 0.4293, symbol: 'Lm', decimals: 2 },
  { code: 'PTE', name: 'Portuguese escudo', rate: 200.482, symbol: 'Esc.', decimals: 0 },
  { code: 'SKK', name: 'Slovak koruna', rate: 30.126, symbol: 'Sk', decimals: 2 },
  { code: 'SIT', name: 'Slovenian tolar', rate: 239.64, symbol: 'SIT', decimals: 2 },
  { code: 'ESP', name: 'Spanish peseta', rate: 166.386, symbol: 'Pts', decimals: 0 },
];

const quoted = (text) => `"${text.replace(/"/g, '')}"`;
const digits = (n) => (n > 0 ? `.${'0'.repeat(n)}` : '');

/** The number format a converted amount is given: euros with cents, or the old currency with its own decimals. */
export function currencyFormat(currency, toEuro) {
  return toEuro ? '#,##0.00 [$€-x-euro]' : `#,##0${digits(currency.decimals)} ${quoted(currency.symbol)}`;
}

/** Whether a cell's format shows the given currency, so the sheet and document scopes change only those amounts. */
export function showsCurrency(format, currency, toEuro) {
  const text = String(format ?? '');
  if (toEuro) return text.includes(currency.symbol) || text.includes(`[$${currency.code}`);
  return text.includes('€') || /\[\$EUR/i.test(text);
}

/** Euro Converter: which currency, which way, and over which cells; then the amounts change and say how many. */
export async function euroConverterDialog(sheet, toast) {
  const options = EURO_RATES.map((c) => `<option value="${c.code}"${c.code === 'ITL' ? ' selected' : ''}>${escapeHtml(c.name)} (${c.rate} to 1 €)</option>`).join('');
  const html = `<div class="panel-form">
    <label>Currency <select data-field="currency">${options}</select></label>
    <fieldset><legend>Direction</legend>
      <label><input type="radio" name="euro-way" data-field="way" value="to" checked> To euros</label>
      <label><input type="radio" name="euro-way" data-field="way" value="from"> From euros back to the currency</label>
    </fieldset>
    <fieldset><legend>Convert</legend>
      <label><input type="radio" name="euro-scope" data-field="scope" value="selection" checked> Every amount in the selected range</label>
      <label><input type="radio" name="euro-scope" data-field="scope" value="sheet"> Currency cells in the current sheet</label>
      <label><input type="radio" name="euro-scope" data-field="scope" value="document"> Currency cells in the entire document</label>
    </fieldset>
    <p class="hint">Amounts are rounded to the cent, as the rules for the euro say; formulas keep reading them and are not changed.</p>
  </div>`;
  if (!(await showPanel('Euro Converter', html, 'Convert'))) return 0;
  const fields = readFields();
  const currency = EURO_RATES.find((c) => c.code === fields.currency) ?? EURO_RATES[0];
  const toEuro = fields.way !== 'from';
  const scope = ['sheet', 'document'].includes(fields.scope) ? fields.scope : 'selection';
  const count = sheet.convertCurrency({
    rate: currency.rate,
    toEuro,
    format: currencyFormat(currency, toEuro),
    scope,
    only: scope === 'selection' ? null : (format) => showsCurrency(format, currency, toEuro),
  });
  toast(count ? `${count} amount${count === 1 ? '' : 's'} converted ${toEuro ? `from ${currency.name} to euros` : `to ${currency.name}`}` : 'No amount to convert there');
  return count;
}

export { documentConverterDialog } from './core/converter-dialog.js';
