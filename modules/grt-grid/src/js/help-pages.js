/** Grid's own pages of the guide, opened with F1; the shared pages and the keys come from core/help.js. */

/** @type {import('./core/help.js').HelpPage[]} */
export const GRID_PAGES = [
  {
    id: 'cells',
    title: 'Entering and changing cells',
    body: [
      'Typing in a cell replaces what it holds; F2 changes it in the formula bar instead. Enter or Tab keeps the entry and moves down or right, with Shift up or left; Escape drops it.',
      'A number, a date, a time, a percentage or an amount with a currency sign becomes a value with a format to match. Anything else stays text, and an apostrophe in front keeps even a number as text.',
      'Delete, or Sheet › Delete Contents, empties the selected cells; Sheet › Delete Cells… (Ctrl+-) takes the cells away and moves the others in.',
      'With Tools › AutoInput on, text is completed from what the column already holds. In a cell with a list of choices from Data › Validity, Alt+Down opens the list.',
      'Sheet › Fill Cells copies down, right, up or left, fills a series of numbers or dates, fills random numbers, or copies the selection to the same cells of other sheets.',
    ],
  },
  {
    id: 'formulas',
    title: 'Formulas',
    body: [
      'A formula starts with =. It names cells as A1, ranges as A1:C9, whole columns as A:A and cells of another sheet as Sheet2!A1, or \'My sheet\'!A1 when the name has spaces. Arguments are parted by commas or semicolons.',
      'While a formula is being typed, F4 turns the reference at the cursor through $A$1, A$1, $A1 and A1. A $ keeps that part of the reference when the formula is copied.',
      'Alt+= adds up the numbers above the cell, or to its left when there are none above.',
      'Functions that give back several values, such as SORT, FILTER and UNIQUE, spill into the cells beside them. When those cells are not empty the formula shows #SPILL!.',
      {
        list: [
          '#DIV/0!: a division by zero.',
          '#VALUE!: a value of the wrong kind, such as text where a number is needed.',
          '#REF!: a reference to cells that were deleted.',
          '#NAME?: a function or a name Grid does not know.',
          '#N/A: a lookup found nothing.',
          '#NUM!: a number out of range, or a calculation that does not converge.',
        ],
      },
      'Tools › Detective › Trace Error shows where an error comes from. Data › Calculate › Recalculate Hard works every formula out again, and Formula to Value keeps the results and drops the formulas.',
    ],
  },
  {
    id: 'functions',
    title: 'Functions',
    body: [
      'Grid has more than 500 functions under the names LibreOffice Calc gives them, and works them out to the same digits.',
      'They come in families: mathematics, statistics and distributions, finance, date and time, text, lookup and reference, arrays, information, databases and engineering.',
      'View › Function List shows them all in the sidebar; Insert › Function… picks one and writes it into the cell.',
      'A file from Excel keeps its functions under their Excel names when it is saved again as XLSX, and an ODS file under the OpenDocument names.',
    ],
  },
  {
    id: 'format',
    title: 'Number formats and the look of cells',
    body: [
      'Format › Cells… (Ctrl+1) sets the number format, the font, the alignment, the borders and the background. Format › Number Format and the toolbar give the common formats at once.',
      'A number format is written as in LibreOffice: 0.00 for two decimals, #,##0 for thousands, 0% for a percentage, [$€]#,##0.00 for an amount in euros, DD/MM/YYYY for a date, [HH]:MM for hours past a day, and [RED] to show negatives in red.',
      'F11 opens the cell styles. A style changed once changes every cell that has it, and styles go with the file into ODS and XLSX.',
      'Format › Conditional… changes a cell\'s look by its value: a comparison, a formula, text it holds, blanks, errors, duplicates, the top or bottom values, those above the average, a colour scale or a data bar.',
      'Format › AutoFormat Styles dresses a table at once, and Format › Spreadsheet Theme sets the colours and fonts of the whole spreadsheet.',
    ],
  },
  {
    id: 'sheets',
    title: 'Sheets',
    body: [
      'The tabs at the bottom are the sheets; + adds one. Ctrl+PageDown and Ctrl+PageUp go to the next and the previous sheet.',
      'The Sheet menu inserts, deletes, renames, hides and shows sheets, moves or copies them, colours their tabs and lays a sheet out from right to left.',
      'Sheet › Insert Sheet from File… copies a sheet from another spreadsheet.',
    ],
  },
  {
    id: 'rows-columns',
    title: 'Rows and columns',
    body: [
      'Sheet › Insert Rows and Insert Columns add them beside the selection; Delete Rows and Delete Columns take them away, and formulas follow.',
      'Format › Rows and Format › Columns set the height or the width, fit them to their contents, or hide and show them. Dragging the line between two headers does the same by hand.',
      'Data › Group and Outline groups rows or columns so their details can be folded away and shown again.',
    ],
  },
  {
    id: 'view',
    title: 'Seeing more of the sheet',
    body: [
      'View › Freeze Cells keeps the rows above and the columns left of the active cell in sight while the rest scrolls.',
      'View › Split Window parts the window above and left of the active cell into panes that scroll on their own, so two far parts of a sheet show at once. The wheel over the top or left pane turns that pane; the line between panes can be dragged, and a double click takes it away. Freezing takes a split away, and both are saved with the file.',
      'View › Sheet Views… keeps filters and sorting under a name: New makes a view from what is shown, and from then on the AutoFilter and Data › Sort change only that view. Default is the sheet as everyone opens it, so saving keeps the rows in Default\'s order; what is typed into cells stays for everyone. The status bar names the view shown, and Grid keeps views in ODS files.',
      'View › Value Highlighting shows numbers in blue, text in black and formulas in green. View › Show Formula (Ctrl+`) shows the formulas instead of their results.',
      'The zoom is at the right of the status bar and in View › Zoom.',
    ],
  },
  {
    id: 'sort-filter',
    title: 'Sorting and filtering',
    body: [
      'Data › Sort… sorts the data around the active cell by up to three columns; Sort Ascending and Sort Descending sort by the active column at once.',
      'Data › AutoFilter (Ctrl+Shift+L) puts a button on each heading to pick the values to show. Data › More Filters has the Standard Filter, with conditions, and the Advanced Filter, with its conditions written in cells; Reset Filter shows every row again.',
      'Data › Define Range… names a table so sorting, filters and the record form keep to it.',
      'Data › Duplicates… removes the rows that repeat an earlier one, and Data › Subtotals… adds a total under each group.',
      'Insert › Slicer… puts a box of buttons, one for each value of a column, beside the table: a click shows only the rows with that value, Ctrl+click chooses more, and the × button shows them all. A table without an AutoFilter gets one.',
      'Insert › Timeline… does the same for a column of dates, by years, quarters, months or days; Shift+click chooses a span. A slicer is moved by its title, resized from its corner, and Delete removes the chosen one while its filter stays.',
    ],
  },
  {
    id: 'data',
    title: 'Data tools',
    body: [
      'Data › Validity… allows only some values in cells: whole numbers, decimals, dates, times, text of a length, a formula, or a list of choices shown with Alt+Down.',
      'Data › Text to Columns… splits a column of text at a separator, and Data › Consolidate… adds up ranges of several sheets into one.',
      'Data › Form… shows a table one record at a time, to read, change, add, delete or find records.',
      'Data › Data Cleaning › Facet… lists each value of a column once with how many rows hold it: change a value there to change it in every row, or untick values to hide their rows with the AutoFilter.',
      'Data › Data Cleaning › Cluster and Merge… gathers values that differ only in case, spaces, accents, punctuation, word order or a letter or two, such as Roma, roma and ROMA, and makes each group one value.',
      'Trim Spaces, Convert Text to Numbers and Fill Blank Cells from Above, in the same menu, work on the selection, or on the active cell\'s column of the table when one cell is chosen; rows the filter hides are left alone. Split into Rows… turns a cell holding several values, such as a; b; c, into as many rows.',
      'Data › Data Provider… and XML Source… bring a table in from a CSV, JSON, XML or HTML file on this computer. Nothing in the file is run and nothing is fetched from the network.',
      'Data › Statistics has sampling, descriptive statistics, analysis of variance, correlation, covariance, exponential smoothing, moving average, regression, the paired t-test, the F-test, the Z-test, the chi-square test and Fourier analysis. Most write their results as formulas, so they follow the data.',
    ],
  },
  {
    id: 'pivot',
    title: 'Pivot tables',
    body: [
      'Insert › Pivot Table… sums up a table: its fields go into rows, columns and data, each with a function such as Sum, Count, Average, Max or Min.',
      'Data › Pivot Table › Refresh works it out again after the table changes; Insert or Edit… changes it, and Delete removes it.',
      'Pivot tables are kept in ODS and XLSX, so LibreOffice and Excel open them as pivot tables.',
      'With the active cell in a pivot table, Insert › Slicer… and Insert › Timeline… filter it by one of its fields. Grid keeps slicers in ODS files; LibreOffice and Excel get the filters they set.',
    ],
  },
  {
    id: 'charts',
    title: 'Charts and sparklines',
    body: [
      'Insert › Chart… draws the data around the active cell as columns, bars, lines, areas, a pie, a doughnut, points, or columns and lines together.',
      'A chart is moved by dragging it and resized from its corner. A double click changes it, and Delete removes the chosen one. Insert › Export Chart as Image… saves it as a picture.',
      'Insert › Sparkline… draws a small chart inside a cell for each row or column of numbers; Format › Sparklines changes, groups or deletes them.',
    ],
  },
  {
    id: 'what-if',
    title: 'What if',
    body: [
      'Tools › Goal Seek… finds the value of one cell that gives a formula the result you want.',
      'Tools › Solver… finds the values of several cells that make a formula as large or as small as it can be, or equal to a value, within limits you set.',
      'Tools › Scenarios… keeps sets of values for the same cells under a name, to switch between them.',
      'Data › Multiple Operations… works a formula out for a row or a table of different inputs.',
      'Tools › Detective draws arrows to the cells a formula uses and to the formulas that use a cell.',
    ],
  },
  {
    id: 'review',
    title: 'Comments, changes and versions',
    body: [
      'Insert › Comment (Ctrl+Alt+C) adds a comment to a cell; a red corner marks it and it shows when the pointer rests on the cell. View › Comments shows them all.',
      'Edit › Track Changes › Record keeps each change, with a comment when one is written, to accept or reject it later in Manage…; no name and no date are kept. Compare Document… lists what differs from another file, and Merge Document… brings in another copy\'s changes.',
      'File › Versions… keeps earlier states of the spreadsheet inside the file.',
      'Tools › Thesaurus… (Ctrl+F7) offers synonyms for a cell holding one word, or for the word at the cursor while editing. Tools › Language › Chinese Conversion… and Hangul/Hanja Conversion… change the text of the selected cells, or of the whole sheet when one cell is chosen; formulas and numbers stay as they are.',
    ],
  },
  {
    id: 'protect',
    title: 'Protection, passwords and sharing',
    body: [
      'Tools › Protect Sheet… locks the cells marked as protected, with or without a password; Format › Cells… marks which ones. Tools › Protect Spreadsheet Structure… stops sheets from being added, removed, moved or renamed.',
      'A password chosen in File › Save As… encrypts the whole file. GRT, ODS and XLSX files can carry one, and LibreOffice and Excel open ODS and XLSX files encrypted by Grid. A lost password cannot be recovered.',
      'File › Inspect Document… lists what the file carries, such as comments, hidden sheets, rows and columns, and links, and saves a clean copy without what you tick. Tools › Redact and File › Export as › Redacted Export… cover cells before a file is shared.',
      'File › Digital Signatures › Digital Signatures… checks the signatures of a signed file against the certificates you trust. Sign Existing PDF… signs a PDF with a .p12 or .pfx key file: its password is asked each time and never kept, the earlier signatures stay valid, and the signature carries no time, since GRT never asks a time server.',
    ],
  },
  {
    id: 'print',
    title: 'Printing and exporting',
    body: [
      'File › Print… (Ctrl+P) shows the pages as they will print: this sheet, all sheets or the selection, with the paper, the margins, the grid lines and fitting to the page width. What is chosen stays with the sheet and is saved with the file.',
      'Format › Print Ranges sets which cells print and which rows repeat on every page. Sheet › Insert Page Break starts a new page, and View › Page Break shows where pages end.',
      'Insert › Headers and Footers… sets the lines above and below each page: &A for the sheet, &P for the page, &N for the pages, &F for the file and &D for the date.',
      'File › Export as makes a PDF, a CSV of the sheet, or a picture of it as PNG, JPEG, WebP or SVG.',
    ],
  },
  {
    id: 'files',
    title: 'Files Grid opens and saves',
    body: [
      'Grid saves its own GRT spreadsheets, OpenDocument (.ods, .fods, .ots), Excel (.xlsx, .xlsm, .xltx, .xls, .xlt), Excel 2003 XML, DIF, SYLK and dBASE.',
      'It also opens Excel binary workbooks (.xlsb), Apple Numbers, Gnumeric, JSON, XML records and Parquet. File › Import CSV… reads text files with a separator.',
      'A GRT spreadsheet keeps everything Grid can do. DIF, SYLK and dBASE keep the first sheet only, and DIF and dBASE its values without formulas.',
      'When a file from another program holds something Grid cannot keep, Grid says what before you work on it.',
    ],
  },
  {
    id: 'objects',
    title: 'Pictures, shapes and controls',
    body: [
      'The Insert menu adds images, text boxes, shapes, Fontwork, QR codes, barcodes and signature lines.',
      'Insert › Form Control adds buttons, check boxes, lists and fields linked to cells. Tools › Forms › Design Mode turns editing of the controls on and off.',
      'Grid runs no macros: a file that has them opens with them left out, and Grid says so.',
    ],
  },
];
