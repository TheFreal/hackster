// Run with: node --test test/years.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Years = createRequire(import.meta.url)('../docs/years.js');

test('songTitle keeps only the song part', () => {
    const cases = {
        'Last Christmas - Remastered': 'Last Christmas',
        'Happy Xmas (War Is Over) - Remastered 2010': 'Happy Xmas',
        "Rockin' Around The Christmas Tree - Rerecorded Version": "Rockin' Around The Christmas Tree",
        'Carol of the Bells (From "Home Alone" Soundtrack)': 'Carol of the Bells',
        "(There's No Place Like) Home for the Holidays - 1954 Version": "(There's No Place Like) Home for the Holidays",
        'Santa Baby (feat. Helene Fischer)': 'Santa Baby',
        '(Untitled)': '(Untitled)',
    };
    for (const [input, expected] of Object.entries(cases)) assert.equal(Years.songTitle(input), expected, input);
    assert.equal(Years.songKey("Rockin' Around The Christmas Tree"), Years.songKey('Rocking Around the Christmas Tree (single)'));
});

test('mainArtists stops at feat.', () => {
    const credit = [
        { id: 'm', name: 'Mariah Carey', join: ' feat. ' },
        { id: 'a', name: 'Ariana Grande', join: ' & ' },
        { id: 'j', name: 'Jennifer Hudson', join: '' },
    ];
    assert.deepEqual(Years.mainArtists(credit).map(a => a.id), ['m']);
    const duet = [{ id: 'b', name: 'Bing Crosby', join: ' & ' }, { id: 'as', name: 'The Andrews Sisters', join: '' }];
    assert.deepEqual(Years.mainArtists(duet).map(a => a.id), ['b', 'as']);
});

const rec = (id, title, date, ids) => ({ id, title, date, credit: ids.map(i => ({ id: i })) });

test('pickEarliest: same song, all artists, earliest, life-span bound', () => {
    const track = { rawName: "Rockin' Around The Christmas Tree - Rerecorded Version" };
    const recs = [
        rec('re', 'Rockin\u2019 Around the Christmas Tree (re\u2010recorded version)', '1991', ['bl']),
        rec('orig', 'Rockin\u2019 Around the Christmas Tree', '1958-11-24', ['bl']),
        rec('other', 'Jingle Bell Rock', '1950', ['bl']),
        rec('cover', 'Rockin\u2019 Around the Christmas Tree', '1957', ['someone-else']),
        rec('bad', 'Rockin\u2019 Around the Christmas Tree', '1930', ['bl']),
    ];
    assert.deepEqual(Years.pickEarliest(recs, track, [{ id: 'bl' }], null).best, { year: 1930, id: 'bad', title: recs[4].title, support: 1 });
    const bounded = Years.pickEarliest(recs, track, [{ id: 'bl' }], 1956);
    assert.equal(bounded.best.year, 1958);
    assert.deepEqual(bounded.rejected, [{ id: 'bad', year: 1930 }]);
    // A duet needs both artists in the credit
    assert.equal(Years.pickEarliest(recs, track, [{ id: 'bl' }, { id: 'x' }], null).best, null);
});

test('minPlausibleYear', () => {
    assert.equal(Years.minPlausibleYear({ type: 'Person', begin: 1944 }), 1956);
    assert.equal(Years.minPlausibleYear({ type: 'Group', begin: 1981 }), 1981);
    assert.equal(Years.minPlausibleYear({ type: 'Person', begin: null }), null);
});

const tr = (o) => Object.assign({ id: Math.random().toString(36), isrc: null, primaryArtist: 'A', rawName: 'Song' }, o);

test('dedupe by id, ISRC and artist+song, keeps first', () => {
    const a = tr({ id: 'a', isrc: 'X1', primaryArtist: 'Andy Williams', rawName: "It's the Most Wonderful Time of the Year" });
    const b = tr({ id: 'a' });
    const c = tr({ id: 'c', isrc: 'X1' });
    const d = tr({ id: 'd', isrc: 'X2', primaryArtist: 'Andy Williams', rawName: "It's The Most Wonderful Time Of The Year - Remastered" });
    const e = tr({ id: 'e', primaryArtist: 'Brenda Lee', rawName: "Rockin' Around The Christmas Tree" });
    const f = tr({ id: 'f', primaryArtist: 'Mariah Carey', rawName: 'All I Want for Christmas Is You' });
    const { kept, removed } = Years.dedupe([a, b, c, d, e, f]);
    assert.deepEqual(kept.map(t => t.id), ['a', 'e', 'f']);
    assert.equal(removed.length, 3);
});

test('applyYear: override, MusicBrainz capped by album year, flags', () => {
    const mb = { artists: [{ id: 'x' }], rejectedEarly: [] };
    let t = Years.applyYear({ spotifyYear: 2006, mbYear: 1984, mbSource: 'isrc', mb });
    assert.equal(t.year, 1984); assert.equal(t.yearSource, 'mb-isrc'); assert.equal(t.flag, null);

    t = Years.applyYear({ spotifyYear: 2006, mbYear: 1984, mbSource: 'isrc', mb }, 1985);
    assert.equal(t.year, 1985); assert.equal(t.yearSource, 'manual');

    t = Years.applyYear({ spotifyYear: 2010, mbYear: 2015, mbSource: 'isrc', mb });
    assert.equal(t.year, 2010); assert.equal(t.yearSource, 'spotify'); assert.match(t.flag, /after the album year/);

    t = Years.applyYear({ spotifyYear: 2010, mbYear: 1990, mbSource: 'name', mb });
    assert.equal(t.yearSource, 'mb-name'); assert.match(t.flag, /by name only/);

    t = Years.applyYear({ spotifyYear: 2010, mbYear: null, mb: { artists: [], rejectedEarly: [] } });
    assert.equal(t.year, 2010); assert.match(t.flag, /artist not found/);
});

test('officialDate ignores bootlegs and promos', () => {
    const r = { 'first-release-date': '2017-11-10', releases: [
        { status: 'Bootleg', date: '2017-11-10' }, { status: 'Official', date: '2021-10-22' }, { status: 'Promotion', date: '2021-10-01' } ] };
    assert.equal(Years.officialDate(r), '2021-10-22');
    assert.equal(Years.officialDate({ 'first-release-date': '1984' }), '1984');
    assert.equal(Years.officialDate({ releases: [{ status: 'Bootleg', date: '1999' }] }), '');
});

test('confidenceOf', () => {
    const base = { mbYear: 1984, artistSource: 'isrc', rejectedEarly: [], support: 3 };
    assert.equal(Years.confidenceOf(base, 2006), 'high');
    assert.equal(Years.confidenceOf({ ...base, support: 1 }, 2006), 'medium');
    assert.equal(Years.confidenceOf({ ...base, support: 1 }, 1984), 'high');
    assert.equal(Years.confidenceOf({ ...base, artistSource: 'name' }, 2006), 'low');
    assert.equal(Years.confidenceOf({ ...base, mbYear: 2010 }, 2006), 'low');
    assert.equal(Years.confidenceOf({ ...base, rejectedEarly: [{ year: 1930 }] }, 2006), 'medium');
});
