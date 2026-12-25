# Tokyo venue access

The [Tokyo venue directory](https://tennisnavi.jp/place/tokyo/) supplies the original facility names. Each row in `dist/courts.js` stores the ward, ward search key, Japanese name, English label and one suggested rail stop in Japanese and English. The station fields omit 駅 and Station. The suggestions were compiled from public access information, including facility operators, schools, ward pages and transit listings. Some railway names were cross-checked against the [Japanese station list](https://github.com/piuccio/open-data-jp-railway-stations).

The host can replace the station. The suggested stop is a starting point for planning a trip. It may require a bus or a walk. It is not a measured shortest walking route or a live transport estimate. For instance, [Ariake Tennis Park](https://www.tptc.co.jp/park/02_03/access) lists both Ariake and Ariake Tennis no Mori. The form suggests the latter. Other examples include [Komazawa Olympic Park](https://www.sports-tokyo-info.metro.tokyo.lg.jp/facility/detail/18/1), [Kiba Park](https://www.tokyo-park.or.jp/park/kiba/) and [Nishi-Kasai](https://www.city.edogawa.tokyo.jp/e028/kuseijoho/gaiyo/shisetsuguide/bunya/sportsshisetsu/tennis/nishikasaitennis.html).

Both name lookups run locally. Only a complete venue match fills access details. A selection saves the Japanese facility name for directions and the host's chosen station for discovery. The ward is derived from the venue on display and search. Typing an unlisted venue or planning by area still works. No location permission or geocoding service is required.

In **Find a game**, type either language and select a venue, area or station, or search the text directly. Selecting a station such as 有明テニスの森駅 (Ariake Tennis no Mori Station) narrows the search to that stop. Selecting 江東区 (Koto Ward) searches the ward. A public listing with a recognised venue and no published station uses the directory suggestion. For a spare place released from a private invitation, only the public venue is used to infer a stop. Existing availability alerts keep their area matching rules.

### Search several places

Choose as many suggestions as you need, or type a custom place and tap **Add**. Tap **Search** to find games at any of the selected places. Date, time, format and level still apply to every match. A court listed under two of your choices appears once. Remove individual places with × or use **Clear** to start again.

### Save a weekly search

Choose a level and range, then select days and a start time. Leave the days blank to include every day or select **Any time** to search whole days. **Add another time** lets you combine weekday evenings with Saturday mornings. Each row stays together. For custom hours, 09:30 to 11:00 matches games starting at or after 09:30 and before 11:00 in Tokyo, even if play ends later.

**Save preferences** keeps one private set of places, level, range and weekly hours. Any of these can be left open. **Use my preferences** runs that search with the current date and format. **Manage** shows the saved choices and lets you replace or delete them. Clearing the search keeps your preferences. Signed-in players can reuse them across devices. Guest saves stay in the current browser. Saving a search leaves your profile, availability and alerts unchanged.

The finder sends one `area` parameter per place and one `window` per group of days and times. Simple time searches still use `when`. Migration `0016_finder_preferences` adds a nullable preferences column to `finder_places`. Older saved lists only replace places until the player updates them.

### Maintaining the directory

When changing an entry, check the specific tennis entrance with the facility, update both station spellings and retain the original Japanese venue name for existing invitations. Run `npm run build`, `node --test tests/*.test.mjs tests/e2e/audit-worker.mjs` and the venue flow in `scripts/player-e2e.mjs`. Automated directory tests cover matching and translation consistency. They do not verify travel times or station proximity.
