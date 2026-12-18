// Hackster: determine the year in which this artist first released this song.
//
// Rule (see README): the year printed is the first release of the song by the
// performing artist(s) on the card, whatever version (remaster, re-recording,
// live, edit) is in the playlist. Covers get the year of this artist's version.
//
// Source is MusicBrainz: the ISRC from Spotify identifies the recording and,
// more importantly, the performing artists (not the composer). Then all
// recordings of the same song title by exactly those artists are searched and
// the earliest first-release-date wins. Spotify's album year is an upper bound
// and the fallback.
// No dependencies, no build step. Loaded as a plain <script> in index.html
// and usable from Node for tests (module.exports at the bottom).

const Years = (() => {

    const MB_BASE = 'https://musicbrainz.org/ws/2';
    const MB_MIN_INTERVAL_MS = 1100;          // MusicBrainz allows 1 request/second per IP
    const MB_MAX_INTERVAL_MS = 5000;
    const MB_BACKOFF_MS = [2000, 4000, 8000, 16000, 30000]; // on 429 and 5xx (503 = rate limited)
    const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    const CACHE_PREFIX = 'hackster:mb3:';

    // ---------- text helpers ----------

    // Lowercase, strip accents and punctuation, collapse whitespace.
    function normalize(s) {
        return (s || '')
            .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/&/g, ' and ')
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    }

    // The song part of a title: everything before " - " and without trailing (...) / [...] groups.
    // "Happy Xmas (War Is Over) - Remastered 2010" -> "Happy Xmas", which is also what the MusicBrainz
    // title "Happy Xmas (War Is Over)" reduces to. Leading brackets are kept: "(There's No Place Like) Home…".
    function songTitle(title) {
        let t = (title || '').replace(/\s+[-–—]\s+.*$/, '');
        let prev;
        do {
            prev = t;
            t = t.replace(/\s*[(\[][^()\[\]]*[)\]]\s*$/, '');
        } while (t !== prev && t.trim());
        return (t.trim() || (title || '').trim());
    }

    // Comparison key for song titles: "Rockin' Around The Christmas Tree" == "Rocking Around the Christmas Tree".
    function songKey(title) {
        return normalize(songTitle(title).replace(/in['’]/gi, 'ing'));
    }

    function trackKey(track) {
        return normalize(track.primaryArtist) + '|' + songKey(track.rawName);
    }

    // ---------- duplicates ----------

    // Keeps the first of each group: same Spotify id, same ISRC, or same artist + song title.
    // Returns { kept, removed } where removed entries carry `duplicateOf` (the kept track).
    function dedupe(tracks) {
        const byId = new Map(), byIsrc = new Map(), byKey = new Map();
        const kept = [], removed = [];
        for (const t of tracks) {
            const key = trackKey(t);
            const first = byId.get(t.id) || (t.isrc && byIsrc.get(t.isrc)) || byKey.get(key);
            if (first) {
                removed.push(Object.assign(t, { duplicateOf: first }));
                continue;
            }
            byId.set(t.id, t);
            if (t.isrc) byIsrc.set(t.isrc, t);
            byKey.set(key, t);
            kept.push(t);
        }
        return { kept, removed };
    }

    // ---------- localStorage cache ----------

    // Browser: localStorage. Node (tools/fetch-years.mjs): a file-backed object with the same two methods.
    const config = {
        storage: typeof localStorage !== 'undefined' ? localStorage : null,
        userAgent: null, // browsers can't set it; Node sends "Hackster/… (https://github.com/TheFreal/hackster)"
        spotifyFetch: null, // async (url) => JSON, with a Spotify token; enables the Spotify catalogue source
        deezer: false,      // Deezer has no CORS headers: only enabled from Node
    };

    function configure(opts) {
        Object.assign(config, opts);
    }

    function cacheGet(key) {
        try {
            const raw = config.storage.getItem(CACHE_PREFIX + key);
            if (!raw) return undefined;
            const v = JSON.parse(raw);
            if (!v || typeof v.ts !== 'number' || Date.now() - v.ts > CACHE_TTL_MS) return undefined;
            return v;
        } catch (e) {
            return undefined;
        }
    }

    function cacheSet(key, value) {
        try {
            config.storage.setItem(CACHE_PREFIX + key, JSON.stringify(Object.assign({}, value, { ts: Date.now() })));
        } catch (e) { /* storage full or disabled: just don't cache */ }
    }

    // ---------- MusicBrainz request queue ----------

    let lastRequestAt = 0;
    let interval = MB_MIN_INTERVAL_MS;
    let queue = Promise.resolve();
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    // Strictly sequential, at least MB_MIN_INTERVAL_MS between the start of two requests (more after 503s).
    // Browsers can't set User-Agent; they send Origin and Referer, which identify the generator page.
    function mbFetch(path) {
        const run = async () => {
            for (let attempt = 0; ; attempt++) {
                const wait = lastRequestAt + interval - Date.now();
                if (wait > 0) await sleep(wait);
                lastRequestAt = Date.now();
                const headers = { 'Accept': 'application/json' };
                if (config.userAgent) headers['User-Agent'] = config.userAgent;
                const res = await fetch(MB_BASE + path, { headers });
                if (res.status === 429 || res.status === 503) {
                    // Rate limited (other clients on the same IP count too): slow down for the following requests.
                    interval = Math.min(interval * 1.5, MB_MAX_INTERVAL_MS);
                } else {
                    interval = Math.max(MB_MIN_INTERVAL_MS, interval * 0.97);
                }
                if ((res.status === 429 || res.status >= 500) && attempt < MB_BACKOFF_MS.length) {
                    await sleep(MB_BACKOFF_MS[attempt]);
                    continue;
                }
                if (res.status === 404) return null;
                if (!res.ok) throw new Error('MusicBrainz HTTP ' + res.status);
                return res.json();
            }
        };
        const p = queue.then(run, run);
        queue = p.catch(() => { });
        return p;
    }

    function yearOf(date) {
        const y = parseInt((date || '').slice(0, 4), 10);
        return Number.isFinite(y) && y > 1800 ? y : null;
    }

    function luceneQuote(s) {
        return '"' + s.replace(/[\\"]/g, '\\$&') + '"';
    }

    // Release date of a recording, counting only official releases. Bootlegs and promos are often misdated
    // (e.g. a "2017" bootleg of a 2021 song). Falls back to first-release-date when no release list is known.
    function officialDate(r) {
        const releases = r.releases || [];
        if (!releases.length) return r['first-release-date'] || '';
        const dates = releases.filter(rel => !rel.status || rel.status === 'Official').map(rel => rel.date).filter(Boolean).sort();
        return dates[0] || '';
    }

    // Compact form of a MusicBrainz recording, as kept in cache and export.
    function compactRecording(r) {
        return {
            id: r.id,
            title: r.title,
            date: officialDate(r),
            firstReleaseDate: r['first-release-date'] || '',
            officialReleases: (r.releases || []).filter(rel => (!rel.status || rel.status === 'Official') && rel.date).length,
            disambiguation: r.disambiguation || '',
            credit: (r['artist-credit'] || []).map(c => ({
                id: c.artist && c.artist.id, name: c.name || (c.artist && c.artist.name) || '', join: c.joinphrase || '',
            })),
        };
    }

    // Main performing artists of a credit: everyone before a "feat." join phrase.
    function mainArtists(credit) {
        const out = [];
        for (const c of credit || []) {
            if (c.id) out.push({ id: c.id, name: c.name });
            if (/\b(feat|ft|featuring)\b/i.test(c.join || '')) break;
        }
        return out;
    }

    // ---------- MusicBrainz lookups (each cached) ----------

    async function cached(key, fetcher) {
        const hit = cacheGet(key);
        if (hit) return { value: hit.value, cached: true };
        const value = await fetcher();
        cacheSet(key, { value });
        return { value, cached: false };
    }

    function lookupIsrc(isrc) {
        return cached('isrc:' + isrc, async () => {
            const data = await mbFetch('/isrc/' + encodeURIComponent(isrc) + '?fmt=json&inc=artist-credits+releases');
            return ((data && data.recordings) || []).map(compactRecording);
        });
    }

    // Exact-name artist match; skips long-dead composers listed as artists on Spotify (Tchaikovsky etc.).
    function lookupArtistByName(name) {
        return cached('artist-name:' + normalize(name), async () => {
            const data = await mbFetch('/artist?fmt=json&limit=10&query=' + encodeURIComponent('artist:' + luceneQuote(name)));
            const want = normalize(name);
            const hit = ((data && data.artists) || []).find(a => a.score >= 90 && (normalize(a.name) === want ||
                (a.aliases || []).some(al => normalize(al.name) === want)));
            if (!hit) return null;
            return { id: hit.id, name: hit.name, type: hit.type || '', begin: yearOf((hit['life-span'] || {}).begin) };
        });
    }

    function lookupArtist(id) {
        return cached('artist:' + id, async () => {
            const a = await mbFetch('/artist/' + id + '?fmt=json');
            return a ? { id: a.id, name: a.name, type: a.type || '', begin: yearOf((a['life-span'] || {}).begin) } : null;
        });
    }

    // All recordings of this song title credited to all of these artists.
    function searchSong(title, artists) {
        const ids = artists.map(a => a.id).sort();
        return cached('song:' + ids.join(',') + '|' + songKey(title), async () => {
            const query = 'recording:' + luceneQuote(songTitle(title)) + ids.map(id => ' AND arid:' + id).join('');
            const data = await mbFetch('/recording?fmt=json&limit=100&query=' + encodeURIComponent(query));
            return ((data && data.recordings) || []).map(compactRecording);
        });
    }

    // Earliest plausible release year for an artist: birth + 12 for people, founding year for groups.
    function minPlausibleYear(artist) {
        if (!artist || !artist.begin) return null;
        return artist.type === 'Person' ? artist.begin + 12 : artist.begin;
    }

    function isComposerOnly(artist, spotifyYear) {
        // A person born before 1880 can't be the performer on a record released after 1950.
        return artist && artist.type === 'Person' && artist.begin && artist.begin < 1880 && (spotifyYear || 9999) > 1950;
    }

    // Pure part: pick the earliest recording of the song by the artists, within the plausible range.
    // Exported for tests.
    function pickEarliest(recordings, track, artists, minYear) {
        const want = songKey(track.rawName);
        const ids = new Set(artists.map(a => a.id));
        let best = null;
        const rejected = [];
        for (const r of recordings) {
            const y = yearOf(r.date);
            if (!y) continue;
            if (songKey(r.title) !== want) continue;
            const credited = new Set((r.credit || []).map(c => c.id));
            if (![...ids].every(id => credited.has(id))) continue;
            if (minYear && y < minYear) { rejected.push({ id: r.id, year: y }); continue; }
            if (!best || y < best.year) best = { year: y, id: r.id, title: r.title };
        }
        // How many official releases of matching recordings back the chosen year (same year).
        if (best) {
            best.support = 0;
            for (const r of recordings) {
                if (yearOf(r.date) === best.year && songKey(r.title) === want) best.support += Math.max(1, r.officialReleases || 0);
            }
        }
        return { best, rejected };
    }

    // Finds everything for one track. Returns a plain, JSON-serialisable findings object.
    async function findSong(track) {
        const f = { version: 3, artists: [], artistSource: null, isrcRecordings: [], songRecordings: [],
            minYear: null, mbYear: null, mbRecordingId: null, mbRecordingTitle: null, rejectedEarly: [], error: null };
        let allCached = true;
        const use = r => { allCached = allCached && r.cached; return r.value; };

        if (track.isrc) {
            f.isrcRecordings = use(await lookupIsrc(track.isrc));
            const withCredit = f.isrcRecordings.find(r => r.credit.length);
            if (withCredit) {
                f.artists = mainArtists(withCredit.credit);
                f.artistSource = 'isrc';
            }
        }
        if (!f.artists.length) {
            for (const name of (track.artistNames || [track.primaryArtist]).slice(0, 3)) {
                const a = use(await lookupArtistByName(name));
                if (a && !isComposerOnly(a, track.spotifyYear)) {
                    f.artists = [{ id: a.id, name: a.name }];
                    f.artistSource = 'name';
                    break;
                }
            }
        }
        if (!f.artists.length) return { findings: f, allCached };

        f.songRecordings = use(await searchSong(track.rawName, f.artists));
        const all = f.isrcRecordings.concat(f.songRecordings);

        let { best } = pickEarliest(all, track, f.artists, null);
        // ISRC recordings count even if MusicBrainz spells the title differently.
        for (const r of f.isrcRecordings) {
            const y = yearOf(r.date);
            if (y && (!best || y < best.year)) best = { year: y, id: r.id, title: r.title };
        }
        if (best && track.spotifyYear && best.year < track.spotifyYear) {
            // Earlier than the album: check against the artists' life span before trusting it.
            const bounds = [];
            for (const a of f.artists) {
                const info = use(await lookupArtist(a.id));
                const m = minPlausibleYear(info);
                if (m) bounds.push(m);
            }
            f.minYear = bounds.length ? Math.max(...bounds) : null;
            if (f.minYear && best.year < f.minYear) {
                const picked = pickEarliest(all, track, f.artists, f.minYear);
                f.rejectedEarly = picked.rejected;
                best = picked.best;
                for (const r of f.isrcRecordings) {
                    const y = yearOf(r.date);
                    if (y && y >= f.minYear && (!best || y < best.year)) best = { year: y, id: r.id, title: r.title };
                }
            }
        }
        if (best) {
            f.mbYear = best.year;
            f.mbRecordingId = best.id;
            f.mbRecordingTitle = best.title;
            f.support = best.support || 1;
        }
        f.confidence = confidenceOf(f, track.spotifyYear);
        return { findings: f, allCached };
    }

    // high: performers identified via ISRC, the year is not after the album and is backed by at least two
    //       official releases (or equals the album year); nothing was discarded as implausible.
    // medium: performers via ISRC, but the year rests on a single release.
    // low: performers matched by name, nothing found, or MusicBrainz contradicts the album year.
    function confidenceOf(f, spotifyYear) {
        if (!f.mbYear || f.artistSource !== 'isrc') return 'low';
        if (spotifyYear && f.mbYear > spotifyYear) return 'low';
        if (f.rejectedEarly && f.rejectedEarly.length) return 'medium';
        if (f.mbYear === spotifyYear || (f.support || 0) >= 2) return 'high';
        return 'medium';
    }

    // ---------- further sources ----------

    // Wikidata: all songs/singles of an artist (by MusicBrainz artist id) with publication date, one query per
    // artist. Only items whose performers are within the card's artists count, so a cover never inherits the
    // original's date from a shared "song" item.
    function wikidataArtistSongs(mbid) {
        return cached('wd-artist:' + mbid, async () => {
            const q = `SELECT ?song ?songLabel ?date (COUNT(DISTINCT ?p) AS ?performers) WHERE {
                ?artist wdt:P434 "${mbid}" .
                ?song wdt:P175 ?artist ; wdt:P577 ?date ; wdt:P175 ?p .
                SERVICE wikibase:label { bd:serviceParam wikibase:language "en,de". }
            } GROUP BY ?song ?songLabel ?date`;
            const headers = { 'Accept': 'application/sparql-results+json' };
            if (config.userAgent) headers['User-Agent'] = config.userAgent;
            const res = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers });
            if (!res.ok) throw new Error('Wikidata HTTP ' + res.status);
            const data = await res.json();
            return data.results.bindings.map(b => ({
                qid: b.song.value.replace(/^.*\//, ''),
                label: b.songLabel.value,
                date: b.date.value.slice(0, 10),
                performers: parseInt(b.performers.value, 10),
            }));
        });
    }

    function titleParts(label) {
        return label.split(/\s+\/\s+/).map(songKey);
    }

    async function findWikidata(track, artists, use) {
        const out = { year: null, items: [] };
        if (!artists.length) return out;
        const songs = use(await wikidataArtistSongs(artists[0].id));
        const want = songKey(track.rawName);
        for (const s of songs) {
            if (!titleParts(s.label).includes(want)) continue;
            if (s.performers > artists.length) continue;
            const y = yearOf(s.date);
            if (!y) continue;
            out.items.push({ qid: s.qid, label: s.label, year: y });
            if (!out.year || y < out.year) out.year = y;
        }
        return out;
    }

    // Spotify artists that are guests ("feat. X", "with X" in the title) don't define the act.
    function requiredSpotifyArtists(track) {
        const ids = track.artistIds || [];
        const names = track.artistNames || [];
        const guestText = ((track.rawName || '').match(/[(\[-]\s*(feat\.?|ft\.?|featuring|with)\s+([^)\]]*)/i) || [])[2] || '';
        const req = ids.filter((id, i) => i === 0 || !normalize(guestText).includes(normalize(names[i] || '#')));
        return req;
    }

    // Spotify catalogue: earliest album/single of the same act with the same song title.
    async function findSpotify(track, use) {
        const out = { year: null, tracks: [] };
        if (!config.spotifyFetch || !track.artistIds || !track.artistIds.length) return out;
        const required = requiredSpotifyArtists(track);
        const title = songTitle(track.rawName);
        const want = songKey(track.rawName);
        const key = 'sp-search:' + required.join(',') + '|' + want;
        const found = use(await cached(key, async () => {
            const res = [];
            const q = `track:"${title.replace(/"/g, '')}" artist:"${(track.artistNames[0] || '').replace(/"/g, '')}"`;
            for (let offset = 0; offset < 30; offset += 10) {
                const data = await config.spotifyFetch(`https://api.spotify.com/v1/search?type=track&limit=10&offset=${offset}&q=` + encodeURIComponent(q));
                const items = (data && data.tracks && data.tracks.items) || [];
                for (const t of items) {
                    res.push({ id: t.id, name: t.name, artistIds: t.artists.map(a => a.id),
                        album: t.album.name, albumType: t.album.album_type, date: t.album.release_date });
                }
                if (items.length < 10) break;
            }
            return res;
        }));
        for (const t of found) {
            if (songKey(t.name) !== want) continue;
            if (!required.every(id => t.artistIds.includes(id))) continue;
            if (t.albumType === 'compilation') continue;
            const y = yearOf(t.date);
            if (!y) continue;
            out.tracks.push({ id: t.id, album: t.album, year: y });
            if (!out.year || y < out.year) out.year = y;
        }
        // The playlist's own album counts as well.
        if (track.albumType !== 'compilation' && track.spotifyYear && (!out.year || track.spotifyYear < out.year)) {
            out.year = track.spotifyYear;
        }
        return out;
    }

    // Deezer: only from Node (the Deezer API has no CORS headers). Same idea as the Spotify catalogue.
    async function findDeezer(track, use) {
        const out = { year: null, albums: [] };
        if (!config.deezer) return out;
        const title = songTitle(track.rawName).replace(/"/g, '');
        const artist = (track.artistNames && track.artistNames[0] || track.primaryArtist || '').replace(/"/g, '');
        const want = songKey(track.rawName);
        const hits = use(await cached('dz-search:' + normalize(artist) + '|' + want, async () => {
            const res = await fetch('https://api.deezer.com/search?limit=25&q=' + encodeURIComponent(`artist:"${artist}" track:"${title}"`));
            const data = await res.json();
            return ((data && data.data) || []).map(t => ({ title: t.title, artist: t.artist && t.artist.name, albumId: t.album && t.album.id }));
        }));
        const albumIds = [...new Set(hits.filter(h => songKey(h.title) === want && normalize(h.artist) === normalize(artist)).map(h => h.albumId))].slice(0, 8);
        for (const id of albumIds) {
            const album = use(await cached('dz-album:' + id, async () => {
                const res = await fetch('https://api.deezer.com/album/' + id);
                const a = await res.json();
                return a && !a.error ? { title: a.title, type: a.record_type, date: a.release_date, artist: a.artist && a.artist.name } : null;
            }));
            if (!album || normalize(album.artist) === 'various artists') continue;
            const y = yearOf(album.date);
            if (!y) continue;
            out.albums.push({ id, title: album.title, year: y });
            if (!out.year || y < out.year) out.year = y;
        }
        return out;
    }

    // ---------- decision ----------

    const SOURCE_PRIORITY = ['wikidata', 'musicbrainz', 'deezer', 'spotify'];

    // Pure: combine source years into one year with a confidence. Exported for tests.
    //   years: { source: year|null }, upper: Spotify album year, lower: earliest plausible year
    // The earliest year that at least two sources confirm (within ±1) wins -> high.
    // Only one source has a year -> medium. Sources disagree and none confirm each other -> conflict,
    // the most trusted source wins (Wikidata, MusicBrainz, Deezer, Spotify).
    function decide(years, upper, lower) {
        const usable = Object.entries(years)
            .filter(([, y]) => y && (!upper || y <= upper) && (!lower || y >= lower))
            .map(([source, year]) => ({ source, year }));
        if (!usable.length) return { year: upper || null, confidence: 'low', agreeing: [], reason: 'no source' };
        const confirmed = usable
            .map(u => ({ ...u, with: usable.filter(o => o.source !== u.source && Math.abs(o.year - u.year) <= 1).map(o => o.source) }))
            .filter(u => u.with.length)
            .sort((a, b) => a.year - b.year);
        const isDb = s => s === 'musicbrainz' || s === 'wikidata';
        if (confirmed.length) {
            const c = confirmed[0];
            // Spotify and Deezer often only carry reissues. If only they confirm and a database source has a
            // clearly earlier year, trust the database but flag it. If a database source is part of the
            // confirmed group, the group wins (e.g. a misdated MusicBrainz release against Wikidata + catalogues).
            const earlierDb = usable.filter(u => isDb(u.source) && u.year < c.year - 1).sort((a, b) => a.year - b.year)[0];
            const groupHasDb = [c.source, ...c.with].some(isDb);
            if (earlierDb && !groupHasDb) {
                return { year: earlierDb.year, confidence: 'conflict', agreeing: [earlierDb.source], reason: 'sources disagree' };
            }
            return { year: c.year, confidence: 'high', agreeing: [c.source, ...c.with], reason: null };
        }
        if (usable.length === 1) {
            return { year: usable[0].year, confidence: 'medium', agreeing: [usable[0].source], reason: 'single source' };
        }
        const best = usable.slice().sort((a, b) => SOURCE_PRIORITY.indexOf(a.source) - SOURCE_PRIORITY.indexOf(b.source))[0];
        return { year: best.year, confidence: 'conflict', agreeing: [best.source], reason: 'sources disagree' };
    }

    // All sources for one track. Returns a JSON-serialisable findings object (version 4).
    async function findAll(track) {
        let allCached = true;
        const use = r => { allCached = allCached && r.cached; return r.value; };
        const f = { version: 4, sources: {}, errors: {}, decision: null };

        let mb = null;
        try {
            const r = await findSong(track);
            mb = r.findings;
            allCached = allCached && r.allCached;
        } catch (e) { f.errors.musicbrainz = String(e.message || e); }
        f.sources.musicbrainz = mb;
        const artists = mb ? mb.artists : [];

        for (const [name, run] of [
            ['wikidata', () => findWikidata(track, artists, use)],
            ['spotify', () => findSpotify(track, use)],
            ['deezer', () => findDeezer(track, use)],
        ]) {
            try { f.sources[name] = await run(); } catch (e) { f.errors[name] = String(e.message || e); }
        }

        const years = {
            musicbrainz: mb && mb.mbYear && mb.artistSource === 'isrc' ? mb.mbYear : null,
            wikidata: f.sources.wikidata && f.sources.wikidata.year,
            spotify: f.sources.spotify && f.sources.spotify.year,
            deezer: f.sources.deezer && f.sources.deezer.year,
        };
        // MusicBrainz found by artist name only is weaker: it may still confirm, but not stand alone.
        if (mb && mb.mbYear && mb.artistSource === 'name') years.musicbrainzByName = mb.mbYear;
        f.years = years;
        f.decision = decide(years, track.spotifyYear, mb ? mb.minYear : null);
        if (f.decision.confidence === 'medium' && f.decision.agreeing[0] === 'musicbrainzByName') f.decision.confidence = 'low';
        return { findings: f, allCached };
    }

    // Fills track.findings and the summary fields on each track.
    // opts: { onProgress(done, total, fromCache), signal (AbortSignal), imported: { trackId: findings } }
    async function resolveYears(tracks, opts = {}) {
        let done = 0, fromCache = 0;
        const total = tracks.length;
        const imported = opts.imported || {};
        if (opts.onProgress) opts.onProgress(done, total, fromCache);
        for (const t of tracks) {
            if (opts.signal && opts.signal.aborted) break;
            t.lookupError = null;
            try {
                let f = imported[t.id] && imported[t.id].version === 4 ? imported[t.id] : null;
                if (f) {
                    fromCache++;
                } else {
                    const r = await findAll(t);
                    f = r.findings;
                    if (r.allCached) fromCache++;
                }
                setFindings(t, f);
            } catch (e) {
                t.lookupError = String(e.message || e);
            }
            done++;
            if (opts.onProgress) opts.onProgress(done, total, fromCache);
        }
        return { done, total, fromCache };
    }

    // The decision is recomputed from the stored source years, so improving the rules never needs new lookups.
    function setFindings(t, f) {
        if (f && f.years) {
            const mb = f.sources && f.sources.musicbrainz;
            f.decision = decide(f.years, t.spotifyYear, mb ? mb.minYear : null);
            if (f.decision.confidence === 'medium' && f.decision.agreeing[0] === 'musicbrainzByName') f.decision.confidence = 'low';
        }
        t.findings = f;
        const mb = f.sources && f.sources.musicbrainz;
        t.mbId = mb && mb.mbRecordingId;
    }

    // Smaller copy for docs/years/*.json: drops the raw MusicBrainz recording lists (kept in the local cache
    // and in "Export findings"), keeps everything the decision and the review table need.
    function slimFindings(f) {
        if (!f || !f.sources) return f;
        const mb = f.sources.musicbrainz;
        return {
            ...f,
            sources: {
                ...f.sources,
                musicbrainz: mb && {
                    ...mb,
                    isrcRecordings: undefined,
                    songRecordings: undefined,
                    recordingsChecked: (mb.isrcRecordings || []).length + (mb.songRecordings || []).length,
                },
            },
        };
    }

    // ---------- final year + flags ----------

    const SOURCE_SHORT = { musicbrainz: 'MusicBrainz', musicbrainzByName: 'MusicBrainz (by name)', wikidata: 'Wikidata', spotify: 'Spotify', deezer: 'Deezer' };

    // Reads a 'hackster-final-years' file (hand-checked years for a whole playlist).
    // Returns { playlistId, byId: { spotifyId: entry }, byIsrc: { isrc: entry }, count, skipped }
    // with entry = { year, certainty, source, note }.
    function parseFinalYears(data) {
        if (!data || data.format !== 'hackster-final-years' || !Array.isArray(data.tracks)) {
            throw new Error('not a final years file');
        }
        const out = { playlistId: data.playlistId || null, byId: {}, byIsrc: {}, count: 0, skipped: 0 };
        for (const t of data.tracks) {
            const year = parseInt(t.year, 10);
            if (!Number.isFinite(year) || (!t.id && !t.isrc)) { out.skipped++; continue; }
            const entry = { year, certainty: t.certainty || null, source: t.source || null, note: t.note || null };
            if (t.id) out.byId[t.id] = entry;
            if (t.isrc) out.byIsrc[t.isrc.toUpperCase()] = entry;
            out.count++;
        }
        return out;
    }

    // The entry of a final years file for this track: Spotify id first, ISRC as fallback
    // (Spotify sometimes swaps a track for a relinked copy with another id).
    function finalYearFor(final, t) {
        if (!final) return null;
        return final.byId[t.id] || (t.isrc && final.byIsrc[t.isrc.toUpperCase()]) || null;
    }

    // Sets year, yearSource, confidence and flag. `override` is a number or undefined; `verified` is an entry of a
    // final years file or null. Order: manual override, verified year, decision of the sources, Spotify album year.
    function applyYear(t, override, verified) {
        const sy = t.spotifyYear;
        const d = t.findings && t.findings.decision;
        const flags = [];
        if (Number.isFinite(override)) {
            t.year = override; t.yearSource = 'manual'; t.confidence = 'manual';
        } else if (verified && Number.isFinite(verified.year)) {
            t.year = verified.year; t.yearSource = 'verified'; t.confidence = 'verified';
            if (verified.certainty && verified.certainty !== 'sure') flags.push('verified, but ' + verified.certainty);
        } else if (d && d.year) {
            t.year = d.year; t.yearSource = d.agreeing.join('+'); t.confidence = d.confidence;
        } else {
            t.year = sy; t.yearSource = 'spotify-album'; t.confidence = 'low';
        }
        if (t.yearSource !== 'manual' && t.yearSource !== 'verified') {
            if (t.lookupError) flags.push('lookup error: ' + t.lookupError);
            if (t.confidence === 'medium') flags.push('only one source: ' + d.agreeing.map(s => SOURCE_SHORT[s] || s).join(', '));
            if (t.confidence === 'conflict') {
                const ys = Object.entries(t.findings.years).filter(([, y]) => y).map(([s, y]) => `${SOURCE_SHORT[s] || s} ${y}`);
                flags.push('sources disagree: ' + ys.join(', '));
            }
            if (t.confidence === 'low') flags.push(d && d.reason ? d.reason : 'not found, album year used');
            const mb = t.findings && t.findings.sources.musicbrainz;
            if (mb && mb.rejectedEarly && mb.rejectedEarly.length) {
                flags.push(`ignored ${mb.rejectedEarly.map(r => r.year).join(', ')} (before the artist's career)`);
            }
        }
        t.flag = flags.length ? flags.join('; ') : null;
        t.note = t.yearSource === 'verified' ? verified.note || null : null;
        return t;
    }

    return {
        decide, findAll, slimFindings, requiredSpotifyArtists, titleParts,
        configure, confidenceOf, normalize, songTitle, songKey, officialDate, trackKey, dedupe, mainArtists, pickEarliest, minPlausibleYear,
        resolveYears, setFindings, applyYear, findSong, parseFinalYears, finalYearFor,
    };
})();

if (typeof module !== 'undefined') module.exports = Years;
