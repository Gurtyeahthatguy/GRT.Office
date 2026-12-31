/** Help › What's This?: the next click on a button or field says what it is, instead of doing it. */

/** Starts the mode; Esc or a click anywhere ends it. */
export function whatsThis(doc = document) {
  if (doc.body.classList.contains('whats-this')) return;
  doc.body.classList.add('whats-this');
  const bubble = doc.createElement('div');
  bubble.className = 'whats-this-bubble';
  bubble.setAttribute('role', 'status');
  const end = () => {
    doc.body.classList.remove('whats-this');
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKey, true);
  };
  const onKey = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    end();
  };
  const onClick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    end();
    const target = event.target.closest?.('[data-help], [title], [aria-label], button, input, select, label, [role]');
    const text = target ? describe(target) : '';
    if (!text) return;
    bubble.textContent = text;
    doc.body.append(bubble);
    const box = target.getBoundingClientRect();
    bubble.style.left = `${Math.max(4, Math.min(box.left, doc.defaultView.innerWidth - 320))}px`;
    bubble.style.top = `${Math.min(box.bottom + 6, doc.defaultView.innerHeight - 60)}px`;
    const gone = () => { bubble.remove(); doc.removeEventListener('pointerdown', gone, true); doc.removeEventListener('keydown', gone, true); };
    setTimeout(() => { doc.addEventListener('pointerdown', gone, true); doc.addEventListener('keydown', gone, true); }, 0);
  };
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKey, true);
}

/** What an element says it is: its help, its tooltip or its name, and its shortcut when it shows one. */
export function describe(element) {
  const own = element.dataset?.help || element.getAttribute('title') || element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 120) || '';
  const keys = element.getAttribute('aria-keyshortcuts');
  return keys && !own.includes(keys) ? `${own} (${keys})` : own;
}
