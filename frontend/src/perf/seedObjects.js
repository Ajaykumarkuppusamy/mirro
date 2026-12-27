import { createElement, useEffect, useRef, useState } from 'react';

export async function seedBoardObjects({ boardId, count = 2000 }) {
  const res = await fetch('/api/eval/seed', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ board_id: boardId, count }),
  });
  if (res.status === 404) {
    throw new Error('Seeding disabled (EVAL_HOOKS_ENABLED=false)');
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  return res.json();
}

export function FpsOverlay({ visible = true, totalObjects = 0, drawnObjects = 0 }) {
  const [fps, setFps] = useState(0);
  const frameRef = useRef(0);
  const lastRef = useRef(performance.now());
  const rafRef = useRef(0);

  useEffect(() => {
    if (!visible) return undefined;
    frameRef.current = 0;
    lastRef.current = performance.now();

    const tick = (now) => {
      frameRef.current += 1;
      const elapsed = now - lastRef.current;
      if (elapsed >= 500) {
        setFps(Math.round((frameRef.current * 1000) / elapsed));
        frameRef.current = 0;
        lastRef.current = now;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafRef.current);
  }, [visible]);

  if (!visible) return null;

  const color = fps >= 45 ? '#16a34a' : fps >= 30 ? '#d97706' : '#dc2626';
  return createElement(
    'div',
    {
      style: {
        position: 'absolute',
        bottom: '12px',
        left: '12px',
        padding: '0.3rem 0.6rem',
        borderRadius: '6px',
        background: 'rgba(15, 23, 42, 0.84)',
        color: '#f8fafc',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '0.72rem',
        pointerEvents: 'none',
        zIndex: 12,
        display: 'flex',
        gap: '0.6rem',
        alignItems: 'center',
      },
    },
    createElement('span', { style: { color, fontWeight: 700 } }, `${fps} FPS`),
    createElement('span', { style: { color: '#cbd5e1' } }, `culled: ${drawnObjects}/${totalObjects}`)
  );
}
