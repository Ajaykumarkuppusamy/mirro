ALTER TABLE board_objects ADD COLUMN ai_batch_id UUID;
CREATE INDEX idx_board_objects_ai_batch_id ON board_objects(ai_batch_id);
