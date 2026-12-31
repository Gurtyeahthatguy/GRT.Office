/** Grid's menus; each item names what LibreOffice and Excel call it, so the palette finds it by those names. */

import * as formDialogs from './form-dialogs.js';
import { autoFormatDialog } from './autoformat-dialog.js';
import * as themeDialogs from './theme-dialogs.js';
import * as changes from './change-dialogs.js';
import { scenarioDialog } from './scenario-dialog.js';
import { sparklineDialog, editSparklineDialog } from './sparkline-dialog.js';
import { clipboardItems } from './core/clipboard.js';
import * as dialogs from './dialogs.js';
import * as cleaning from './cleaning-dialogs.js';
import { sheetViewsDialog } from './sheet-view-dialog.js';
import * as sheets from './sheets.js';
import { protectSheetDialog, protectStructureDialog } from './protect-dialogs.js';
import { whatsThis } from './core/whats-this.js';
import { TOOLS } from './analysis.js';
import { statisticsDialog } from './analysis-dialog.js';
import { defineRangeDialog, selectRangeDialog, advancedFilterDialog, consolidateDialog, multipleOperationsDialog, formDialog } from './database-dialogs.js';

const STATISTICS_ALIASES = {
  descriptive: ['Summary statistics', 'Descriptive statistics'], anova: ['ANOVA', 'Analysis of variance'], regression: ['Linear regression', 'Trend line fit'],
  ttest: ['t-test', 'Student test'], chisquare: ['Chi-squared', 'Test of independence'], fourier: ['FFT', 'Fourier transform'], sampling: ['Random sample'],
};
import { showTip } from './core/tips.js';

const GRID_TIPS = [
  'Shift+F9 draws arrows to the cells a formula reads; Shift+F5 to the cells that read it.',
  'F12 groups the chosen rows or columns; the + and − beside the headers hide and show them.',
  'Ctrl+click on sheet tabs selects several sheets, and what you type then goes into all of them.',
  'View › Page Break shows where each printed page begins and ends.',
  'Tools › Protect Sheet keeps formulas safe while the unlocked cells stay open for input.',
];

/**
 * @param {{sheet: () => import('./controller.js').SheetController, actions: Object, toast: Function}} app
 */
export function gridMenus({ sheet, actions, toast }) {
  const s = () => sheet();
  const d = actions.drawing;
  const dc = d.commands;
  // The look of the cell the cursor is on, which the buttons and ticks show, as in Calc.
  const here = () => s().styleAt(s().active.row, s().active.col);
  const many = () => !s().selectionIsSingle;
  // Insert › Form Control: a control at the cursor's cell, its properties asked at once when the wizards are on.
  const formItem = (type, label) => ({ label, run: () => {
    d.forms.insert(type);
    if (d.forms.wizards() && ['list', 'combo', 'table', 'checkbox', 'radio', 'spin', 'scroll', 'text'].includes(type)) formDialogs.controlPropertiesDialog(d.forms, toast, s());
  }, aliases: [`Insert ${label}`, `${label} control`, `Form ${label}`] });
  const filtered = () => Boolean(s().sheet.filter);
  const frozen = () => Boolean(s().sheet.frozen?.rows || s().sheet.frozen?.cols);
  const rows = () => s().selection.bottom - s().selection.top + 1;
  const cols = () => s().selection.right - s().selection.left + 1;
  const styleItems = new Map();
  const styleTools = [
    { label: 'Update Selected Style', run: () => s().updateStyle(s().activeStyle), aliases: ['Update style to this cell'] },
    { label: 'New Style from Selection…', run: () => dialogs.newStyleDialog(s()), aliases: ['New style', 'Style from selection'] },
    'separator',
    { label: 'Manage Styles', shortcut: 'F11', run: () => dialogs.stylesDialog(s()), aliases: ['Styles…', 'Cell Styles'] },
  ];

  const t = actions.text;
  // Marks go into a cell being typed, as in Calc: otherwise Ctrl+- is Delete Cells.
  const marks = t.marks.map((m) => ({ label: m.label.replace(/^\w/, (c) => c.toUpperCase()), shortcut: m.shortcut, run: () => t.insertChars(m.char), enabled: () => s().editing !== null }));

  return [
    {
      label: 'File',
      items: [
        { label: 'New', shortcut: 'Ctrl+N', run: actions.newFile, aliases: ['New spreadsheet'] },
        { label: 'Start Center…', run: actions.startCenter, aliases: ['Start Center', 'Start screen', 'Home'] },
        { label: 'Open…', shortcut: 'Ctrl+O', run: actions.open },
        { label: 'Import CSV…', run: actions.importCsv, aliases: ['Text CSV', 'Open CSV'] },
        { label: 'Wizards', items: [
          { label: 'Document Converter…', run: actions.documentConverter, aliases: ['Convert documents', 'Batch convert', 'Convert to ODS', 'Convert to XLSX'] },
          { label: 'Euro Converter…', run: actions.euroConverter, aliases: ['Euro', 'Convert currency', 'Lira to euro'] },
        ] },
        { label: 'Templates', items: [
          { label: 'Manage Templates…', shortcut: 'Ctrl+Shift+N', run: actions.templates, aliases: ['Templates…', 'Templates', 'New from template'] },
          { label: 'Save as Template…', run: actions.saveTemplate, aliases: ['Save as template…', 'Edit Template'] },
        ] },
        { label: 'Reload', run: actions.reload, aliases: ['Revert'] },
        { label: 'Versions…', run: actions.versions, aliases: ['Versions', 'Save new version', 'Version history', 'Restore version'] },
        'separator',
        { label: 'Save', shortcut: 'Ctrl+S', run: actions.save },
        { label: 'Save As…', shortcut: 'Ctrl+Shift+S', run: actions.saveAs, aliases: ['Save as…'] },
        { label: 'Save a Copy…', run: actions.saveCopy, aliases: ['Save a copy…'] },
        'separator',
        { label: 'Export as', items: [
          { label: 'Export as PDF…', run: actions.exportPdf, aliases: ['Export PDF…', 'Export directly as PDF'] },
          { label: 'Export as CSV…', run: actions.exportCsv, aliases: ['Export CSV…'] },
          { label: 'Export as Image…', run: actions.exportImage, aliases: ['Export as PNG', 'Export as JPEG', 'Export as WebP', 'Export as SVG', 'Export picture'] },
          { label: 'Redacted Export…', run: actions.redactedExport, aliases: ['Redacted Export (Black)', 'Export redacted', 'Share a redacted copy'] },
        ] },
        'separator',
        { label: 'Print…', shortcut: 'Ctrl+P', run: actions.print, aliases: ['Print preview'] },
        'separator',
        { label: 'Properties…', run: actions.properties, aliases: ['Document properties', 'Statistics'] },
        { label: 'Inspect Document…', run: actions.inspect, aliases: ['Document inspector', 'Remove personal information', 'Clean copy', 'Prepare for sharing'] },
        { label: 'Digital Signatures', items: [
          { label: 'Digital Signatures…', run: actions.signatures, aliases: ['Digital signatures', 'Signatures', 'Verify signature', 'Signed document'] },
          { label: 'Sign Existing PDF…', run: actions.signPdf, aliases: ['Sign PDF', 'Sign a PDF', 'Sign with certificate', 'Sign with .p12', 'PAdES signature'] },
        ] },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', run: () => s().step(-1), enabled: () => s().undo.canUndo },
        { label: 'Redo', shortcut: 'Ctrl+Y', run: () => s().step(1), enabled: () => s().undo.canRedo },
        { label: 'Repeat', shortcut: 'Ctrl+Shift+Y', run: () => s().repeat(), enabled: () => Boolean(s().lastAction), aliases: ['Repeat last action', 'Repeat last command'] },
        'separator',
        ...clipboardItems(),
        'separator',
        dc.menus.selectFirst(),
        'separator',
        { label: 'Paste Special', items: [
          { label: 'Paste Unformatted Text', shortcut: 'Ctrl+Alt+Shift+V', run: actions.pasteUnformatted, aliases: ['Paste unformatted text', 'Paste as plain text'] },
          { label: 'Paste Only Text', run: () => actions.pasteSome({ numbers: false, formulas: false, formats: false }), aliases: ['Paste only text'] },
          { label: 'Paste Only Numbers', run: () => actions.pasteSome({ text: false, formulas: false, formats: false }), aliases: ['Paste only numbers'] },
          { label: 'Paste Only Formula', run: () => actions.pasteSome({ text: false, numbers: false, formats: false }), aliases: ['Paste only formulas'] },
          { label: 'Paste Transposed', run: () => actions.pasteSome({ transpose: true }), aliases: ['Paste transposed', 'Transpose'] },
          'separator',
          { label: 'Paste Special…', shortcut: 'Ctrl+Shift+V', run: actions.pasteSpecial, aliases: ['Paste special…'] },
        ] },
        { label: 'Select', items: [
          { label: 'Select Row', run: () => s().selectWhole('row'), aliases: ['Select row'] },
          { label: 'Select Column', run: () => s().selectWhole('col'), aliases: ['Select column'] },
          { label: 'Select Data Area', shortcut: 'Ctrl+*', run: () => s().selectDataArea(), aliases: ['Select data area', 'Current region'] },
          'separator',
          { label: 'Select Unprotected Cells', run: () => s().narrowSelection('unprotected'), enabled: () => Boolean(s().sheet.protection), aliases: ['Unprotected cells', 'Unlocked cells'] },
          { label: 'Select Visible Rows Only', run: () => s().narrowSelection('rows'), checked: () => s().only === 'rows', aliases: ['Visible cells only', 'Visible rows'] },
          { label: 'Select Visible Columns Only', run: () => s().narrowSelection('cols'), checked: () => s().only === 'cols', aliases: ['Visible columns'] },
          'separator',
          { label: 'Select All Sheets', run: () => s().selectSheets(s().model.sheets.map((x) => x.id)), aliases: ['Select all sheets', 'Group sheets'] },
          { label: 'Select Sheets…', run: () => sheets.selectSheetsDialog(s()), aliases: ['Select sheets…', 'Group sheets…'] },
          { label: 'Select to Next Sheet', shortcut: 'Ctrl+Shift+PageDown', run: () => s().selectToSheet(1), aliases: ['Add next sheet to selection'] },
          { label: 'Select to Previous Sheet', shortcut: 'Ctrl+Shift+PageUp', run: () => s().selectToSheet(-1), aliases: ['Add previous sheet to selection'] },
        ] },
        'separator',
        { label: 'Search Everywhere…', run: actions.everywhere, aliases: ['Search everywhere', 'Search in files', 'Find in folder', 'Search all documents'] },
        { label: 'Toggle Point Edit Mode', shortcut: 'F8', run: dc.act.pointEdit, checked: () => dc.layerMode() === 'points', aliases: ['Points', 'Edit Points'] },
        { label: 'Find and Replace…', shortcut: 'Ctrl+H', run: () => dialogs.findReplaceDialog(s(), toast), aliases: ['Find and replace…', 'Find & Replace', 'Search', 'Replace', 'Find Toolbar', 'vnd.sun.star.findbar:FocusToFindbar'] },
        'separator',
        { label: 'Track Changes', items: [
          { label: 'Record', shortcut: 'Ctrl+Shift+C', run: () => { if (s().setRecording(!s().model.changes.record) === false) toast('The changes are protected: take the protection off first', true); }, checked: () => s().model.changes.record, aliases: ['Record changes', 'Track changes'] },
          { label: 'Show', run: () => s().setShowChanges(!s().model.changes.show), checked: () => s().model.changes.show, aliases: ['Show changes', 'Show track changes'] },
          'separator',
          { label: 'Manage…', run: () => changes.manageChangesDialog(s(), toast), aliases: ['Manage changes', 'Accept or reject changes', 'Accept changes', 'Reject changes'] },
          { label: 'Comment…', run: () => changes.commentChangeDialog(s(), toast), aliases: ['Comment on change'] },
          { label: 'Protect…', run: () => changes.protectChangesDialog(s(), toast), checked: () => Boolean(s().model.changes.lock), aliases: ['Protect changes', 'Protect records'] },
          'separator',
          { label: 'Compare Document…', run: actions.compareDocument, aliases: ['Compare document', 'Compare with'] },
          { label: 'Merge Document…', run: actions.mergeDocument, aliases: ['Merge document', 'Merge changes'] },
        ] },
        { label: 'Cell Protection', run: () => s().formatCells({ unlocked: !here().unlocked }), checked: () => !here().unlocked, enabled: () => !s().sheet.protection, aliases: ['Protect cell', 'Lock cell', 'Unlock cell', 'Locked'] },
        { label: 'Edit Mode', shortcut: 'Ctrl+Shift+M', run: () => s().setReadOnly(!s().readOnly), checked: () => !s().readOnly, aliases: ['Read-only', 'Read only', 'Toggle edit mode'] },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Value Highlighting', shortcut: 'Ctrl+F8', run: () => s().toggleView('values'), checked: () => s().view.values, aliases: ['Value highlighting'] },
        { label: 'Show Formula', shortcut: 'Ctrl+`', run: () => s().toggleView('formulas'), checked: () => s().view.formulas, aliases: ['Show formulas', 'Show Formulas'] },
        { label: 'View Grid Lines', run: () => s().toggleView('gridlines'), checked: () => s().view.gridlines, aliases: ['Grid lines', 'Gridlines'] },
        { label: 'Comments', run: () => s().toggleView('comments'), checked: () => s().view.comments, aliases: ['Show all comments', 'View Comments'] },
        { label: 'Page Break', run: () => s().toggleView('pageBreaks'), checked: () => Boolean(s().view.pageBreaks), aliases: ['Page Break Preview', 'Page break view', 'Print pages'] },
        { label: 'Hidden Row/Column Indicator', run: () => s().toggleView('hiddenMarks'), checked: () => Boolean(s().view.hiddenMarks), aliases: ['Show hidden rows marker', 'Hidden lines indicator'] },
        { label: 'Column/Row Highlighting', run: () => s().toggleView('crosshair'), checked: () => s().view.crosshair, aliases: ['Highlight row and column', 'Crosshair'] },
        { label: 'Grid and Helplines', items: [
          { label: 'Display Grid', run: () => actions.drawGrid('show'), checked: () => actions.drawGridOn('show'), aliases: ['Drawing grid', 'Show grid'] },
          { label: 'Snap to Grid', run: () => actions.drawGrid('snap'), checked: () => actions.drawGridOn('snap') },
          { label: 'Helplines While Moving', run: () => actions.drawGrid('helplines'), checked: () => actions.drawGridOn('helplines'), aliases: ['Guides while moving'] },
        ] },
        'separator',
        { label: 'Sidebar', run: actions.toggleSidebar, aliases: ['Properties sidebar', 'Properties', 'Styles'] },
        { label: 'Function List', run: actions.functionList, aliases: ['Function list', 'Functions'] },
        { label: 'Navigator', shortcut: 'F5', run: () => actions.deck('navigator'), checked: () => actions.deckOn('navigator'), aliases: ['Navigator', 'Go to sheet', 'Sheets and names'] },
        { label: 'Gallery', run: () => actions.deck('gallery'), checked: () => actions.deckOn('gallery'), aliases: ['Gallery', 'Clip art', 'Shapes gallery'] },
        'separator',
        { label: 'Sheet Views…', run: () => sheetViewsDialog(s(), toast), aliases: ['Sheet view', 'Named views', 'My view', 'Saved filters', 'Personal view'] },
        { label: 'Split Window', run: actions.splitWindow, checked: () => Boolean(s().sheet.split), aliases: ['Split window', 'Split panes', 'Split'] },
        { label: 'Freeze Cells', items: [
          { label: 'Freeze Rows and Columns', run: () => s().freeze(), checked: frozen, aliases: ['Freeze rows and columns', 'Freeze Panes'] },
          { label: 'Freeze First Row', run: () => s().freeze(1, 0), aliases: ['Freeze first row'] },
          { label: 'Freeze First Column', run: () => s().freeze(0, 1), aliases: ['Freeze first column'] },
          { label: 'Unfreeze', run: () => s().freeze(0, 0), enabled: frozen, aliases: ['Unfreeze Panes'] },
        ] },
        { label: 'Zoom', items: [
          { label: 'Entire Page', run: t.entirePage, aliases: ['Whole sheet', 'Fit all'] },
          { label: 'Page Width', run: t.pageWidth, aliases: ['Fit width'] },
          { label: 'Optimal View', run: t.zoomToSelection, aliases: ['Zoom to Selection', 'Fit selection'] },
          'separator',
          { label: 'Zoom In', run: () => t.setZoom(t.zoom() * 1.25), aliases: ['Larger'] },
          { label: 'Zoom Out', run: () => t.setZoom(t.zoom() / 1.25), aliases: ['Smaller'] },
          'separator',
          ...[50, 75, 100, 150, 200].map((n) => ({ label: `${n}%`, run: () => t.setZoom(n / 100), aliases: [`Zoom ${n}%`] })),
          'separator',
          { label: 'Zoom…', run: t.zoomDialog, aliases: ['Zoom and View Layout'] },
        ] },
        { label: 'Full Screen', shortcut: 'Ctrl+Shift+J', run: actions.fullScreen, checked: actions.fullScreenOn, aliases: ['Full screen', 'Fullscreen', 'Hide everything but the sheet'] },
      ],
    },
    {
      label: 'Insert',
      items: [
        { label: 'Chart…', run: () => dialogs.chartDialog(s()), aliases: ['Insert Chart', 'Chart', 'Graph', 'Pie chart', 'Bar chart', 'Line chart'] },
        { label: 'Export Chart as Image…', run: actions.exportChart, enabled: () => Boolean(s().chosenChart), aliases: ['Export chart as image…', 'Export as Image', 'Save chart as picture'] },
        { label: 'Pivot Table…', run: () => editPivot(s(), toast), aliases: ['Pivot table…', 'DataPilot', 'Insert Pivot Table', 'Crosstab'] },
        { label: 'Slicer…', run: () => actions.insertSlicer('slicer'), aliases: ['Insert Slicer', 'Slicer', 'Filter buttons'] },
        { label: 'Timeline…', run: () => actions.insertSlicer('timeline'), aliases: ['Insert Timeline', 'Timeline', 'Date filter'] },
        'separator',
        { label: 'Image…', run: d.insert.image, aliases: ['Insert Image', 'Picture', 'Insert Picture'] },
        { label: 'Media', items: [
          { label: 'Gallery', run: () => actions.deck('gallery'), checked: () => actions.deckOn('gallery'), aliases: ['Insert from gallery', 'Media gallery'] },
          { label: 'Audio or Video…', run: d.insert.media, aliases: ['Insert audio', 'Insert video', 'Sound', 'Movie', 'Media file'] },
          { label: 'Save Audio or Video…', run: d.insert.saveMedia, aliases: ['Export media', 'Save sound', 'Save video'] },
          { label: 'Scanned Image…', run: d.insert.image, aliases: ['Scan', 'Scanner', 'Insert scanned image'] },
        ] },
        { label: 'Headers and Footers…', run: actions.headersFooters, aliases: ['Header', 'Footer', 'Headers and footers'] },
        { label: 'Text Box', run: d.insert.textBox, aliases: ['Insert Text Box', 'Draw text box'] },
        dc.menus.shape(),
        { label: 'Form Control', items: [
          ...[['label', 'Label'], ['text', 'Text Box'], ['checkbox', 'Check Box'], ['radio', 'Option Button'], ['list', 'List Box'], ['combo', 'Combo Box']]
            .map(([type, label]) => formItem(type, label)),
          'separator',
          ...[['formatted', 'Formatted Field'], ['date', 'Date Field'], ['time', 'Time Field'], ['number', 'Numerical Field'], ['currency', 'Currency Field'], ['pattern', 'Pattern Field']]
            .map(([type, label]) => formItem(type, label)),
          'separator',
          ...[['group', 'Group Box'], ['image', 'Image Control'], ['file', 'File Selection'], ['table', 'Table Control'], ['navigation', 'Navigation Bar'], ['spin', 'Spin Button'], ['scroll', 'Scrollbar']]
            .map(([type, label]) => formItem(type, label)),
        ] },
        { label: 'OLE Object', items: [
          { label: 'Chart…', run: () => dialogs.chartDialog(s()), aliases: ['Chart Object', 'Object chart'] },
          { label: 'QR and Barcode…', run: d.insert.barcode, aliases: ['QR Code', 'Barcode', 'Insert QR code', 'Code 128'] },
        ] },
        { label: 'Sparkline…', run: () => sparklineDialog(s(), toast), aliases: ['Sparkline', 'Insert sparkline', 'Mini chart', 'Chart in a cell'] },
        { label: 'Fontwork…', run: d.insert.fontwork, aliases: ['Fontwork', 'WordArt', 'Text along curve', 'Insert Fontwork'] },
        { label: 'Signature Line…', run: d.insert.signatureLine, aliases: ['Insert signature line'] },
        'separator',
        { label: 'Function…', shortcut: 'Ctrl+F2', run: actions.functionList, aliases: ['Function', 'Function Wizard', 'Insert Function'] },
        { label: 'Named Range or Expression…', run: () => dialogs.namesDialog(s()), aliases: ['Named range…', 'Define Name', 'Define'] },
        'separator',
        { label: 'Hyperlink…', run: () => dialogs.hyperlinkDialog(s()), aliases: ['Insert Hyperlink', 'Link', 'URL'] },
        { label: 'Comment', shortcut: 'Ctrl+Alt+C', run: () => dialogs.commentDialog(s()), aliases: ['Insert Comment', 'Note', 'Annotation'] },
        'separator',
        { label: 'Special Character…', run: t.special, aliases: ['Symbol', 'Insert Special Character', 'Character map'] },
        { label: 'Formatting Mark', items: marks },
        'separator',
        { label: 'Field', items: [
          { label: 'Date', run: () => actions.insertField('date'), aliases: ['Date field', 'Insert date field'] },
          { label: 'Sheet Name', run: () => actions.insertField('sheet'), aliases: ['Sheet name field', 'Tab name'] },
          { label: 'Document Title', run: () => actions.insertField('title'), aliases: ['Title field', 'File name field'] },
        ] },
        { label: 'Date', run: actions.insertDate, shortcut: 'Ctrl+;', aliases: ['Insert Current Date', 'Today'] },
        { label: 'Time', run: actions.insertTime, shortcut: 'Ctrl+Shift+;', aliases: ['Insert Current Time', 'Now'] },
      ],
    },
    {
      label: 'Format',
      items: [
        { label: 'Text', items: [
          { label: 'Bold', shortcut: 'Ctrl+B', run: () => s().toggleLook('bold'), checked: () => Boolean(here().bold) },
          { label: 'Italic', shortcut: 'Ctrl+I', run: () => s().toggleLook('italic'), checked: () => Boolean(here().italic) },
          { label: 'Single Underline', shortcut: 'Ctrl+U', run: () => s().toggleLook('underline'), checked: () => Boolean(here().underline), aliases: ['Underline'] },
          { label: 'Double Underline', run: () => s().toggleLook('double'), checked: () => Boolean(here().double) },
          { label: 'Strikethrough', run: () => s().toggleLook('strike'), checked: () => Boolean(here().strike) },
          { label: 'Overline', run: () => s().toggleLook('overline'), checked: () => Boolean(here().overline) },
          'separator',
          { label: 'Shadow', run: () => s().toggleLook('shadow'), checked: () => Boolean(here().shadow) },
          { label: 'Outline Font Effect', run: () => s().toggleLook('outline'), checked: () => Boolean(here().outline), aliases: ['Outline'] },
          'separator',
          { label: 'Increase Size', shortcut: 'Ctrl+]', run: () => t.resize(1), aliases: ['Grow font'] },
          { label: 'Decrease Size', shortcut: 'Ctrl+[', run: () => t.resize(-1), aliases: ['Shrink font'] },
          'separator',
          { label: 'UPPERCASE', run: () => t.textCase('upper'), aliases: ['Upper case', 'Change case'] },
          { label: 'lowercase', run: () => t.textCase('lower'), aliases: ['Lower case'] },
          { label: 'Cycle Case', shortcut: 'Shift+F3', run: () => t.textCase('cycle') },
          { label: 'Sentence case', run: () => t.textCase('sentence') },
          { label: 'Capitalize Every Word', run: () => t.textCase('title'), aliases: ['Title case'] },
          { label: 'tOGGLE cASE', run: () => t.textCase('toggle'), aliases: ['Toggle case'] },
          'separator',
          { label: 'Half-width', run: () => t.textCase('halfwidth'), aliases: ['Half width', 'Hankaku'] },
          { label: 'Full-width', run: () => t.textCase('fullwidth'), aliases: ['Full width', 'Zenkaku'] },
          { label: 'Hiragana', run: () => t.textCase('hiragana') },
          { label: 'Katakana', run: () => t.textCase('katakana') },
        ] },
        { label: 'Align Text', items: [
          { label: 'Left', run: () => s().formatCells({ align: 'left' }), checked: () => here().align === 'left', aliases: ['Align left', 'Align Left'] },
          { label: 'Centered', run: () => s().formatCells({ align: 'center' }), checked: () => here().align === 'center', aliases: ['Centre', 'Align Center', 'Center Horizontally'] },
          { label: 'Right', run: () => s().formatCells({ align: 'right' }), checked: () => here().align === 'right', aliases: ['Align right', 'Align Right'] },
          { label: 'Justified', run: () => s().formatCells({ align: 'justify' }), checked: () => here().align === 'justify', aliases: ['Justify'] },
          'separator',
          { label: 'Top', run: () => s().formatCells({ valign: 'top' }), checked: () => here().valign === 'top', aliases: ['Align top', 'Align Top'] },
          { label: 'Center', run: () => s().formatCells({ valign: 'middle' }), checked: () => here().valign === 'middle', aliases: ['Centre vertically', 'Center Vertically'] },
          { label: 'Bottom', run: () => s().formatCells({ valign: 'bottom' }), checked: () => here().valign === 'bottom', aliases: ['Align bottom', 'Align Bottom'] },
          'separator',
          { label: 'Increase Indent', run: () => s().changeIndent(1), aliases: ['Indent', 'Increase indent'] },
          { label: 'Decrease Indent', run: () => s().changeIndent(-1), aliases: ['Outdent', 'Decrease indent'] },
          'separator',
          { label: 'Wrap Text Automatically', run: () => s().toggleLook('wrap'), checked: () => Boolean(here().wrap), aliases: ['Wrap text', 'Wrap Text'] },
        ] },
        { label: 'Number Format', items: [
          { label: 'General', shortcut: 'Ctrl+Shift+6', run: () => s().setNumberFormat(null), aliases: ['Number format: general', 'Standard', 'Format as General'] },
          { label: 'Scientific', run: () => s().setNumberFormat('0.00E+00'), aliases: ['Number format: scientific', 'Format as Scientific'] },
          { label: 'Thousands Separator', run: () => s().setNumberFormat('#,##0'), aliases: ['Number format: thousands separator'] },
          { label: 'Date', run: () => s().setNumberFormat('yyyy-mm-dd'), aliases: ['Number format: date', 'Format as Date'] },
          { label: 'Time', run: () => s().setNumberFormat('hh:mm:ss'), aliases: ['Number format: time', 'Format as Time'] },
          'separator',
          { label: 'Add Decimal Place', run: () => s().changeDecimals(1), aliases: ['Increase decimals', 'More decimals'] },
          { label: 'Delete Decimal Place', run: () => s().changeDecimals(-1), aliases: ['Decrease decimals', 'Fewer decimals'] },
        ] },
        'separator',
        { label: 'Cells…', shortcut: 'Ctrl+1', run: () => dialogs.formatCellsDialog(s()), aliases: ['Format Cells', 'Font', 'Alignment', 'Background', 'Cell properties'] },
        { label: 'Character…', run: () => dialogs.formatCellsDialog(s(), 'Font'), aliases: ['Character', 'Font…', 'Font effects'] },
        { label: 'Paragraph…', run: () => dialogs.formatCellsDialog(s(), 'Alignment'), aliases: ['Paragraph', 'Indent', 'Text direction'] },
        { label: 'AutoFormat Styles…', run: async () => { if (await autoFormatDialog(s(), toast)) { actions.bestSize('col'); actions.bestSize('row'); } }, aliases: ['AutoFormat', 'AutoFormat styles', 'Table styles', 'Format as table'] },
        { label: 'Spreadsheet Theme', run: () => themeDialogs.sheetThemeDialog(s(), toast), aliases: ['Spreadsheet theme', 'Theme selection', 'Cell style theme'] },
        { label: 'Theme…', run: () => themeDialogs.themeDialog(s(), toast), aliases: ['Theme', 'Colour theme', 'Color theme', 'Document theme'] },
        { label: 'Rows', items: [
          { label: 'Height…', run: () => actions.askSize('row'), aliases: ['Row height…', 'Row Height'] },
          { label: 'Optimal Height', run: () => actions.bestSize('row'), aliases: ['Optimal row height', 'Optimal Row Height'] },
          'separator',
          { label: 'Hide', run: () => s().setHidden('row', true), aliases: ['Hide rows', 'Hide Rows'] },
          { label: 'Show', run: () => s().setHidden('row', false), aliases: ['Show rows', 'Show Rows', 'Unhide rows'] },
        ] },
        { label: 'Columns', items: [
          { label: 'Width…', run: () => actions.askSize('col'), aliases: ['Column width…', 'Column Width'] },
          { label: 'Optimal Width', run: () => actions.bestSize('col'), aliases: ['Optimal column width', 'Optimal Column Width', 'AutoFit'] },
          'separator',
          { label: 'Hide', run: () => s().setHidden('col', true), aliases: ['Hide columns', 'Hide Columns'] },
          { label: 'Show', run: () => s().setHidden('col', false), aliases: ['Show columns', 'Show Columns', 'Unhide columns'] },
        ] },
        { label: 'Merge and Unmerge Cells', items: [
          { label: 'Merge Cells', run: () => dialogs.mergeCells(s()), enabled: many, aliases: ['Merge cells', 'Merge and Center Cells'] },
          { label: 'Unmerge Cells', run: () => s().unmerge(), aliases: ['Unmerge cells', 'Split Cells'] },
        ] },
        { label: 'Borders', items: [
          { label: 'All Borders', run: () => s().setBorders('all'), aliases: ['All borders'] },
          { label: 'Outer Border', run: () => s().setBorders('outline'), aliases: ['Outside borders', 'Box border'] },
          { label: 'Bottom Border', run: () => s().setBorders('bottom'), aliases: ['Bottom border'] },
          { label: 'No Borders', run: () => s().setBorders('none'), aliases: ['No borders', 'Remove borders'] },
        ] },
        'separator',
        { label: 'Clone Formatting', run: actions.cloneFormatting, aliases: ['Clone formatting', 'Format Paintbrush', 'Paint format'] },
        { label: 'Clear Direct Formatting', shortcut: 'Ctrl+M', run: () => s().clearDirectFormatting(), aliases: ['Clear direct formatting', 'Clear formats'] },
        'separator',
        { label: 'Conditional…', run: () => dialogs.conditionalDialog(s()), aliases: ['Conditional formatting…', 'Conditional Formatting', 'Condition', 'Color Scale', 'Data Bar', 'Manage conditional formatting'] },
        { label: 'Sparklines', enabled: () => s().selectedSparklines().length > 0, items: [
          { label: 'Edit Sparkline Group…', run: () => editSparklineDialog(s(), toast), enabled: () => Boolean(s().sparklineAt(s().active.row, s().active.col)), aliases: ['Edit sparkline', 'Sparkline properties'] },
          { label: 'Delete Sparkline', run: () => s().deleteSparklines(), aliases: ['Remove sparkline'] },
          { label: 'Delete Sparkline Group', run: () => s().deleteSparklineGroups(), aliases: ['Remove sparkline group'] },
          'separator',
          { label: 'Group Sparklines', run: () => s().groupSparklines(), enabled: () => s().selectedSparklines().length > 1, aliases: ['Group sparklines'] },
          { label: 'Ungroup Sparklines', run: () => s().ungroupSparklines(), aliases: ['Ungroup sparklines'] },
        ] },
        'separator',
        dc.menus.image({ fitToCell: true, filters: true }),
        { ...dc.menus.textBoxAndShape({ points: true }), items: [...dc.menus.textBoxAndShape({ points: true }).items, 'separator', ...dc.menus.nameItems()] },
        d.menus.anchor(),
        dc.menus.flip('Flip', 'calc'),
        { label: 'Rotate', run: dc.act.rotateDialog, aliases: ['Rotation', 'Rotate object'] },
        d.menus.arrange(),
        dc.menus.alignObjects(),
        dc.menus.group(),
        'separator',
        { label: 'Print Ranges', items: [
          { label: 'Define', run: actions.setPrintArea, aliases: ['Set print area', 'Print Ranges Define', 'Set the print area to the selection'] },
          { label: 'Clear', run: actions.clearPrintArea, aliases: ['Clear print area', 'Print Ranges Clear'] },
          { label: 'Repeat Rows on Every Page', run: actions.repeatRows, aliases: ['Repeat rows on every page', 'Rows to repeat', 'Print titles'] },
        ] },
      ],
    },
    {
      label: 'Styles',
      // Read each time the menu opens, so a style just made is listed; each item is made once, so a shortcut given to it stays.
      get items() {
        const styles = s().namedStyles.map(({ id, name }) => {
          if (!styleItems.has(id)) styleItems.set(id, { label: name, run: () => s().applyStyle(id), checked: () => s().activeStyle === id, aliases: [`${name} cell style`] });
          return Object.assign(styleItems.get(id), { label: name });
        });
        return [...styles, 'separator', ...styleTools];
      },
    },
    {
      label: 'Sheet',
      items: [
        { label: 'Insert Cells…', shortcut: 'Ctrl++', run: () => dialogs.insertCellsDialog(s()), aliases: ['Cells…'] },
        { label: 'Insert Rows', items: [
          { label: 'Rows Above', run: () => s().insertRows(s().selection.top, rows()), aliases: ['Rows above', 'Insert Rows Above', 'Insert row'] },
          { label: 'Rows Below', run: () => s().insertRows(s().selection.bottom + 1, rows()), aliases: ['Rows below', 'Insert Rows Below'] },
        ] },
        { label: 'Insert Columns', items: [
          { label: 'Columns Before', run: () => s().insertColumns(s().selection.left, cols()), aliases: ['Columns before', 'Insert Columns Before', 'Insert column'] },
          { label: 'Columns After', run: () => s().insertColumns(s().selection.right + 1, cols()), aliases: ['Columns after', 'Insert Columns After'] },
        ] },
        { label: 'Insert Page Break', items: [
          { label: 'Row Break', run: () => s().toggleRowBreak(), aliases: ['Page break above this row', 'Insert Row Break'] },
          { label: 'Column Break', run: () => s().toggleColumnBreak(), aliases: ['Page break left of this column', 'Insert Column Break'] },
        ] },
        'separator',
        { label: 'Delete Cells…', shortcut: 'Ctrl+-', run: () => dialogs.deleteCellsDialog(s()), aliases: ['Delete cells…'] },
        { label: 'Delete Rows', run: () => s().deleteRows(s().selection.top, rows()), aliases: ['Delete rows', 'Delete row'] },
        { label: 'Delete Columns', run: () => s().deleteColumns(s().selection.left, cols()), aliases: ['Delete columns', 'Delete column'] },
        { label: 'Delete Page Break', items: [
          { label: 'Row Break', run: () => s().toggleRowBreak(), enabled: () => s().sheet.print.rowBreaks.includes(s().selection.top), aliases: ['Delete Row Break', 'Remove row break'] },
          { label: 'Column Break', run: () => s().toggleColumnBreak(), enabled: () => s().sheet.print.colBreaks.includes(s().selection.left), aliases: ['Delete Column Break', 'Remove column break'] },
          'separator',
          { label: 'Remove All Page Breaks', run: actions.removeBreaks, aliases: ['Remove page breaks'] },
        ] },
        'separator',
        { label: 'Insert Sheet at End', run: () => s().addSheet(), aliases: ['Insert sheet', 'Insert Sheet', 'Sheet', 'Add sheet'] },
        { label: 'Insert Sheet from File…', run: actions.insertSheetFromFile, aliases: ['Import sheet', 'Sheet from file', 'Copy sheets from another file'] },
        { label: 'Delete Sheet…', run: () => sheets.deleteSheetDialog(s(), s().sheetId), enabled: () => s().model.sheets.length > 1, aliases: ['Delete sheet…'] },
        { label: 'Rename Sheet…', run: () => sheets.renameSheetDialog(s(), s().sheetId, toast), aliases: ['Rename sheet…'] },
        { label: 'Show Sheet…', run: () => sheets.showSheetsDialog(s(), toast), enabled: () => s().model.sheets.some((x) => x.hidden), aliases: ['Show sheets…', 'Unhide sheet'] },
        { label: 'Hide Sheet', run: () => s().setSheetHidden(s().sheetId, true), enabled: () => s().model.sheets.filter((x) => !x.hidden).length > 1, aliases: ['Hide sheet'] },
        { label: 'Move or Copy Sheet…', run: () => sheets.moveCopySheetDialog(s(), s().sheetId), aliases: ['Move or copy sheet…', 'Move sheet'] },
        { label: 'Duplicate Sheet', run: () => s().moveSheet(s().sheetId, null, { copy: true }), aliases: ['Duplicate sheet', 'Copy sheet'] },
        { label: 'Navigate', items: [
          { label: 'Go to Sheet…', run: () => sheets.goToSheetDialog(s()), aliases: ['Go to sheet…'] },
          { label: 'To Next Sheet', shortcut: 'Ctrl+PageDown', run: () => s().stepSheet(1), aliases: ['Next sheet'] },
          { label: 'To Previous Sheet', shortcut: 'Ctrl+PageUp', run: () => s().stepSheet(-1), aliases: ['Previous sheet'] },
        ] },
        { label: 'Sheet Tab Color…', run: () => sheets.tabColourDialog(s(), s().sheetId), aliases: ['Tab colour…', 'Tab color'] },
        { label: 'Right-To-Left', run: () => s().setRightToLeft(!s().sheet.rightToLeft), checked: () => Boolean(s().sheet.rightToLeft), aliases: ['Right to left', 'Sheet right to left', 'RTL'] },
        'separator',
        { label: 'Fill Cells', items: [
          { label: 'Fill Down', shortcut: 'Ctrl+D', run: () => s().fillDown(), aliases: ['Fill down', 'Fill Cells Down'] },
          { label: 'Fill Right', run: () => s().fill('right'), aliases: ['Fill right'] },
          { label: 'Fill Up', run: () => s().fill('up'), aliases: ['Fill up'] },
          { label: 'Fill Left', run: () => s().fill('left'), aliases: ['Fill left'] },
          'separator',
          { label: 'Fill Series…', run: () => dialogs.seriesDialog(s()), aliases: ['Fill series…', 'Fill Cells Series'] },
          { label: 'Fill Random Number…', run: () => dialogs.randomDialog(s()), aliases: ['Fill random numbers…', 'Random numbers'] },
          { label: 'Fill Sheets…', run: actions.fillSheets, enabled: () => s().groupedSheets.length > 1, aliases: ['Fill sheets', 'Copy to selected sheets'] },
        ] },
        { label: 'Named Ranges and Expressions', items: [
          { label: 'Manage…', shortcut: 'Ctrl+F3', run: () => dialogs.namesDialog(s()), aliases: ['Named range…', 'Manage Names', 'Name Manager'] },
          { label: 'Create…', run: () => dialogs.namesFromLabelsDialog(s()), aliases: ['Names from labels…', 'Create Names', 'Create from selection', 'Labels'] },
        ] },
        { label: 'Remove Hyperlink', run: () => s().setLink(null), enabled: () => Boolean(s().linkAt(s().active.row, s().active.col)), aliases: ['Remove link', 'Unlink'] },
        { label: 'Cell Comments', items: [
          { label: 'Edit Comment', run: () => dialogs.commentDialog(s()), enabled: () => Boolean(s().noteAt(s().active.row, s().active.col)) },
          { label: 'Hide Comment', run: () => s().setNoteShown(false), enabled: () => Boolean(s().noteAt(s().active.row, s().active.col) && s().sheet.cell(s().active.row, s().active.col)?.ns) },
          { label: 'Show Comment', run: () => s().setNoteShown(true), enabled: () => Boolean(s().noteAt(s().active.row, s().active.col) && !s().sheet.cell(s().active.row, s().active.col)?.ns), aliases: ['Show comment'] },
          'separator',
          { label: 'Delete Comment', run: () => s().deleteNotes(), aliases: ['Delete Comments', 'Remove comment'] },
          { label: 'Delete All Comments', run: () => s().deleteNotes({ everywhere: true }), aliases: ['Remove all comments', 'Clear comments'] },
        ] },
        'separator',
        { label: 'Delete Contents', shortcut: 'Delete', run: () => s().clearSelection(), aliases: ['Clear contents', 'Clear Cells'] },
        { label: 'Cycle Cell Reference Types', shortcut: 'F4', run: actions.cycleReference, aliases: ['Cycle reference types', 'Absolute reference'] },
      ],
    },
    {
      label: 'Data',
      items: [
        { label: 'Sort…', run: () => dialogs.sortDialog(s()), aliases: ['Sort', 'Custom sort'] },
        { label: 'Sort Ascending', run: () => sortBy(s(), 1), aliases: ['Sort ascending', 'Sort A to Z'] },
        { label: 'Sort Descending', run: () => sortBy(s(), -1), aliases: ['Sort descending', 'Sort Z to A'] },
        { label: 'AutoFilter', shortcut: 'Ctrl+Shift+L', run: () => dialogs.toggleAutoFilter(s()), checked: filtered, aliases: ['Filter', 'Hide AutoFilter'] },
        { label: 'More Filters', items: [
          { label: 'Standard Filter…', run: () => dialogs.standardFilterDialog(s()), aliases: ['Standard filter…'] },
          { label: 'Advanced Filter…', run: () => advancedFilterDialog(s(), toast), aliases: ['Advanced filter', 'Criteria range', 'Filter by criteria'] },
          { label: 'Reset Filter', run: () => s().setFilter(null), enabled: filtered, aliases: ['Reset filter', 'Clear filter', 'Clear AutoFilter'] },
        ] },
        'separator',
        { label: 'Define Range…', run: () => defineRangeDialog(s(), toast), aliases: ['Define database range', 'Name a data range', 'Database range'] },
        { label: 'Select Range…', run: () => selectRangeDialog(s(), toast), aliases: ['Select database range', 'Go to data range'] },
        { label: 'Refresh Range', run: actions.refreshRange, aliases: ['Refresh data range', 'Update range'] },
        'separator',
        { label: 'Calculate', items: [
          { label: 'Recalculate Hard', shortcut: 'Ctrl+Shift+F9', run: () => s().recalculateHard(), aliases: ['Recalculate hard', 'Recalculate'] },
          { label: 'Formula to Value', run: () => s().formulasToValues(), aliases: ['Formulas to values', 'Paste values'] },
        ] },
        { label: 'Pivot Table', items: [
          { label: 'Insert or Edit…', run: () => editPivot(s(), toast), aliases: ['Pivot table…', 'Edit Layout', 'Pivot Table Properties'] },
          { label: 'Refresh', run: () => { const told = s().refreshPivots(); if (told.length) toast(told.map((x) => x.error ?? 'A pivot table has more than 5000 different items: the ones past them are left out').join('. '), true); }, aliases: ['Refresh pivot tables', 'Refresh Pivot Table', 'Recalculate pivot'] },
          { label: 'Delete', run: () => { const p = here(s()); if (p) s().deletePivot(p.id); }, enabled: () => Boolean(here(s())), aliases: ['Delete pivot table', 'Delete Pivot Table'] },
        ] },
        { label: 'Group and Outline', items: [
          { label: 'Group…', shortcut: 'F12', run: () => dialogs.groupDialog(s(), 'group', toast), aliases: ['Group rows', 'Group columns', 'Outline'] },
          { label: 'Ungroup…', shortcut: 'Ctrl+F12', run: () => dialogs.groupDialog(s(), 'ungroup', toast), aliases: ['Ungroup rows', 'Ungroup columns'] },
          { label: 'AutoOutline', run: () => toast(`${s().autoOutline()} group(s) made from the formulas`), aliases: ['Auto outline', 'Automatic outline'] },
          { label: 'Remove Outline', run: () => s().removeOutline(), enabled: () => Boolean(s().sheet.groups.rows.length || s().sheet.groups.cols.length), aliases: ['Clear outline'] },
          'separator',
          { label: 'Hide Details', run: () => { if (!s().hideDetails()) toast('No group shown here'); }, aliases: ['Collapse group', 'Hide detail'] },
          { label: 'Show Details', run: () => { if (!s().showDetails()) toast('No hidden group here'); }, aliases: ['Expand group', 'Show detail'] },
        ] },
        'separator',
        { label: 'Form…', run: () => formDialog(s(), toast), aliases: ['Data form', 'Record form', 'Edit records'] },
        'separator',
        { label: 'XML Source…', run: actions.xmlSource, aliases: ['XML source', 'Import XML', 'Map XML'] },
        { label: 'Data Provider…', run: actions.dataProvider, aliases: ['Import data', 'Import CSV', 'Import JSON', 'Import HTML table', 'Get data'] },
        { label: 'Refresh Data Provider', run: actions.refreshRange, aliases: ['Refresh import', 'Reload data'] },
        { label: 'Validity…', run: () => dialogs.validityDialog(s()), aliases: ['Validity', 'Data validation', 'Selection list', 'Drop-down list'] },
        { label: 'Subtotals…', run: () => dialogs.subtotalsDialog(s()), aliases: ['Subtotals'] },
        { label: 'Multiple Operations…', run: () => multipleOperationsDialog(s(), toast), aliases: ['Data table', 'What-if table', 'TABLE'] },
        { label: 'Consolidate…', run: () => consolidateDialog(s(), toast), aliases: ['Consolidate ranges', 'Combine ranges', 'Merge data'] },
        'separator',
        { label: 'Text to Columns…', run: () => dialogs.textToColumnsDialog(s()), aliases: ['Text to columns…', 'Split text'] },
        { label: 'Duplicates…', run: () => toast(`${s().removeDuplicates()} repeated row(s) removed`), aliases: ['Remove duplicates', 'Handle Duplicate Records'] },
        { label: 'Data Cleaning', items: [
          { label: 'Facet…', run: () => cleaning.facetDialog(s(), toast), aliases: ['Facet', 'Count values', 'Distinct values', 'Rename values'] },
          { label: 'Cluster and Merge…', run: () => cleaning.clusterDialog(s(), toast), aliases: ['Cluster', 'Merge similar values', 'Fix spelling variants', 'Near duplicates'] },
          'separator',
          { label: 'Trim Spaces', run: () => toast(`${s().cleanCells('trim')} cell(s) trimmed`), aliases: ['Trim', 'Remove extra spaces', 'Collapse whitespace', 'Clean text'] },
          { label: 'Convert Text to Numbers', run: () => toast(`${s().cleanCells('numbers')} cell(s) made numbers`), aliases: ['Text to numbers', 'Numbers stored as text'] },
          { label: 'Fill Blank Cells from Above', run: () => toast(`${s().cleanCells('blanks')} blank cell(s) filled`), aliases: ['Fill blanks', 'Fill down blanks'] },
          { label: 'Split into Rows…', run: () => cleaning.splitRowsDialog(s(), toast), aliases: ['Split multi-valued cells', 'Split cells into rows', 'Unnest'] },
        ] },
        'separator',
        { label: 'Statistics', items: Object.entries(TOOLS).map(([tool, label]) => ({ label: `${label}…`, run: () => statisticsDialog(s(), tool, toast), aliases: STATISTICS_ALIASES[tool] ?? [] })) },
      ],
    },
    {
      label: 'Tools',
      items: [
        { label: 'Spelling…', shortcut: 'F7', run: actions.spelling, aliases: ['Spellcheck', 'Check spelling'] },
        { label: 'Automatic Spell Checking', shortcut: 'Shift+F7', run: actions.toggleAutoSpelling, checked: actions.autoSpellingOn, aliases: ['Spell check as you type', 'Online spelling', 'Red wavy lines'] },
        { label: 'Thesaurus…', shortcut: 'Ctrl+F7', run: actions.thesaurus, aliases: ['Synonyms', 'Thesaurus', 'Another word'] },
        { label: 'Language', items: [
          { label: 'For All Text…', run: actions.languageForAll, aliases: ['Document language', 'Set language', 'Language for all text'] },
          'separator',
          { label: 'Hyphenation', run: actions.hyphenation, checked: actions.hyphenationOn, aliases: ['Hyphenate', 'Hyphenation active'] },
          { label: 'Chinese Conversion…', run: actions.chinese, aliases: ['Simplified and traditional Chinese', 'OpenCC'] },
          { label: 'Hangul/Hanja Conversion…', run: actions.hanja, aliases: ['Hanja', 'Hangul', 'Korean conversion'] },
        ] },
        { label: 'AutoCorrect Options…', run: actions.autocorrectOptions, aliases: ['AutoCorrect', 'Replace while typing', 'Autocorrect options'] },
        'separator',
        { label: 'Redact', run: () => s().toggleRedact(), aliases: ['Cover cells', 'Black out'] },
        { label: 'Auto-Redact…', run: actions.autoRedact, aliases: ['Find sensitive data', 'Redact automatically'] },
        'separator',
        { label: 'Goal Seek…', run: () => dialogs.goalSeekDialog(s(), toast), aliases: ['Goal seek', 'What-if'] },
        { label: 'Scenarios…', run: () => scenarioDialog(s(), toast), aliases: ['Scenario', 'Scenario manager', 'What-if scenarios', 'Create scenario'] },
        { label: 'Forms', items: [
          { label: 'Design Mode', run: () => d.forms.toggleDesign(), checked: () => d.forms.design(), aliases: ['Design mode', 'Form design mode', 'Edit form'] },
          { label: 'Control Wizards', run: () => d.forms.toggleWizards(), checked: () => d.forms.wizards(), aliases: ['Control wizards', 'Form wizards'] },
          'separator',
          { label: 'Control Properties…', run: () => formDialogs.controlPropertiesDialog(d.forms, toast, s()), enabled: () => Boolean(d.forms.chosen()), aliases: ['Control properties', 'Form control properties', 'Linked cell'] },
          { label: 'Form Properties…', run: () => formDialogs.formPropertiesDialog(s(), toast), aliases: ['Form properties', 'Form data source'] },
          { label: 'Form Navigator…', run: () => formDialogs.formNavigatorDialog(d.forms, s()), aliases: ['Form navigator', 'Form controls list'] },
          { label: 'Activation Order…', run: () => formDialogs.activationOrderDialog(d.forms, toast), aliases: ['Activation order', 'Tab order'] },
          { label: 'Add Field…', run: () => formDialogs.addFieldDialog(d.forms, s(), toast), aliases: ['Add field', 'Insert field control'] },
          'separator',
          { label: 'Open in Design Mode', run: () => s().setFormOption('openInDesign', !s().model.formOptions.openInDesign), checked: () => s().model.formOptions.openInDesign, aliases: ['Open in design mode'] },
          { label: 'Automatic Control Focus', run: () => s().setFormOption('autoFocus', !s().model.formOptions.autoFocus), checked: () => s().model.formOptions.autoFocus, aliases: ['Automatic control focus', 'Focus first control'] },
        ] },
        { label: 'Solver…', run: () => dialogs.solverDialog(s(), toast), aliases: ['Solver', 'Optimise', 'Linear programming'] },
        'separator',
        { label: 'Detective', items: [
          { label: 'Trace Precedents', shortcut: 'Shift+F9', run: () => { if (!s().trace('precedents')) toast('This cell reads no other cell'); }, aliases: ['Trace precedents', 'Show precedents', 'Arrows to this cell'] },
          { label: 'Remove Precedents', run: () => s().untrace('precedents'), aliases: ['Remove precedent arrows'] },
          { label: 'Trace Dependents', shortcut: 'Shift+F5', run: () => { if (!s().trace('dependents')) toast('No formula reads this cell'); }, aliases: ['Trace dependents', 'Show dependents'] },
          { label: 'Remove Dependents', run: () => s().untrace('dependents'), aliases: ['Remove dependent arrows'] },
          { label: 'Remove All Traces', run: () => s().clearTraces(), aliases: ['Remove arrows', 'Clear traces'] },
          'separator',
          { label: 'Trace Error', run: () => { if (!s().trace('error')) toast('No error leads to this cell'); }, aliases: ['Trace error', 'Find the error'] },
          { label: 'Refresh Traces', run: () => s().refreshTraces(), aliases: ['Refresh arrows'] },
          { label: 'AutoRefresh', run: () => s().setAutoRefresh(!s().autoRefresh), checked: () => s().autoRefresh, aliases: ['Refresh traces automatically'] },
          { label: 'Fill Mode', run: () => { s().fillMode = !s().fillMode; if (s().fillMode) toast('Click a cell to see what it reads; Esc ends'); }, checked: () => Boolean(s().fillMode), aliases: ['Detective fill mode'] },
          'separator',
          { label: 'Mark Invalid Data', run: () => toast(`${s().markInvalid()} cell(s) hold a value their rule refuses`), aliases: ['Circle invalid data', 'Validation circles'] },
        ] },
        'separator',
        { label: 'Protect Sheet…', run: () => protectSheetDialog(s(), toast), checked: () => Boolean(s().sheet.protection), aliases: ['Protect sheet', 'Unprotect sheet', 'Lock sheet', 'Sheet protection'] },
        { label: 'Protect Spreadsheet Structure…', run: () => protectStructureDialog(s(), toast), checked: () => Boolean(s().model.structure), aliases: ['Protect workbook', 'Protect structure', 'Unprotect workbook', 'Protect Spreadsheet'] },
        'separator',
        { label: 'AutoInput', run: actions.toggleAutoInput, checked: actions.autoInputOn, aliases: ['Autocomplete'] },
        { label: 'ImageMap', run: () => d.imageMap.edit(), enabled: () => Boolean(d.imageMap.chosen()), aliases: ['Image map', 'ImageMap Editor', 'Hotspots', 'Clickable areas'] },
        'separator',
        { label: 'Customize…', run: actions.customize, aliases: ['Customize', 'Keyboard shortcuts', 'Shortcut keys', 'Key bindings'] },
        { label: 'Options…', run: actions.settings, aliases: ['Settings…', 'Settings', 'Preferences'] },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'GRT Grid Help', shortcut: 'F1', run: actions.help, aliases: ['Help', 'LibreOffice Help', '%PRODUCTNAME Help', 'Guide', 'Manual'] },
        { label: 'What\'s This?', shortcut: 'Shift+F1', run: () => whatsThis(), aliases: ['What is this', 'Explain button', 'Context help'] },
        { label: 'Show Tip of the Day', run: () => showTip('grid', GRID_TIPS), aliases: ['Tip of the Day', 'Tips', 'Hint'] },
        'separator',
        { label: 'About GRT Grid', run: actions.about, aliases: ['About', 'About %PRODUCTNAME'] },
        { label: 'Licences', run: actions.licences, aliases: ['License Information', 'Licenses'] },
      ],
    },
  ];
}

const here = (sheet) => sheet.pivotAt(sheet.active.row, sheet.active.col);

/** Edits the pivot table under the cell, or makes one from the data around it. */
async function editPivot(sheet, toast) {
  const done = await dialogs.pivotDialog(sheet, here(sheet));
  if (done?.partial) toast('More than 5000 different items: the ones past them are left out of the pivot table', true);
  return done;
}

/** Sorts the data around the cell by the cell's column. */
function sortBy(sheet, order) {
  const area = sheet.dataArea();
  sheet.sort({ area, keys: [{ index: sheet.active.col - area.left, order }] });
}
