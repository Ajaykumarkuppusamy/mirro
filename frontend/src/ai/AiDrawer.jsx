import { useState } from 'react';

const TOOL_PRESETS = [
  {
    tool: 'create_object',
    label: 'Create',
    prompt: 'Create 2 sticky notes and 1 rect on the board for a quick sprint retro brainstorm.',
  },
  {
    tool: 'move_object',
    label: 'Move',
    prompt: 'Move the first existing object on the board to coordinates x=420, y=260 using move_object.',
  },
  {
    tool: 'update_text',
    label: 'Update text',
    prompt: 'Update the text of the first existing sticky or shape to "Updated by AI Facilitator" using update_text.',
  },
  {
    tool: 'cluster',
    label: 'Cluster',
    prompt: 'Cluster all existing non-frame objects into a labeled frame called "AI Cluster" using the cluster tool.',
  },
  {
    tool: 'summarize',
    label: 'Summarize',
    prompt: 'Summarize all current objects on the board into one concise sticky note using the summarize tool.',
  },
];

export default function AiDrawer({ boardId, token, onClose, onBatchApplied, onBatchReverted }) {
  const [prompt, setPrompt] = useState('');
  const [planning, setPlanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [plan, setPlan] = useState(null); // { model, message, tool_calls }
  const [batches, setBatches] = useState([]); // [{ ai_batch_id, summaries, count }]
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const runPlan = async (promptText) => {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    setPlanning(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/ai/plan`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ prompt: trimmed }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
      }
      const data = await res.json();
      setPlan(data);
      if (!data.tool_calls || data.tool_calls.length === 0) {
        setNotice(data.message || 'Model returned no tool calls to apply.');
      }
    } catch (err) {
      setError(`Dry-run failed: ${err.message}`);
    } finally {
      setPlanning(false);
    }
  };

  const handlePlan = async (e) => {
    e.preventDefault();
    await runPlan(prompt);
  };

  const handlePreset = async (preset) => {
    setPrompt(preset.prompt);
    await runPlan(preset.prompt);
  };

  const handleApply = async () => {
    if (!plan?.tool_calls?.length) return;
    setApplying(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/ai/apply`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ tool_calls: plan.tool_calls }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
      }
      const result = await res.json();
      setBatches((prev) => [
        {
          ai_batch_id: result.ai_batch_id,
          summaries: result.summaries || [],
          count: (result.objects || []).length,
        },
        ...prev,
      ]);
      onBatchApplied?.(result);
      setPlan(null);
      setNotice(`Applied batch ${result.ai_batch_id.slice(0, 8)} (${(result.objects || []).length} object(s)).`);
    } catch (err) {
      setError(`Apply failed: ${err.message}`);
    } finally {
      setApplying(false);
    }
  };

  const handleUndo = async (aiBatchId) => {
    setUndoing(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/ai/undo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ ai_batch_id: aiBatchId }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
      }
      const result = await res.json();
      setBatches((prev) => prev.filter((b) => b.ai_batch_id !== aiBatchId));
      onBatchReverted?.(result);
      setNotice(`Undid batch ${aiBatchId.slice(0, 8)} (${result.reverted_count} change(s) reverted).`);
    } catch (err) {
      setError(`Undo failed: ${err.message}`);
    } finally {
      setUndoing(false);
    }
  };

  return (
    <aside
      style={{
        width: '340px',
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
        <strong style={{ fontSize: '0.92rem', color: '#0f172a' }}>AI Facilitator</strong>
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

      <div style={{ padding: '0.85rem', overflowY: 'auto', flex: 1, display: 'grid', gap: '0.9rem', alignContent: 'start' }}>
        <div style={{ display: 'grid', gap: '0.35rem' }}>
          <div style={{ fontSize: '0.72rem', fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
            Quick tool presets (dry-run)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
            {TOOL_PRESETS.map((preset) => (
              <button
                key={preset.tool}
                type="button"
                disabled={planning || applying || undoing}
                onClick={() => handlePreset(preset)}
                title={preset.prompt}
                style={{
                  padding: '0.24rem 0.5rem',
                  borderRadius: '6px',
                  border: '1px solid #ddd6fe',
                  background: '#f5f3ff',
                  color: '#5b21b6',
                  fontSize: '0.74rem',
                  fontWeight: 600,
                  cursor: planning ? 'wait' : 'pointer',
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handlePlan} style={{ display: 'grid', gap: '0.5rem' }}>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. Create 3 sticky notes for sprint retro, cluster them, and add a summary."
            style={{
              width: '100%',
              boxSizing: 'border-box',
              padding: '0.55rem 0.65rem',
              borderRadius: '8px',
              border: '1px solid #cbd5e1',
              fontFamily: 'inherit',
              fontSize: '0.84rem',
              resize: 'vertical',
            }}
          />
          <button
            type="submit"
            disabled={planning || !prompt.trim()}
            style={{
              padding: '0.5rem 0.8rem',
              borderRadius: '7px',
              border: 'none',
              background: planning ? '#93c5fd' : '#2563eb',
              color: '#ffffff',
              fontWeight: 600,
              fontSize: '0.84rem',
              cursor: planning ? 'wait' : 'pointer',
            }}
          >
            {planning ? 'Planning (dry-run)...' : 'Preview Plan (Dry Run)'}
          </button>
        </form>

        {error && (
          <div style={{ padding: '0.5rem 0.65rem', borderRadius: '6px', background: '#fee2e2', color: '#991b1b', fontSize: '0.8rem' }}>
            {error}
          </div>
        )}
        {notice && (
          <div style={{ padding: '0.5rem 0.65rem', borderRadius: '6px', background: '#dcfce7', color: '#166534', fontSize: '0.8rem' }}>
            {notice}
          </div>
        )}

        {plan && (
          <div style={{ border: '1px solid #cbd5e1', borderRadius: '8px', padding: '0.65rem', background: '#f8fafc', display: 'grid', gap: '0.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f172a' }}>
                Dry-run preview ({plan.tool_calls?.length || 0} action(s))
              </span>
              <span style={{ fontSize: '0.7rem', color: '#64748b' }}>{plan.model}</span>
            </div>

            {plan.message && (
              <p style={{ margin: 0, fontSize: '0.8rem', color: '#334155' }}>{plan.message}</p>
            )}

            <div style={{ display: 'grid', gap: '0.4rem' }}>
              {(plan.tool_calls || []).map((tc, i) => (
                <div
                  key={`${tc.name}-${i}`}
                  style={{
                    background: '#ffffff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '6px',
                    padding: '0.45rem 0.55rem',
                    fontSize: '0.78rem',
                  }}
                >
                  <div style={{ fontWeight: 600, color: '#1e40af' }}>{tc.name}</div>
                  <div style={{ color: '#334155', marginTop: '0.15rem' }}>{tc.description}</div>
                  <pre
                    style={{
                      margin: '0.25rem 0 0',
                      fontSize: '0.68rem',
                      color: '#64748b',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {JSON.stringify(tc.args, null, 2)}
                  </pre>
                </div>
              ))}
            </div>

            {plan.tool_calls?.length > 0 && (
              <div style={{ display: 'flex', gap: '0.45rem' }}>
                <button
                  type="button"
                  disabled={applying}
                  onClick={handleApply}
                  style={{
                    flex: 1,
                    padding: '0.48rem 0.7rem',
                    borderRadius: '6px',
                    border: 'none',
                    background: '#16a34a',
                    color: '#ffffff',
                    fontWeight: 600,
                    fontSize: '0.82rem',
                    cursor: applying ? 'wait' : 'pointer',
                  }}
                >
                  {applying ? 'Applying...' : 'Apply Batch'}
                </button>
                <button
                  type="button"
                  onClick={() => setPlan(null)}
                  style={{
                    padding: '0.48rem 0.7rem',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#334155',
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                  }}
                >
                  Discard
                </button>
              </div>
            )}
          </div>
        )}

        {batches.length > 0 && (
          <div style={{ display: 'grid', gap: '0.45rem' }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155' }}>Applied AI Batches</div>
            {batches.map((b) => (
              <div
                key={b.ai_batch_id}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: '7px',
                  padding: '0.5rem 0.6rem',
                  background: '#ffffff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.74rem', fontFamily: 'ui-monospace, monospace', color: '#0f172a' }}>
                    {b.ai_batch_id.slice(0, 8)}... ({b.count})
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {b.summaries.join(' • ')}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={undoing}
                  onClick={() => handleUndo(b.ai_batch_id)}
                  style={{
                    padding: '0.3rem 0.55rem',
                    borderRadius: '6px',
                    border: '1px solid #fecaca',
                    background: '#fee2e2',
                    color: '#b91c1c',
                    fontWeight: 600,
                    fontSize: '0.75rem',
                    cursor: undoing ? 'wait' : 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Undo Batch
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
