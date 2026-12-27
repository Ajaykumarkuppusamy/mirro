CREATE TABLE boards (
    id UUID PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE board_objects (
    id UUID PRIMARY KEY,
    board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    type VARCHAR(32) NOT NULL CHECK (type IN ('sticky', 'rect', 'ellipse', 'text', 'connector', 'frame')),
    x DOUBLE PRECISION NOT NULL DEFAULT 0,
    y DOUBLE PRECISION NOT NULL DEFAULT 0,
    w DOUBLE PRECISION NOT NULL DEFAULT 120,
    h DOUBLE PRECISION NOT NULL DEFAULT 80,
    text TEXT NOT NULL DEFAULT '',
    version BIGINT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_board_objects_board_id ON board_objects(board_id);

CREATE TABLE board_events (
    seq BIGSERIAL PRIMARY KEY,
    board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    object_id UUID,
    event_type VARCHAR(64) NOT NULL,
    payload JSONB NOT NULL,
    actor_role VARCHAR(32),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_board_events_board_seq ON board_events(board_id, seq);
