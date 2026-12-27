import { useMemo, useState } from 'react';

const STORAGE_BOARD_ID = 'mirro.board_id';
const STORAGE_TOKEN = 'mirro.token';
const STORAGE_DEMO_TOKENS = 'mirro.demo_tokens';

const ROLE_STYLES = {
  owner: { bg: '#dcfce7', fg: '#166534' },
  editor: { bg: '#dbeafe', fg: '#1e40af' },
  commenter: { bg: '#fef9c3', fg: '#854d0e' },
  viewer: { bg: '#e2e8f0', fg: '#334155' },
};

export function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export default function JoinScreen({ initialBoardId, initialToken, onJoin }) {
  const [boardId, setBoardId] = useState(initialBoardId || '');
  const [token, setToken] = useState(initialToken || '');
  const [demoTokens, setDemoTokens] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_DEMO_TOKENS) || 'null');
    } catch {
      return null;
    }
  });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [copiedRole, setCopiedRole] = useState('');

  const decoded = useMemo(() => decodeJwtPayload(token), [token]);
  const role = decoded?.role || null;
  const tokenBoardId = decoded?.board_id || null;
  const boardMismatch = boardId.trim() && tokenBoardId && boardId.trim() !== tokenBoardId;

  const persist = (nextBoardId, nextToken) => {
    localStorage.setItem(STORAGE_BOARD_ID, nextBoardId);
    localStorage.setItem(STORAGE_TOKEN, nextToken);
  };

  const handleBoardChange = (value) => {
    setBoardId(value);
    localStorage.setItem(STORAGE_BOARD_ID, value);
  };

  const handleTokenChange = (value) => {
    setToken(value);
    localStorage.setItem(STORAGE_TOKEN, value);
  };

  const handleNewDemoBoard = async () => {
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/eval/session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      });
      if (res.status === 404) {
        setError('Demo board creation is disabled (EVAL_HOOKS_ENABLED=false).');
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      setBoardId(data.board_id);
      setToken(data.owner_token);
      setDemoTokens(data);
      persist(data.board_id, data.owner_token);
      localStorage.setItem(STORAGE_DEMO_TOKENS, JSON.stringify(data));
    } catch (err) {
      setError(`Could not create demo board: ${err.message}`);
    } finally {
      setCreating(false);
    }
  };

  const selectRoleToken = (key) => {
    if (!demoTokens || !demoTokens[key]) return;
    setBoardId(demoTokens.board_id);
    setToken(demoTokens[key]);
    persist(demoTokens.board_id, demoTokens[key]);
  };

  const copyToken = async (label, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedRole(label);
      window.setTimeout(() => setCopiedRole(''), 1400);
    } catch {
      // clipboard unavailable
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const b = boardId.trim();
    const t = token.trim();
    if (!b || !t) {
      setError('Both board_id and JWT token are required.');
      return;
    }
    setError('');
    persist(b, t);
    onJoin({ boardId: b, token: t, role: role || 'viewer' });
  };

  const badgeStyle = ROLE_STYLES[role] || ROLE_STYLES.viewer;

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: '1.5rem',
        background: '#f8fafc',
        color: '#0f172a',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <section
        style={{
          width: '100%',
          maxWidth: '520px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '14px',
          padding: '2rem',
          boxShadow: '0 8px 30px rgba(15, 23, 42, 0.06)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
          <h1 style={{ margin: 0, fontSize: '1.65rem', letterSpacing: '-0.02em' }}>Mirro</h1>
          {role && (
            <span
              style={{
                padding: '0.2rem 0.65rem',
                borderRadius: '999px',
                fontSize: '0.78rem',
                fontWeight: 600,
                background: badgeStyle.bg,
                color: badgeStyle.fg,
                textTransform: 'uppercase',
              }}
            >
              {role}
            </span>
          )}
        </div>
        <p style={{ margin: '0 0 1.4rem', color: '#475569', fontSize: '0.92rem' }}>
          Join an existing board with your JWT token or spin up a demo board.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'grid', gap: '0.9rem' }}>
          <label style={{ display: 'grid', gap: '0.35rem', fontSize: '0.85rem', fontWeight: 500 }}>
            Board ID
            <input
              type="text"
              value={boardId}
              onChange={(e) => handleBoardChange(e.target.value)}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              style={{
                padding: '0.6rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '0.9rem',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            />
          </label>

          <label style={{ display: 'grid', gap: '0.35rem', fontSize: '0.85rem', fontWeight: 500 }}>
            JWT Token
            <textarea
              rows={3}
              value={token}
              onChange={(e) => handleTokenChange(e.target.value)}
              placeholder="eyJhbGciOiJIUzI1NiJ9..."
              style={{
                padding: '0.6rem 0.75rem',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                fontSize: '0.82rem',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                resize: 'vertical',
              }}
            />
          </label>

          {boardMismatch && (
            <div style={{ fontSize: '0.8rem', color: '#b45309', background: '#fef3c7', padding: '0.45rem 0.65rem', borderRadius: '6px' }}>
              Warning: token is scoped to board <code>{tokenBoardId}</code>.
            </div>
          )}

          {error && (
            <div style={{ fontSize: '0.82rem', color: '#991b1b', background: '#fee2e2', padding: '0.5rem 0.7rem', borderRadius: '6px' }}>
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.6rem', marginTop: '0.25rem' }}>
            <button
              type="submit"
              style={{
                flex: 1,
                padding: '0.65rem 1rem',
                borderRadius: '8px',
                border: 'none',
                background: '#2563eb',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: '0.92rem',
                cursor: 'pointer',
              }}
            >
              Join board
            </button>
            <button
              type="button"
              onClick={handleNewDemoBoard}
              disabled={creating}
              style={{
                padding: '0.65rem 1rem',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#f8fafc',
                color: '#0f172a',
                fontWeight: 600,
                fontSize: '0.88rem',
                cursor: creating ? 'wait' : 'pointer',
              }}
            >
              {creating ? 'Creating...' : 'New demo board'}
            </button>
          </div>
        </form>

        {demoTokens && demoTokens.board_id && (
          <div style={{ marginTop: '1.4rem', paddingTop: '1.1rem', borderTop: '1px solid #e2e8f0' }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: '#334155', marginBottom: '0.55rem' }}>
              Demo board tokens (click to use or copy for Tab B)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem' }}>
              {[
                ['owner', 'owner_token'],
                ['editor', 'editor_token'],
                ['commenter', 'commenter_token'],
                ['viewer', 'viewer_token'],
              ].map(([label, key]) => (
                <div
                  key={key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.4rem',
                    padding: '0.35rem 0.5rem',
                    borderRadius: '6px',
                    border: '1px solid #e2e8f0',
                    background: token === demoTokens[key] ? '#eff6ff' : '#f8fafc',
                    fontSize: '0.78rem',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => selectRoleToken(key)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: '#0f172a',
                      fontWeight: 600,
                      textTransform: 'uppercase',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    {label}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyToken(label, demoTokens[key])}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: '4px',
                      background: '#ffffff',
                      color: '#334155',
                      fontSize: '0.7rem',
                      padding: '0.15rem 0.4rem',
                      cursor: 'pointer',
                    }}
                  >
                    {copiedRole === label ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
