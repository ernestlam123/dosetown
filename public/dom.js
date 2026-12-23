// Small helpers. Text always goes in as text, never as HTML.
export const $ = (id) => document.getElementById(id);

export function el(tag, className = '', ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';
export function icon(name, label = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'icon');
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

// Label text with hidden words drawn as black bars and the two icons drawn the same on every device.
export function labelText(text) {
  const out = document.createDocumentFragment();
  text.split('\n').forEach((line, i) => {
    if (i) out.append(el('br'));
    for (const part of line.split(/([▢☀☾])/)) {
      if (part === '▢') out.append(el('span', 'hid', el('span', 'sr-only', ' hidden word ')));
      else if (part === '☀') out.append(icon('sun', 'sun'));
      else if (part === '☾') out.append(icon('moon', 'moon'));
      else if (part) out.append(part);
    }
  });
  return out;
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const versionName = (i) => (i === 0 ? 'Original' : `Rewrite ${i}`);
export const niceDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const curly = (text) => text.replace(/"([^"]*)"/g, '“$1”');
