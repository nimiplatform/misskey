import { describe, expect, it } from 'vitest';
import {
  extractHashtagsFromMfm,
  parseMfm,
  sanitizeHexColor,
  stripMfmToPlainText,
} from '@/misskey/mfm';

describe('Misskey Flavored Markup (MFM) parser', () => {
  it('parses bold, spoilers, MFM functions, mentions, hashtags, URLs, and code blocks', () => {
    const input =
      'Hello **world** ?<secret>? $[fg.color=86b300 green] @sara@sharkey.example.org #Misskey https://misskey-hub.net';
    const nodes = parseMfm(input);

    expect(nodes.some((n) => n.type === 'bold')).toBe(true);
    expect(nodes.some((n) => n.type === 'spoiler')).toBe(true);
    expect(nodes.some((n) => n.type === 'fn' && n.name === 'fg')).toBe(true);
    expect(
      nodes.some(
        (n) => n.type === 'mention' && n.username === 'sara' && n.host === 'sharkey.example.org',
      ),
    ).toBe(true);
    expect(nodes.some((n) => n.type === 'hashtag' && n.tag === 'Misskey')).toBe(true);
    expect(nodes.some((n) => n.type === 'url' && n.url === 'https://misskey-hub.net')).toBe(true);

    expect(extractHashtagsFromMfm(input)).toEqual(['misskey']);
    expect(stripMfmToPlainText(input)).toContain('Hello world secret green');
    expect(sanitizeHexColor('86b300')).toBe('#86b300');
    expect(sanitizeHexColor('javascript:alert(1)')).toBeNull();
  });
});
