import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createBoardSocket } from '../ws/boardSocket.js';
import { renderBoard } from './renderer.js';
import {
  applyResize,
  hitTestHandle,
  hitTestObject,
  normalizeRect,
  screenToWorld,
  worldToScreen,
} from './hitTest.js';
import { countOutbox, enqueueMutation, loadSnapshot, saveSnapshot } from '../offline/outboxDb.js';
import { computeMaxVersion, deltaSyncBoard, replayOutbox } from '../offline/syncEngine.js';
import AiDrawer from '../ai/AiDrawer.jsx';
import CommentsPanel from '../comments/CommentsPanel.jsx';
import { FpsOverlay, seedBoardObjects } from '../perf/seedObjects.js';

const TOOLS = [
  { id: 'select', label: 'Select' },
  { id: 'sticky', label: 'Sticky' },
  { id: 'rect', label: 'Rect' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'text', label: 'Text' },
  { id: 'connector', label: 'Connector' },
  { id: 'frame', label: 'Frame' },
];

const DEFAULT_DIMS = {
  sticky: { w: 180, h: 140, text: 'New sticky' },
  rect: { w: 160, h: 100, text: 'Rect' },
  ellipse: { w: 140, h: 100, text: 'Ellipse' },
  text: { w: 180, h: 48, text: 'Double-click to edit' },
  connector: { w: 160, h: 40, text: '' },
  frame: { w: 360, h: 240, text: 'Frame' },
};

const ROLE_COLORS = {
  owner: { bg: '#dcfce7', fg: '#166534' },
  editor: { bg: '#dbeafe', fg: '#1e40af' },
  commenter: { bg: '#fef9c3', fg: '#854d0e' },
  viewer: { bg: '#e2e8f0', fg: '#334155' },
};

export default function BoardCanvas({ boardId, token, role, onLeave }) {
  const canEdit = role === 'owner' || role === 'editor';

  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const socketRef = useRef(null);

  const [objects, setObjects] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [activeTool, setActiveTool] = useState('select');
  const [camera, setCamera] = useState({ x: 80, y: 80, zoom: 1 });
  const [wsStatus, setWsStatus] = useState('connecting');
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [peers, setPeers] = useState({});
  const [selfSessionId, setSelfSessionId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [cursorStyle, setCursorStyle] = useState('default');
  const [spaceDown, setSpaceDown] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(() => role === 'commenter');
  const [comments, setComments] = useState([]);
  const [seeding, setSeeding] = useState(false);
  const [showFps, setShowFps] = useState(true);
  const [cullStats, setCullStats] = useState({ drawn: 0, total: 0 });

  const objectsRef = useRef(objects);
  objectsRef.current = objects;
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const peersRef = useRef(peers);
  peersRef.current = peers;
  const selfIdRef = useRef(selfSessionId);
  selfIdRef.current = selfSessionId;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const lastVersionRef = useRef(0);
  const interactionRef = useRef(null);
  const syncingRef = useRef(false);

  const peerList = useMemo(() => Object.values(peers), [peers]);
  const commentCounts = useMemo(() => {
    const map = new Map();
    for (const c of comments) {
      if (c.object_id) {
        map.set(c.object_id, (map.get(c.object_id) || 0) + 1);
      }
    }
    return map;
  }, [comments]);
  const commentCountsRef = useRef(commentCounts);
  commentCountsRef.current = commentCounts;
  const selectedObject = useMemo(
    () => (selectedId ? objects.find((o) => o.id === selectedId) || null : null),
    [objects, selectedId]
  );

  const prependComment = useCallback((incoming) => {
    if (!incoming || !incoming.id) return;
    setComments((prev) => {
      if (prev.some((c) => c.id === incoming.id)) return prev;
      return [incoming, ...prev];
    });
  }, []);

  const upsertObjects = useCallback((incomingList, force = false) => {
    if (!Array.isArray(incomingList) || incomingList.length === 0) return;
    setObjects((prev) => {
      const byId = new Map(prev.map((o) => [o.id, o]));
      for (const incoming of incomingList) {
        if (!incoming || !incoming.id) continue;
        const existing = byId.get(incoming.id);
        if (
          !force &&
          existing &&
          typeof incoming.version === 'number' &&
          typeof existing.version === 'number' &&
          incoming.version < existing.version
        ) {
          continue;
        }
        byId.set(incoming.id, incoming);
      }
      return Array.from(byId.values());
    });
    const maxV = computeMaxVersion(incomingList);
    if (maxV > lastVersionRef.current) {
      lastVersionRef.current = maxV;
    }
  }, []);

  const upsertObject = useCallback(
    (incoming, force = false) => {
      if (incoming) upsertObjects([incoming], force);
    },
    [upsertObjects]
  );

  const removeObjects = useCallback((ids) => {
    if (!Array.isArray(ids) || ids.length === 0) return;
    const dropSet = new Set(ids);
    setObjects((prev) => prev.filter((o) => !dropSet.has(o.id)));
    setSelectedId((prev) => (prev && dropSet.has(prev) ? null : prev));
    setEditing((prev) => (prev && dropSet.has(prev.id) ? null : prev));
  }, []);

  const removeObject = useCallback((objectId) => removeObjects([objectId]), [removeObjects]);

  // Persist snapshot to IndexedDB whenever objects change
  useEffect(() => {
    if (objects.length > 0) {
      saveSnapshot(boardId, objects, lastVersionRef.current);
    }
  }, [boardId, objects]);

  const runDeltaSync = useCallback(
    async (full = false) => {
      try {
        const since = full ? undefined : lastVersionRef.current > 0 ? lastVersionRef.current : undefined;
        const { objects: delta, maxVersion } = await deltaSyncBoard({ boardId, token, sinceVersion: since });
        if (full) {
          setObjects(delta);
          lastVersionRef.current = maxVersion;
          await saveSnapshot(boardId, delta, maxVersion);
        } else if (delta.length > 0) {
          upsertObjects(delta, true);
        }
      } catch (err) {
        if (full) setErrorMsg(`Failed to load board objects (${err.message})`);
      }
    },
    [boardId, token, upsertObjects]
  );

  const runReconnectSync = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    try {
      const result = await replayOutbox({
        boardId,
        token,
        onItemError: (msg) => setErrorMsg(msg),
        onIdMapped: (tmpId, created) => {
          setObjects((prev) => prev.map((o) => (o.id === tmpId ? created : o)));
        },
      });
      setPendingCount(result.remaining);
      if (!result.stoppedOffline) {
        await runDeltaSync(false);
      }
    } finally {
      syncingRef.current = false;
    }
  }, [boardId, token, runDeltaSync]);

  // Initial load: hydrate IndexedDB snapshot first, then fetch server state & count pending queue
  useEffect(() => {
    let active = true;
    setErrorMsg('');
    (async () => {
      const snap = await loadSnapshot(boardId);
      if (active && snap?.objects?.length) {
        setObjects(snap.objects);
        lastVersionRef.current = snap.last_version || computeMaxVersion(snap.objects);
      }
      const queued = await countOutbox(boardId);
      if (active) setPendingCount(queued);
      if (navigator.onLine) {
        if (queued > 0) {
          await runReconnectSync();
        }
        await runDeltaSync(true);
        try {
          const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/comments`, {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
            },
          });
          if (res.ok) {
            const data = await res.json();
            if (active && Array.isArray(data)) {
              setComments(data);
            }
          }
        } catch {
          // ignore transient offline fetch
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [boardId, runDeltaSync, runReconnectSync]);

  // Browser online/offline listeners
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      runReconnectSync();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [runReconnectSync]);

  // WebSocket live sync & in-memory presence
  useEffect(() => {
    const socket = createBoardSocket({
      boardId,
      token,
      onStatus: (status) => {
        setWsStatus(status);
        if (status === 'connected') {
          runReconnectSync();
        }
      },
      onAuthError: (reason) => setErrorMsg(`WebSocket auth failed: ${reason}`),
      onMutation: (msg) => {
        if (msg.type === 'object.created' || msg.type === 'object.updated') {
          upsertObject(msg.object);
        } else if (msg.type === 'object.deleted') {
          removeObject(msg.object_id);
        } else if (msg.type === 'board.batch_updated') {
          runDeltaSync(false);
        } else if (msg.type === 'board.batch_applied') {
          upsertObjects(msg.objects || [], true);
        } else if (msg.type === 'board.batch_reverted') {
          if (Array.isArray(msg.deleted_ids) && msg.deleted_ids.length > 0) {
            removeObjects(msg.deleted_ids);
          }
          if (Array.isArray(msg.restored) && msg.restored.length > 0) {
            upsertObjects(msg.restored, true);
          }
        } else if (msg.type === 'comment.created') {
          prependComment(msg.comment);
        }
      },
      onPresenceSnapshot: (msg) => {
        const selfId = msg.self_session_id || null;
        setSelfSessionId(selfId);
        const next = {};
        for (const u of msg.users || []) {
          if (u.session_id && u.session_id !== selfId) {
            next[u.session_id] = u;
          }
        }
        setPeers(next);
      },
      onPresenceJoin: (msg) => {
        const u = msg.user;
        if (!u || !u.session_id || u.session_id === selfIdRef.current) return;
        setPeers((prev) => ({ ...prev, [u.session_id]: u }));
      },
      onPresenceLeave: (msg) => {
        if (!msg.session_id) return;
        setPeers((prev) => {
          const next = { ...prev };
          delete next[msg.session_id];
          return next;
        });
      },
      onCursor: (msg) => {
        if (!msg.session_id || msg.session_id === selfIdRef.current) return;
        setPeers((prev) => ({
          ...prev,
          [msg.session_id]: {
            session_id: msg.session_id,
            role: msg.role,
            color: msg.color,
            x: msg.x,
            y: msg.y,
            has_cursor: true,
          },
        }));
      },
    });
    socketRef.current = socket;
    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [boardId, token, upsertObject, upsertObjects, removeObject, removeObjects, runDeltaSync, runReconnectSync, prependComment]);

  // REST mutation helpers with IndexedDB offline outbox fallback
  const queueOfflineCreate = useCallback(
    async (payload) => {
      const tmpId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const optimistic = { id: tmpId, ...payload, version: 0 };
      setObjects((prev) => [...prev, optimistic]);
      await enqueueMutation(boardId, { op: 'create', objectId: tmpId, payload });
      setPendingCount(await countOutbox(boardId));
      return optimistic;
    },
    [boardId]
  );

  const queueOfflinePatch = useCallback(
    async (id, patch) => {
      setObjects((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)));
      await enqueueMutation(boardId, { op: 'patch', objectId: id, payload: patch });
      setPendingCount(await countOutbox(boardId));
    },
    [boardId]
  );

  const queueOfflineDelete = useCallback(
    async (id) => {
      removeObject(id);
      await enqueueMutation(boardId, { op: 'delete', objectId: id });
      setPendingCount(await countOutbox(boardId));
    },
    [boardId, removeObject]
  );

  const apiCreate = useCallback(
    async (payload) => {
      setErrorMsg('');
      if (!navigator.onLine) {
        return queueOfflineCreate(payload);
      }
      try {
        const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/objects`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const text = await res.text();
          setErrorMsg(`Create failed (HTTP ${res.status}): ${text || res.statusText}`);
          return null;
        }
        const created = await res.json();
        upsertObject(created);
        return created;
      } catch {
        setIsOnline(false);
        return queueOfflineCreate(payload);
      }
    },
    [boardId, token, upsertObject, queueOfflineCreate]
  );

  const apiPatch = useCallback(
    async (id, patch) => {
      setErrorMsg('');
      if (!navigator.onLine || String(id).startsWith('tmp-')) {
        await queueOfflinePatch(id, patch);
        return null;
      }
      try {
        const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/objects/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const text = await res.text();
          setErrorMsg(`Update failed (HTTP ${res.status}): ${text || res.statusText}`);
          return null;
        }
        const updated = await res.json();
        upsertObject(updated);
        return updated;
      } catch {
        setIsOnline(false);
        await queueOfflinePatch(id, patch);
        return null;
      }
    },
    [boardId, token, upsertObject, queueOfflinePatch]
  );

  const apiDelete = useCallback(
    async (id) => {
      setErrorMsg('');
      if (!navigator.onLine || String(id).startsWith('tmp-')) {
        await queueOfflineDelete(id);
        return true;
      }
      try {
        const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/objects/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (!res.ok) {
          const text = await res.text();
          setErrorMsg(`Delete failed (HTTP ${res.status}): ${text || res.statusText}`);
          return false;
        }
        removeObject(id);
        return true;
      } catch {
        setIsOnline(false);
        await queueOfflineDelete(id);
        return true;
      }
    },
    [boardId, token, removeObject, queueOfflineDelete]
  );

  const handleSeed2k = async () => {
    setSeeding(true);
    setErrorMsg('');
    try {
      await seedBoardObjects({ boardId, count: 2000 });
      await runDeltaSync(false);
    } catch (err) {
      setErrorMsg(`Seed failed: ${err.message}`);
    } finally {
      setSeeding(false);
    }
  };

  // Canvas draw with spatial culling stats
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const stats = renderBoard(ctx, {
      width,
      height,
      camera: cameraRef.current,
      objects: objectsRef.current,
      selectedId: selectedIdRef.current,
      canEdit,
      editingId: editingRef.current?.id || null,
      cursors: Object.values(peersRef.current),
      commentCounts: commentCountsRef.current,
    });
    if (stats) {
      setCullStats((prev) => (prev.drawn === stats.drawn && prev.total === stats.total ? prev : stats));
    }
  }, [canEdit]);

  useEffect(() => {
    draw();
  }, [objects, selectedId, camera, peers, editing, commentCounts, draw]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(container);
    return () => observer.disconnect();
  }, [draw]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      if (editingRef.current) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      if (e.code === 'Space') {
        setSpaceDown(true);
        return;
      }
      if (e.key === 'Escape') {
        setActiveTool('select');
        setSelectedId(null);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIdRef.current && canEdit) {
        e.preventDefault();
        apiDelete(selectedIdRef.current);
      }
    };
    const onKeyUp = (e) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [canEdit, apiDelete]);

  // Non-passive wheel listener for smooth zoom toward cursor & pan
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (e.ctrlKey || e.metaKey || (!e.shiftKey && Math.abs(e.deltaX) === 0)) {
        const factor = Math.exp(-e.deltaY * 0.0015);
        setCamera((prev) => {
          const nextZoom = Math.min(4, Math.max(0.15, prev.zoom * factor));
          const worldX = (sx - prev.x) / prev.zoom;
          const worldY = (sy - prev.y) / prev.zoom;
          return {
            zoom: nextZoom,
            x: sx - worldX * nextZoom,
            y: sy - worldY * nextZoom,
          };
        });
      } else {
        setCamera((prev) => ({
          ...prev,
          x: prev.x - e.deltaX,
          y: prev.y - e.deltaY,
        }));
      }
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const getLocalCoords = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  };

  const commitEditing = useCallback(
    async (value) => {
      const current = editingRef.current;
      setEditing(null);
      if (!current) return;
      const obj = objectsRef.current.find((o) => o.id === current.id);
      if (!obj || obj.text === value) return;
      await apiPatch(current.id, { text: value });
    },
    [apiPatch]
  );

  const handlePointerDown = async (e) => {
    if (editing) {
      await commitEditing(editing.value);
    }
    const { sx, sy } = getLocalCoords(e);
    const cam = cameraRef.current;
    const world = screenToWorld(sx, sy, cam);

    if (e.button === 1 || spaceDown) {
      interactionRef.current = { mode: 'pan', startSx: sx, startSy: sy, startCam: { ...cam } };
      canvasRef.current.setPointerCapture(e.pointerId);
      setCursorStyle('grabbing');
      return;
    }

    if (e.button !== 0) return;

    if (activeTool !== 'select' && canEdit) {
      const dims = DEFAULT_DIMS[activeTool];
      const payload = {
        type: activeTool,
        x: Math.round(activeTool === 'connector' ? world.x : world.x - dims.w / 2),
        y: Math.round(activeTool === 'connector' ? world.y : world.y - dims.h / 2),
        w: dims.w,
        h: dims.h,
        text: dims.text,
      };
      const created = await apiCreate(payload);
      if (created) {
        setSelectedId(created.id);
        setActiveTool('select');
      }
      return;
    }

    if (canEdit && selectedIdRef.current) {
      const selected = objectsRef.current.find((o) => o.id === selectedIdRef.current);
      const handle = hitTestHandle(world.x, world.y, selected, cam.zoom);
      if (handle && selected) {
        interactionRef.current = {
          mode: 'resize',
          id: selected.id,
          handleId: handle.id,
          startWorld: world,
          orig: { x: selected.x, y: selected.y, w: selected.w, h: selected.h, type: selected.type },
          dirty: false,
        };
        canvasRef.current.setPointerCapture(e.pointerId);
        return;
      }
    }

    const hit = hitTestObject(world.x, world.y, objectsRef.current, cam.zoom);
    if (hit) {
      setSelectedId(hit.id);
      if (canEdit) {
        interactionRef.current = {
          mode: 'drag',
          id: hit.id,
          startWorld: world,
          orig: { x: hit.x, y: hit.y },
          dirty: false,
        };
        canvasRef.current.setPointerCapture(e.pointerId);
      }
      return;
    }

    setSelectedId(null);
    interactionRef.current = { mode: 'pan', startSx: sx, startSy: sy, startCam: { ...cam } };
    canvasRef.current.setPointerCapture(e.pointerId);
    setCursorStyle('grabbing');
  };

  const handlePointerMove = (e) => {
    const { sx, sy } = getLocalCoords(e);
    const cam = cameraRef.current;
    const world = screenToWorld(sx, sy, cam);

    socketRef.current?.sendCursor(world.x, world.y);

    const inter = interactionRef.current;
    if (!inter) {
      if (spaceDown) {
        setCursorStyle('grab');
        return;
      }
      if (activeTool !== 'select' && canEdit) {
        setCursorStyle('crosshair');
        return;
      }
      if (canEdit && selectedIdRef.current) {
        const selected = objectsRef.current.find((o) => o.id === selectedIdRef.current);
        const handle = hitTestHandle(world.x, world.y, selected, cam.zoom);
        if (handle) {
          setCursorStyle(handle.cursor);
          return;
        }
      }
      const hit = hitTestObject(world.x, world.y, objectsRef.current, cam.zoom);
      setCursorStyle(hit ? (canEdit ? 'move' : 'pointer') : 'default');
      return;
    }

    if (inter.mode === 'pan') {
      setCamera({
        ...inter.startCam,
        x: inter.startCam.x + (sx - inter.startSx),
        y: inter.startCam.y + (sy - inter.startSy),
      });
      return;
    }

    const dx = world.x - inter.startWorld.x;
    const dy = world.y - inter.startWorld.y;

    if (inter.mode === 'drag') {
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) inter.dirty = true;
      const nx = inter.orig.x + dx;
      const ny = inter.orig.y + dy;
      setObjects((prev) => prev.map((o) => (o.id === inter.id ? { ...o, x: nx, y: ny } : o)));
      return;
    }

    if (inter.mode === 'resize') {
      inter.dirty = true;
      const nextRect = applyResize(inter.orig, inter.handleId, dx, dy);
      setObjects((prev) => prev.map((o) => (o.id === inter.id ? { ...o, ...nextRect } : o)));
    }
  };

  const handlePointerUp = async (e) => {
    const inter = interactionRef.current;
    interactionRef.current = null;
    if (canvasRef.current?.hasPointerCapture(e.pointerId)) {
      canvasRef.current.releasePointerCapture(e.pointerId);
    }
    setCursorStyle(spaceDown ? 'grab' : 'default');
    if (!inter || !inter.dirty) return;

    const current = objectsRef.current.find((o) => o.id === inter.id);
    if (!current) return;

    if (inter.mode === 'drag') {
      await apiPatch(inter.id, { x: Math.round(current.x), y: Math.round(current.y) });
    } else if (inter.mode === 'resize') {
      await apiPatch(inter.id, {
        x: Math.round(current.x),
        y: Math.round(current.y),
        w: Math.round(current.w),
        h: Math.round(current.h),
      });
    }
  };

  const handleDoubleClick = (e) => {
    if (!canEdit) return;
    const { sx, sy } = getLocalCoords(e);
    const world = screenToWorld(sx, sy, cameraRef.current);
    const hit = hitTestObject(world.x, world.y, objectsRef.current, cameraRef.current.zoom);
    if (!hit) return;
    setSelectedId(hit.id);
    setEditing({ id: hit.id, value: hit.text || '' });
  };

  const editingObj = editing ? objects.find((o) => o.id === editing.id) : null;
  let editorStyle = null;
  if (editingObj) {
    if (editingObj.type === 'connector') {
      const mid = worldToScreen(editingObj.x + editingObj.w / 2, editingObj.y + editingObj.h / 2, camera);
      editorStyle = { left: `${mid.x - 90}px`, top: `${mid.y - 18}px`, width: '180px', height: '36px' };
    } else {
      const r = normalizeRect(editingObj);
      const topLeft = worldToScreen(r.x, r.y, camera);
      editorStyle = {
        left: `${topLeft.x}px`,
        top: `${editingObj.type === 'frame' ? topLeft.y - 30 : topLeft.y}px`,
        width: `${Math.max(120, r.w * camera.zoom)}px`,
        height: `${editingObj.type === 'frame' ? 28 : Math.max(36, r.h * camera.zoom)}px`,
      };
    }
  }

  const roleStyle = ROLE_COLORS[role] || ROLE_COLORS.viewer;
  const statusColor = !isOnline
    ? '#dc2626'
    : wsStatus === 'connected'
    ? '#16a34a'
    : wsStatus === 'auth_error'
    ? '#dc2626'
    : '#d97706';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', width: '100vw', overflow: 'hidden', fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          padding: '0.45rem 0.85rem',
          background: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
          flexWrap: 'wrap',
          zIndex: 10,
        }}
      >
        <strong style={{ fontSize: '1rem', color: '#0f172a', marginRight: '0.15rem' }}>Mirro</strong>
        <span
          style={{
            padding: '0.15rem 0.55rem',
            borderRadius: '999px',
            fontSize: '0.73rem',
            fontWeight: 600,
            background: roleStyle.bg,
            color: roleStyle.fg,
            textTransform: 'uppercase',
          }}
        >
          {role}
        </span>

        {canEdit ? (
          <div style={{ display: 'flex', gap: '0.25rem', marginLeft: '0.35rem', flexWrap: 'wrap' }}>
            {TOOLS.map((tool) => {
              const active = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => setActiveTool(tool.id)}
                  style={{
                    padding: '0.3rem 0.55rem',
                    borderRadius: '6px',
                    border: active ? '1px solid #2563eb' : '1px solid #cbd5e1',
                    background: active ? '#2563eb' : '#ffffff',
                    color: active ? '#ffffff' : '#0f172a',
                    fontSize: '0.78rem',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  {tool.label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={!selectedId}
              onClick={() => selectedId && apiDelete(selectedId)}
              style={{
                padding: '0.3rem 0.55rem',
                borderRadius: '6px',
                border: '1px solid #fecaca',
                background: selectedId ? '#fee2e2' : '#f8fafc',
                color: selectedId ? '#b91c1c' : '#94a3b8',
                fontSize: '0.78rem',
                fontWeight: 500,
                cursor: selectedId ? 'pointer' : 'not-allowed',
              }}
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => setAiOpen((v) => !v)}
              style={{
                padding: '0.3rem 0.6rem',
                borderRadius: '6px',
                border: aiOpen ? '1px solid #7c3aed' : '1px solid #ddd6fe',
                background: aiOpen ? '#7c3aed' : '#f5f3ff',
                color: aiOpen ? '#ffffff' : '#5b21b6',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              AI
            </button>
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeed2k}
              style={{
                padding: '0.3rem 0.55rem',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                background: '#f8fafc',
                color: '#334155',
                fontSize: '0.76rem',
                fontWeight: 500,
                cursor: seeding ? 'wait' : 'pointer',
              }}
            >
              {seeding ? 'Seeding...' : 'Seed 2k'}
            </button>
          </div>
        ) : (
          <span style={{ fontSize: '0.78rem', color: '#64748b', marginLeft: '0.35rem' }}>
            {role === 'commenter' ? 'Comment-only / read-only canvas' : 'Read-only view'}
          </span>
        )}

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.78rem', color: '#334155' }}>
          {pendingCount > 0 && (
            <span
              style={{
                padding: '0.15rem 0.5rem',
                borderRadius: '999px',
                background: '#fef3c7',
                color: '#92400e',
                fontWeight: 600,
                fontSize: '0.72rem',
              }}
            >
              {pendingCount} queued
            </span>
          )}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: '999px', background: statusColor, display: 'inline-block' }} />
            {isOnline ? wsStatus : 'offline'}
          </span>
          <span title="Connected peers (in-memory)">{peerList.length + 1} online</span>
          <button
            type="button"
            onClick={() => setCommentsOpen((v) => !v)}
            style={{
              padding: '0.26rem 0.55rem',
              borderRadius: '6px',
              border: commentsOpen ? '1px solid #d97706' : '1px solid #fcd34d',
              background: commentsOpen ? '#d97706' : '#fffbeb',
              color: commentsOpen ? '#ffffff' : '#92400e',
              fontSize: '0.76rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Comments{comments.length > 0 ? ` (${comments.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setShowFps((v) => !v)}
            style={{
              padding: '0.22rem 0.45rem',
              borderRadius: '6px',
              border: '1px solid #cbd5e1',
              background: showFps ? '#0f172a' : '#fff',
              color: showFps ? '#fff' : '#334155',
              fontSize: '0.72rem',
              cursor: 'pointer',
            }}
          >
            FPS
          </button>
          <div style={{ display: 'inline-flex', alignItems: 'center', border: '1px solid #cbd5e1', borderRadius: '6px', overflow: 'hidden' }}>
            <button
              type="button"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.15, c.zoom / 1.2) }))}
              style={{ padding: '0.2rem 0.45rem', border: 'none', background: '#fff', cursor: 'pointer' }}
            >
              -
            </button>
            <button
              type="button"
              onClick={() => setCamera({ x: 80, y: 80, zoom: 1 })}
              style={{ padding: '0.2rem 0.45rem', border: 'none', borderLeft: '1px solid #e2e8f0', borderRight: '1px solid #e2e8f0', background: '#f8fafc', cursor: 'pointer', fontSize: '0.74rem' }}
            >
              {Math.round(camera.zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(4, c.zoom * 1.2) }))}
              style={{ padding: '0.2rem 0.45rem', border: 'none', background: '#fff', cursor: 'pointer' }}
            >
              +
            </button>
          </div>
          <button
            type="button"
            onClick={onLeave}
            style={{
              padding: '0.28rem 0.55rem',
              borderRadius: '6px',
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              cursor: 'pointer',
              fontSize: '0.78rem',
            }}
          >
            Boards
          </button>
        </div>
      </header>

      {errorMsg && (
        <div
          style={{
            padding: '0.38rem 0.85rem',
            background: '#fee2e2',
            color: '#991b1b',
            fontSize: '0.8rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            style={{ border: 'none', background: 'transparent', color: '#991b1b', cursor: 'pointer', fontWeight: 700 }}
          >
            x
          </button>
        </div>
      )}

      <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
        <div ref={containerRef} style={{ position: 'relative', flex: 1, overflow: 'hidden', background: '#f8fafc' }}>
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              cursor: cursorStyle,
              touchAction: 'none',
            }}
          />

          <FpsOverlay visible={showFps} totalObjects={cullStats.total} drawnObjects={cullStats.drawn} />

          {editing && editorStyle && (
            <textarea
              autoFocus
              value={editing.value}
              onChange={(e) => setEditing((prev) => (prev ? { ...prev, value: e.target.value } : null))}
              onBlur={() => commitEditing(editing.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditing(null);
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  commitEditing(editing.value);
                }
              }}
              style={{
                position: 'absolute',
                ...editorStyle,
                boxSizing: 'border-box',
                padding: '8px',
                fontFamily: 'inherit',
                fontSize: '14px',
                color: '#0f172a',
                background: '#ffffff',
                border: '2px solid #2563eb',
                borderRadius: '6px',
                outline: 'none',
                resize: 'none',
                zIndex: 20,
              }}
            />
          )}
        </div>

        {aiOpen && canEdit && (
          <AiDrawer
            boardId={boardId}
            token={token}
            onClose={() => setAiOpen(false)}
            onBatchApplied={(res) => upsertObjects(res.objects || [], true)}
            onBatchReverted={(res) => {
              if (res.deleted_ids?.length) removeObjects(res.deleted_ids);
              if (res.restored?.length) upsertObjects(res.restored, true);
            }}
          />
        )}

        {commentsOpen && (
          <CommentsPanel
            boardId={boardId}
            token={token}
            comments={comments}
            selectedObject={selectedObject}
            onCommentCreated={prependComment}
            onSelectObjectId={(id) => setSelectedId(id)}
            onClose={() => setCommentsOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
