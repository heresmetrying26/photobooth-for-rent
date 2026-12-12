// Each device keeps its own copy of the booth Setup. Nothing is shared until "Sync with other devices"
// (Setup > Share, off by default) puts two or more devices in a group. Used by functions/setup.mjs.
//
//   links = { [deviceId]: { g: groupId, since: ms } }     devices with the same g share their changes
//
// A linked device's setup only replaces this one when it was saved AFTER the two were linked, so turning
// sync on never pulls in old event setups.

export function cleanLinks(links) {
  const out = {};
  if (!links || typeof links !== 'object') return out;
  for (const [id, v] of Object.entries(links)) {
    if (v && typeof v.g === 'string' && v.g) out[id] = { g: v.g, since: Number(v.since) || 0 };
  }
  return out;
}

export function peersOf(links, me) {
  const mine = links && links[me];
  if (!mine) return [];
  return Object.keys(links)
    .filter((id) => id !== me && links[id].g === mine.g)
    .map((id) => ({ id, since: Math.max(mine.since, links[id].since) }));
}

// ids = every other device this one should share with. An empty list takes only this device out
// (the others stay linked to each other).
export function setPeers(links, me, ids, now, newGroupId) {
  const out = cleanLinks(links);
  if (!ids.length) {
    delete out[me];
  } else {
    const g = out[me] ? out[me].g : newGroupId;
    for (const id of Object.keys(out)) if (id !== me && out[id].g === g && !ids.includes(id)) delete out[id];
    if (!out[me]) out[me] = { g, since: now };
    for (const id of ids) if (!out[id] || out[id].g !== g) out[id] = { g, since: now };
  }
  // A group of one is no group.
  const size = {};
  for (const v of Object.values(out)) size[v.g] = (size[v.g] || 0) + 1;
  for (const id of Object.keys(out)) if (size[out[id].g] < 2) delete out[id];
  return out;
}

// own = this device's setup doc or null; peers = [{ doc, since, strict, ... }]. Returns { doc, peer } for the setup
// this device should have, or null when neither it nor a linked device has one. strict: that copy only counts when it
// is newer than since, even if this device has none of its own.
export function pickSetup(own, peers) {
  let best = own ? { doc: own, peer: null } : null;
  for (const p of peers) {
    if (!p.doc) continue;
    const at = p.doc.updatedAt || 0;
    if ((own || p.strict) && !(at > p.since)) continue;
    if (!best || at > (best.doc.updatedAt || 0)) best = { doc: p.doc, peer: p };
  }
  return best;
}
