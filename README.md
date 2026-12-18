# HACKSTER
An open-source song guessing game.
This repository includes code for 
* a webapp that allows people to create and print their own playing cards from public Spotify playlists, hosted at https://thefreal.github.io/hackster
* an app that allows users to scan these playing cards and play the encoded songs in the background, linked in releases

The webapp should work out-of-the-box as it is just a simple HTML file.
The mobile app can be built for Android using Flutter (iOS support may or may not come in the future). There is also an APK file included in the "Releases" section. Full song playback requires a Spotify Premium account.

## How the years are determined

**Rule:** a card shows the year in which **this artist first released this song**. That is the release year, not the
recording year or a chart year.

- Remasters, reissues, best-ofs, deluxe editions, re-recordings, live versions and edits by the same artist get the
  year of the artist's first release of the song (Wham!'s "Last Christmas" on "Twenty Five" → 1984).
- Covers get the year of this artist's version, never the original's.
- Duets are their own act (Bing Crosby & The Andrews Sisters). A "feat." guest doesn't make a new act.
- Classical and traditional pieces: the performer counts, not the composer.
- Never later than the Spotify album the track is on, never before the artist's career started.

**Sources**, combined per track (`docs/years.js`):

1. **MusicBrainz**: the ISRC from Spotify identifies the performing artists; then all recordings of the same song title
   by exactly those artists are searched, and the earliest *official* release counts (bootlegs are often misdated).
2. **Wikidata**: songs and singles of the artist with a publication date (only items whose performers are the card's
   artists, so a cover never inherits the original's date).
3. **Spotify catalogue**: the earliest non-compilation album or single of the same act with the same song title.
4. **Deezer**: the same idea in a second catalogue (only in `tools/fetch-years.mjs`; the Deezer API can't be called
   from a web page).

The earliest year that **two sources confirm** (±1 year) wins → confidence *high*. One source only → *medium*.
Sources that disagree → *conflict*. Nothing found → *low* (album year). Everything below *high* is highlighted in the
review table; edit the year there to override it.

**Running it for a playlist** (recommended for big playlists, runs from your computer with a proper User-Agent):

    node tools/fetch-years.mjs <playlist id or link>

Every answer is cached in `.cache/` right away and `docs/years/<playlistId>.json` is rewritten after every track, so
an interrupted run continues where it stopped. Commit that file: the generator loads it automatically and only looks up
tracks that are missing. In the generator, "Export findings" saves everything as JSON and "Load findings or final
years file" loads it again.

**Final years file:** a hand-checked list in the format `hackster-final-years` (one entry per track with `id`,
`isrc`, `year`, `certainty`, `source`, `note`) can be loaded with the same button. It is kept in the browser per
playlist. Its years beat every source; only a year typed into the review table (manual override) beats it. Tracks are
matched by Spotify id, then by ISRC; tracks it doesn't cover are looked up as usual. Entries that aren't `sure` stay
highlighted, notes show in the Note column.

**Limits:** songs from the 1940s and 1950s that are only available as later reissues are the weak spot: neither
MusicBrainz nor Wikidata always knows the original single, and the catalogues only have the reissue. Those end up as
*medium*, *conflict* or *low* and need a look.

Tests: `node --test test/years.test.mjs` (Node 20+, no dependencies).
