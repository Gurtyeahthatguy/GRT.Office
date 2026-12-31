/** Tables' menus, in the order and with the names of LibreOffice Base's; GRT's older names are aliases, so the palette finds both. */

import { whatsThis } from './core/whats-this.js';
import { showTip } from './core/tips.js';

const TABLES_TIPS = [
  'A database opened from disk is read-only until Allow changes, so a file from someone else cannot be changed by accident.',
  'The Design tab shows the CREATE TABLE it is about to run, before anything runs.',
  'Every change is written to the file as it is made, and Undo takes back the last hundred.',
  'Prepare for sharing compacts the file, so deleted rows are gone from its bytes.',
];

/**
 * @param {{actions: Object, view: () => string, has: Object<string, () => boolean>}} app
 */
export function tablesMenus({ actions, view, has }) {
  const viewItem = (name, label, aliases = []) => ({ label, run: () => actions.setView(name), checked: () => view() === name, aliases });
  const bar = (which, label, aliases) => ({ label, run: () => actions.toggleBar(which), checked: () => actions.barShown(which), aliases });
  return [
    {
      label: 'File',
      items: [
        { label: 'New database…', run: actions.newDatabase, aliases: ['New', 'Database Wizard'] },
        { label: 'Open…', shortcut: 'Ctrl+O', run: actions.open, aliases: ['Open database', 'Open Base file', 'Open .odb'] },
        { label: 'Close', run: actions.close },
        'separator',
        { label: 'Wizards', items: [
          { label: 'Database…', run: actions.newDatabase, aliases: ['Database Wizard', 'New database wizard'] },
          { label: 'Table…', run: actions.tableWizard, aliases: ['Table Wizard', 'Sample tables'] },
          { label: 'Query…', run: actions.queryWizard, aliases: ['Query Wizard'] },
          { label: 'Form…', run: actions.formWizard, aliases: ['Form Wizard…'] },
          { label: 'Report…', run: actions.reportWizard, aliases: ['Report Wizard…'] },
        ] },
        'separator',
        { label: 'Save As…', shortcut: 'Ctrl+Shift+S', run: actions.saveAs, aliases: ['Save as…', 'Save as a Base database (.odb)…', 'LibreOffice Base', 'odb', 'Save a copy'] },
        { label: 'Save All', run: actions.saveAll, aliases: ['Save all databases', 'Save every tab'] },
        'separator',
        { label: 'Import CSV or a spreadsheet…', run: actions.importFile, aliases: ['Import', 'Copy table from spreadsheet'] },
        { label: 'Export…', run: actions.exportData, aliases: ['Export as a spreadsheet or CSV…', 'Export'] },
        { label: 'Report to Text Document…', run: actions.reportToText, enabled: has.report, aliases: ['Report as a text document…', 'Send report', 'Send'] },
        'separator',
        { label: 'Export readable archive…', run: actions.exportArchive },
        { label: 'Import readable archive…', run: actions.importArchive },
        'separator',
        { label: 'Print…', shortcut: 'Ctrl+P', run: actions.print },
        { label: 'Prepare for sharing', run: actions.prepareForSharing },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', run: actions.undo },
        'separator',
        { label: 'Cut', run: actions.cutTable, enabled: has.table, aliases: ['Cut table'] },
        { label: 'Copy', run: actions.copyTable, enabled: has.table, aliases: ['Copy table'] },
        { label: 'Paste Special…', run: actions.pasteTable, enabled: has.copied, aliases: ['Paste table…', 'Paste', 'Copy Table wizard'] },
        { label: 'Select All', run: actions.selectAll, enabled: has.table, aliases: ['Select all rows'] },
        'separator',
        { label: 'Open Database Object…', run: actions.openObject, enabled: has.database, aliases: ['Open object', 'Open table', 'Open query'] },
        { label: 'Edit…', run: actions.edit, enabled: has.selected, aliases: ['Edit', 'Edit table', 'Edit view', 'Edit query', 'Open in design'] },
        { label: 'Search Everywhere…', run: actions.everywhere, aliases: ['Search everywhere', 'Search in files', 'Find in folder', 'Search all documents'] },
        { label: 'Copy rows as text', run: actions.copyRows, enabled: has.table },
        'separator',
        { label: 'Rename…', run: actions.rename, enabled: has.selected, aliases: ['Rename table', 'Rename query', 'Rename form', 'Rename report'] },
        { label: 'Delete…', run: actions.remove, enabled: has.selected, aliases: ['Delete', 'Delete table', 'Delete query', 'Delete form', 'Delete report'] },
        'separator',
        { label: 'Edit in SQL View…', run: () => actions.setView('query'), aliases: ['Edit in SQL view', 'Edit query'] },
        { label: 'Create as View', run: actions.saveView, aliases: ['Create as view…', 'Create View', 'Save query as view'] },
        'separator',
        { label: 'Database', items: [
          { label: 'Properties…', run: actions.databaseProperties, enabled: has.database, aliases: ['Database Properties…', 'Database information', 'File size'] },
          { label: 'Advanced Settings…', run: actions.advancedSettings, enabled: has.database, aliases: ['Database Advanced Settings…', 'Special settings', 'Required fields check'] },
        ] },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Tables', run: () => actions.showCategory('tables'), aliases: ['Database objects'] },
        { label: 'Queries', run: () => actions.showCategory('queries') },
        { label: 'Forms', run: () => actions.showCategory('forms') },
        { label: 'Reports', run: () => actions.showCategory('reports') },
        'separator',
        { label: 'Toolbars', items: [
          bar('standard', 'Standard', ['Standard toolbar', 'Main toolbar']),
          bar('form', 'Form Navigation', ['Form navigation toolbar', 'Record navigation']),
        ] },
        bar('status', 'Status Bar', ['Show status bar']),
        'separator',
        { label: 'Sort Ascending', run: () => actions.sortObjects(false), checked: () => !actions.objectsDescending(), aliases: ['Sort the objects A to Z'] },
        { label: 'Sort Descending', run: () => actions.sortObjects(true), checked: actions.objectsDescending, aliases: ['Sort the objects Z to A'] },
        'separator',
        { label: 'Refresh Tables', run: actions.refresh, aliases: ['Refresh', 'Reload the tables'] },
        { label: 'Preview', items: [
          { label: 'None', run: () => actions.preview('none'), checked: () => actions.previewMode() === 'none', aliases: ['No preview'] },
          { label: 'Document Information', run: () => actions.preview('info'), checked: () => actions.previewMode() === 'info', aliases: ['Preview information'] },
          { label: 'Document', run: () => actions.preview('document'), checked: () => actions.previewMode() === 'document', aliases: ['Preview document', 'Preview rows'] },
        ] },
        'separator',
        viewItem('data', 'Data', ['Table data', 'Grid']),
        viewItem('design', 'Design', ['Table design view']),
        viewItem('query', 'Query', ['SQL view']),
        viewItem('form', 'Form'),
        viewItem('report', 'Report'),
        viewItem('views', 'Table Views', ['Views', 'Kanban', 'Board', 'Gallery', 'Calendar', 'Form view', 'Cards']),
      ],
    },
    {
      label: 'Insert',
      items: [
        { label: 'Form…', run: actions.formWizard, aliases: ['New form', 'Form Wizard'] },
        { label: 'Report…', run: actions.reportWizard, aliases: ['New report', 'Report Wizard'] },
        'separator',
        { label: 'Query (Design View)…', run: actions.queryDesign, enabled: has.database, aliases: ['Query design', 'Design a query', 'New query in design view'] },
        { label: 'Query (SQL View)…', run: actions.querySql, aliases: ['Query…', 'New query'] },
        { label: 'Table Design…', run: actions.newTable, aliases: ['Table…', 'New table'] },
        { label: 'View Design…', run: actions.viewDesign, enabled: has.database, aliases: ['New view', 'Design a view'] },
        { label: 'View (Simple)…', run: actions.viewSimple, aliases: ['View in SQL', 'New view in SQL'] },
        { label: 'Folder…', run: actions.newFolder, enabled: has.database, aliases: ['New folder', 'Form folder', 'Report folder'] },
        'separator',
        { label: 'Table View…', run: actions.newTableView, enabled: has.table, aliases: ['New kanban board', 'New gallery', 'New calendar', 'New form view'] },
        { label: 'Save query…', run: actions.saveQuery, aliases: ['Save query'] },
        { label: 'Row', run: actions.addRow, enabled: has.table, aliases: ['Add row', 'New record'] },
      ],
    },
    {
      label: 'Tools',
      items: [
        { label: 'Relationships…', run: actions.relationships, enabled: has.database, aliases: ['Relations', 'Foreign keys', 'New Relation…', 'Links between tables'] },
        { label: 'Table Filter…', run: actions.tableFilter, enabled: has.database, aliases: ['Hide tables', 'Show tables', 'Filter tables'] },
        { label: 'SQL…', run: () => actions.setView('query'), aliases: ['SQL', 'Execute SQL Statement', 'Run SQL'] },
        { label: 'Digital Signature…', run: actions.digitalSignature, aliases: ['Macros › Digital Signature…', 'Digital Signatures…', 'Signatures', 'Signed'] },
        'separator',
        { label: 'Customize…', run: actions.customize, aliases: ['Customize', 'Keyboard shortcuts', 'Shortcut keys', 'Key bindings'] },
        { label: 'Options…', shortcut: 'Ctrl+,', run: actions.settings, aliases: ['Settings…', 'Preferences'] },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'GRT Tables Help', shortcut: 'F1', run: actions.help, aliases: ['Help', 'LibreOffice Help', '%PRODUCTNAME Help', 'Guide', 'Manual'] },
        { label: 'What\'s This?', shortcut: 'Shift+F1', run: () => whatsThis(), aliases: ['What is this', 'Explain button', 'Context help'] },
        { label: 'Show Tip of the Day', run: () => showTip('tables', TABLES_TIPS), aliases: ['Tip of the Day', 'Tips', 'Hint'] },
        'separator',
        { label: 'Search Commands', shortcut: 'Ctrl+K', run: actions.palette, aliases: ['Commands…', 'Command palette'] },
        'separator',
        { label: 'Restart in Safe Mode…', run: actions.safeMode, checked: actions.inSafeMode, aliases: ['Safe Mode', 'Ephemeral mode', 'Start without settings', 'Restart Normally'] },
        'separator',
        { label: 'License Information', run: actions.licences, aliases: ['Licences', 'Licenses'] },
        { label: 'About GRT Tables', run: actions.about, aliases: ['About', 'About %PRODUCTNAME'] },
      ],
    },
  ];
}
