// Small DOM helpers shared by every view.

export const $ = (selector, root = document) => root.querySelector(selector);

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

export function icon(name) {
  return `<svg class="icon" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;
}

// Shows or hides an inline message. An empty text hides the element.
export function setNotice(element, text = '', tone = 'info') {
  element.textContent = text;
  element.dataset.tone = tone;
  element.hidden = !text;
}

export function setBusy(button, busy) {
  button.disabled = busy;
  button.setAttribute('aria-busy', String(busy));
}

export function toast(message, tone = 'info') {
  const region = document.getElementById('toast-region');
  const item = document.createElement('div');
  item.className = `toast toast-${tone}`;
  item.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  item.textContent = message;
  region.appendChild(item);
  setTimeout(() => item.remove(), tone === 'error' ? 6500 : 3500);
}
