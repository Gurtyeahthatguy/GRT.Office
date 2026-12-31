/** The guide's pages on the formula editor, which Paper and Slides share; each program shows them after its own. */

/** @type {import('./help.js').HelpPage[]} */
export const FORMULA_PAGES = [
  {
    id: 'formula-editor',
    title: 'The formula editor',
    body: [
      'Insert › OLE Object › Formula Object… opens the formula editor, the same in Paper and Slides. It works as LibreOffice Math\'s window: the formula is typed in TeX or built from elements, and drawn above the TeX as it is typed.',
      'Apply puts the formula in the document; Escape, or closing the editor, leaves the document as it was. In Paper a click on a formula opens it again, and in Slides a double click does.',
      'In Paper, On a line of its own ($$) sets the formula apart on a line by itself; without it the formula stands in the line of text.',
      'While the TeX does not make a formula, the line under the drawing says why and the status bar says Error. The Error button, F3 or Shift+F3 chooses the command the editor does not know, or goes to the start when the error lies elsewhere.',
      'At the top the editor has its own View, Format and Tools menus, as Math has, and a toolbar to zoom, to go from one place to fill to the next, to find the error and to paste MathML.',
      { see: ['formula-elements', 'formula-tex', 'formula-format', 'formula-view', 'formula-files'] },
    ],
  },
  {
    id: 'formula-elements',
    title: 'Building a formula from elements',
    body: [
      'The elements beside the TeX are grouped as LibreOffice Math groups them: Operators, Relations, Functions, Big operators, Brackets, Sets and Formats, then the symbols, Greek and Special. Symbols… in the editor\'s Tools menu opens the symbols.',
      'A click on an element puts its TeX in at the cursor, in place of any text chosen. <?> marks a place still to fill: the element\'s first place is chosen at once, so what is typed next fills it.',
      'F4 goes to the next place to fill and Shift+F4 to the one before; the Place buttons of the toolbar do the same. A place left unfilled is drawn as an empty box.',
      'User-defined, the last group, holds the formulas kept with Save as User-defined Formula in the editor\'s Tools menu, by their names; × beside one removes it.',
      { see: ['formula-tex', 'formula-editor'] },
    ],
  },
  {
    id: 'formula-tex',
    title: 'Writing a formula in TeX',
    body: [
      'The formula is written in TeX, as LaTeX writes mathematics. A command starts with a backslash, and braces hold together what a command acts on.',
      {
        list: [
          'x^{2} raises to a power, and x_{i} puts an index below.',
          '\\frac{a}{b} is a fraction, \\sqrt{x} a square root and \\sqrt[3]{x} a cube root.',
          '\\sum_{i=1}^{n}, \\prod_{i=1}^{n} and \\int_{0}^{1} are a sum, a product and an integral with their limits; \\lim_{x \\to 0} is a limit.',
          '\\left( and \\right) make brackets as tall as what they hold.',
          '\\alpha, \\beta and \\Omega are Greek letters; \\infty, \\partial and \\nabla are symbols.',
          '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} is a matrix: & parts the columns and \\\\ ends a row. With cases in place of pmatrix it makes cases.',
          '\\text{if} keeps words upright as text, \\mathbf{v} sets bold, and \\mathbb{R} gives the letters of number sets.',
        ],
      },
      'An element clicked puts its TeX in the box, so the elements are also a way to learn the commands.',
    ],
  },
  {
    id: 'formula-format',
    title: 'The look of a formula',
    body: [
      'The editor\'s Format menu sets the look of the formula being edited, as Math\'s Format menu does.',
      {
        list: [
          'Fonts… gives variables, functions, numbers and text each a font, bold and italic. A font named is used as this computer has it; left empty, the formula\'s own font is used.',
          'Font Size… sets the base size in points, 0 following the text round the formula, and the sizes of text, indexes, functions, operators and limits, in percent of it.',
          'Spacing… sets, in percent, how far indexes rise and drop, the weight of fraction bars, the spacing of matrices and of lines, and the borders round the formula.',
          'Alignment… sets the lines of the formula to the left, the centre or the right.',
          'Text Mode draws the formula as within a line of text, with sums and integrals smaller.',
        ],
      },
      'Default, in Fonts, Font Size, Spacing and Alignment, applies the settings and keeps them for every new formula too.',
      'The look goes with the formula. Files in .odt, .odp and .odf keep it as LibreOffice Math does; a Word file keeps the formula without it.',
    ],
  },
  {
    id: 'formula-view',
    title: 'Seeing and setting up the editor',
    body: [
      'The editor\'s View menu: Update (F9) draws the formula again; Toolbar and Status Bar show or hide them; Sidebar puts the elements in a column beside the formula; Full Screen gives the editor the whole window.',
      'Zoom In (Ctrl+=) and Zoom Out (Ctrl+-) change the size of the drawing, and Optimal View (Ctrl+0) fits it to the width. 50% to 200%, or Zoom…, set it from 25% to 800%.',
      'The status bar gives the line and column of the cursor in the TeX, the zoom, and Ready or Error.',
      'Customize…, in the editor\'s Tools menu, gives a key to Next Marker, Previous Marker, Next Error, Previous Error, Update, Zoom In, Zoom Out and Optimal View: click a box and press the keys, and Backspace takes the key away.',
      'The toolbar, the status bar, the sidebar, the zoom, the keys, the formulas kept and the default look are kept with the program for next time.',
    ],
  },
  {
    id: 'formula-files',
    title: 'Formulas from files: MathML, ODF and MathType',
    body: [
      'Import Formula…, in the editor\'s Tools menu, reads the formula of a file into the editor: a LibreOffice Math formula (.odf) with its look, MathML (.mml), or MathType 3 (.xxx, .mtef, .eqn).',
      'Import MathML from Clipboard, or Paste MathML on the toolbar, takes a formula copied from another program as MathML. It stays MathML until TeX is typed in its place.',
      'Save as User-defined Formula keeps the TeX under a name, to put in again from the User-defined elements of any formula.',
      'The clipboard is read only when Import MathML from Clipboard or Paste MathML is chosen, and nothing is fetched from the network.',
    ],
  },
];
