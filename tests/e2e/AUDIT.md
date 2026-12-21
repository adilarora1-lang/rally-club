# Player audit regression

Use the exact combined app revision on Node 24 with the locked app dependencies and Playwright installed as in [the browser setup](README.md). Build before running. Keep the audit separate from the earlier suites so an unsupported feature fails visibly.

```sh
npm run build
node --test tests/*.test.mjs tests/e2e/offer-expiry.mjs tests/e2e/spare-place.mjs tests/e2e/player-discovery.mjs
node --test tests/e2e/audit-worker.mjs
E2E_PORT=43224 node scripts/audit-e2e.mjs chrome webkit
E2E_PORT=43224 node scripts/player-e2e.mjs chrome webkit
```

Use the assigned free port for the checkout running the commands. Main uses 43220. Run the commands separately and record every exit code. Set `AUDIT_VERBOSE=1` for stack traces. Use `chromium` instead of `chrome` for a Playwright browser installation without system Chrome.

## Evidence and interpretation

The Worker checks use a migrated in-memory SQLite database per test. The browser runner starts the actual preview in a temporary directory per engine, language and layout. It rejects an occupied port. Browser routing blocks external traffic. Accounts are simulated only in test clients. Each browser matrix cell starts empty, with one controlled public inventory and fresh contexts for unrelated actions. Both clocks are fixed at 14:00 JST on 20 December 2026. The matrix covers Japanese and English at 375 × 812 touch and 1440 × 900 desktop. These are emulations. Races exercise the local Worker, not distributed throughput.

- **HOST** checks host occupancy, prior reservations, queue order, retried requests, validation, a disabled queue and host-only late court updates. The browser starts at Home, uses the default audience and a pending court, then books two guests. It edits the location through the host form and checks the updated schedule, calendar URL, cancellation and acceptance.
- **TIME** checks afternoon defaults and partial overlaps in all four legacy and session directions, guest and cross-device account, public spare, concurrent requests, release and adjacent slots. Expect HTTP 409 with `schedule_conflict` for new conflicting reservations and `full` when queuing is disabled.
- **DRAFT** checks language switches, demo navigation and Back, reload, identity change and clearing after successful creation. An early missing draft prevents verifying later isolation in that scenario.
- **PRIV** checks unlisted discovery and public responses with synthetic metadata for an attached link-only clip. Public meeting details are visible to anyone with the link. Never put confidential instructions there.
- **FIND, SPARE, FILTER, PUBLIC** check equivalent area searches, a private session with one explicitly published place, Home availability, format retention, mixed chronological order, navigation to a specific public court, booking the intended time and absence of the private session ID, notes and host details.

A green runtime check only means no uncaught page errors. A timeout for a missing control is a failure to investigate. Check the rendered route and network response before revising any selector. If a scenario stops early, later assertions are unverified. Review the Home action, form submit button, visibility input, waitlist checkbox, filter and public link selectors against the combined UI. The expected behavior is deliberately stricter than v22.

## Release checklist on the combined build

Repeat on both layouts and in both languages. Save the commit, case, engine, language, steps, observed status, expected status and a redacted screenshot or response summary for failures.

| Risk | Check | Expected result |
| --- | --- | --- |
| P0 | Switch account and guest in the same tab, then reload. Try another browser. | Drafts, personal progress, video libraries, private invitations and rosters stay scoped. Signed-in bookings sync. Local review and logs explain their storage scope. |
| P0 | Publish one public event with no private notes. Search from a stranger. Attach synthetic link-only video metadata. Revoke a spare and refresh all three views. | Public URL opens one event. No private roster, media link, private event ID or access token appears outside its intended audience. No stale claim succeeds. |
| P0 | Fill a court, cancel, then take a conflicting place before responding to an offer. Try the stale offer, repeat, withdraw and rejoin. | No duplicate or conflicting confirmations. Surface the conflict without exposing another player's commitments. Existing offer deadlines and queue order remain accurate. |
| P1 | At 14:00 select a past time manually. Correct it, add a court, toggle language, navigate away and back, then discard. Test by keyboard. | Inline, focused error at the invalid control. Valid fields, choices and slot order survive navigation. Explicit discard clears only that draft. |
| P1 | Host one court, then two, switch venue and number from the UI after guests join. Repeat as host and try as a guest. | Counts reflect host plus pre-filled places. Edits update invitations, calendars and bookings. Repeat requires new confirmation. Guests cannot edit. |
| P1 | Test aliases for Yoga, Yoga Station, Setagaya and their Japanese equivalents. Filter by evening, adjacent level, date and format. Remove the last listing. | Search and Home agree on counts and chronological order. End time and venue appear. Filters survive navigation. Clear empty state, one availability route, no sample bookings. |
| P1 | Open an unlisted profile and then explicitly opt in to discovery. Try a private control and opt out. Open My Game after a completed booking. | No accidental listing or invitations. Matching audience is clear. Next booking links to Home. Review and log actions prefill only known details. |
| P1 | Use a bundled synthetic clip. Start a scan explicitly, skip uncertain identities, review one result, correct it, replay, undo and revisit. Try doubles, unavailable models and a blank clip. | Video stays visible with the decision. Unreviewed stats are distinct from zero. Only confirmed personal shots count. Doubles identity remains manual. Manual review works offline. |
| P0 | Compare clip and full-recording sharing, duration, preview, consent and audience. Comment at a timestamp from another context, revoke, refresh and retry access. | No unintended full recording, private tags or access after revocation. No external sends. |
| P1 | Rerun the existing player, focus, discovery, video, scanner, connected and league journeys. Check the five phone tabs, localized statuses, focus, back navigation and overflow. | No guest claim, timed offer, calendar, league score confirmation, replay or account regression. No unexpected writes from examples. |

Hold release for exposed private data, unauthorized changes, conflicting reservations, duplicate capacity or broken primary booking flows. Do not infer hosted authentication, real phone performance, closed-tab delivery or scanner accuracy from local checks.
