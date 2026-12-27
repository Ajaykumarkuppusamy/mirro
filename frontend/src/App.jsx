import { useEffect, useState } from 'react';

export default function App() {
  const [health, setHealth] = useState('checking');

  useEffect(() => {
    let active = true;
    fetch('/health', { headers: { Accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        if (active) setHealth(data?.status === 'ok' ? 'ok' : 'unexpected');
      })
      .catch(() => {
        if (active) setHealth('unreachable');
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        margin: 0,
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        background: '#f8fafc',
        color: '#0f172a',
      }}
    >
      <section
        style={{
          padding: '2rem 2.5rem',
          borderRadius: '12px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          boxShadow: '0 4px 20px rgba(15, 23, 42, 0.06)',
          textAlign: 'center',
          maxWidth: '420px',
        }}
      >
        <h1 style={{ margin: '0 0 0.5rem', fontSize: '1.75rem', letterSpacing: '-0.02em' }}>
          Mirro
        </h1>
        <p style={{ margin: '0 0 1.25rem', color: '#475569', fontSize: '0.95rem' }}>
          Collaborative whiteboard shell is live.
        </p>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.5rem',
            padding: '0.375rem 0.75rem',
            borderRadius: '999px',
            fontSize: '0.85rem',
            fontWeight: 500,
            background: health === 'ok' ? '#dcfce7' : '#f1f5f9',
            color: health === 'ok' ? '#166534' : '#334155',
          }}
        >
          <span>Backend /health:</span>
          <strong>{health}</strong>
        </div>
      </section>
    </main>
  );
}
