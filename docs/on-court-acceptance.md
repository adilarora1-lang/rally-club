# Can a player get on court?

Use Node 24, locked dependencies, and [the local Playwright setup](../tests/e2e/README.md). Build the exact revision under review. The runner uses a disposable database and media directory on an unused loopback port. Testing uses 43224 and Main uses 43220. Do not start a second preview. The default player suite stays unchanged. Run the focused cases explicitly.

## Released baseline

```sh
npm run build
node --test tests/*.test.mjs tests/e2e/{audit-worker,offer-expiry,player-discovery,spare-place}.mjs
E2E_PORT=43224 E2E_FLOW=findAndPlay,sameLevel,friendPrivacy,startLeague node scripts/player-e2e.mjs chrome webkit
E2E_PORT=43224 E2E_FLOW=discovery,league,video node scripts/player-e2e.mjs chrome webkit
```

## Combined candidate

Repeat the baseline, then run each line separately. These are required candidate checks. The new routes, social APIs and court shortcuts are absent from v29. Do not treat a missing control or a failed setup as a pass. Use a single flow name to isolate a failure.

```sh
E2E_PORT=43224 E2E_FLOW=courtAvailability,privateGoal node scripts/player-e2e.mjs chrome webkit
E2E_PORT=43224 E2E_FLOW=teamBoundary,stalePreview node scripts/player-e2e.mjs chrome webkit
E2E_PORT=43224 E2E_FLOW=friendFilm,featuredFilm node scripts/player-e2e.mjs chrome webkit
```

Each flow runs in Japanese and English at 375 × 812 touch and 1440 × 900 desktop. Record commit, engine, viewport, locale, flow name, failure step and expected versus observed state. The browsers use local test identities. No external invitation, booking, recording or message is sent. Real sign-in, phone hardware and court inventory remain separate checks.

## What the journeys establish

| Player goal | Evidence |
| --- | --- |
| Find a game and get there | `findAndPlay` searches a place, date and level with two controls, one wrong-level and one link-only. A guest takes the last place. A visitor cannot see the name. Home gives the same court, directions and a 90-minute Tokyo calendar entry. |
| Find an available court | `courtAvailability` follows Play to the finder, checks a venue per operator, filters an unrelated private school and starts a link-only draft with court status pending. The finder sends the player to the operator to check a time. Joining a game and reserving a facility are separate decisions. |
| Find someone at my level | `sameLevel` sets up two level-5 players, a level-8 player and a private profile. Only the common hour appears. Accepting a hit does not create a booking. Opting out removes eligibility. `friendPrivacy` checks mutual approval, private groups and removal. |
| Start a league | `courtAvailability` also tests the entry from Play. `startLeague` creates a local eight-player season, checks fixture preview and keeps invitation credentials out of spectator markup. `league` covers claiming a place and score confirmation. |
| Improve privately | `privateGoal` saves two different goals on a shared browser, switches between two accounts and a guest, clears one goal and enters practice upload. No goal should cross identities or trigger a POST. |
| Share deliberately | `teamBoundary` checks pending, unrelated, accepted and removed members, reactions and team-only posts. `stalePreview` switches accounts between preview and publish. `friendFilm` checks byte ranges, comments, unfriend and revocation. `featuredFilm` checks consent, public profile promotion and unlisting. The video cases use the bundled animation as test data. |

## Where to check court times

The app does not receive a live inventory feed. The local test checks link targets and labels without opening a provider. The following operator pages were checked separately on 30 December 2026.

- [Tokyo Parks](https://kouen.sports.metro.tokyo.lg.jp/web/) offers a vacancy search. [Koto Sports Net](https://yoyaku.koto-sports.net/) explains how available tennis courts are counted. [Ota](https://www.yoyaku.city.ota.tokyo.jp/eshisetsu/menu/Welcome.cgi) offers a search before sign-in.
- [Shibuya](https://www.yoyaku.city.shibuya.tokyo.jp/confirm/) is the reservation portal. Its [official manual](https://files.city.shibuya.tokyo.jp/assets/12995aba8b194961be709ba879857f70/678ff096c6e34e50bcbb22cd330b2799/new_sports_gakkou2.pdf) describes checking availability. The portal view depends on browser rendering. No individual time was verified.
- [Setagaya](https://www.city.setagaya.lg.jp/01111/15611.html) and [Meguro](https://www.city.meguro.tokyo.jp/kusei/onlineservice/shisetsuyoyaku/index.html) are guides. [Setagaya’s usage instructions](https://www.city.setagaya.lg.jp/01111/8111.html) link to a separate system. That direct system returned an error during this check. Keep the guide label and avoid promising a vacancy.

Hold release if a player can see a restricted post, profile association, clip or goal, if a booking conflicts or exposes the roster, or if a draft implies that the facility has been booked. Before claiming a specific slot is free, verify it with the operator. Live inventory or booking inside Rally Club would need authorized operator access.
