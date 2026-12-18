export type MfmNode =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'newline' }
  | { readonly type: 'bold'; readonly children: readonly MfmNode[] }
  | { readonly type: 'italic'; readonly children: readonly MfmNode[] }
  | { readonly type: 'strike'; readonly children: readonly MfmNode[] }
  | { readonly type: 'inlineCode'; readonly code: string }
  | { readonly type: 'codeBlock'; readonly code: string; readonly lang?: string }
  | { readonly type: 'quote'; readonly children: readonly MfmNode[] }
  | { readonly type: 'spoiler'; readonly children: readonly MfmNode[] }
  | { readonly type: 'hashtag'; readonly tag: string }
  | { readonly type: 'mention'; readonly username: string; readonly host?: string; readonly raw: string }
  | { readonly type: 'url'; readonly url: string }
  | {
      readonly type: 'fn';
      readonly name: string;
      readonly args: Readonly<Record<string, string | true>>;
      readonly children: readonly MfmNode[];
    };

const MAX_MFM_DEPTH = 12;

export function sanitizeHexColor(raw: string | true | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned) || /^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`;
  }
  return null;
}

function parseFnHeader(header: string): {
  name: string;
  args: Record<string, string | true>;
} | null {
  const dotIdx = header.indexOf('.');
  const name = (dotIdx === -1 ? header : header.slice(0, dotIdx)).trim();
  if (!/^[a-zA-Z0-9_]+$/.test(name)) return null;

  const args: Record<string, string | true> = {};
  if (dotIdx !== -1) {
    const rawArgs = header.slice(dotIdx + 1).split(',');
    for (const part of rawArgs) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) {
        if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
          args[trimmed] = true;
        }
      } else {
        const key = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim();
        if (/^[a-zA-Z0-9_-]+$/.test(key) && val.length > 0) {
          args[key] = val;
        }
      }
    }
  }

  return { name, args };
}

function findMatchingBracket(input: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '[' && input[i - 1] === '$') {
      depth += 1;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseInlineMfm(input: string, depth: number): MfmNode[] {
  if (!input) return [];
  if (depth >= MAX_MFM_DEPTH) {
    return [{ type: 'text', text: input }];
  }

  const nodes: MfmNode[] = [];
  let textBuf = '';
  let i = 0;

  const flushText = () => {
    if (textBuf) {
      nodes.push({ type: 'text', text: textBuf });
      textBuf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];
    const rest = input.slice(i);

    // Newline
    if (ch === '\n') {
      flushText();
      nodes.push({ type: 'newline' });
      i += 1;
      continue;
    }

    // MFM function: $[fn.arg=val content]
    if (ch === '$' && input[i + 1] === '[') {
      const closeIdx = findMatchingBracket(input, i + 1);
      if (closeIdx !== -1) {
        const inside = input.slice(i + 2, closeIdx);
        const spaceIdx = inside.search(/\s/);
        if (spaceIdx > 0) {
          const header = inside.slice(0, spaceIdx);
          const body = inside.slice(spaceIdx + 1);
          const parsedHeader = parseFnHeader(header);
          if (parsedHeader && body.length > 0) {
            flushText();
            nodes.push({
              type: 'fn',
              name: parsedHeader.name,
              args: parsedHeader.args,
              children: parseInlineMfm(body, depth + 1),
            });
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }

    // Inline code: `code`
    if (ch === '`') {
      const endTick = input.indexOf('`', i + 1);
      if (endTick > i + 1 && !input.slice(i + 1, endTick).includes('\n')) {
        flushText();
        nodes.push({
          type: 'inlineCode',
          code: input.slice(i + 1, endTick),
        });
        i = endTick + 1;
        continue;
      }
    }

    // Spoiler: ?<hidden>?
    if (ch === '?' && input[i + 1] === '<') {
      const closeSpoiler = input.indexOf('>?', i + 2);
      if (closeSpoiler > i + 2) {
        const inner = input.slice(i + 2, closeSpoiler);
        flushText();
        nodes.push({
          type: 'spoiler',
          children: parseInlineMfm(inner, depth + 1),
        });
        i = closeSpoiler + 2;
        continue;
      }
    }

    // Bold: **text**
    if (ch === '*' && input[i + 1] === '*') {
      const closeBold = input.indexOf('**', i + 2);
      if (closeBold > i + 2) {
        const inner = input.slice(i + 2, closeBold);
        if (!inner.startsWith(' ') && !inner.endsWith(' ')) {
          flushText();
          nodes.push({
            type: 'bold',
            children: parseInlineMfm(inner, depth + 1),
          });
          i = closeBold + 2;
          continue;
        }
      }
    }

    // Strikethrough: ~~text~~
    if (ch === '~' && input[i + 1] === '~') {
      const closeStrike = input.indexOf('~~', i + 2);
      if (closeStrike > i + 2) {
        const inner = input.slice(i + 2, closeStrike);
        flushText();
        nodes.push({
          type: 'strike',
          children: parseInlineMfm(inner, depth + 1),
        });
        i = closeStrike + 2;
        continue;
      }
    }

    // Italic: *text* or _text_
    if ((ch === '*' || ch === '_') && (i === 0 || /[\s([{'"“‘]/.test(input[i - 1]))) {
      const closeItalic = input.indexOf(ch, i + 1);
      if (closeItalic > i + 1) {
        const inner = input.slice(i + 1, closeItalic);
        if (
          inner.length > 0 &&
          !inner.startsWith(' ') &&
          !inner.endsWith(' ') &&
          !inner.includes('\n') &&
          !(ch === '*' && inner.includes('*'))
        ) {
          const afterChar = input[closeItalic + 1];
          if (!afterChar || !/[a-zA-Z0-9_]/.test(afterChar)) {
            flushText();
            nodes.push({
              type: 'italic',
              children: parseInlineMfm(inner, depth + 1),
            });
            i = closeItalic + 1;
            continue;
          }
        }
      }
    }

    // URLs: https://... or http://...
    if (rest.startsWith('https://') || rest.startsWith('http://')) {
      const urlMatch = /^https?:\/\/[^\s<>"')}\]]+/.exec(rest);
      if (urlMatch) {
        const cleanUrl = urlMatch[0].replace(/[.,;:!?]+$/, '');
        if (cleanUrl.length > 8) {
          flushText();
          nodes.push({ type: 'url', url: cleanUrl });
          i += cleanUrl.length;
          continue;
        }
      }
    }

    // Mentions: @user or @user@host.tld
    if (ch === '@' && (i === 0 || /[\s([{'",;:]/.test(input[i - 1]))) {
      const mentionMatch = /^@([a-zA-Z0-9_.-]{1,40})(?:@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,}))?/.exec(
        rest,
      );
      if (mentionMatch) {
        flushText();
        nodes.push({
          type: 'mention',
          username: mentionMatch[1],
          host: mentionMatch[2],
          raw: mentionMatch[0],
        });
        i += mentionMatch[0].length;
        continue;
      }
    }

    // Hashtags: #tag (Unicode letters/numbers/underscores/hyphens)
    if (ch === '#' && (i === 0 || /[\s([{'",;:]/.test(input[i - 1]))) {
      const tagMatch = /^#([\p{L}\p{N}_][\p{L}\p{N}_-]{0,48})/u.exec(rest);
      if (tagMatch && !/^[0-9]+$/.test(tagMatch[1])) {
        flushText();
        nodes.push({
          type: 'hashtag',
          tag: tagMatch[1],
        });
        i += tagMatch[0].length;
        continue;
      }
    }

    textBuf += ch;
    i += 1;
  }

  flushText();
  return nodes;
}

/**
 * Parses Misskey Flavored Markup (MFM) into a structured AST supporting
 * fenced code blocks, blockquotes, MFM functions ($[fg.color=...], $[jelly], $[shake], $[sparkle], etc.),
 * spoilers (?<...>? ), bold, italic, strike, inline code, hashtags, mentions, and URLs.
 */
export function parseMfm(input: string): MfmNode[] {
  const normalized = input.replace(/\r\n?/g, '\n');
  if (!normalized) return [];

  const nodes: MfmNode[] = [];
  const lines = normalized.split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block: ```lang
    const fenceOpen = /^```([a-zA-Z0-9_+-]*)\s*$/.exec(line);
    if (fenceOpen) {
      const lang = fenceOpen[1] || undefined;
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        if (/^```\s*$/.test(lines[i])) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      if (closed || codeLines.length > 0) {
        nodes.push({
          type: 'codeBlock',
          lang,
          code: codeLines.join('\n'),
        });
        continue;
      }
    }

    // Blockquote lines: > text
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      nodes.push({
        type: 'quote',
        children: parseInlineMfm(quoteLines.join('\n'), 1),
      });
      continue;
    }

    // Collect contiguous regular text lines up to next code fence or blockquote
    const textLines: string[] = [];
    while (
      i < lines.length &&
      !/^```([a-zA-Z0-9_+-]*)\s*$/.test(lines[i]) &&
      !/^>\s?/.test(lines[i])
    ) {
      textLines.push(lines[i]);
      i += 1;
    }

    if (textLines.length > 0) {
      const inlineNodes = parseInlineMfm(textLines.join('\n'), 0);
      nodes.push(...inlineNodes);
      if (i < lines.length) {
        nodes.push({ type: 'newline' });
      }
    }
  }

  return nodes;
}

function collectHashtags(nodes: readonly MfmNode[], out: Set<string>): void {
  for (const node of nodes) {
    if (node.type === 'hashtag') {
      out.add(node.tag.toLowerCase());
    } else if ('children' in node) {
      collectHashtags(node.children, out);
    }
  }
}

export function extractHashtagsFromMfm(input: string): string[] {
  const tags = new Set<string>();
  collectHashtags(parseMfm(input), tags);
  return [...tags];
}

function flattenNodesToPlainText(nodes: readonly MfmNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.text;
        case 'newline':
          return '\n';
        case 'inlineCode':
          return node.code;
        case 'codeBlock':
          return node.code;
        case 'hashtag':
          return `#${node.tag}`;
        case 'mention':
          return node.raw;
        case 'url':
          return node.url;
        case 'bold':
        case 'italic':
        case 'strike':
        case 'quote':
        case 'spoiler':
        case 'fn':
          return flattenNodesToPlainText(node.children);
      }
    })
    .join('');
}

export function stripMfmToPlainText(input: string): string {
  return flattenNodesToPlainText(parseMfm(input)).trim();
}
