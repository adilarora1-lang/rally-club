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

### Game alerts

Sign in, save preferences in **Find a game**, then open **Game alerts** and choose **Turn on game alerts**. No public profile is required. The inbox tracks new matching public games, session slots and explicitly released spare places. Each alert uses the saved locations, level range and Tokyo start times. Temporary date and format filters are ignored. Home and Find a game check for unread matches every minute while visible. **Mark all as read** syncs across devices.

**Enable on this device & send a test** requests browser permission and sends a test notification. On iPhone or iPad, use Safari’s **Share → Add to Home Screen** on iOS or iPadOS 16.4 or later. Launch Rally Club from that icon and sign in before enabling device notifications. See [WebKit’s Home Screen guidance](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Use a personal device. Alerts can arrive while signed out. Opening a notification still requires the matching signed-in account.

Device alerts are optional and limited to five subscriptions per account. Each new post can trigger one push per device, even if several courts match. Notifications contain generic text. Tap to open the inbox and check current availability. Device delivery depends on browser and network support. No push retries are scheduled. An expired subscription is removed when the provider returns 404 or 410.

Changing the saved filters starts a fresh inbox. **Turn off this device** keeps the in-app inbox and other devices. **Turn off all saved search alerts** clears delivery subscriptions and the inbox while keeping the search. Deleting preferences turns off these alerts. Separate player availability and waitlist settings are unaffected.

Migration `0017_finder_alerts` adds the public post index, account cursors, device subscriptions and a deployment-specific Web Push signing key generated in D1 on first request. Treat those tables as private. No keys belong in the client bundle, repository or logs. The service worker only handles push and notification clicks. It does not cache pages or private API responses.

### Maintaining the directory

When changing an entry, check the specific tennis entrance with the facility, update both station spellings and retain the original Japanese venue name for existing invitations. Run `npm run build`, `node --test tests/*.test.mjs tests/e2e/audit-worker.mjs` and the venue flow in `scripts/player-e2e.mjs`. Automated directory tests cover matching and translation consistency. They do not verify travel times or station proximity.

### Check for an available court

**Find a court** searches the directory in either language. Search locally by name, station or area, or narrow the list to a ward. **Official links only** includes availability portals and booking guides. The list puts portals first. Open the operator’s site, select tennis, find the Japanese facility name and check the desired date and time. Registration, eligibility rules, closures and fees depend on the operator. A venue in this directory does not imply availability or public access.

**Games here** replaces the current place selections and searches public games with the other filters intact. It leaves saved preferences and alerts alone. **Organise here** starts a link-only, unbooked draft with the facility and suggested station. It carries a feasible selected date into the form. Check the start time in Tokyo, complete any booking with the operator and confirm the reservation status yourself.

The exact-name list in `dist/play-courts.js` links 43 venues as of 2026-12-30. Each linked venue must resolve uniquely. Recheck the official facility lists and portals when changing the directory.

- [Tokyo Parks facilities](https://www.tokyo-park.or.jp/park/sports/) and [reservation service](https://kouen.sports.metro.tokyo.lg.jp/web/)
- [Koto sports facilities](https://www.city.koto.lg.jp/104010/bunkasports/sports/torikumi/6384.html) and [Sports Net](https://yoyaku.koto-sports.net/)
- [Ota Uguisu Net](https://www.yoyaku.city.ota.tokyo.jp/eshisetsu/menu/Welcome.cgi)
- [Shibuya availability search](https://www.yoyaku.city.shibuya.tokyo.jp/confirm/)
- [Setagaya Keyaki Net guide](https://www.city.setagaya.lg.jp/01111/15611.html)
- [Meguro reservation guide](https://www.city.meguro.tokyo.jp/kusei/onlineservice/shisetsuyoyaku/index.html)

The browser tests inspect links locally and block external requests. They cannot establish current availability, registration eligibility or successful booking.
