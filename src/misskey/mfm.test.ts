import { describe, expect, it } from 'vitest';
import {
  extractHashtagsFromMfm,
  parseMfm,
  sanitizeHexColor,
  stripMfmToPlainText,
} from './mfm';

describe('MFM Parser & Utilities', () => {
  it('parses bold, italic, strike, inline code, spoilers, hashtags, mentions, and URLs', () => {
    const ast = parseMfm(
      'Hello **Misskey** *studio* ~~old~~ `const x = 1` ?<secret hint>? @syuilo@misskey.io #Fediverse https://misskey-hub.net',
    );

    expect(ast.some((n) => n.type === 'bold')).toBe(true);
    expect(ast.some((n) => n.type === 'italic')).toBe(true);
    expect(ast.some((n) => n.type === 'strike')).toBe(true);
    expect(ast.some((n) => n.type === 'inlineCode' && n.code === 'const x = 1')).toBe(true);
    expect(ast.some((n) => n.type === 'spoiler')).toBe(true);
    expect(
      ast.some(
        (n) =>
          n.type === 'mention' &&
          n.username === 'syuilo' &&
          n.host === 'misskey.io',
      ),
    ).toBe(true);
    expect(ast.some((n) => n.type === 'hashtag' && n.tag === 'Fediverse')).toBe(true);
    expect(ast.some((n) => n.type === 'url' && n.url === 'https://misskey-hub.net')).toBe(
      true,
    );
  });

  it('parses MFM functions including fg.color, jelly, shake, sparkle, and nested children', () => {
    const ast = parseMfm(
      '$[fg.color=86b300 $[sparkle neon **lime**]] $[jelly bounce] $[shake jitter]',
    );

    const fns = ast.filter((n) => n.type === 'fn');
    expect(fns).toHaveLength(3);

    const fgFn = fns[0];
    expect(fgFn.type === 'fn' && fgFn.name).toBe('fg');
    expect(fgFn.type === 'fn' && fgFn.args.color).toBe('86b300');
    expect(fgFn.type === 'fn' && fgFn.children[0]?.type).toBe('fn');

    const jellyFn = fns[1];
    expect(jellyFn.type === 'fn' && jellyFn.name).toBe('jelly');

    const shakeFn = fns[2];
    expect(shakeFn.type === 'fn' && shakeFn.name).toBe('shake');
  });

  it('parses fenced code blocks and blockquotes without swallowing surrounding lines', () => {
    const ast = parseMfm(
      '> Cozy Fediverse cafe\n```ts\nconst ok = true;\n```\nDone #MFM',
    );

    expect(ast.some((n) => n.type === 'quote')).toBe(true);
    expect(
      ast.some(
        (n) => n.type === 'codeBlock' && n.lang === 'ts' && n.code === 'const ok = true;',
      ),
    ).toBe(true);
    expect(ast.some((n) => n.type === 'hashtag' && n.tag === 'MFM')).toBe(true);
  });

  it('extracts lowercase unique hashtags and ignores hashtags inside code blocks', () => {
    const tags = extractHashtagsFromMfm(
      'Loving #Misskey and #misskey + #MFM!\n```js\n// #notATag\n```\n`#inlineNotTag` #Fediverse',
    );
    expect(tags).toEqual(['misskey', 'mfm', 'fediverse']);
  });

  it('strips MFM functions and formatting into readable plain text and sanitizes hex colors', () => {
    const plain = stripMfmToPlainText(
      '$[sparkle ✨ **Hello**] $[fg.color=86b300 lime] ?<hidden>? #MFM',
    );
    expect(plain).toBe('✨ Hello lime hidden #MFM');

    expect(sanitizeHexColor('86b300')).toBe('#86b300');
    expect(sanitizeHexColor('#9cc900')).toBe('#9cc900');
    expect(sanitizeHexColor('abc')).toBe('#abc');
    expect(sanitizeHexColor('javascript:alert(1)')).toBeNull();
  });
});
