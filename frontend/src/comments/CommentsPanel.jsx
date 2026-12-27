import { useEffect, useState } from 'react';

const ROLE_COLORS = {
  owner: { bg: '#dcfce7', fg: '#166534' },
  editor: { bg: '#dbeafe', fg: '#1e40af' },
  commenter: { bg: '#fef9c3', fg: '#854d0e' },
  viewer: { bg: '#e2e8f0', fg: '#334155' },
};

function formatTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function CommentsPanel({
  boardId,
  token,
  comments,
  selectedObject,
  onCommentCreated,
  onSelectObjectId,
  onClose,
}) {
  const [body, setBody] = useState('');
  const [attachToSelected, setAttachToSelected] = useState(true);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (selectedObject) {
      setAttachToSelected(true);
    }
  }, [selectedObject?.id]);

  const effectiveObjectId = selectedObject && attachToSelected ? selectedObject.id : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed) return;
    setPosting(true);
    setError('');
    try {
      const payload = effectiveObjectId
        ? { object_id: effectiveObjectId, body: trimmed }
        : { body: trimmed };
      const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/comments`, {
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
        throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
      }
      const created = await res.json();
      setBody('');
      onCommentCreated?.(created);
    } catch (err) {
      setError(`Failed to post comment: ${err.message}`);
    } finally {
      setPosting(false);
    }
  };

  return (
    <aside
      style={{
        width: '320px',
        maxWidth: '90vw',
        background: '#ffffff',
        borderLeft: '1px solid #e2e8f0',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        zIndex: 15,
        boxShadow: '-6px 0 24px rgba(15, 23, 42, 0.06)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.7rem 0.9rem',
          borderBottom: '1px solid #e2e8f0',
        }}
      >
        <strong style={{ fontSize: '0.92rem', color: '#0f172a' }}>
          Comments ({comments.length})
        </strong>
        <button
          type="button"
          onClick={onClose}
          style={{
            border: '1px solid #cbd5e1',
            borderRadius: '6px',
            background: '#fff',
            color: '#334155',
            padding: '0.15rem 0.45rem',
            cursor: 'pointer',
            fontSize: '0.8rem',
          }}
        >
          Close
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        style={{
          padding: '0.75rem 0.85rem',
          borderBottom: '1px solid #e2e8f0',
          display: 'grid',
          gap: '0.45rem',
          background: '#f8fafc',
        }}
      >
        {selectedObject ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', fontSize: '0.74rem', color: '#334155' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={attachToSelected}
                onChange={(e) => setAttachToSelected(e.target.checked)}
              />
              Attach to <strong>{selectedObject.type}</strong>
            </label>
            <span style={{ color: '#64748b', fontFamily: 'ui-monospace, monospace' }}>
              {selectedObject.id.slice(0, 6)}
            </span>
          </div>
        ) : (
          <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
            Board comment (select an object to attach)
          </div>
        )}

        <textarea
          rows={2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={effectiveObjectId ? 'Comment on selected object...' : 'Write a comment...'}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              handleSubmit(e);
            }
          }}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            padding: '0.5rem 0.6rem',
            borderRadius: '7px',
            border: '1px solid #cbd5e1',
            fontFamily: 'inherit',
            fontSize: '0.82rem',
            resize: 'vertical',
            background: '#ffffff',
          }}
        />
        {error && (
          <div style={{ fontSize: '0.76rem', color: '#991b1b', background: '#fee2e2', padding: '0.35rem 0.5rem', borderRadius: '5px' }}>
            {error}
          </div>
        )}
        <button
          type="submit"
          disabled={posting || !body.trim()}
          style={{
            padding: '0.42rem 0.7rem',
            borderRadius: '7px',
            border: 'none',
            background: posting || !body.trim() ? '#cbd5e1' : '#2563eb',
            color: '#ffffff',
            fontWeight: 600,
            fontSize: '0.8rem',
            cursor: posting || !body.trim() ? 'not-allowed' : 'pointer',
          }}
        >
          {posting ? 'Posting...' : 'Post comment'}
        </button>
      </form>

      <div style={{ flex: 1, overflowY: 'auto', padding: '0.75rem 0.85rem', display: 'grid', gap: '0.55rem', alignContent: 'start' }}>
        {comments.length === 0 ? (
          <div style={{ fontSize: '0.8rem', color: '#64748b', textAlign: 'center', marginTop: '1.25rem' }}>
            No comments yet.
          </div>
        ) : (
          comments.map((c) => {
            const rs = ROLE_COLORS[c.author_role] || ROLE_COLORS.viewer;
            return (
              <div
                key={c.id}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  padding: '0.55rem 0.65rem',
                  background: '#ffffff',
                  display: 'grid',
                  gap: '0.3rem',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                  <span
                    style={{
                      padding: '0.1rem 0.45rem',
                      borderRadius: '999px',
                      fontSize: '0.68rem',
                      fontWeight: 600,
                      textTransform: 'uppercase',
                      background: rs.bg,
                      color: rs.fg,
                    }}
                  >
                    {c.author_role}
                  </span>
                  <span style={{ fontSize: '0.7rem', color: '#64748b' }}>
                    {formatTime(c.created_at)}
                  </span>
                </div>
                <div style={{ fontSize: '0.82rem', color: '#0f172a', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {c.body}
                </div>
                {c.object_id && (
                  <button
                    type="button"
                    onClick={() => onSelectObjectId?.(c.object_id)}
                    style={{
                      justifySelf: 'start',
                      border: '1px solid #e2e8f0',
                      borderRadius: '5px',
                      background: '#f8fafc',
                      color: '#475569',
                      fontSize: '0.68rem',
                      padding: '0.12rem 0.4rem',
                      cursor: 'pointer',
                      fontFamily: 'ui-monospace, monospace',
                    }}
                  >
                    on {c.object_id.slice(0, 8)}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
