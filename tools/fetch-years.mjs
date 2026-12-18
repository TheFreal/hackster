#!/usr/bin/env node
// Determines the card year of every track in a Spotify playlist and writes docs/years/<playlistId>.json.
// Sources: MusicBrainz, Wikidata, Spotify catalogue, Deezer (see docs/years.js).
// Same logic as the card generator (docs/years.js), but run from Node with a proper User-Agent.
//
//   node tools/fetch-years.mjs <playlist id or link>
//
// Nothing gets lost: every MusicBrainz answer goes into .cache/musicbrainz.json right away, and the output
// file is rewritten after every track. Running the command again continues where it stopped; tracks that
// are already in docs/years/<playlistId>.json are not queried again (use --refresh to redo them).
// Node 20+, no dependencies.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Years = createRequire(import.meta.url)(path.join(root, 'docs/years.js'));

// Public client of the card generator (same as in docs/index.html), overridable via env.
const SPOTIFY_BASIC = process.env.SPOTIFY_BASIC ||
    'MDdiMTIzZjAzNDM5NGIzMWE2ODViYWQxMjdjYzlhMWQ6NWNlYWU4OTExNDQxNGNkY2JmOGNmYmIzNjJjMjg0YTc=';

const args = process.argv.slice(2);
const refresh = args.includes('--refresh');
const input = args.find(a => !a.startsWith('--'));
if (!input) {
    console.error('Usage: node tools/fetch-years.mjs <playlist id or link> [--refresh]');
    process.exit(1);
}
const playlistId = (input.match(/[0-9A-Za-z]{22}/) || [])[0];
if (!playlistId) {
    console.error('Not a Spotify playlist id or link: ' + input);
    process.exit(1);
}

// ---------- persistent cache (localStorage replacement) ----------

const cacheFile = path.join(root, '.cache', 'musicbrainz.json');
fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
let cache = {};
try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (e) { /* first run */ }

function writeAtomic(file, text) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
}

Years.configure({
    userAgent: 'Hackster/2.0 ( https://github.com/TheFreal/hackster )',
    storage: {
        getItem: key => (key in cache ? cache[key] : null),
        setItem: (key, value) => {
            cache[key] = value;
            writeAtomic(cacheFile, JSON.stringify(cache));
        },
    },
});

// ---------- Spotify ----------

let spotifyToken = null;

async function spotifyGet(url) {
    for (let attempt = 0; attempt < 5; attempt++) {
        const res = await fetch(url, { headers: { Authorization: 'Bearer ' + spotifyToken } });
        if (res.status === 429) {
            await new Promise(r => setTimeout(r, 1000 * (parseInt(res.headers.get('retry-after'), 10) || 2)));
            continue;
        }
        return res.ok ? res.json() : null;
    }
    return null;
}

async function spotifyTracks(id) {
    const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Authorization': 'Basic ' + SPOTIFY_BASIC },
        body: 'grant_type=client_credentials',
    });
    const { access_token } = await tokenRes.json();
    spotifyToken = access_token;
    let url = `https://api.spotify.com/v1/playlists/${id}/items?limit=100`;
    const tracks = [];
    let position = 0;
    while (url) {
        const res = await fetch(url, { headers: { Authorization: 'Bearer ' + access_token } });
        if (!res.ok) throw new Error(`Spotify HTTP ${res.status}`);
        const data = await res.json();
        for (const entry of data.items || []) {
            position++;
            const t = entry.item ?? entry.track;
            if (!t || !t.id || entry.is_local || t.is_local || t.type !== 'track') continue;
            const album = t.album || {};
            tracks.push({
                position,
                id: t.id,
                rawName: t.name,
                artist: t.artists.map(a => a.name).join(', '),
                artistNames: t.artists.map(a => a.name),
                artistIds: t.artists.map(a => a.id),
                primaryArtist: t.artists[0] ? t.artists[0].name : '',
                isrc: (t.external_ids && t.external_ids.isrc) || null,
                spotifyYear: parseInt((album.release_date || '').slice(0, 4), 10) || null,
                albumName: album.name || '',
                albumType: album.album_type || '',
            });
        }
        url = data.next;
    }
    return tracks;
}

// ---------- main ----------

const outFile = path.join(root, 'docs', 'years', `${playlistId}.json`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
let previous = {};
if (!refresh) {
    try {
        for (const t of JSON.parse(fs.readFileSync(outFile, 'utf8')).tracks) {
            if (t.findings && t.findings.version === 4) previous[t.id] = t.findings;
        }
    } catch (e) { /* no previous file */ }
}

const tracks = await spotifyTracks(playlistId);
Years.configure({ spotifyFetch: spotifyGet, deezer: true });
const { kept } = Years.dedupe(tracks.map(t => ({ ...t })));
const keptIds = new Set(kept.map(t => t.id));

function save() {
    const out = {
        format: 'hackster-findings',
        version: 4,
        playlistId,
        exportedAt: new Date().toISOString(),
        rule: 'year = first release of this song by the artist(s) on the card',
        tracks: tracks.map(t => ({
            position: t.position,
            id: t.id,
            rawName: t.rawName,
            artist: t.artist,
            isrc: t.isrc,
            albumName: t.albumName,
            albumType: t.albumType,
            spotifyYear: t.spotifyYear,
            year: t.year ?? null,
            yearSource: t.yearSource ?? null,
            confidence: t.confidence ?? null,
            flag: t.flag ?? null,
            duplicate: !keptIds.has(t.id),
            findings: Years.slimFindings(t.findings) || null,
        })),
    };
    writeAtomic(outFile, JSON.stringify(out) + '\n');
}

const started = Date.now();
let i = 0;
for (const t of tracks) {
    i++;
    let note = 'cached';
    if (previous[t.id]) {
        Years.setFindings(t, previous[t.id]);
    } else {
        try {
            const r = await Years.findAll(t);
            Years.setFindings(t, r.findings);
            if (!r.allCached) note = 'queried';
        } catch (e) {
            t.lookupError = String(e.message || e);
            note = 'error: ' + t.lookupError;
        }
    }
    Years.applyYear(t, undefined);
    if (t.lookupError || (t.findings && Object.keys(t.findings.errors || {}).length)) {
        note += ' (source errors: ' + Object.entries((t.findings && t.findings.errors) || {}).map(([k, v]) => k + ' ' + v).join(', ') + ')';
        t.findings = null; // retried on the next run; cached answers make that cheap
    }
    save();
    const secs = Math.round((Date.now() - started) / 1000);
    const ys = t.findings ? Object.entries(t.findings.years).filter(([, y]) => y).map(([k, y]) => k.slice(0, 2) + y).join(' ') : '';
    console.log(`${String(i).padStart(3)}/${tracks.length} ${String(t.year).padEnd(4)} ${(t.confidence || '-').padEnd(8)} ${ys.padEnd(28)} ` +
        `${t.artist} – ${t.rawName}  [${note}, ${secs}s]`);
}

const counts = {};
for (const t of tracks) counts[t.findings ? t.confidence : 'error'] = (counts[t.findings ? t.confidence : 'error'] || 0) + 1;
console.log(`\nDone: ${outFile}\n` + Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', '));
