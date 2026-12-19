"use strict";

// Keep library metadata out of the general preferences snapshot. Scans and
// edits must never write the share or resumable transfer of an older tab.
function recordingLibrary(storage, scope) {
  const libraryKey = "rally-recordings-v1/" + scope;
  const managementKey = id => libraryKey + "/" + id;
  const read = () => JSON.parse(storage.getItem(libraryKey) || "[]");
  const saved = new Map();
  function metadata({ share, transfer, ...fields }) {
    return fields;
  }
  function load() {
    return read().map(record => {
      saved.set(record.id, JSON.stringify(record));
      sync(record);
      return record;
    });
  }
  function save(records) {
    const changes = records.map(metadata).filter(r => saved.get(r.id) !== JSON.stringify(r));
    if (!changes.length) return;
    const current = new Map(read().map(r => [r.id, r]));
    for (const record of changes) current.set(record.id, record);
    storage.setItem(libraryKey, JSON.stringify([...current.values()]));
    for (const record of changes) saved.set(record.id, JSON.stringify(record));
  }
  function sync(record) {
    const data = JSON.parse(storage.getItem(managementKey(record.id)) || "{}");
    const changed = JSON.stringify([record.share, record.transfer]) !== JSON.stringify([data.share, data.transfer]);
    if (changed) {
      record.share = data.share;
      record.transfer = data.transfer;
    }
    return changed;
  }
  function manage({ id, share, transfer }) {
    const key = managementKey(id);
    if (share || transfer) storage.setItem(key, JSON.stringify({ share, transfer }));
    else storage.removeItem(key);
  }
  function migrate(legacy) {
    const known = new Set(read().map(r => r.id));
    const additions = legacy.filter(r => !known.has(r.id));
    for (const record of additions) manage(record);
    save(additions);
  }
  return { scope, load, save, sync, manage, migrate, managementKey };
}

let recordings;
function loadRecordingLibrary(data) {
  const scope = data.signedIn ? data.library : "guest";
  if (!scope) return;
  recordings = recordingLibrary(localStorage, scope);
  state.uploads = recordings.load();
}

function syncRecordingControls() {
  if (!recordings) return;
  for (const record of state.uploads) {
    const session = reviewSession?.record === record ? reviewSession : null;
    if (session?.busy) continue;
    if (recordings.sync(record) && session && session.room.querySelector("#share-box"))
      drawShare(session);
  }
}

window.addEventListener("storage", event => {
  if (recordings && state.uploads.some(r => recordings.managementKey(r.id) === event.key))
    syncRecordingControls();
});
