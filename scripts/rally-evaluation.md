# Independent rally review

The fixtures are synthetic checks. They provide no evidence of accuracy or time saved on a real match.

Run from the app checkout with Node 24.

```sh
node scripts/evaluate-rallies.mjs tests/fixtures/rally-predictions.json tests/fixtures/rally-labels.json
node --test tests/evaluate-rallies.test.mjs
```

## Freeze before comparing

1. Use a new, authorized local recording from a different session. Exclude development clips, extracts and reused labels. Choose a continuous interval before running the scanner. Use the exact same media and boundaries for every device and configuration. Record the commit, browser, device, format, setup time, player selections and court setup in private notes. Keep the video and all real exports under ignored local storage.
2. Have someone independent of the predictions annotate all rallies, including other players' rallies, on the original recording. Mark start and end in media seconds. Include rotations, both ends, other courts, ball collection and quiet passages. Leave pauses and non-play outside the rally intervals. Mark unclear players with null. Seal these labels before inspecting the predictions. Use one target per run. For doubles, record the target's participation separately from the detected exchange. Do not treat a partner as the target.
3. Run a clean standard scan in a new local profile. Hold player selection and court setup constant across comparisons. Save the timestamp of scan start and completion. Wait for the complete scan before any manual decisions. The fixed-camera workflow is a separate scanner.
4. In a local Playwright QA harness with the review tab open, evaluate the read-only capture script. It returns the default sound list or motion fallback and raw Moments suggestions. It excludes names, player appearance, video and links. Save the result privately without changing predictions. Use a separate file for each run.

```js
const data = await page.evaluate(await readFile("scripts/capture-rallies.js","utf8"));
await writeFile(".local/predictions.json", JSON.stringify(data), {flag:"wx",mode:0o600});
```

5. Freeze the prediction file and the independent interval list separately. Only then inspect the in-window marker frames for each paired target prediction. Add a separate marker audit to a copy of the labels. Never edit the original boundaries to fit the clip. Retain failed scans and report their reasons. A recording used for tuning becomes a development recording.
6. Run `node scripts/evaluate-rallies.mjs .local/predictions.json .local/labels.json` on each device's run. Report actual desktop and physical phone runs separately. A narrow desktop viewport is a layout check. Compare coverage, errors, review time and extra setup at the same threshold.

## Format and interpretation

- Both files specify the same numeric duration in seconds and an array of clips. Set exhaustive to true in labels only for fully annotated footage. Each clip has start, end and player ("me", "other" or null). Side is "near", "far" or null. A prediction can include shortlisted and markers, an array of media times. The labels' markerChecks maps zero-based **prediction** indices to true for a visually verified target marker inside the reference, false for the wrong person. Omit uncertain checks. Missing checks never count as verified.
- Timing pairs clips one-to-one by descending intersection over union of at least 0.50. Extras are unpaired predictions. Duplicates count additional qualifying predictions per reference and can overlap extras. The timing pairs are fixed before identity scoring. Wrong end or wrong marker, abstention, no in-window marker and missing audit stay separate. falseOnOther counts personal claims matched to other players. otherWithMarker also catches partial overlaps below the threshold. unmatchedSuggestions counts extra personal claims. An all-unassigned run has zero automatic target coverage.
- Optional strokes and outcomes are complete lists of events with at and type. Omit an unlabelled category entirely. Use null for an ambiguous event. Pair nearest timestamps once within 0.30 s for groundstrokes and 1 s for endings. Use forehand or backhand for strokes, and winner, fault (double fault), error or forced for outcomes. The raw standard scanner uses the recording's shared hand setting for automatic stroke calls. Personal hand corrections come later. These event metrics cover all players, independent of personal rally identity. Doubles has no automated individual shot or outcome calls.
- Record optional device, scanSeconds, manualSeconds and reviewSeconds as run metadata. Compare equivalent completed tasks with timed human reviews. Include setup, scan waiting and correction in assisted review time, counting simultaneous activities once. Record scan time separately. savedSeconds is the manual time minus assisted time, and is null without both measurements. Shortlist playback length only describes media coverage. Report review completion and errors alongside time.
