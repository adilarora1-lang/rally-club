# Rally Club

A Japanese and English tennis app for people who play a couple of times a week in Tokyo. An organizer can send one LINE link to 25 friends, offer several courts and times, and let each player reserve a place. After the game, players can use the same link to watch a highlight and discuss a particular shot.

[Try the live app](https://rally-club-tokyo.adil-arora1.chatgpt.site/) · [Open a sample match](https://rally-club-tokyo.adil-arora1.chatgpt.site/#match/r1p1?season=demo)

## A two-minute tour

1. Open the sample match and switch to **EN** if you prefer English. Select a point and watch the replay from its timestamp.
2. Open **Play** to see the other half of the product. A single game can be discoverable or invitation-only. A shared session lets the organizer offer several court and time combinations in one invitation.
3. Open **Video** and choose a recording to review privately. Jump to a suggested stroke, confirm or correct it, and add a passage to a highlight. Sharing is a separate step with an explicit audience.

## Three decisions behind the product

| Player problem | Implementation |
| --- | --- |
| Two people tap the last place. Someone later cancels. | The server checks capacity and time conflicts as part of the database write. Queue order determines who gets first refusal on a released place. Guests can join, and signed-in players can manage reservations across devices. [Session logic](worker/sessions.mjs) · [Booking tests](tests/game-accounts.test.mjs) |
| A strong swing followed by silence might be a winner, an error or the end of a drill. | The browser scans for passages of play, then uses MediaPipe pose landmarks and motion patterns to suggest moments. A player can replay, correct or dismiss each suggestion. Only confirmed shots affect their stats. [Scanner](dist/match-scan.js) · [Detection tests](tests/match-scan.test.mjs) |
| Someone wants feedback on a single shot from a long recording. | A player can export a short reel, share it by link or publish it, and attach comments to a fixed video time. Large uploads resume in parts. Revoking a shared video removes access to its media and discussion. [Reel editor](dist/reels.js) · [Sharing API](worker/videos.mjs) |

## What has been tested

A browser test exercised one session invitation with 25 simulated players, simultaneous bookings, waitlist order and cancellations. A separate two-browser test exported a four-second highlight, shared it with the session, posted a timestamped comment and revoked access. A local transfer test interrupted a 26 MiB upload and resumed it after a page reload.

On one 3-minute-17-second practice recording the scanner proposed 31 backhands. Nine previously marked backhand contacts each had a suggestion within 0.3 seconds. This checks timing on that recording. Accuracy across players, camera angles, winners and double faults still needs a larger labeled match set. Full-match use inside LINE on a physical phone also remains a pilot check.

## Run locally

Use Node.js 24 with npm. From the repository root, run:

```sh
npm ci
npm run build
node --test tests/*.test.mjs
node scripts/preview.mjs
```

Open [the local app](http://127.0.0.1:43220). The preview runs the same Worker routes against local SQLite and filesystem media storage. It applies the SQL migrations on startup. Video analysis downloads its model assets on first use. Hosted account sign-in is provided by the deployment platform.

## Source map

- `dist/` contains the editable browser JavaScript, styles and sample media. The build embeds them into the generated Worker bundle.
- `worker/` implements games, sessions, profiles, leagues and video sharing. The hosted app uses D1 for records and R2 for published media.
- `db/` and `drizzle/` contain the schema and SQL migrations.
- `tests/` exercises reservation ownership, waitlists, league results, video edit timelines and stroke-detection rules.
