// IndexedDB wrapper for offline mutation outbox & board snapshot cache.

const DB_NAME = 'mirro-offline-v1';
const DB_VERSION = 1;
const STORE_OUTBOX = 'outbox';
const STORE_SNAPSHOTS = 'snapshots';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        const store = db.createObjectStore(STORE_OUTBOX, { keyPath: 'qid', autoIncrement: true });
        store.createIndex('board_id', 'board_id', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'board_id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveSnapshot(boardId, objects, lastVersion) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
      tx.objectStore(STORE_SNAPSHOTS).put({
        board_id: boardId,
        objects,
        last_version: lastVersion || 0,
        updated_at: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // IndexedDB unavailable (e.g. restricted storage)
  }
}

export async function loadSnapshot(boardId) {
  try {
    const db = await openDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOTS).get(boardId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function enqueueMutation(boardId, mutation) {
  const db = await openDb();
  const qid = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, 'readwrite');
    const req = tx.objectStore(STORE_OUTBOX).add({
      board_id: boardId,
      op: mutation.op, // 'create' | 'patch' | 'delete'
      object_id: mutation.objectId || null,
      payload: mutation.payload || null,
      created_at: Date.now(),
    });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return qid;
}

export async function listOutbox(boardId) {
  try {
    const db = await openDb();
    const items = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readonly');
      const idx = tx.objectStore(STORE_OUTBOX).index('board_id');
      const req = idx.getAll(IDBKeyRange.only(boardId));
      req.onsuccess = () => resolve((req.result || []).sort((a, b) => a.qid - b.qid));
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items;
  } catch {
    return [];
  }
}

export async function removeOutboxItem(qid) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, 'readwrite');
      tx.objectStore(STORE_OUTBOX).delete(qid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function countOutbox(boardId) {
  const items = await listOutbox(boardId);
  return items.length;
}
