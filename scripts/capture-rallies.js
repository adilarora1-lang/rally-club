// Local QA only. Evaluate in the review tab before any human decisions.
// Do not include a filename, kit, face, frame, account ID or video URL.
(() => {
  const s = reviewSession;
  if (!s?.match || s.record.courtView || s.matchTask || s.matchError ||
      !rallyScanDone(s) || needsPlayerScan(s)) throw Error("Finish the standard scan first");
  const r = s.record, m = s.match;
  if ([r.impactChoices,r.rallyChoices,r.rallyReviews,r.matchDecisions].some(x=>Object.keys(x||{}).length))
    throw Error("Use a fresh recording with no review decisions");
  const doubles = doublesReview(s);
  const sound = !!m.sound?.checked;
  const clips = sound ? impactPassages(m.sound,r.rallyPicks,r.rallyFormat) :
    doubles ? doublesPassages(m,s.duration) : personalPassages(m,r.rallyPicks,s.duration);
  const five = new Set(rallyShortlist(clips,s.duration));
  const items = doubles ? [] : matchSuggestions(s);
  return {
    duration:s.duration, mode:doubles ? "doubles" : "singles", source:sound ? "sound" : "motion",
    guided:!!r.rallyCourt, picks:r.rallyPicks?.length || 0,
    clips:clips.map(c=>({start:c.start,end:c.end,shortlisted:five.has(c),
      player:c.likely ? "me" : null, side:c.likely ? c.side : null,
      markers:c.likely ? c.markers.map(m=>m.at) : []})),
    strokes:items.filter(i=>i.strokeCall).map(i=>({
      at:i.strokeCall.at, type:inferredStroke(i,r.racketHand)
    })),
    outcomes:items.filter(i=>["winner","fault","ending"].includes(i.kind)).map(i=>({
      at:i.second ?? i.at, type:i.kind==="ending" ? null : i.kind
    })),
  };
})()
