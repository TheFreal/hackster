// Hackster: determine the year a recording was first released.
//
// Source of truth is MusicBrainz: the ISRC from Spotify is looked up first,
// a text search is the fallback. Spotify's album year is the last resort.
// No dependencies, no build step. Loaded as a plain <script> in index.html
// and usable from Node for tests (module.exports at the bottom).

const Years = (() => {

    const MB_BASE = 'https://musicbrainz.org/ws/2';
    const MB_MIN_INTERVAL_MS = 1100;          // MusicBrainz allows 1 request/second per IP
    const MB_BACKOFF_MS = [2000, 4000, 8000]; // on 429 and 5xx (503 = rate limited)
    const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    const SEARCH_MIN_SCORE = 90;
    const BIG_GAP_YEARS = 10;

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

    // Remove suffixes that only describe mastering or the edition, not a different recording.
    // Kept on purpose: Live, Remix, Rerecorded, "1947 Version" etc., because those are other recordings.
    function cleanTitle(title) {
        let t = title || '';
        const dashOrParen = [
            /\s*[-–]\s*(\d{4}\s+)?(digital(ly)?\s+)?remaster(ed)?(\s+(version\s+)?\d{4})?(\s+version)?\s*$/i,
            /\s*[-–]\s*(single|album)\s+version\s*$/i,
            /\s*[-–]\s*(mono|stereo)(\s+version)?\s*$/i,
            /\s*[-–]\s*(radio\s+)?edit\s*$/i,
            /\s*[(\[](\d{4}\s+)?(digital(ly)?\s+)?remaster(ed)?(\s+(version\s+)?\d{4})?(\s+version)?[)\]]\s*$/i,
            /\s*[(\[](single|album)\s+version[)\]]\s*$/i,
            /\s*[(\[](mono|stereo)(\s+version)?[)\]]\s*$/i,
            /\s*[(\[](radio\s+)?edit[)\]]\s*$/i,
            /\s*[(\[](feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]]\s*$/i,
            /\s*[-–]\s*(feat\.?|ft\.?|featuring)\s+.*$/i,
        ];
        // Repeat, because suffixes can be stacked ("… (feat. X) - Remastered 2010").
        let prev;
        do {
            prev = t;
            for (const re of dashOrParen) t = t.replace(re, '');
        } while (t !== prev);
        return t.trim();
    }

    function isLive(s) {
        return /\blive\b/i.test(s || '');
    }

    function trackKey(track) {
        return normalize(track.primaryArtist) + '|' + normalize(cleanTitle(track.rawName));
    }

    // ---------- duplicates ----------

    // Keeps the first of each group: same Spotify id, same ISRC, or same artist + cleaned title.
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

    function cacheGet(key) {
        try {
            const raw = localStorage.getItem(key);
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
            localStorage.setItem(key, JSON.stringify(Object.assign({}, value, { ts: Date.now() })));
        } catch (e) { /* storage full or disabled: just don't cache */ }
    }

    // ---------- MusicBrainz request queue ----------

    let lastRequestAt = 0;
    let queue = Promise.resolve();
    const sleep = ms => new Promise(r => setTimeout(r, ms));

    // Strictly sequential, at least MB_MIN_INTERVAL_MS between the start of two requests.
    // Browsers can't set User-Agent; they send Origin and Referer, which identify the generator page.
    function mbFetch(path) {
        const run = async () => {
            for (let attempt = 0; ; attempt++) {
                const wait = lastRequestAt + MB_MIN_INTERVAL_MS - Date.now();
                if (wait > 0) await sleep(wait);
                lastRequestAt = Date.now();
                const res = await fetch(MB_BASE + path, { headers: { 'Accept': 'application/json' } });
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

    // Earliest first-release-date among recordings; returns { year, id } or null.
    function earliest(recordings) {
        let best = null;
        for (const r of recordings || []) {
            const y = yearOf(r['first-release-date']);
            if (y && (!best || y < best.year)) best = { year: y, id: r.id };
        }
        return best;
    }

    // ---------- lookups ----------

    function isRerecording(s) {
        return /\bre-?\s?record(ed|ing)?\b/i.test((s || '').replace(/\u2010/g, '-'));
    }

    // An ISRC can be attached to several MusicBrainz recordings (e.g. the original and a re-recording).
    // Prefer the ones whose live / re-recorded status matches the Spotify title. Exported for tests.
    function matchVersion(recordings, rawName) {
        let recs = recordings || [];
        for (const test of [isRerecording, isLive]) {
            const wanted = test(rawName);
            const same = recs.filter(r => test(r.title) || test(r.disambiguation) ? wanted : !wanted);
            if (same.length) recs = same;
        }
        return recs;
    }

    // The ISRC cache keeps the candidate recordings, so the version filter above also applies to cached data.
    async function lookupIsrc(isrc, rawName) {
        const key = 'hackster:mb:isrc:' + isrc;
        let cached = cacheGet(key);
        if (cached && !Array.isArray(cached.recordings)) cached = undefined; // older cache format
        let recordings;
        if (cached) {
            recordings = cached.recordings;
        } else {
            const data = await mbFetch('/isrc/' + encodeURIComponent(isrc) + '?fmt=json');
            recordings = ((data && data.recordings) || []).map(r => ({
                id: r.id, title: r.title, disambiguation: r.disambiguation || '',
                'first-release-date': r['first-release-date'] || '',
            }));
            const best = earliest(recordings);
            cacheSet(key, { year: best ? best.year : null, source: 'isrc', recordings });
        }
        const best = earliest(matchVersion(recordings, rawName));
        return { year: best ? best.year : null, id: best ? best.id : null, cached: !!cached };
    }

    function luceneQuote(s) {
        return '"' + s.replace(/[\\"]/g, '\\$&') + '"';
    }

    // Pure filter on search results, exported for tests.
    function pickSearchResult(recordings, track) {
        const artistNorm = normalize(track.primaryArtist);
        const wantLive = isLive(track.rawName);
        const ok = (recordings || []).filter(r => {
            if ((r.score || 0) < SEARCH_MIN_SCORE) return false;
            const credits = r['artist-credit'] || [];
            const full = normalize(credits.map(c => (c.name || '') + (c.joinphrase || '')).join(''));
            const names = credits.map(c => normalize(c.name)).concat(credits.map(c => normalize(c.artist && c.artist.name)));
            if (!names.includes(artistNorm) && !(' ' + full + ' ').includes(' ' + artistNorm + ' ')) return false;
            if (!wantLive && (isLive(r.disambiguation) || isLive(r.title))) return false;
            return true;
        });
        return earliest(matchVersion(ok, track.rawName));
    }

    async function lookupSearch(track) {
        const title = cleanTitle(track.rawName);
        const key = 'hackster:mb:search:' + trackKey(track);
        const cached = cacheGet(key);
        if (cached) return { year: cached.year, id: cached.id, cached: true };
        const query = 'recording:' + luceneQuote(title) + ' AND artist:' + luceneQuote(track.primaryArtist);
        const data = await mbFetch('/recording?fmt=json&limit=25&query=' + encodeURIComponent(query));
        const best = pickSearchResult(data && data.recordings, track);
        cacheSet(key, { year: best ? best.year : null, id: best ? best.id : null, source: 'search' });
        return { year: best ? best.year : null, id: best ? best.id : null, cached: false };
    }

    // Fills mbYear / mbSource / mbId / mbError on each track.
    // opts: { onProgress(done, total, fromCache), signal (AbortSignal) }
    async function resolveYears(tracks, opts = {}) {
        let done = 0, fromCache = 0;
        const total = tracks.length;
        if (opts.onProgress) opts.onProgress(done, total, fromCache);
        for (const t of tracks) {
            if (opts.signal && opts.signal.aborted) break;
            t.mbYear = null; t.mbSource = null; t.mbId = null; t.mbError = null;
            try {
                let hit = null, allCached = true;
                if (t.isrc) {
                    const r = await lookupIsrc(t.isrc, t.rawName);
                    allCached = allCached && r.cached;
                    if (r.year) hit = { year: r.year, id: r.id, source: 'isrc' };
                }
                if (!hit && !(opts.signal && opts.signal.aborted)) {
                    const r = await lookupSearch(t);
                    allCached = allCached && r.cached;
                    if (r.year) hit = { year: r.year, id: r.id, source: 'search' };
                }
                if (hit) { t.mbYear = hit.year; t.mbSource = hit.source; t.mbId = hit.id; }
                if (allCached) fromCache++;
            } catch (e) {
                t.mbError = String(e.message || e);
            }
            done++;
            if (opts.onProgress) opts.onProgress(done, total, fromCache);
        }
        return { done, total, fromCache };
    }

    // ---------- final year + flags ----------

    // Sets year, yearSource and flag. `override` is a number or undefined.
    function applyYear(t, override) {
        const sy = t.spotifyYear;
        // A recording can't be first released after the album it is on, so such a match is ignored (but flagged).
        const mbPlausible = t.mbYear && !(sy && t.mbYear > sy);
        if (Number.isFinite(override)) {
            t.year = override; t.yearSource = 'manual';
        } else if (!mbPlausible) {
            t.year = sy; t.yearSource = 'spotify';
        } else if (t.mbYear && t.mbSource === 'isrc') {
            t.year = t.mbYear; t.yearSource = 'mb-isrc';
        } else if (t.mbYear && t.mbSource === 'search') {
            t.year = t.mbYear; t.yearSource = 'mb-search';
        } else {
            t.year = sy; t.yearSource = 'spotify';
        }
        const flags = [];
        if (t.yearSource !== 'manual') {
            if (t.yearSource === 'spotify' && !t.mbYear) flags.push(t.mbError ? 'MusicBrainz error: ' + t.mbError : 'no MusicBrainz match');
            if (t.yearSource === 'mb-search') flags.push('found by text search, please check');
            if (t.mbYear && sy && t.mbYear > sy) flags.push(`MusicBrainz says ${t.mbYear}, after the album year: probably a wrong match, album year used`);
            if (t.mbYear && sy && sy - t.mbYear >= BIG_GAP_YEARS) flags.push(`${sy - t.mbYear} years older than the album`);
        }
        t.flag = flags.length ? flags.join('; ') : null;
        return t;
    }

    return {
        normalize, cleanTitle, trackKey, dedupe, pickSearchResult, matchVersion, earliest,
        resolveYears, applyYear, lookupIsrc, lookupSearch,
    };
})();

if (typeof module !== 'undefined') module.exports = Years;
