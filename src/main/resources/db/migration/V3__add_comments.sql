CREATE TABLE comments (
    id UUID PRIMARY KEY,
    board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    object_id UUID REFERENCES board_objects(id) ON DELETE SET NULL,
    author_role VARCHAR(32) NOT NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_comments_board_created ON comments(board_id, created_at DESC);
