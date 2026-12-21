# Waitlist alerts in LINE

An alert is optional and covers one place in one session. Guests and signed-in players can enable it. A LINE group invite never subscribes anyone. Browser alerts work separately.

## Connect an account

1. Create a [LINE Official Account and enable Messaging API](https://developers.line.biz/en/docs/messaging-api/getting-started/) for Rally Club. Check the owner and provider before confirming the association. Check the plan's message allowance. Avoid automated replies that would compete with the pairing confirmation.
2. Set `LINE_OFFICIAL_ID` to the public basic ID including @. Set `LINE_CHANNEL_SECRET` and `LINE_CHANNEL_ACCESS_TOKEN` as server secrets for that channel. Never put the values in code, a browser bundle, chat or test logs. With these missing, existing bookings work and the control stays hidden.
3. Apply the migration and deploy the tested Worker. Configure the channel webhook at the public HTTPS origin followed by `/api/line/webhook`. Use LINE's Verify action, enable webhooks and check a real one-to-one conversation. A successful empty test proves reachability only.
4. A cancellation or decline triggers dispatch from the Worker. To advance silent expirations and retry failed sends with no traffic, run the scheduled handler every minute. Where native timers are unavailable, use one trusted server scheduler to POST to `/api/line/tick` every minute with an Authorization Bearer header containing an independent random secret matching `LINE_TICK_SECRET`. Keep that value in both services' secret stores. Do not include it in a URL. Verify timer execution before advertising unattended rollover. Scheduled code alone does not register a timer.
5. With consenting testers, fill a court, waitlist two people, enable their alerts and close the booking tabs. Release one spot. Check only the first person gets it. Let it expire without page requests and check the second alert and acceptance in LINE. Confirm the roster and opt-out. Never use a real friend group for automated tests.

## What players see

Tap **Notify me on LINE** on a waiting slot, then **Open LINE**. Add the official account as a friend and send the prefilled code within ten minutes. Desktop users can copy the code into that same private chat. Wait for confirmation. Anyone who obtains an unused code could link that entry, so never forward it. The official account never asks for a password.

An offer shows the game time, response deadline in Tokyo time and buttons to accept or pass. The entry's deadline is unchanged by notification delays. The host can still cancel the session. **Turn off LINE alerts** removes the link for one place. Sending STOP to the account removes all active links for the sender. These actions preserve bookings.

## Limits and privacy

- The Worker verifies [LINE signatures](https://developers.line.biz/en/docs/messaging-api/verify-webhook-signature/) against the raw request. It accepts only direct messages and checks the sender, the specific active entry and the deadline for each response. Neither a group nor an organizer can enable another player's alert.
- A short-lived pairing hash is replaced by the LINE user ID when paired. The ID stays server-side for that entry. Leaving, accepting, cancellation, blocking the account or opt-out removes the link. Clock runs clear expired codes and stale entries.
- Pushes exclude private invitations, names, notes, courts and rosters. LINE receives the user's ID, game time, deadline and an opaque response identifier. The worker reuses the same [retry key](https://developers.line.biz/en/docs/messaging-api/retrying-api-request/) after a transient failure. A successful API response does not prove handset delivery. Check the original session if LINE is unavailable.
- Run `npm run build`, `node --test tests/*.test.mjs` and `node scripts/line-e2e.mjs` with the [browser test setup](../tests/e2e/README.md). Tests use generated identities and simulated LINE traffic. No message is sent to LINE.
