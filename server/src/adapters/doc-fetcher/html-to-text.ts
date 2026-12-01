/**
 * Minimal, linear-time HTML → text for linked documents. A single left-to-right
 * scan (no backtracking regexes, no recursion): hostile input costs O(n).
 */

const MAX_INPUT = 1024 * 1024;
const MAX_OUTPUT = 20 * 1024;
const DROP_TAGS = new Set(['script', 'style', 'nav', 'footer', 'header', 'svg']);
const BLOCK_TAGS = new Set([
  'p', 'div', 'br', 'li', 'ul', 'ol', 'tr', 'table', 'section', 'article', 'main',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'hr',
]);
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const amp = text.indexOf('&', i);
    if (amp === -1) return out + text.slice(i);
    out += text.slice(i, amp);
    // Entities are short: look only a few characters ahead (keeps the scan linear).
    let semi = -1;
    for (let j = amp + 1; j < text.length && j <= amp + 10; j++) {
      if (text[j] === ';') {
        semi = j;
        break;
      }
    }
    if (semi === -1) {
      out += '&';
      i = amp + 1;
      continue;
    }
    const name = text.slice(amp + 1, semi);
    let decoded: string | undefined;
    if (name.startsWith('#')) {
      const hex = name[1] === 'x' || name[1] === 'X';
      const digits = name.slice(hex ? 2 : 1);
      if (digits && (hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits)) {
        const cp = parseInt(digits, hex ? 16 : 10);
        if (cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) decoded = String.fromCodePoint(cp);
      }
    } else {
      decoded = NAMED[name.toLowerCase()];
    }
    if (decoded === undefined) {
      out += '&';
      i = amp + 1;
    } else {
      out += decoded;
      i = semi + 1;
    }
  }
  return out;
}

interface Tag {
  name: string;
  closing: boolean;
  end: number; // index just past `>`
}

/**
 * Finds the next `>` at or after a position. Remembers the last hit so a run of
 * unclosed `<a <a <a …` openers does not rescan the same stretch each time.
 */
function gtFinder(html: string): (from: number) => number {
  let cached = -2; // -2: not searched yet; -1: no `>` left
  return (from) => {
    // `from` only grows, so a hit at/after it (or a miss) is still the answer.
    if (cached === -1 || cached >= from) return cached;
    cached = html.indexOf('>', from);
    return cached;
  };
}

/** Reads a tag starting at `<`; null when it is not a tag or has no closing `>`. */
function readTag(html: string, start: number, nextGt: (from: number) => number): Tag | null {
  let i = start + 1;
  const closing = html[i] === '/';
  if (closing) i++;
  const nameStart = i;
  while (i < html.length && /[A-Za-z0-9]/.test(html[i]!)) i++;
  if (i === nameStart) return null;
  const name = html.slice(nameStart, i).toLowerCase();
  const gt = nextGt(i);
  return gt === -1 ? null : { name, closing, end: gt + 1 };
}

function stripTags(html: string): string {
  const nextGt = gtFinder(html);
  let out = '';
  let dropDepth = 0;
  let dropName = '';
  let i = 0;
  while (i < html.length && out.length < MAX_OUTPUT * 2) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      if (dropDepth === 0) out += html.slice(i);
      break;
    }
    if (dropDepth === 0) out += html.slice(i, lt);
    const tag = readTag(html, lt, nextGt);
    if (!tag) {
      if (dropDepth === 0) out += '<';
      i = lt + 1;
      continue;
    }
    if (dropDepth > 0) {
      if (tag.name === dropName) dropDepth += tag.closing ? -1 : 1;
    } else if (DROP_TAGS.has(tag.name) && !tag.closing) {
      dropDepth = 1;
      dropName = tag.name;
    } else if (BLOCK_TAGS.has(tag.name)) {
      out += '\n';
    }
    i = tag.end;
  }
  return out;
}

/** Inner HTML of the first `<main>`, else the first `<article>`; null when neither is present. */
function mainRegion(html: string): string | null {
  for (const name of ['main', 'article']) {
    const open = findOpen(html, name);
    if (open === null) continue;
    const close = html.indexOf(`</${name}`, open.end);
    return html.slice(open.end, close === -1 ? html.length : close);
  }
  return null;
}

function findOpen(html: string, name: string): Tag | null {
  const nextGt = gtFinder(html);
  let from = 0;
  while (from < html.length) {
    const lt = html.indexOf('<', from);
    if (lt === -1) return null;
    const tag = readTag(html, lt, nextGt);
    if (tag && !tag.closing && tag.name === name) return tag;
    from = tag ? tag.end : lt + 1;
  }
  return null;
}

export function htmlToText(html: string): string {
  const input = html.length > MAX_INPUT ? html.slice(0, MAX_INPUT) : html;
  const region = mainRegion(input) ?? input;
  const text = decodeEntities(stripTags(region))
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n')
    .trim();
  return text.length > MAX_OUTPUT ? text.slice(0, MAX_OUTPUT) : text;
}
