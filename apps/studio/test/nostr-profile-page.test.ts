import { describe, expect, it } from 'vitest';
import type { NostrEvent } from '@wubl/nostr';
import { editFollows } from '../src/nostr/follow-list.ts';
import { latestArticle, latestNote, profileFields } from '../src/nostr/person-read.ts';

const me = 'a'.repeat(64), them = 'b'.repeat(64), other = 'c'.repeat(64);
const list = (tags: string[][], content = '{"wss://r.example/":{"read":true}}', created_at = 100): NostrEvent =>
  ({ id: 'e'.repeat(64), sig: 'f'.repeat(128), pubkey: me, kind: 3, created_at, tags, content });
const ev = (kind: number, content: string, tags: string[][] = [], created_at = 100, id = String(kind).padEnd(64, '0')): NostrEvent =>
  ({ id, sig: 'f'.repeat(128), pubkey: them, kind, created_at, tags, content });

describe('FOLLOW changes one p tag and keeps the rest of the list', () => {
  const base = { owner: me, target: them, answered: 2, now: 50 };
  it('adds the person, keeps relay hints, pet names, other tags and content, and moves time forward', () => {
    const prev = list([['p', other, 'wss://hint.example/', 'carol'], ['t', 'music']]);
    const r = editFollows({ ...base, follow: true, newest: prev });
    expect(r.ok && r.event).toEqual({ pubkey: me, kind: 3, created_at: 101, content: prev.content, tags: [['p', other, 'wss://hint.example/', 'carol'], ['t', 'music'], ['p', them]] });
  });
  it('removes only that person on UNFOLLOW', () => {
    const r = editFollows({ ...base, follow: false, newest: list([['p', them, 'wss://x.example/'], ['p', other]]) });
    expect(r.ok && r.event.tags).toEqual([['p', other]]);
  });
  it('never replaces a list it could not read', () => {
    expect(editFollows({ ...base, follow: true, newest: null, answered: 0 })).toMatchObject({ ok: false, text: 'none of your relays answered · nothing changed' });
    expect(editFollows({ ...base, follow: true, newest: null })).toMatchObject({ ok: false, canCreate: true });
    expect(editFollows({ ...base, follow: true, newest: null, create: true })).toMatchObject({ ok: true, event: { tags: [['p', them]], content: '' } });
  });
  it('does nothing for yourself, a no-op, someone else’s list, or a list too large to send', () => {
    expect(editFollows({ ...base, target: me, follow: true, newest: list([]) })).toMatchObject({ ok: false, unchanged: true });
    expect(editFollows({ ...base, follow: true, newest: list([['p', them]]) })).toMatchObject({ ok: false, text: 'already followed', unchanged: true });
    expect(editFollows({ ...base, follow: true, newest: { ...list([]), pubkey: other } })).toMatchObject({ ok: false });
    expect(editFollows({ ...base, follow: true, newest: list([], 'x'.repeat(66000)) })).toMatchObject({ ok: false, text: 'your follow list is too large to change here' });
  });
});

describe('a profile page reads untrusted events as bounded plain text', () => {
  it('keeps https links only and cuts long fields', () => {
    const p = profileFields(JSON.stringify({ display_name: 'Mira', about: 'x'.repeat(900), website: 'javascript:alert(1)', picture: 'http://p.example/a.png', nip05: 'mira@example.com' }));
    expect(p).toEqual({ name: 'Mira', about: 'x'.repeat(600), nip05: 'mira@example.com' });
    expect(profileFields(JSON.stringify({ website: 'https://mira.example' })).website).toBe('https://mira.example');
    expect(profileFields('not json')).toEqual({});
  });
  it('shows the newest note that is not a reply, and where it was found', () => {
    const reply = ev(1, 'reply', [['e', 'x'.repeat(64)]], 200, '1'.repeat(64)), note = ev(1, 'hello', [], 150, '2'.repeat(64));
    expect(latestNote([reply, note], { [note.id]: ['wss://a.example/'] })).toEqual({ id: note.id, text: 'hello', createdAt: 150, relays: ['wss://a.example/'] });
    expect(latestNote([reply], {})).toBeNull();
  });
  it('summarises an article by its summary tag or its first words', () => {
    const a = ev(30023, '# Title\n\nsome words here', [['d', 'slug'], ['title', 'Tape'], ['published_at', '90']]);
    expect(latestArticle([a], {})).toMatchObject({ identifier: 'slug', title: 'Tape', summary: 'Title some words here', createdAt: 90, minutes: 1 });
    expect(latestArticle([ev(30023, 'x')], {})).toBeNull();
  });
});
