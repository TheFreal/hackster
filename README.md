# HACKSTER
An open-source song guessing game.
This repository includes code for 
* a webapp that allows people to create and print their own playing cards from public Spotify playlists, hosted at https://thefreal.github.io/hackster
* an app that allows users to scan these playing cards and play the encoded songs in the background, linked in releases

The webapp should work out-of-the-box as it is just a simple HTML file.
The mobile app can be built for Android using Flutter (iOS support may or may not come in the future). There is also an APK file included in the "Releases" section. Full song playback requires a Spotify Premium account.

## How the years are determined

The card generator prints the year the **recording** was first released, not the release year of the album the
playlist version sits on. Remasters, deluxe editions, best-ofs and Christmas compilations would otherwise give years
that are decades too late (Wham!'s "Last Christmas" on "Twenty Five" would say 2006 instead of 1984).

1. **MusicBrainz by ISRC.** Spotify delivers the ISRC of every track. The generator looks it up at
   `musicbrainz.org/ws/2/isrc/<ISRC>` and takes the earliest `first-release-date` of the matching recordings.
2. **MusicBrainz text search** if there is no ISRC or no match: artist + title, with suffixes like
   "- Remastered 2010", "- Single Version", "- Mono" or "(feat. …)" removed. Only results with a score of 90+ whose
   artist credit contains the Spotify artist are used. Live recordings only count if the Spotify title says "Live".
3. **Spotify album year** as a last resort, as before. It is also used when MusicBrainz names a year after the album
   year, because a recording can't be released after the album it is on; that row is highlighted.

Before printing, a review table shows every track with the Spotify year, the MusicBrainz year (linked to the
recording) and the year that will be printed. Rows are highlighted when there was no MusicBrainz match, when the year
came from the text search, when MusicBrainz says the recording is newer than the album, or when the gap is 10 years or
more. Any year can be edited by hand; overrides are stored in the browser per playlist and can be exported and
imported as JSON. Duplicates (same track, same ISRC, or same artist + title) are removed unless "Keep duplicates" is
checked. "Skip year check" restores the old, fast behaviour.

Limits:

- MusicBrainz treats a remaster as the same recording as the original. Remixes, live versions, edits and re-recordings
  are separate recordings, and get their own year. That is intended.
- The result is only as good as the MusicBrainz data. Classics are well covered; new or obscure releases often have no
  ISRC there, so the search or the Spotify year is used and the row is highlighted.
- MusicBrainz allows one request per second, so the first run of a large playlist takes several minutes
  (436 tracks ≈ 8 minutes). Results are cached in the browser for 30 days, so later runs take seconds.

Tests for the lookup logic: `node --test test/years.test.mjs` (Node 20+, no dependencies).
