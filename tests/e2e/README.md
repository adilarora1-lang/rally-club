# Player journey release checks

Run from the application checkout with Node 24 after installing locked dependencies. Build the exact revision under review before each run. The Worker in the browser suite comes from the generated bundle, including its embedded client assets.

## Baseline

```sh
npm ci
npm run build
node --test tests/*.test.mjs
node scripts/player-e2e.mjs chrome webkit
```

The last command uses Playwright as an optional test tool. Use an installed copy resolvable by Node or set `NODE_PATH` to its parent node_modules directory. Tested with Playwright 1.62.1. For a separate local installation without changing the app lockfile, use the following once.

```sh
npm install --prefix .local/browser-tools --no-save playwright@1.62.1
export NODE_PATH="$PWD/.local/browser-tools/node_modules"
"$NODE_PATH/.bin/playwright" install chromium webkit
node scripts/player-e2e.mjs chromium webkit
```

Use `chrome` for installed Chrome or `chromium` for Playwright Chromium. With no arguments the runner uses Chromium. Set `E2E_PORT` to the assigned unused loopback preview port, default 43224 in Testing. The runner starts its own copy of the existing preview with fresh temporary SQLite and media storage. It will fail if the port is occupied. It stops the preview and removes that run's temporary directory on normal exit or test failure. It never needs hosted credentials.

Each engine runs the selected journeys with Japanese and English at 375 × 812 touch and 1440 × 900 desktop, Tokyo time. Each journey gets fresh browser contexts. Only the test clients simulate signed-in accounts. Browser routing blocks off-origin traffic including model downloads. No invitation, calendar or LINE action needs external delivery. The video is a bundled animated point.

- `E2E_FLOW=team` follows an accepted team member from Share to game creation, invite preview, draft isolation and delivery on Home and Share.
- `E2E_FLOW=social` checks level-matched friend requests, journal privacy at preview and publish, profile access, reactions, team membership and revocation across two accounts and a guest.
- `E2E_FLOW=connected` follows the home page choices, court directory, host reservation, public spare, guest booking, calendar privacy, withdrawal, revocation and repeat form.
- `E2E_FLOW=venue,places` checks location suggestions in both languages, overlapping and mixed location searches, guest saves, account changes and cross-device saved searches with level ranges, custom hours and different days. It also checks that changing language keeps edits and that a saved search leaves the current date and format intact.
- `E2E_FLOW=alerts` checks explicit opt-in, new matching posts, filtering, opening a game, cross-device read state, editing a saved search and opting out.
- Run `node --test tests/e2e/push-device.mjs` separately with Chrome and Playwright. It registers the real service worker on loopback, simulates the permission prompt, subscription and push gateway, and checks the server sends a test and a new post with all tabs closed. This does not verify delivery to a physical device.
- `E2E_FLOW=discovery` checks overlapping player windows, a matching game alert, finder drafts, invitations, acceptance and opting out.
- `E2E_FLOW=scanner` runs the local scanner on a bundled doubles animation. It checks manual identity, review controls when suggestions are available, singles court setup, unavailable model fallback and confirmed stats.
- `E2E_FLOW=focus` checks practice cues across a change of account in the same browser.
- `E2E_FLOW=player` tests Japanese default, the English toggle, five mobile tabs, profile privacy, discovery, a shared booking, cancellation, polling, Home offers, linking and calendar targets across devices.
- `E2E_FLOW=league` uses separate organizer, opponent and spectator browsers. It checks an invitation, score submission, standings before confirmation and a recorded win after confirmation.
- `E2E_FLOW=video` checks playback, manual correction, confirmed stats and My Game replay time, consent, attachment, repeat isolation, comments, audience changes, account switching and removal.
- The standard Node tests also exercise 25 distinct guest cookies with concurrent retries, competing responses, the slot-start boundary, overlap, public capacity, claim ownership and stale league scores. These test the built Worker against SQLite. They do not measure production throughput.

Use one flow to diagnose a failure, for example `E2E_FLOW=video node scripts/player-e2e.mjs webkit`. Select several flows with a comma-separated list. Set `E2E_SMOKE=1` for an English mobile spot check only. Omit it for release testing. A failed assertion or uncaught page error sets a failing exit code. Record the source SHA, browser version, language, layout, role, step, expected and actual result. Store any logs or cropped screenshots locally and omit private links, personal content and credentials.

## Additional checks for the combined revision

These commands deliberately exercise requirements beyond the v20 baseline. Run them separately in addition to the baseline before release. A failure must be resolved or explicitly assessed against the approved behavior.

```sh
node --test tests/e2e/offer-expiry.mjs tests/e2e/spare-place.mjs tests/e2e/player-discovery.mjs
node scripts/progress-e2e.mjs
node scripts/progress-e2e.mjs webkit
```

Run the progress scripts sequentially on Main's free loopback port 43220. They cover group invitations, session history, practice cues, uploaded recordings, replay and comparisons with account changes.

The expiry suite advances the server clock across midnight JST. It checks one millisecond before the deadline, a stale action exactly at the 30-minute boundary with no intervening poll, and simultaneous reads and a late join after rollover. It does not prove scheduler operation in a hosted environment. The spare-place check races two public guests against the same remaining slot, checks the winner’s schedule and privacy, and gives the private queue priority on withdrawal. Discovery pairs a recurring schedule with one Tokyo date, then tests competing invites, replies and opt-out.

The focus check saves a unique cue as A, changes test identity in the same context to a guest, B, then A again, and checks the editable value after opening Account and My Game. It runs twice, first using hash navigation with no window focus event, then with full reloads. This models a session changing while a tab remains active. It does not exercise the hosting provider’s authentication flow. A guest or B seeing A’s cue is a privacy failure. A must retain the cue.

## Release checklist and manual follow-up

Review each case against the automated evidence. Record any untested steps separately. Reuse the page, identity and isolated Worker helpers. Run each browser case in both languages and both layouts. Verify visible keyboard focus, labels, text statuses, usable controls without horizontal overflow, back navigation and reload. Check the matching permission rule at the Worker as well as the UI.

| ID and priority | Setup and actions | Pass criteria and evidence |
| --- | --- | --- |
| HOME-01 P0 | Empty signed-out browser, then a player with an offer and a confirmed game. Try Find, Organise and Analyse from Home. Open each organizer choice, example queue and video. | Tokyo and the three player goals are clear. Real availability and empty fallback are accurate. Examples remain separate. Offers and the next booking precede promotion. Record routes and the five mobile destinations. |
| FIND-01 P0 | Two listed accounts and a private control. Set overlapping recurring and single-date windows near midnight with a matching station, level and playing preference. Shift one field at a time. Invite, retry, decline, invite again when allowed, accept, then opt out. | Only eligible opted-in players appear. Disallowed or duplicate actions fail. Only the intended recipient can respond. Opting out removes visibility and alerts. No private schedule, contact or invitation data leaks. Test game alerts with local stubs only. |
| HOST-01 P0 | Select a directory court, booked status, format, capacity and host self-reservation. Publish two adjacent slots, then repeat and edit a slot. | Capacity counts the host exactly once when requested. Repeating resets confirmation and starts with empty rosters. Check original independence and no duplicate publication. |
| QUEUE-01 P0 | Queue three guests. Cancel twice. Accept one offer and decline or expire the other. Reopen Home and the session, then cancel the event. | Exact JST deadlines agree with server state. No double claim, stale prompt or invalid action survives cancellation. Exercise denied notification permission and active-page alerts without sending. Check offline wording separately. |
| SPARE-01 P0 | Host opts one spare court place into public discovery. Try with an active waitlist first. Race two joins, withdraw, revoke, replay the public link and try non-host edits. | Existing offers take priority. At most one public place is consumed. Public responses, HTML, links and calendar payloads omit the private session ID, link, notes and roster. Revocation ends further public claims. |
| GROUP-01 P0 | Save a regular group, reopen it, edit membership and repeat a session. Switch to another user on the same browser, then try a separate guest. | Only authorized roles see and edit membership. Invitations are explicit. No auto-enrolment, prior results or recordings carry over. |
| PROGRESS-01 P1 | Complete a game, open its review, correct a winner to an error, remove a duplicate, save one practice focus and reopen across account changes. | Only confirmed personal moments contribute. Counts and replay timestamps follow edits. Undo, empty and partial reviews are clear. Record the actual storage scope. |
| AI-01 P0 | Try singles with and without guidance, doubles, an uncertain player, an empty clip and an unavailable model. Select hand and court, review up to five suggestions, skip, correct, undo and reopen. | Ambiguous players stay unassigned. Doubles needs manual identity confirmation. Suggestions never silently change stats. The manual path remains usable. Synthetic tests cannot establish accuracy, generalization or time saved. Use separately approved blind evaluation for those claims. |

Match controls by their semantic role or stable attributes when the corresponding branches arrive. Adapt existing selectors only after inspecting the changed rendered state. Keep private QA sign-in, physical phone playback, real delivery and independent scanner evaluation separate from emulated browser results.
