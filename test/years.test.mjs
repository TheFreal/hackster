// Run with: node --test test/years.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const Years = createRequire(import.meta.url)('../docs/years.js');

test('cleanTitle strips mastering/edition suffixes', () => {
    const cases = {
        'Last Christmas - Remastered': 'Last Christmas',
        'Happy Xmas (War Is Over) - Remastered 2010': 'Happy Xmas (War Is Over)',
        'Scary Monsters (And Super Creeps) - 2017 Remaster': 'Scary Monsters (And Super Creeps)',
        'Step Into Christmas (Remastered 1995)': 'Step Into Christmas',
        'Please Come Home for Christmas - 2013 Remaster': 'Please Come Home for Christmas',
        'Something - Single Version': 'Something',
        'Something - Mono': 'Something',
        'Something - Stereo': 'Something',
        'Something - Radio Edit': 'Something',
        'Something - Edit': 'Something',
        'Something (feat. Someone)': 'Something',
        'Something (feat. Someone) - Remastered 2009': 'Something',
    };
    for (const [input, expected] of Object.entries(cases)) {
        assert.equal(Years.cleanTitle(input), expected, input);
    }
});

test('cleanTitle keeps suffixes that mean a different recording', () => {
    for (const t of [
        "Rockin' Around The Christmas Tree - Rerecorded Version",
        'White Christmas - 1947 Version',
        'Last Christmas - Live',
        'Jingle Bell Rock - Remix',
    ]) {
        assert.equal(Years.cleanTitle(t), t);
    }
});

const tr = (o) => Object.assign({ id: Math.random().toString(36), isrc: null, primaryArtist: 'A', rawName: 'Song' }, o);

test('dedupe by id, ISRC and artist+title, keeps first', () => {
    const a = tr({ id: 'a', isrc: 'X1', primaryArtist: 'Andy Williams', rawName: "It's the Most Wonderful Time of the Year" });
    const b = tr({ id: 'a' });
    const c = tr({ id: 'c', isrc: 'X1' });
    const d = tr({ id: 'd', isrc: 'X2', primaryArtist: 'Andy Williams', rawName: "It's The Most Wonderful Time Of The Year - Remastered" });
    const e = tr({ id: 'e', primaryArtist: 'Brenda Lee', rawName: "Rockin' Around The Christmas Tree" });
    const f = tr({ id: 'f', primaryArtist: 'Brenda Lee', rawName: "Rockin' Around The Christmas Tree - Rerecorded Version" });
    const { kept, removed } = Years.dedupe([a, b, c, d, e, f]);
    assert.deepEqual(kept.map(t => t.id), ['a', 'e', 'f']);
    assert.equal(removed.length, 3);
    assert.ok(removed.every(t => t.duplicateOf));
});

test('pickSearchResult: score, artist credit, live, earliest', () => {
    const track = { primaryArtist: 'Wham!', rawName: 'Last Christmas - Remastered' };
    const recs = [
        { id: '1', score: 100, title: 'Last Christmas', 'first-release-date': '2003-11-24', 'artist-credit': [{ name: 'Wham!' }] },
        { id: '2', score: 100, title: 'Last Christmas', 'first-release-date': '1984-12-03', 'artist-credit': [{ name: 'Wham!' }] },
        { id: '3', score: 100, title: 'Last Christmas', disambiguation: 'live, 1985', 'first-release-date': '1983', 'artist-credit': [{ name: 'Wham!' }] },
        { id: '4', score: 80, title: 'Last Christmas', 'first-release-date': '1980', 'artist-credit': [{ name: 'Wham!' }] },
        { id: '5', score: 100, title: 'Last Christmas', 'first-release-date': '1970', 'artist-credit': [{ name: 'Frosty Nights' }] },
    ];
    assert.deepEqual(Years.pickSearchResult(recs, track), { year: 1984, id: '2' });
    assert.deepEqual(Years.pickSearchResult(recs, { primaryArtist: 'Wham!', rawName: 'Last Christmas - Live' }), { year: 1983, id: '3' });
    // A soundalike act never matches the original artist
    assert.equal(Years.pickSearchResult(recs.slice(0, 2), { primaryArtist: 'Dean Snowfield', rawName: 'Last Christmas' }), null);
});

test('applyYear order and flags', () => {
    const base = { spotifyYear: 2006, mbYear: 1984, mbSource: 'isrc' };
    let t = Years.applyYear({ ...base }, undefined);
    assert.equal(t.year, 1984); assert.equal(t.yearSource, 'mb-isrc'); assert.match(t.flag, /22 years older/);

    t = Years.applyYear({ ...base }, 1985);
    assert.equal(t.year, 1985); assert.equal(t.yearSource, 'manual'); assert.equal(t.flag, null);

    t = Years.applyYear({ spotifyYear: 1994, mbYear: 1994, mbSource: 'isrc' });
    assert.equal(t.year, 1994); assert.equal(t.flag, null);

    t = Years.applyYear({ spotifyYear: 2010, mbYear: 2008, mbSource: 'search' });
    assert.equal(t.yearSource, 'mb-search'); assert.match(t.flag, /text search/);

    t = Years.applyYear({ spotifyYear: 2010, mbYear: 2015, mbSource: 'isrc' });
    assert.equal(t.year, 2010); assert.equal(t.yearSource, 'spotify');
    assert.match(t.flag, /after the album year/); assert.doesNotMatch(t.flag, /no MusicBrainz match/);

    t = Years.applyYear({ spotifyYear: 2010, mbYear: null, mbSource: null });
    assert.equal(t.year, 2010); assert.equal(t.yearSource, 'spotify'); assert.match(t.flag, /no MusicBrainz match/);
});

test('matchVersion picks the re-recording or the original as the title says', () => {
    const recs = [
        { id: 're', title: 'Rockin\u2019 Around the Christmas Tree (re\u2010recorded version)', 'first-release-date': '2026-11-08' },
        { id: 'orig', title: 'Rockin\u2019 Around the Christmas Tree', 'first-release-date': '1958-11-24' },
    ];
    assert.deepEqual(Years.earliest(Years.matchVersion(recs, "Rockin' Around the Christmas Tree - Rerecorded Version")), { year: 2026, id: 're' });
    assert.deepEqual(Years.earliest(Years.matchVersion(recs, "Rockin' Around The Christmas Tree")), { year: 1958, id: 'orig' });
    // nothing matching: fall back to all candidates
    assert.deepEqual(Years.earliest(Years.matchVersion([recs[1]], 'X - Rerecorded')), { year: 1958, id: 'orig' });
});
