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

test('applyYear: override, decision, flags', () => {
    const f = (years, decision) => ({ findings: { years, decision, sources: {} } });
    let t = Years.applyYear({ spotifyYear: 2006, ...f({ musicbrainz: 1984, wikidata: 1984 }, Years.decide({ musicbrainz: 1984, wikidata: 1984 }, 2006)) });
    assert.equal(t.year, 1984); assert.equal(t.confidence, 'high'); assert.equal(t.flag, null);
    t = Years.applyYear({ spotifyYear: 2006, ...f({}, null) }, 1985);
    assert.equal(t.year, 1985); assert.equal(t.yearSource, 'manual');
    t = Years.applyYear({ spotifyYear: 2020, ...f({ musicbrainz: 2014 }, Years.decide({ musicbrainz: 2014 }, 2020)) });
    assert.equal(t.year, 2014); assert.match(t.flag, /only one source/);
    t = Years.applyYear({ spotifyYear: 2010, ...f({ musicbrainz: 1999, wikidata: 2004 }, Years.decide({ musicbrainz: 1999, wikidata: 2004 }, 2010)) });
    assert.equal(t.year, 2004); assert.match(t.flag, /disagree: MusicBrainz 1999, Wikidata 2004/);
    t = Years.applyYear({ spotifyYear: 2010, findings: null });
    assert.equal(t.year, 2010); assert.equal(t.confidence, 'low');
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

test('decide: two sources, single source, conflicts, bounds', () => {
    let d = Years.decide({ musicbrainz: 1984, wikidata: 1984, spotify: 2006, deezer: null }, 2006, 1980);
    assert.equal(d.year, 1984); assert.equal(d.confidence, 'high');
    d = Years.decide({ musicbrainz: 1985, wikidata: 1984 }, 2006, null);
    assert.equal(d.year, 1984); assert.equal(d.confidence, 'high');
    d = Years.decide({ musicbrainz: null, wikidata: null, spotify: 2013, deezer: 2013 }, 2013, null);
    assert.equal(d.year, 2013); assert.equal(d.confidence, 'high');
    // Only reissues in the catalogues, MusicBrainz knows the original
    d = Years.decide({ musicbrainz: 1958, wikidata: null, spotify: 1964, deezer: 1964 }, 1964, null);
    assert.equal(d.year, 1958); assert.equal(d.confidence, 'conflict');
    d = Years.decide({ musicbrainz: 2014 }, 2020, null);
    assert.equal(d.year, 2014); assert.equal(d.confidence, 'medium');
    d = Years.decide({ musicbrainz: 1999, wikidata: 2004 }, 2010, null);
    assert.equal(d.year, 2004); assert.equal(d.confidence, 'conflict'); // Wikidata is trusted more
    d = Years.decide({ musicbrainz: 2017, spotify: 2021 }, 2021, 2010);
    assert.equal(d.confidence, 'conflict');
    // Misdated MusicBrainz release against Wikidata + catalogues
    d = Years.decide({ musicbrainz: 2017, wikidata: 2021, spotify: 2021, deezer: 2021 }, 2021, null);
    assert.equal(d.year, 2021); assert.equal(d.confidence, 'high');
    d = Years.decide({ musicbrainz: 2025 }, 2021, null); // after the album: ignored
    assert.equal(d.year, 2021); assert.equal(d.confidence, 'low');
    d = Years.decide({ musicbrainz: 1892, spotify: 1960 }, 1960, 1930); // before the career: ignored
    assert.equal(d.year, 1960); assert.equal(d.confidence, 'medium');
});

test('requiredSpotifyArtists drops feat./with guests but keeps duets', () => {
    assert.deepEqual(Years.requiredSpotifyArtists({ rawName: 'Oh Santa! (feat. Ariana Grande & Jennifer Hudson)',
        artistIds: ['m', 'a', 'j'], artistNames: ['Mariah Carey', 'Ariana Grande', 'Jennifer Hudson'] }), ['m']);
    assert.deepEqual(Years.requiredSpotifyArtists({ rawName: 'The Christmas Song (duet with John Legend)',
        artistIds: ['n', 'l'], artistNames: ['Nat King Cole', 'John Legend'] }), ['n', 'l']);
    assert.deepEqual(Years.requiredSpotifyArtists({ rawName: 'Merry Christmas',
        artistIds: ['e', 'j'], artistNames: ['Ed Sheeran', 'Elton John'] }), ['e', 'j']);
});

test('titleParts splits double A-sides', () => {
    assert.ok(Years.titleParts('Last Christmas / Everything She Wants').includes(Years.songKey('Last Christmas - Remastered')));
});

test('final years file beats sources, manual override beats final years', () => {
    const final = Years.parseFinalYears({
        format: 'hackster-final-years', version: 1, playlistId: 'p',
        tracks: [
            { id: 'a', isrc: 'GBARL0601611', year: 1984, certainty: 'sure', source: 'musicbrainz' },
            { id: 'b', isrc: 'USAB1', year: 1990, certainty: 'probable', note: 'album year' },
            { id: 'c', year: null },
        ],
    });
    assert.equal(final.count, 2);
    assert.equal(final.skipped, 1);
    const findings = { decision: { year: 2006, agreeing: ['spotify', 'deezer'], confidence: 'high' }, years: {}, sources: {} };

    const t = Years.applyYear({ id: 'a', spotifyYear: 2006, findings }, undefined, Years.finalYearFor(final, { id: 'a' }));
    assert.equal(t.year, 1984);
    assert.equal(t.yearSource, 'verified');
    assert.equal(t.flag, null);

    // Relinked Spotify id, same ISRC
    assert.equal(Years.finalYearFor(final, { id: 'other', isrc: 'gbarl0601611' }).year, 1984);
    assert.equal(Years.finalYearFor(final, { id: 'other', isrc: 'X' }), null);

    const p = Years.applyYear({ id: 'b', spotifyYear: 1993 }, undefined, Years.finalYearFor(final, { id: 'b' }));
    assert.equal(p.year, 1990);
    assert.match(p.flag, /probable/);
    assert.equal(p.note, 'album year');

    const m = Years.applyYear({ id: 'a', spotifyYear: 2006, findings }, 1985, Years.finalYearFor(final, { id: 'a' }));
    assert.equal(m.year, 1985);
    assert.equal(m.yearSource, 'manual');

    assert.throws(() => Years.parseFinalYears({ format: 'hackster-findings', tracks: [] }));
});
