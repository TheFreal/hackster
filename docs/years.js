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

    // Fills track.mb (findings), mbYear, mbSource, mbId, mbError on each track.
    // opts: { onProgress(done, total, fromCache), signal (AbortSignal), imported: { trackId: findings } }
    async function resolveYears(tracks, opts = {}) {
        let done = 0, fromCache = 0;
        const total = tracks.length;
        const imported = opts.imported || {};
        if (opts.onProgress) opts.onProgress(done, total, fromCache);
        for (const t of tracks) {
            if (opts.signal && opts.signal.aborted) break;
            t.mbError = null;
            try {
                let f = imported[t.id] && imported[t.id].version === 3 ? imported[t.id] : null;
                if (f) {
                    fromCache++;
                } else {
                    const r = await findSong(t);
                    f = r.findings;
                    if (r.allCached) fromCache++;
                }
                setFindings(t, f);
            } catch (e) {
                t.mbError = String(e.message || e);
            }
            done++;
            if (opts.onProgress) opts.onProgress(done, total, fromCache);
        }
        return { done, total, fromCache };
    }

    function setFindings(t, f) {
        if (!f.confidence) f.confidence = confidenceOf(f, t.spotifyYear);
        t.mb = f;
        t.mbYear = f.mbYear;
        t.mbId = f.mbRecordingId;
        t.mbSource = f.mbYear ? (f.artistSource === 'isrc' ? 'isrc' : 'name') : null;
    }

    // ---------- final year + flags ----------

    // Sets year, yearSource and flag. `override` is a number or undefined.
    // Spotify's album year is an upper bound: the artist released the song no later than this album.
    function applyYear(t, override) {
        const sy = t.spotifyYear;
        const flags = [];
        if (Number.isFinite(override)) {
            t.year = override; t.yearSource = 'manual';
        } else if (t.mbYear && !(sy && t.mbYear > sy)) {
            t.year = t.mbYear; t.yearSource = t.mbSource === 'isrc' ? 'mb-isrc' : 'mb-name';
        } else {
            t.year = sy; t.yearSource = 'spotify';
        }
        if (t.yearSource !== 'manual') {
            if (t.mbError) flags.push('MusicBrainz error: ' + t.mbError);
            else if (!t.mb || !t.mb.artists.length) flags.push('artist not found on MusicBrainz');
            else if (!t.mbYear) flags.push('song not found on MusicBrainz');
            if (t.yearSource === 'mb-name') flags.push('artist matched by name only, please check');
            if (t.mbYear && sy && t.mbYear > sy) flags.push(`MusicBrainz says ${t.mbYear}, after the album year: album year used`);
            if (t.mb && t.mb.confidence === 'medium' && t.yearSource !== 'spotify') flags.push('backed by a single release only');
            if (t.mb && t.mb.rejectedEarly && t.mb.rejectedEarly.length) {
                flags.push(`ignored ${t.mb.rejectedEarly.map(r => r.year).join(', ')} (before the artist's career)`);
            }
        }
        t.flag = flags.length ? flags.join('; ') : null;
        return t;
    }

    return {
        configure, confidenceOf, normalize, songTitle, songKey, officialDate, trackKey, dedupe, mainArtists, pickEarliest, minPlausibleYear,
        resolveYears, setFindings, applyYear, findSong,
    };
})();

if (typeof module !== 'undefined') module.exports = Years;
