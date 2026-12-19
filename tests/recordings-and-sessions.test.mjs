import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

function browserScript(file, globals = {}) {
  const events = { focus() {}, addEventListener() {}, querySelector() { return this; } };
  const ctx = vm.createContext({ document: events, window: events, ...globals });
  vm.runInContext(readFileSync(new URL("../dist/" + file, import.meta.url), "utf8"), ctx);
  return ctx;
}

function sharedStorage() {
  const items = new Map();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  };
}

test("RC-01 stale preferences and edits cannot lose or resurrect sharing controls", () => {
  const storage = sharedStorage();
  const { recordingLibrary } = browserScript("recordings.js");
  const first = recordingLibrary(storage, "guest");
  const second = recordingLibrary(storage, "guest");
  const record = { id: "clip", name: "practice", tags: [] };
  first.save([record]);
  const stale = second.load();
  record.transfer = { id: "remote", parts: [1] };
  first.manage(record);
  second.save(stale);
  assert.equal(second.load()[0].transfer.id, "remote");
  delete record.transfer;
  record.share = { id: "remote", audience: "public", recovery: "example" };
  first.manage(record);
  stale[0].tags.push("shot");
  second.save(stale);
  const reopened = second.load()[0];
  assert.equal(reopened.share.id, "remote");
  assert.equal(reopened.share.recovery, "example");
  assert.equal(reopened.transfer, undefined);
  delete record.share;
  first.manage(record);
  reopened.tags.push("rally");
  second.save([reopened]);
  assert.equal(second.load()[0].share, undefined);
  assert.equal(second.sync(reopened), true);
  assert.equal(reopened.share, undefined);
});

test("RC-01 guest migration preserves transfers and never replaces a newer share", () => {
  const { recordingLibrary } = browserScript("recordings.js");
  const lib = recordingLibrary(sharedStorage(), "guest");
  const legacy = [{ id: "one", share: { id: "old" } }, { id: "two", transfer: { id: "pending" } }];
  lib.migrate(legacy);
  lib.manage({ id: "one", share: { id: "updated" } });
  lib.migrate(legacy);
  const records = lib.load();
  assert.equal(records.length, 2);
  assert.equal(records[0].share.id, "updated");
  assert.equal(records[1].transfer.id, "pending");
});

test("RC-02 account libraries stay separate across logout and account switch", () => {
  const { recordingLibrary } = browserScript("recordings.js");
  const storage = sharedStorage();
  const a = recordingLibrary(storage, "A");
  const record = { id: "one", name: "Private recording", share: { id: "remote" } };
  a.save([record]);
  a.manage(record);
  for (const scope of ["guest", "B"]) {
    const other = recordingLibrary(storage, scope);
    assert.equal(other.load().length, 0);
    const local = { id: record.id };
    other.sync(local);
    assert.equal(local.share, undefined);
  }
  assert.equal(recordingLibrary(storage, "A").load()[0].share.id, "remote");
});

function sessionUI(language) {
  return browserScript("sessions.js", {
    txt: (ja, en) => language === "ja" ? ja : en,
    meta: text => text,
    esc: text => text,
  });
}

test("RC-03 polling updates the right slot and clears cancelled or withdrawn confirmations", () => {
  for (const language of ["ja", "en"]) {
    const ui = sessionUI(language);
    const feedback = { dataset: { joinedSlot: "1" }, textContent: "" };
    const slot = { mine: "waiting", position: 2 };
    const session = { slots: [{ mine: "confirmed" }, slot] };
    const poll = () => ui.updateSessionFeedback(feedback, session);
    poll();
    assert.match(feedback.textContent, /#2$/);
    slot.position = 1;
    poll();
    assert.match(feedback.textContent, /#1$/);
    slot.mine = "offered";
    slot.position = 0;
    poll();
    assert.equal(feedback.textContent, language === "ja" ? "空き枠を確保中" : "A place is held for you");
    slot.mine = "confirmed";
    poll();
    assert.equal(feedback.textContent, language === "ja" ? "参加確定" : "Confirmed");
    session.cancelled = true;
    poll();
    assert.equal(feedback.textContent, "");
    session.cancelled = false;
    feedback.dataset.joinedSlot = "1";
    slot.mine = null;
    poll();
    assert.equal(feedback.textContent, "");
    feedback.textContent = "Validation error";
    poll();
    assert.equal(feedback.textContent, "Validation error");
  }
});

test("RC-04 court cards use singular and plural capacity labels in English and preserve Japanese", () => {
  const slot = { id: 0, court: "A", start: 0, end: 3600000, hour: "09:00", fee: 0, waiting: 0, open: 1 };
  const card = (language, capacity) =>
    sessionUI(language).sessionSlotCard({ slots: [slot], date: "1970-01-01" }, { ...slot, capacity });
  assert.match(card("en", 1), /1 place ·/);
  assert.match(card("en", 2), /2 places ·/);
  assert.match(card("ja", 1), /定員 1 ·/);
  assert.match(card("ja", 2), /定員 2 ·/);
});

test("RC-01 a language switch in a stale tab cannot overwrite a newly published clip", () => {
  const storage = sharedStorage();
  const key = "rally-club-demo-v1";
  storage.setItem(key, JSON.stringify({ uploads: [{ id: "clip", name: "original" }] }));
  const tab = () => {
    const ctx = browserScript("recordings.js", {
      localStorage: storage, location: new URL("https://club.test/#video"),
      URL, URLSearchParams, liveGamePattern: /^never$/,
      liveFetch: () => new Promise(() => {}), loadMyGames() {}, syncSharedSeason() {}, repeatGame() {},
    });
    vm.runInContext(readFileSync(new URL("../dist/app.js", import.meta.url), "utf8"), ctx);
    // Resolve the library explicitly without mounting the rest of the page.
    vm.runInContext("refresh = () => {}; loadRecordingLibrary({signedIn:false})", ctx);
    return ctx;
  };
  const first = tab(), stale = tab();
  vm.runInContext(`
    state.uploads[0].share = { id: "published", audience: "public" };
    recordings.manage(state.uploads[0]);
  `, first);
  stale.getActions().lang("en");
  const preferences = JSON.parse(storage.getItem(key));
  assert.equal(preferences.lang, "en");
  assert.equal(preferences.uploads, undefined);
  assert.equal(vm.runInContext("state.uploads[0].share.id", tab()), "published");
});
