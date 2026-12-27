// Pure WebSocket client for Mirro live sync & in-memory cursor presence.
// Derives ws:// or wss:// strictly from window.location (no Authorization header in browsers).

export function createBoardSocket({
  boardId,
  token,
  onStatus,
  onMutation,
  onPresenceSnapshot,
  onPresenceJoin,
  onPresenceLeave,
  onCursor,
  onAuthError,
}) {
  let ws = null;
  let closedManually = false;
  let reconnectTimer = null;
  let retryDelayMs = 800;
  let lastCursorSentAt = 0;
  let pendingCursor = null;
  let cursorTimer = null;

  function buildUrl() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws/boards/${encodeURIComponent(boardId)}?token=${encodeURIComponent(token)}`;
  }

  function connect() {
    if (closedManually) return;
    onStatus?.('connecting');
    const socket = new WebSocket(buildUrl());
    ws = socket;

    socket.onopen = () => {
      if (ws !== socket) return;
      retryDelayMs = 800;
      onStatus?.('connected');
    };

    socket.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (msg?.type) {
        case 'object.created':
        case 'object.updated':
        case 'object.deleted':
        case 'board.batch_updated':
        case 'board.batch_applied':
        case 'board.batch_reverted':
        case 'comment.created':
          onMutation?.(msg);
          break;
        case 'presence.snapshot':
          onPresenceSnapshot?.(msg);
          break;
        case 'presence.join':
          onPresenceJoin?.(msg);
          break;
        case 'presence.leave':
          onPresenceLeave?.(msg);
          break;
        case 'cursor':
          onCursor?.(msg);
          break;
        default:
          break;
      }
    };

    socket.onclose = (event) => {
      if (ws !== socket) return;
      ws = null;
      if (closedManually) {
        onStatus?.('disconnected');
        return;
      }
      if (event.code === 1008) {
        onStatus?.('auth_error');
        onAuthError?.(event.reason || 'WebSocket rejected (policy violation 1008)');
        return;
      }
      onStatus?.('reconnecting');
      const delay = retryDelayMs;
      retryDelayMs = Math.min(retryDelayMs * 1.7, 10000);
      reconnectTimer = window.setTimeout(connect, delay);
    };

    socket.onerror = () => {
      // onclose handles reconnect/status
    };
  }

  function flushCursor() {
    cursorTimer = null;
    if (!pendingCursor || !ws || ws.readyState !== WebSocket.OPEN) {
      pendingCursor = null;
      return;
    }
    const { x, y } = pendingCursor;
    pendingCursor = null;
    lastCursorSentAt = performance.now();
    try {
      ws.send(JSON.stringify({ type: 'cursor', x, y }));
    } catch {
      // ignore transient write errors
    }
  }

  function sendCursor(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    pendingCursor = { x, y };
    const elapsed = performance.now() - lastCursorSentAt;
    if (elapsed >= 50) {
      if (cursorTimer) {
        window.clearTimeout(cursorTimer);
        cursorTimer = null;
      }
      flushCursor();
    } else if (!cursorTimer) {
      cursorTimer = window.setTimeout(flushCursor, 50 - elapsed);
    }
  }

  function close() {
    closedManually = true;
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (cursorTimer) {
      window.clearTimeout(cursorTimer);
      cursorTimer = null;
    }
    if (ws) {
      const socket = ws;
      ws = null;
      socket.close(1000, 'Client closed');
    }
  }

  connect();

  return { sendCursor, close };
}
