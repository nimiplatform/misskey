import { extractHashtagsFromMfm, stripMfmToPlainText } from './mfm';
import {
  normalizeStatus,
  normalizeVisibility,
  type Antenna,
  type ClipFolder,
  type MisskeyNote,
  type MisskeyWorkspaceState,
  type NoteAuthor,
  type NoteStatus,
  type NoteVisibility,
  type StudioTab,
} from './types';

export function normalizeKeywordList(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\n,;]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function matchesAntenna(note: MisskeyNote, antenna: Antenna): boolean {
  if (note.status !== 'published') return false;

  const corpusParts = [
    note.text,
    stripMfmToPlainText(note.text),
    note.cw ?? '',
    ...note.tags.map((tag) => `#${tag}`),
    ...note.tags,
    note.author.handle,
    note.author.displayName,
  ];
  const rawCorpus = corpusParts.join(' ');
  const haystack = antenna.caseSensitive ? rawCorpus : rawCorpus.toLowerCase();

  const normalizeKw = (kw: string) =>
    (antenna.caseSensitive ? kw : kw.toLowerCase()).trim();

  const excludes = antenna.excludeKeywords.map(normalizeKw).filter(Boolean);
  for (const ex of excludes) {
    if (haystack.includes(ex)) return false;
  }

  const includes = antenna.includeKeywords.map(normalizeKw).filter(Boolean);
  if (includes.length === 0) return true;

  return includes.some((inc) => haystack.includes(inc));
}

export function toggleNoteReaction(note: MisskeyNote, emoji: string): MisskeyNote {
  const key = emoji.trim();
  if (!key) return note;

  const alreadyReacted = note.myReactions.includes(key);
  const nextReactions: Record<string, number> = { ...note.reactions };
  let nextMyReactions: string[];

  if (alreadyReacted) {
    const current = nextReactions[key] ?? 1;
    if (current <= 1) {
      delete nextReactions[key];
    } else {
      nextReactions[key] = current - 1;
    }
    nextMyReactions = note.myReactions.filter((item) => item !== key);
  } else {
    nextReactions[key] = (nextReactions[key] ?? 0) + 1;
    nextMyReactions = [...note.myReactions, key];
  }

  return {
    ...note,
    reactions: nextReactions,
    myReactions: nextMyReactions,
  };
}

export function voteNotePoll(note: MisskeyNote, choiceId: string): MisskeyNote {
  if (!note.poll) return note;
  const targetExists = note.poll.choices.some((choice) => choice.id === choiceId);
  if (!targetExists) return note;

  if (note.poll.multiple) {
    const nextChoices = note.poll.choices.map((choice) => {
      if (choice.id !== choiceId) return choice;
      const wasVoted = Boolean(choice.voted);
      return {
        ...choice,
        voted: !wasVoted,
        votes: Math.max(0, choice.votes + (wasVoted ? -1 : 1)),
      };
    });
    return {
      ...note,
      poll: {
        ...note.poll,
        choices: nextChoices,
      },
    };
  }

  // Single-choice poll: clicking an already-selected choice keeps it; clicking another switches vote cleanly
  const currentChoice = note.poll.choices.find((choice) => choice.voted);
  if (currentChoice?.id === choiceId) {
    return note;
  }

  const nextChoices = note.poll.choices.map((choice) => {
    if (choice.id === choiceId) {
      return { ...choice, voted: true, votes: choice.votes + 1 };
    }
    if (choice.voted) {
      return { ...choice, voted: false, votes: Math.max(0, choice.votes - 1) };
    }
    return choice;
  });

  return {
    ...note,
    poll: {
      ...note.poll,
      choices: nextChoices,
    },
  };
}

export function toggleNoteRenote(note: MisskeyNote): MisskeyNote {
  const renoted = !note.renotedByMe;
  return {
    ...note,
    renotedByMe: renoted,
    renoteCount: Math.max(0, note.renoteCount + (renoted ? 1 : -1)),
  };
}

export function toggleNoteClip(note: MisskeyNote, clipId: string): MisskeyNote {
  const exists = note.clipIds.includes(clipId);
  return {
    ...note,
    clipIds: exists
      ? note.clipIds.filter((id) => id !== clipId)
      : [...note.clipIds, clipId],
  };
}

export interface TimelineFilterOptions {
  readonly tab: StudioTab;
  readonly activeAntenna?: Antenna | null;
  readonly activeClipId?: string | null;
  readonly searchQuery?: string;
  readonly activeHashtag?: string | null;
}

export function filterNotesForStudio(
  notes: readonly MisskeyNote[],
  options: TimelineFilterOptions,
): MisskeyNote[] {
  const sorted = [...notes].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  let scoped: MisskeyNote[];
  if (options.tab === 'drafts') {
    scoped = sorted.filter((note) => note.status === 'draft' || note.status === 'scheduled');
  } else if (options.tab === 'antennas') {
    scoped = options.activeAntenna
      ? sorted.filter((note) => matchesAntenna(note, options.activeAntenna!))
      : sorted.filter((note) => note.status === 'published');
  } else if (options.tab === 'clips') {
    scoped = options.activeClipId
      ? sorted.filter(
          (note) =>
            note.status === 'published' && note.clipIds.includes(options.activeClipId!),
        )
      : sorted.filter((note) => note.status === 'published' && note.clipIds.length > 0);
  } else {
    scoped = sorted.filter((note) => note.status === 'published');
  }

  if (options.activeHashtag) {
    const targetTag = options.activeHashtag.replace(/^#/, '').toLowerCase();
    scoped = scoped.filter((note) =>
      note.tags.some((tag) => tag.toLowerCase() === targetTag),
    );
  }

  const query = options.searchQuery?.trim().toLowerCase();
  if (query) {
    scoped = scoped.filter((note) => {
      const hay = [
        note.text,
        stripMfmToPlainText(note.text),
        note.cw ?? '',
        note.author.handle,
        note.author.displayName,
        ...note.tags.map((t) => `#${t}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });
  }

  return scoped;
}

export function computeTrendingHashtags(
  notes: readonly MisskeyNote[],
  limit = 10,
): { readonly tag: string; readonly count: number }[] {
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (note.status !== 'published') continue;
    for (const rawTag of note.tags) {
      const normalized = rawTag.replace(/^#/, '').toLowerCase();
      if (!normalized) continue;
      counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}

export function formatRelativeNoteTime(iso: string, nowMs = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.round((nowMs - ts) / 1000);
  if (diffSec < 0) {
    const minsAhead = Math.max(1, Math.round(Math.abs(diffSec) / 60));
    if (minsAhead < 60) return `in ${minsAhead}m`;
    const hoursAhead = Math.round(minsAhead / 60);
    if (hoursAhead < 24) return `in ${hoursAhead}h`;
    return `in ${Math.round(hoursAhead / 24)}d`;
  }
  if (diffSec < 45) return 'just now';
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d`;
  return new Date(ts).toISOString().slice(0, 10);
}

export function createNoteRecord(params: {
  readonly id?: string;
  readonly author: NoteAuthor;
  readonly text: string;
  readonly cw?: string;
  readonly visibility?: NoteVisibility;
  readonly status?: NoteStatus;
  readonly scheduledFor?: string;
  readonly tags?: readonly string[];
  readonly reactions?: Readonly<Record<string, number>>;
  readonly poll?: MisskeyNote['poll'];
  readonly mediaCard?: MisskeyNote['mediaCard'];
  readonly clipIds?: readonly string[];
  readonly aiGenerated?: boolean;
  readonly createdAt?: string;
}): MisskeyNote {
  const extractedTags = extractHashtagsFromMfm(params.text);
  const explicitTags = (params.tags ?? [])
    .map((tag) => tag.replace(/^#/, '').trim().toLowerCase())
    .filter(Boolean);
  const mergedTags = [...new Set([...extractedTags, ...explicitTags])];

  return {
    id: params.id ?? `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    author: params.author,
    text: params.text.trim(),
    cw: params.cw?.trim() || undefined,
    visibility: normalizeVisibility(params.visibility),
    status: normalizeStatus(params.status),
    scheduledFor: params.scheduledFor?.trim() || undefined,
    createdAt: params.createdAt ?? new Date().toISOString(),
    reactions: params.reactions ? { ...params.reactions } : {},
    myReactions: [],
    renoteCount: 0,
    renotedByMe: false,
    replyCount: 0,
    poll: params.poll,
    mediaCard: params.mediaCard,
    tags: mergedTags,
    clipIds: params.clipIds ? [...params.clipIds] : [],
    aiGenerated: params.aiGenerated ?? false,
  };
}

/**
 * Exports full workspace as an ActivityPub-compatible OrderedCollection JSON
 * with embedded lossless `misskeyStudio` backup for Antennas, Clips, and reactions.
 */
export function exportActivityPubArchiveJson(state: MisskeyWorkspaceState): string {
  const orderedItems = state.notes.map((note) => {
    const baseObject: Record<string, unknown> = {
      id: `https://${note.author.host}/notes/${note.id}`,
      type: note.poll ? 'Question' : 'Note',
      attributedTo: `https://${note.author.host}/users/${note.author.handle.replace(/^@/, '').split('@')[0]}`,
      published: note.createdAt,
      summary: note.cw ?? null,
      content: note.text,
      mediaType: 'text/x.misskeymarkdown',
      visibility: note.visibility,
      status: note.status,
      to:
        note.visibility === 'public'
          ? ['https://www.w3.org/ns/activitystreams#Public']
          : [`https://${note.author.host}/users/followers`],
      tag: note.tags.map((tag) => ({
        type: 'Hashtag',
        href: `https://${note.author.host}/tags/${encodeURIComponent(tag)}`,
        name: `#${tag}`,
      })),
      reactions: note.reactions,
    };

    if (note.poll) {
      const choiceKey = note.poll.multiple ? 'anyOf' : 'oneOf';
      baseObject[choiceKey] = note.poll.choices.map((choice) => ({
        type: 'Note',
        name: choice.text,
        replies: {
          type: 'Collection',
          totalItems: choice.votes,
        },
      }));
    }

    return baseObject;
  });

  const payload = {
    '@context': [
      'https://www.w3.org/ns/activitystreams',
      {
        misskey: 'https://misskey-hub.net/ns#',
        _misskey_content: 'misskey:_misskey_content',
      },
    ],
    id: `https://${state.profile.host}/users/${state.profile.handle.replace(/^@/, '').split('@')[0]}/outbox`,
    type: 'OrderedCollection',
    exportedAt: new Date().toISOString(),
    totalItems: orderedItems.length,
    orderedItems,
    misskeyStudio: {
      version: state.version,
      profile: state.profile,
      notes: state.notes,
      antennas: state.antennas,
      clips: state.clips,
    },
  };

  return JSON.stringify(payload, null, 2);
}

export interface ArchiveImportResult {
  readonly state: MisskeyWorkspaceState;
  readonly importedNotes: number;
  readonly importedAntennas: number;
  readonly importedClips: number;
}

export function importActivityPubArchiveJson(
  rawJson: string,
  current: MisskeyWorkspaceState,
): ArchiveImportResult {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Archive JSON must be an object.');
  }

  const existingNoteIds = new Set(current.notes.map((n) => n.id));
  const existingAntennaIds = new Set(current.antennas.map((a) => a.id));
  const existingClipIds = new Set(current.clips.map((c) => c.id));

  const addedNotes: MisskeyNote[] = [];
  const addedAntennas: Antenna[] = [];
  const addedClips: ClipFolder[] = [];

  // Preferred lossless Misskey Studio bundle
  const studio = parsed.misskeyStudio as Record<string, unknown> | undefined;
  if (studio && typeof studio === 'object') {
    if (Array.isArray(studio.antennas)) {
      for (const rawAnt of studio.antennas) {
        if (!rawAnt || typeof rawAnt !== 'object') continue;
        const obj = rawAnt as Record<string, unknown>;
        const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
        const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
        if (!id || !name || existingAntennaIds.has(id)) continue;
        existingAntennaIds.add(id);
        addedAntennas.push({
          id,
          name,
          description: typeof obj.description === 'string' ? obj.description : '',
          icon: typeof obj.icon === 'string' && obj.icon ? obj.icon : '📡',
          includeKeywords: Array.isArray(obj.includeKeywords)
            ? obj.includeKeywords.map(String).filter(Boolean)
            : [],
          excludeKeywords: Array.isArray(obj.excludeKeywords)
            ? obj.excludeKeywords.map(String).filter(Boolean)
            : [],
          caseSensitive: Boolean(obj.caseSensitive),
        });
      }
    }

    if (Array.isArray(studio.clips)) {
      for (const rawClip of studio.clips) {
        if (!rawClip || typeof rawClip !== 'object') continue;
        const obj = rawClip as Record<string, unknown>;
        const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
        const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
        if (!id || !name || existingClipIds.has(id)) continue;
        existingClipIds.add(id);
        addedClips.push({
          id,
          name,
          description: typeof obj.description === 'string' ? obj.description : '',
          accent: typeof obj.accent === 'string' && obj.accent ? obj.accent : '#86b300',
          icon: typeof obj.icon === 'string' && obj.icon ? obj.icon : '📎',
          isPublic: obj.isPublic !== false,
          createdAt:
            typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
        });
      }
    }

    if (Array.isArray(studio.notes)) {
      for (const rawNote of studio.notes) {
        if (!rawNote || typeof rawNote !== 'object') continue;
        const obj = rawNote as Record<string, unknown>;
        const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
        const text = typeof obj.text === 'string' ? obj.text.trim() : '';
        if (!id || !text || existingNoteIds.has(id)) continue;
        existingNoteIds.add(id);
        const authorObj = (obj.author ?? {}) as Record<string, unknown>;
        addedNotes.push(
          createNoteRecord({
            id,
            text,
            cw: typeof obj.cw === 'string' ? obj.cw : undefined,
            visibility: normalizeVisibility(obj.visibility),
            status: normalizeStatus(obj.status),
            scheduledFor:
              typeof obj.scheduledFor === 'string' ? obj.scheduledFor : undefined,
            createdAt:
              typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
            tags: Array.isArray(obj.tags) ? obj.tags.map(String) : undefined,
            reactions:
              obj.reactions && typeof obj.reactions === 'object' && !Array.isArray(obj.reactions)
                ? (obj.reactions as Record<string, number>)
                : {},
            clipIds: Array.isArray(obj.clipIds) ? obj.clipIds.map(String) : [],
            aiGenerated: Boolean(obj.aiGenerated),
            poll:
              obj.poll && typeof obj.poll === 'object'
                ? (obj.poll as MisskeyNote['poll'])
                : undefined,
            mediaCard:
              obj.mediaCard && typeof obj.mediaCard === 'object'
                ? (obj.mediaCard as MisskeyNote['mediaCard'])
                : undefined,
            author: {
              handle:
                typeof authorObj.handle === 'string'
                  ? authorObj.handle
                  : current.profile.handle,
              displayName:
                typeof authorObj.displayName === 'string'
                  ? authorObj.displayName
                  : current.profile.displayName,
              avatarEmoji:
                typeof authorObj.avatarEmoji === 'string' ? authorObj.avatarEmoji : '🌿',
              avatarBg:
                typeof authorObj.avatarBg === 'string' ? authorObj.avatarBg : '#86b300',
              host:
                typeof authorObj.host === 'string'
                  ? authorObj.host
                  : current.profile.host,
              isLocal: Boolean(authorObj.isLocal),
              roleBadge:
                typeof authorObj.roleBadge === 'string' ? authorObj.roleBadge : undefined,
            },
          }),
        );
      }
    }
  }

  // Also support standard ActivityPub OrderedCollection `orderedItems`
  if (addedNotes.length === 0 && Array.isArray(parsed.orderedItems)) {
    for (let idx = 0; idx < parsed.orderedItems.length; idx += 1) {
      const item = parsed.orderedItems[idx];
      if (!item || typeof item !== 'object') continue;
      const rawItem = item as Record<string, unknown>;
      const obj =
        rawItem.object && typeof rawItem.object === 'object'
          ? (rawItem.object as Record<string, unknown>)
          : rawItem;

      const rawId =
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.split('/').pop() || `ap-${idx}-${Date.now()}`
          : `ap-${idx}-${Date.now()}`;
      if (existingNoteIds.has(rawId)) continue;

      const content =
        typeof obj._misskey_content === 'string'
          ? obj._misskey_content
          : typeof obj.content === 'string'
            ? obj.content.replace(/<[^>]+>/g, '').trim()
            : '';
      if (!content) continue;

      const tagList: string[] = [];
      if (Array.isArray(obj.tag)) {
        for (const tagEntry of obj.tag) {
          if (tagEntry && typeof tagEntry === 'object') {
            const name = (tagEntry as Record<string, unknown>).name;
            if (typeof name === 'string' && name.trim()) {
              tagList.push(name.replace(/^#/, '').trim().toLowerCase());
            }
          }
        }
      }

      existingNoteIds.add(rawId);
      addedNotes.push(
        createNoteRecord({
          id: rawId,
          text: content,
          cw: typeof obj.summary === 'string' ? obj.summary : undefined,
          visibility: normalizeVisibility(obj.visibility),
          status: normalizeStatus(obj.status),
          createdAt:
            typeof obj.published === 'string' ? obj.published : new Date().toISOString(),
          tags: tagList,
          author: {
            handle: current.profile.handle,
            displayName: current.profile.displayName,
            avatarEmoji: current.profile.avatarEmoji,
            avatarBg: current.profile.avatarBg,
            host: current.profile.host,
            isLocal: true,
          },
        }),
      );
    }
  }

  return {
    state: {
      ...current,
      notes: [...addedNotes, ...current.notes],
      antennas: [...current.antennas, ...addedAntennas],
      clips: [...current.clips, ...addedClips],
    },
    importedNotes: addedNotes.length,
    importedAntennas: addedAntennas.length,
    importedClips: addedClips.length,
  };
}

export function exportMarkdownArchive(state: MisskeyWorkspaceState): string {
  const lines: string[] = [
    `# Misskey Local Studio Archive — ${state.profile.displayName} (${state.profile.handle})`,
    '',
    `- Exported: ${new Date().toISOString()}`,
    `- Notes: ${state.notes.length}`,
    `- Antennas: ${state.antennas.map((a) => a.name).join(', ') || 'None'}`,
    `- Clips: ${state.clips.map((c) => c.name).join(', ') || 'None'}`,
    '',
  ];

  for (const note of state.notes) {
    lines.push('---');
    lines.push(`## ${note.id}`);
    lines.push(`- Author: ${note.author.displayName} (${note.author.handle})`);
    lines.push(`- Created: ${note.createdAt}`);
    lines.push(`- Visibility: ${note.visibility}`);
    lines.push(`- Status: ${note.status}`);
    if (note.cw) lines.push(`- CW: ${note.cw}`);
    if (note.tags.length > 0) {
      lines.push(`- Tags: ${note.tags.map((t) => `#${t}`).join(' ')}`);
    }
    const reactionEntries = Object.entries(note.reactions);
    if (reactionEntries.length > 0) {
      lines.push(
        `- Reactions: ${reactionEntries.map(([emoji, count]) => `${emoji} ${count}`).join(', ')}`,
      );
    }
    lines.push('');
    lines.push(note.text);
    if (note.poll) {
      lines.push('');
      lines.push('**Poll:**');
      for (const choice of note.poll.choices) {
        lines.push(`- [ ] ${choice.text} (${choice.votes} votes)`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function importMarkdownArchive(
  markdown: string,
  current: MisskeyWorkspaceState,
): { readonly state: MisskeyWorkspaceState; readonly importedNotes: number } {
  const sections = markdown
    .split(/\r?\n---\r?\n/)
    .map((section) => section.trim())
    .filter(Boolean);

  const existingIds = new Set(current.notes.map((n) => n.id));
  const imported: MisskeyNote[] = [];

  for (let idx = 0; idx < sections.length; idx += 1) {
    const section = sections[idx];
    if (section.startsWith('# Misskey Local Studio Archive')) continue;

    const lines = section.split(/\r?\n/);
    let id = `md-note-${Date.now()}-${idx}`;
    let createdAt = new Date().toISOString();
    let visibility: NoteVisibility = 'public';
    let status: NoteStatus = 'published';
    let cw: string | undefined;
    const bodyLines: string[] = [];
    let inMeta = true;

    for (const line of lines) {
      if (inMeta && /^##\s+/.test(line)) {
        const parsedId = line.replace(/^##\s+/, '').trim();
        if (parsedId) id = parsedId;
        continue;
      }
      if (inMeta && /^-\s+Created:\s*/i.test(line)) {
        const val = line.replace(/^-\s+Created:\s*/i, '').trim();
        if (!Number.isNaN(Date.parse(val))) createdAt = val;
        continue;
      }
      if (inMeta && /^-\s+Visibility:\s*/i.test(line)) {
        visibility = normalizeVisibility(line.replace(/^-\s+Visibility:\s*/i, '').trim());
        continue;
      }
      if (inMeta && /^-\s+Status:\s*/i.test(line)) {
        status = normalizeStatus(line.replace(/^-\s+Status:\s*/i, '').trim());
        continue;
      }
      if (inMeta && /^-\s+CW:\s*/i.test(line)) {
        cw = line.replace(/^-\s+CW:\s*/i, '').trim() || undefined;
        continue;
      }
      if (
        inMeta &&
        (/^-\s+Author:/i.test(line) ||
          /^-\s+Tags:/i.test(line) ||
          /^-\s+Reactions:/i.test(line))
      ) {
        continue;
      }
      if (inMeta && line.trim() === '') {
        inMeta = false;
        continue;
      }
      inMeta = false;
      if (line.trim() === '**Poll:**' || /^-\s+\[[ x]\]\s+/.test(line)) {
        continue;
      }
      bodyLines.push(line);
    }

    const bodyText = bodyLines.join('\n').trim();
    if (!bodyText || existingIds.has(id)) continue;

    existingIds.add(id);
    imported.push(
      createNoteRecord({
        id,
        text: bodyText,
        cw,
        visibility,
        status,
        createdAt,
        author: {
          handle: current.profile.handle,
          displayName: current.profile.displayName,
          avatarEmoji: current.profile.avatarEmoji,
          avatarBg: current.profile.avatarBg,
          host: current.profile.host,
          isLocal: true,
        },
      }),
    );
  }

  return {
    state: {
      ...current,
      notes: [...imported, ...current.notes],
    },
    importedNotes: imported.length,
  };
}
