# Rally Club

I play tennis in Tokyo and built **Rally Club** around three things I care about as a recreational tennis player — finding people at a similar level to play with, organising games with friends and improving my own game.

With Rally Club, you can find games that fit your schedule and skill level, organise sessions across multiple courts, manage waitlists and run your own league with friends.

I’m particularly excited about the video analysis piece. The idea is to use AI to help players find key rallies and analyse their game without having to watch an entire match back.

You can also dig into your own match data, track winners, unforced errors and double faults, and go back to the exact moments in the footage to understand where you're winning and losing points and what to work on next.

Available in Japanese and English.

[**Try the backhand practice demo**](https://rally-club-tokyo.adil-arora1.chatgpt.site/review.html?lang=en#practice) · [**Watch three singles rallies**](https://rally-club-tokyo.adil-arora1.chatgpt.site/review.html?lang=en#singles) · [**Find a game**](https://rally-club-tokyo.adil-arora1.chatgpt.site/?lang=en#play) · [**Try the waitlist**](https://rally-club-tokyo.adil-arora1.chatgpt.site/?lang=en#session/demo)

Start with the practice recording. Pick any of 30 reviewed backhands, slow it down and compare the contact height with another swing. In the singles demo, zoom in on the far player. The **+** markers show three swings missed by the scanner and added on review. Both demos use silent, blurred excerpts and work without signing in.

The waitlist takes about 30 seconds. Join the queue for a full court, simulate Miki cancelling, then accept her place. It runs in your tab without an account or a real reservation.

[![Four stages of the practice court, from joining a full court’s waitlist to accepting a released place](docs/waitlist.gif)](https://rally-club-tokyo.adil-arora1.chatgpt.site/?lang=en#session/demo)

Save your favourite places, level range and weekly playing times in **Find a game** while signed in. Turn on [**Game alerts**](https://rally-club-tokyo.adil-arora1.chatgpt.site/?lang=en#alerts) to see new public games with open spots that match. You can also enable notifications on each device and send yourself a test. Your saved search stays private.

## What I built and why

I set the product requirements and used Codex to implement, test and deploy the app. Three decisions shaped it.

- **Keep the group in LINE.** An organizer enters the courts, times, levels and available places once. A friend follows the invitation and reserves as a guest. When a court fills up, the server queues players in order and holds each released place for the next person to accept. A player can take back-to-back slots. Overlapping reservations are blocked. [Session API](worker/sessions.mjs) · [Reservation tests](tests/game-accounts.test.mjs)
- **Make competition useful even for people who play twice a week.** A circle can set up fixtures and track standings while arranging its own courts. A submitted score counts once the opponent confirms it. People who just want one game can browse by time, travel area and level. [League rules](dist/league-rules.js) · [Standings tests](tests/shared-league-and-reel.test.mjs)
- **Let a player challenge the AI.** I tried an early scanner on my own rally recording. It missed strokes after 0:36, which made its totals hard to trust. The revised scanner searches long stretches of play and gives each candidate a timestamp. A player can replay the evidence, correct the stroke, confirm who hit it or dismiss it. Only confirmed shots enter the stats. A player can then share one highlight and get feedback at the exact shot. [Scanner](dist/match-scan.js) · [Stroke tests](tests/match-scan.test.mjs) · [Video sharing](worker/videos.mjs)

## What happens after the invitation

A host can organize two courts and play on just one. The personal schedule shows which places the player has confirmed, where they are waiting and which offers need a response. Each court has its own calendar link. Repeating a session copies the setup into a fresh invitation and leaves last week's players off the roster. [Schedule logic](dist/live.js) · [Schedule tests](tests/schedule.test.mjs)

In the [video studio](https://rally-club-tokyo.adil-arora1.chatgpt.site/?lang=en#video), a player can select themselves in a singles recording and review suggested rallies. Fixed-camera analysis looks for contacts at both ends of the court. Distant players and ambiguous point endings still need human review. Signed-in players can revoke a shared clip from another device. [Fixed-camera scanner](dist/court-scan.js) · [Sharing tests](tests/video-ownership.test.mjs)

## What I know so far

| Question | Evidence |
| --- | --- |
| Can the real invitation handle more players than places? | In a live test, 25 simulated guests opened the invitation in separate mobile-sized browser sessions. One two-place slot reached 22 waitlisted players. After a cancellation, the first person in line received and accepted the offer. |
| Did the scanner recover late shots? | On one 3:17 practice recording, the scanner tagged all 30 manually reviewed backhands after the opening feed within half a second. This footage informed development. The result does not establish accuracy on new footage, forehands or point outcomes. |
| Can a friend actually use a shared clip? | In a two-browser test, a player exported a four-second highlight and shared it with the session. A second player watched it and posted a timestamped comment. Revoking sharing removed access. |
| Does the schedule follow a player between devices? | In a private test with one account, a Mac reservation appeared on iPhone Safari. Cancelling one court on the phone freed that place on the Mac. The repeated session kept its own availability. |

**The next pilot question** is whether organizers do less work on game day. I would track how many cancelled places get filled before play starts, how long that takes, and how often the organizer still has to chase someone on LINE. The 25-player result above was a test of the booking flow. Adoption, repeat play and time saved still need real-session evidence.

## How it runs

The browser uses plain JavaScript and IndexedDB for private recording review. MediaPipe supplies pose landmarks for stroke suggestions. A Cloudflare Worker handles bookings and sharing, with D1 for records and R2 for published media. The local preview runs the same server routes against SQLite and filesystem media storage.

With Node.js 24 and npm, run the following from the repository root.

```sh
npm ci
npm run build
node --test tests/*.test.mjs
node scripts/preview.mjs
```

[Open the local waitlist demo](http://127.0.0.1:43220/?lang=en#session/demo). The preview applies migrations on startup. Video analysis downloads model assets on first use. Account sign-in is supplied by the hosted platform.

Editable browser sources are in [dist](dist), server routes in [worker](worker), and database migrations in [drizzle](drizzle). The build generates the optional [video decoder](scripts/court-decoder.js) bundle and the local Worker. Hosting configuration and private recordings stay outside this repository.
