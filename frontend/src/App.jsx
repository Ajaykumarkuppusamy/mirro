import { useState } from 'react';
import JoinScreen, { decodeJwtPayload } from './auth/JoinScreen.jsx';
import BoardCanvas from './canvas/BoardCanvas.jsx';

const STORAGE_BOARD_ID = 'mirro.board_id';
const STORAGE_TOKEN = 'mirro.token';

export default function App() {
  const [savedBoardId] = useState(() => localStorage.getItem(STORAGE_BOARD_ID) || '');
  const [savedToken] = useState(() => localStorage.getItem(STORAGE_TOKEN) || '');
  const [session, setSession] = useState(() => {
    const b = localStorage.getItem(STORAGE_BOARD_ID) || '';
    const t = localStorage.getItem(STORAGE_TOKEN) || '';
    const payload = decodeJwtPayload(t);
    if (b && t && payload?.role && payload?.board_id === b) {
      return { boardId: b, token: t, role: payload.role };
    }
    return null;
  });

  if (!session) {
    return (
      <JoinScreen
        initialBoardId={savedBoardId}
        initialToken={savedToken}
        onJoin={(next) => setSession(next)}
      />
    );
  }

  return (
    <BoardCanvas
      boardId={session.boardId}
      token={session.token}
      role={session.role}
      onLeave={() => setSession(null)}
    />
  );
}
