/** Cut, Copy and Paste from buttons and menus: the first two as the keys do, Paste through the program, which reads the clipboard only when asked. */

const invoke = (...args) => window.__TAURI__.core.invoke(...args);

/** Puts text, and its HTML when given, on the clipboard through the program, as the webview lets no page do; false when it cannot. */
export async function writeClipboard(text, html = null) {
  try {
    await invoke('clipboard_write', { text, html });
    return true;
  } catch {
    return writeByCommand(text, html);
  }
}

/** The page's own copy, for Windows, where the program writes no clipboard and the webview takes the command from a click; false when refused. */
function writeByCommand(text, html) {
  let written = false;
  const give = (event) => {
    event.stopImmediatePropagation();
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    if (html) event.clipboardData.setData('text/html', html);
    written = true;
  };
  window.addEventListener('copy', give, true);
  try {
    return Boolean(document.execCommand?.('copy')) && written;
  } catch {
    return false;
  } finally {
    window.removeEventListener('copy', give, true);
  }
}

/** The text and HTML of what is selected in the page or in a field. */
function selectedText(target) {
  if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.selectionStart !== null)) {
    return { text: target.value.slice(target.selectionStart, target.selectionEnd), html: '' };
  }
  const selection = document.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return { text: '', html: '' };
  const holder = document.createElement('div');
  holder.append(selection.getRangeAt(0).cloneContents());
  return { text: selection.toString(), html: holder.innerHTML };
}

/**
 * Cut or copy what is chosen, through the same handlers Ctrl+X and Ctrl+C reach; without one, the text selected.
 * The webview refuses both commands from a menu or a button, so the program puts on the clipboard what the handlers gave.
 */
export async function cutOrCopy(kind) {
  const target = document.activeElement ?? document.body;
  const ask = (name) => {
    const data = new DataTransfer();
    const event = new ClipboardEvent(name, { clipboardData: data, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented ? data : null;
  };
  // A cut takes the text out as it is asked, so the copy is put away first and the cut only follows when it is.
  const data = ask('copy');
  if (data) {
    const [text, html] = [data.getData('text/plain'), data.getData('text/html')];
    const done = text || html ? await writeClipboard(text, html || null) : false;
    if (done && kind === 'cut') ask('cut');
    return done;
  }
  const { text, html } = selectedText(target);
  if (!text) return false;
  const done = await writeClipboard(text, html || null);
  if (done && kind === 'cut') document.execCommand('delete');
  return done;
}

/** Pastes into whatever has the focus, as Ctrl+V would: the clipboard's HTML and text handed to the page's own paste. */
export async function paste(target = document.activeElement ?? document.body) {
  const { text, html, picture } = await invoke('clipboard_read');
  if (!text && !html && !picture) return false;
  const data = new DataTransfer();
  if (html) data.setData('text/html', html);
  if (text) data.setData('text/plain', text);
  target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  return true;
}

/** The picture on the clipboard when it holds nothing else, as a PNG's bytes: the webview gives a page none of it. */
export async function clipboardPicture() {
  const { picture } = await invoke('clipboard_read');
  return picture ? Uint8Array.from(atob(picture), (c) => c.charCodeAt(0)) : null;
}

/** The three items, as Edit menus list them; the keys are shown, and left to the program as before. */
export function clipboardItems({ beforePaste = () => {} } = {}) {
  return [
    { label: 'Cut', keys: 'Ctrl+X', run: () => cutOrCopy('cut') },
    { label: 'Copy', keys: 'Ctrl+C', run: () => cutOrCopy('copy') },
    { label: 'Paste', keys: 'Ctrl+V', run: async () => { const target = beforePaste() ?? document.activeElement; await paste(target ?? undefined); } },
  ];
}
