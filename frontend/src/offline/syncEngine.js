import { listOutbox, removeOutboxItem } from './outboxDb.js';

export function computeMaxVersion(objects) {
  let max = 0;
  for (const obj of objects || []) {
    if (typeof obj?.version === 'number' && obj.version > max) {
      max = obj.version;
    }
  }
  return max;
}

export async function deltaSyncBoard({ boardId, token, sinceVersion }) {
  const query = typeof sinceVersion === 'number' && sinceVersion >= 0 ? `?sinceVersion=${encodeURIComponent(sinceVersion)}` : '';
  const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/objects${query}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  const payload = await res.json();
  const objects = Array.isArray(payload) ? payload : (payload?.objects ?? []);
  return {
    objects,
    maxVersion: computeMaxVersion(objects),
  };
}

/**
 * Replays queued IndexedDB mutations in FIFO order against the REST API.
 * Maps temporary client IDs (tmp-*) created offline to real server UUIDs.
 */
export async function replayOutbox({ boardId, token, onItemError, onIdMapped }) {
  const items = await listOutbox(boardId);
  if (items.length === 0) {
    return { replayed: 0, remaining: 0, stoppedOffline: false };
  }

  const tempIdMap = new Map();
  let replayed = 0;
  let stoppedOffline = false;

  for (const item of items) {
    const resolvedId = item.object_id && tempIdMap.has(item.object_id) ? tempIdMap.get(item.object_id) : item.object_id;

    try {
      let res;
      if (item.op === 'create') {
        res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/objects`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(item.payload),
        });
        if (res.ok) {
          const created = await res.json();
          if (item.object_id && created?.id) {
            tempIdMap.set(item.object_id, created.id);
            onIdMapped?.(item.object_id, created);
          }
        }
      } else if (item.op === 'patch') {
        if (!resolvedId || String(resolvedId).startsWith('tmp-')) {
          await removeOutboxItem(item.qid);
          continue;
        }
        res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/objects/${encodeURIComponent(resolvedId)}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(item.payload),
        });
      } else if (item.op === 'delete') {
        if (!resolvedId || String(resolvedId).startsWith('tmp-')) {
          await removeOutboxItem(item.qid);
          continue;
        }
        res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/objects/${encodeURIComponent(resolvedId)}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
      } else {
        await removeOutboxItem(item.qid);
        continue;
      }

      if (res.ok) {
        await removeOutboxItem(item.qid);
        replayed++;
      } else if (res.status >= 400 && res.status < 500) {
        // Permanent client error (e.g. 403/404): drop so queue doesn't jam forever
        await removeOutboxItem(item.qid);
        onItemError?.(`Dropped offline ${item.op} (HTTP ${res.status})`);
      } else {
        stoppedOffline = true;
        break;
      }
    } catch {
      // Network still down; keep remaining queue intact
      stoppedOffline = true;
      break;
    }
  }

  const remainingItems = await listOutbox(boardId);
  return { replayed, remaining: remainingItems.length, stoppedOffline };
}
