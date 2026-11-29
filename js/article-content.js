// One safe text renderer for the public article and the owner's preview.
export function articleContent(text, target) {
  target.replaceChildren();
  for (const block of String(text || '').trim().split(/\n\s*\n/).filter(Boolean)) {
    const lines = block.split('\n');
    if (lines.every(line => /^[-*] /.test(line))) {
      const list = document.createElement('ul');
      for (const line of lines) {
        const item = document.createElement('li');
        item.textContent = line.slice(2);
        list.append(item);
      }
      target.append(list);
    } else {
      const heading = block.startsWith('## ');
      const quote = block.startsWith('> ');
      const el = document.createElement(heading ? 'h3' : quote ? 'blockquote' : 'p');
      el.textContent = block.slice(heading ? 3 : quote ? 2 : 0);
      target.append(el);
    }
  }
}

export const readingMinutes = text => Math.max(1, Math.ceil(String(text || '').trim().split(/\s+/).filter(Boolean).length / 200));
