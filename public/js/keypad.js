// Large touch keypad bound to a text input. Physical keyboards still type directly.
export function buildKeypad(container, input, { colon = false, dot = false, maxLength = 8, onChange } = {}) {
  container.replaceChildren();
  container.classList.add('keypad');
  if (colon) {
    // Quick minute prefixes for times: tap 1: then 30 for 1:30.
    const quick = document.createElement('div');
    quick.className = 'quick';
    for (const prefix of ['0:', '1:', '2:', '3:']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = prefix;
      b.setAttribute('aria-label', `Start with ${prefix[0]} minutes`);
      b.addEventListener('click', () => {
        input.value = prefix;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        onChange?.(input.value);
      });
      quick.append(b);
    }
    container.append(quick);
  }
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', colon ? ':' : dot ? '.' : '', '0', '⌫'];
  for (const key of keys) {
    const b = document.createElement('button');
    b.type = 'button';
    if (!key) { b.disabled = true; b.className = 'blank'; b.setAttribute('aria-hidden', 'true'); b.tabIndex = -1; container.append(b); continue; }
    b.textContent = key;
    if (key === '⌫') b.setAttribute('aria-label', 'Delete');
    b.addEventListener('click', () => {
      input.value = key === '⌫' ? input.value.slice(0, -1) : (input.value + key).slice(0, maxLength);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      onChange?.(input.value);
    });
    container.append(b);
  }
}
