package com.mirro.service;

import com.mirro.domain.BoardEventEntity;
import com.mirro.domain.BoardObjectEntity;
import com.mirro.domain.ObjectType;
import com.mirro.repo.BoardEventRepository;
import com.mirro.repo.BoardObjectRepository;
import com.mirro.repo.BoardRepository;
import com.mirro.security.BoardPrincipal;
import com.mirro.ws.RedisBoardBroadcaster;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.BatchPreparedStatementSetter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

@Service
public class BoardObjectService {

    private static final double DEFAULT_X = 0.0;
    private static final double DEFAULT_Y = 0.0;
    private static final double DEFAULT_W = 120.0;
    private static final double DEFAULT_H = 80.0;
    private static final String DEFAULT_TEXT = "";
    private static final int MAX_SEED_COUNT = 10000;
    private static final ObjectType[] SEED_TYPES = {
        ObjectType.STICKY, ObjectType.RECT, ObjectType.ELLIPSE,
        ObjectType.TEXT, ObjectType.CONNECTOR, ObjectType.FRAME
    };

    private final BoardRepository boardRepository;
    private final BoardObjectRepository boardObjectRepository;
    private final BoardEventRepository boardEventRepository;
    private final JdbcTemplate jdbcTemplate;
    private final RedisBoardBroadcaster broadcaster;

    public BoardObjectService(
        BoardRepository boardRepository,
        BoardObjectRepository boardObjectRepository,
        BoardEventRepository boardEventRepository,
        JdbcTemplate jdbcTemplate,
        RedisBoardBroadcaster broadcaster
    ) {
        this.boardRepository = boardRepository;
        this.boardObjectRepository = boardObjectRepository;
        this.boardEventRepository = boardEventRepository;
        this.jdbcTemplate = jdbcTemplate;
        this.broadcaster = broadcaster;
    }

    @Transactional(readOnly = true)
    public List<BoardObjectResponse> listObjects(UUID boardId, BoardPrincipal principal, Long sinceVersion) {
        requireBoardAccess(boardId, principal);
        List<BoardObjectEntity> entities = sinceVersion == null
            ? boardObjectRepository.findByBoardIdOrderByCreatedAtAsc(boardId)
            : boardObjectRepository.findByBoardIdAndVersionGreaterThanOrderByCreatedAtAsc(boardId, sinceVersion);
        return entities.stream()
            .map(BoardObjectResponse::fromEntity)
            .toList();
    }

    @Transactional(readOnly = true)
    public List<BoardObjectEntity> listRawObjects(UUID boardId, BoardPrincipal principal) {
        requireBoardAccess(boardId, principal);
        return boardObjectRepository.findByBoardIdOrderByCreatedAtAsc(boardId);
    }

    @Transactional
    public BoardObjectResponse createObject(UUID boardId, CreateObjectRequest request, BoardPrincipal principal) {
        requireEditAccess(boardId, principal);
        if (!boardRepository.existsById(boardId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Board not found");
        }
        BoardObjectEntity entity = createEntityInternal(boardId, request, null, principal.role().getValue(), Instant.now());
        BoardObjectResponse response = BoardObjectResponse.fromEntity(entity);
        runAfterCommit(() -> broadcaster.publishCreated(boardId, response));
        return response;
    }

    @Transactional
    public BoardObjectResponse patchObject(
        UUID boardId,
        UUID objectId,
        PatchObjectRequest request,
        BoardPrincipal principal
    ) {
        requireEditAccess(boardId, principal);
        BoardObjectEntity entity = patchEntityInternal(boardId, objectId, request, null, principal.role().getValue(), Instant.now());
        BoardObjectResponse response = BoardObjectResponse.fromEntity(entity);
        runAfterCommit(() -> broadcaster.publishUpdated(boardId, response));
        return response;
    }

    @Transactional
    public void deleteObject(UUID boardId, UUID objectId, BoardPrincipal principal) {
        requireEditAccess(boardId, principal);

        BoardObjectEntity entity = boardObjectRepository.findByIdAndBoardId(objectId, boardId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Object not found"));

        Map<String, Object> before = snapshot(entity);
        long version = entity.getVersion();
        boardObjectRepository.delete(entity);
        boardObjectRepository.flush();

        Instant now = Instant.now();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("id", objectId.toString());
        payload.put("deleted", true);
        payload.put("version", version);
        payload.put("before", before);

        boardEventRepository.save(new BoardEventEntity(
            boardId,
            objectId,
            "object.deleted",
            payload,
            principal.role().getValue(),
            now
        ));

        runAfterCommit(() -> broadcaster.publishDeleted(boardId, objectId));
    }

    /**
     * Inserts count objects in a single Postgres transaction, appends one summary event,
     * and emits one Redis/WS broadcast so clients delta-sync once.
     */
    @Transactional
    public SeedResult bulkSeed(UUID boardId, int count) {
        if (count < 1 || count > MAX_SEED_COUNT) {
            throw new IllegalArgumentException("count must be between 1 and " + MAX_SEED_COUNT);
        }
        if (!boardRepository.existsById(boardId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Board not found");
        }

        Instant now = Instant.now();
        Timestamp ts = Timestamp.from(now);
        int cols = Math.max(10, (int) Math.ceil(Math.sqrt(count)));
        String sql = "INSERT INTO board_objects (id, board_id, type, x, y, w, h, text, version, created_at, updated_at) "
            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)";

        int chunkSize = 500;
        for (int start = 0; start < count; start += chunkSize) {
            final int offset = start;
            final int size = Math.min(chunkSize, count - start);
            jdbcTemplate.batchUpdate(sql, new BatchPreparedStatementSetter() {
                @Override
                public void setValues(PreparedStatement ps, int i) throws SQLException {
                    int idx = offset + i;
                    int col = idx % cols;
                    int row = idx / cols;
                    ObjectType type = SEED_TYPES[idx % SEED_TYPES.length];
                    double w = type == ObjectType.FRAME ? 220 : type == ObjectType.CONNECTOR ? 140 : 160;
                    double h = type == ObjectType.FRAME ? 140 : type == ObjectType.CONNECTOR ? 30 : 100;
                    double x = col * 240.0;
                    double y = row * 170.0;
                    String text = type == ObjectType.CONNECTOR ? "" : (type.getValue() + " #" + (idx + 1));

                    ps.setObject(1, UUID.randomUUID());
                    ps.setObject(2, boardId);
                    ps.setString(3, type.getValue());
                    ps.setDouble(4, x);
                    ps.setDouble(5, y);
                    ps.setDouble(6, w);
                    ps.setDouble(7, h);
                    ps.setString(8, text);
                    ps.setTimestamp(9, ts);
                    ps.setTimestamp(10, ts);
                }

                @Override
                public int getBatchSize() {
                    return size;
                }
            });
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("count", count);
        payload.put("before", null);
        boardEventRepository.save(new BoardEventEntity(
            boardId,
            null,
            "objects.seeded",
            payload,
            "system",
            now
        ));

        runAfterCommit(() -> broadcaster.publishBatchSeeded(boardId, count));
        return new SeedResult(boardId, count);
    }

    /**
     * Applies a list of AI tool calls as one atomic batch tagged with ai_batch_id.
     * Every board_events row records the exact before-state (null for creates).
     * Emits ONE Redis/WS broadcast.
     */
    @Transactional
    public BatchApplyResult applyAiBatch(
        UUID boardId,
        List<AiToolCall> toolCalls,
        BoardPrincipal principal
    ) {
        requireEditAccess(boardId, principal);
        if (!boardRepository.existsById(boardId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Board not found");
        }
        if (toolCalls == null || toolCalls.isEmpty()) {
            throw new IllegalArgumentException("tool_calls must be a non-empty array");
        }

        UUID aiBatchId = UUID.randomUUID();
        Instant now = Instant.now();
        String actorRole = principal.role().getValue();
        Map<UUID, BoardObjectResponse> touched = new LinkedHashMap<>();
        List<String> summaries = new ArrayList<>();

        for (AiToolCall call : toolCalls) {
            if (call == null || call.name() == null) {
                continue;
            }
            Map<String, Object> args = call.args() == null ? Map.of() : call.args();
            switch (call.name()) {
                case "create_object" -> {
                    ObjectType type = ObjectType.fromValue(asString(args.get("type"), "sticky"));
                    CreateObjectRequest req = new CreateObjectRequest(
                        type,
                        asDouble(args.get("x")),
                        asDouble(args.get("y")),
                        asDouble(args.get("w")),
                        asDouble(args.get("h")),
                        asString(args.get("text"), "")
                    );
                    BoardObjectEntity created = createEntityInternal(boardId, req, aiBatchId, actorRole, now);
                    touched.put(created.getId(), BoardObjectResponse.fromEntity(created));
                    summaries.add("Created " + type.getValue());
                }
                case "move_object" -> {
                    UUID objId = parseUuid(args.get("object_id"), "object_id");
                    Double x = asDouble(args.get("x"));
                    Double y = asDouble(args.get("y"));
                    PatchObjectRequest req = new PatchObjectRequest(null, x, y, null, null, null);
                    BoardObjectEntity updated = patchEntityInternal(boardId, objId, req, aiBatchId, actorRole, now);
                    touched.put(updated.getId(), BoardObjectResponse.fromEntity(updated));
                    summaries.add("Moved " + objId);
                }
                case "update_text" -> {
                    UUID objId = parseUuid(args.get("object_id"), "object_id");
                    String text = asString(args.get("text"), "");
                    PatchObjectRequest req = new PatchObjectRequest(null, null, null, null, null, text);
                    BoardObjectEntity updated = patchEntityInternal(boardId, objId, req, aiBatchId, actorRole, now);
                    touched.put(updated.getId(), BoardObjectResponse.fromEntity(updated));
                    summaries.add("Updated text on " + objId);
                }
                case "cluster" -> {
                    List<UUID> ids = new ArrayList<>(new LinkedHashSet<>(parseUuidList(args.get("object_ids"))));
                    double originX = requireFiniteOrDefault("x", asDouble(args.get("x")), 100.0);
                    double originY = requireFiniteOrDefault("y", asDouble(args.get("y")), 100.0);
                    String label = asString(args.get("label"), "Cluster");
                    int cols = Math.max(1, (int) Math.ceil(Math.sqrt(Math.max(1, ids.size()))));
                    double cellW = 200.0;
                    double cellH = 150.0;

                    if (!ids.isEmpty()) {
                        double frameW = cols * cellW + 40.0;
                        double frameH = ((ids.size() + cols - 1) / cols) * cellH + 40.0;
                        BoardObjectEntity frame = createEntityInternal(
                            boardId,
                            new CreateObjectRequest(ObjectType.FRAME, originX - 20.0, originY - 20.0, frameW, frameH, label),
                            aiBatchId,
                            actorRole,
                            now
                        );
                        touched.put(frame.getId(), BoardObjectResponse.fromEntity(frame));
                    }

                    for (int i = 0; i < ids.size(); i++) {
                        UUID id = ids.get(i);
                        double tx = originX + (i % cols) * cellW;
                        double ty = originY + (i / cols) * cellH;
                        BoardObjectEntity updated = patchEntityInternal(
                            boardId,
                            id,
                            new PatchObjectRequest(null, tx, ty, null, null, null),
                            aiBatchId,
                            actorRole,
                            now
                        );
                        touched.put(updated.getId(), BoardObjectResponse.fromEntity(updated));
                    }
                    summaries.add("Clustered " + ids.size() + " object(s) into '" + label + "'");
                }
                case "summarize" -> {
                    String summaryText = asString(args.get("text"), "Board summary");
                    double sx = asDouble(args.get("x")) != null ? asDouble(args.get("x")) : 80.0;
                    double sy = asDouble(args.get("y")) != null ? asDouble(args.get("y")) : 80.0;
                    BoardObjectEntity note = createEntityInternal(
                        boardId,
                        new CreateObjectRequest(ObjectType.STICKY, sx, sy, 280.0, 180.0, summaryText),
                        aiBatchId,
                        actorRole,
                        now
                    );
                    touched.put(note.getId(), BoardObjectResponse.fromEntity(note));
                    summaries.add("Added summary sticky");
                }
                default -> throw new IllegalArgumentException("Unsupported AI tool call: " + call.name());
            }
        }

        List<BoardObjectResponse> affected = List.copyOf(touched.values());
        if (!affected.isEmpty()) {
            runAfterCommit(() -> broadcaster.publishBatchApplied(boardId, aiBatchId, affected));
        }
        return new BatchApplyResult(aiBatchId, affected, summaries);
    }

    /**
     * Inverts every board_events row for ai_batch_id in a single transaction and emits ONE broadcast.
     * Objects created by the batch are deleted; objects updated by the batch are restored to before-state.
     */
    @Transactional
    public BatchUndoResult undoAiBatch(UUID boardId, UUID aiBatchId, BoardPrincipal principal) {
        requireEditAccess(boardId, principal);
        if (aiBatchId == null) {
            throw new IllegalArgumentException("ai_batch_id is required");
        }

        List<BoardEventEntity> events = boardEventRepository.findByBoardIdAndAiBatchIdDesc(boardId, aiBatchId.toString());
        if (events.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No events found for ai_batch_id: " + aiBatchId);
        }

        Instant now = Instant.now();
        String actorRole = principal.role().getValue();
        Map<UUID, BoardObjectResponse> restored = new LinkedHashMap<>();
        Set<UUID> deletedIds = new LinkedHashSet<>();
        int revertedCount = 0;

        for (BoardEventEntity event : events) {
            UUID objId = event.getObjectId();
            if (objId == null) {
                continue;
            }
            Map<String, Object> payload = event.getPayload() == null ? Map.of() : event.getPayload();
            String eventType = event.getEventType();

            if ("object.created".equals(eventType)) {
                BoardObjectEntity entity = boardObjectRepository.findByIdAndBoardId(objId, boardId).orElse(null);
                if (entity != null) {
                    Map<String, Object> beforeUndo = snapshot(entity);
                    long version = entity.getVersion();
                    boardObjectRepository.delete(entity);
                    boardObjectRepository.flush();

                    Map<String, Object> undoPayload = new LinkedHashMap<>();
                    undoPayload.put("id", objId.toString());
                    undoPayload.put("deleted", true);
                    undoPayload.put("version", version);
                    undoPayload.put("before", beforeUndo);
                    undoPayload.put("undo_of_batch_id", aiBatchId.toString());
                    boardEventRepository.save(new BoardEventEntity(boardId, objId, "object.deleted", undoPayload, actorRole, now));

                    restored.remove(objId);
                    deletedIds.add(objId);
                    revertedCount++;
                }
            } else if ("object.updated".equals(eventType)) {
                Map<String, Object> before = asMap(payload.get("before"));
                if (before == null) {
                    continue;
                }
                BoardObjectEntity entity = boardObjectRepository.findByIdAndBoardId(objId, boardId).orElse(null);
                if (entity != null) {
                    Map<String, Object> currentBeforeUndo = snapshot(entity);
                    entity.setType(ObjectType.fromValue(asString(before.get("type"), entity.getType().getValue())));
                    entity.setX(asDoubleOr(before.get("x"), entity.getX()));
                    entity.setY(asDoubleOr(before.get("y"), entity.getY()));
                    entity.setW(asDoubleOr(before.get("w"), entity.getW()));
                    entity.setH(asDoubleOr(before.get("h"), entity.getH()));
                    entity.setText(asString(before.get("text"), entity.getText()));
                    entity.setAiBatchId(null);
                    entity.setVersion(entity.getVersion() + 1L);
                    entity.setUpdatedAt(now);
                    entity = boardObjectRepository.saveAndFlush(entity);

                    Map<String, Object> undoPayload = new LinkedHashMap<>();
                    undoPayload.put("id", objId.toString());
                    undoPayload.put("type", entity.getType().getValue());
                    undoPayload.put("x", entity.getX());
                    undoPayload.put("y", entity.getY());
                    undoPayload.put("w", entity.getW());
                    undoPayload.put("h", entity.getH());
                    undoPayload.put("text", entity.getText());
                    undoPayload.put("version", entity.getVersion());
                    undoPayload.put("before", currentBeforeUndo);
                    undoPayload.put("undo_of_batch_id", aiBatchId.toString());
                    boardEventRepository.save(new BoardEventEntity(boardId, objId, "object.updated", undoPayload, actorRole, now));

                    deletedIds.remove(objId);
                    restored.put(objId, BoardObjectResponse.fromEntity(entity));
                    revertedCount++;
                }
            } else if ("object.deleted".equals(eventType)) {
                Map<String, Object> before = asMap(payload.get("before"));
                if (before != null && boardObjectRepository.findByIdAndBoardId(objId, boardId).isEmpty()) {
                    BoardObjectEntity entity = new BoardObjectEntity(
                        objId,
                        boardId,
                        ObjectType.fromValue(asString(before.get("type"), "sticky")),
                        asDoubleOr(before.get("x"), 0.0),
                        asDoubleOr(before.get("y"), 0.0),
                        asDoubleOr(before.get("w"), 120.0),
                        asDoubleOr(before.get("h"), 80.0),
                        asString(before.get("text"), ""),
                        asLongOr(before.get("version"), 1L) + 1L,
                        now,
                        now
                    );
                    entity = boardObjectRepository.saveAndFlush(entity);

                    Map<String, Object> undoPayload = snapshot(entity);
                    undoPayload.put("id", objId.toString());
                    undoPayload.put("before", null);
                    undoPayload.put("undo_of_batch_id", aiBatchId.toString());
                    boardEventRepository.save(new BoardEventEntity(boardId, objId, "object.created", undoPayload, actorRole, now));

                    deletedIds.remove(objId);
                    restored.put(objId, BoardObjectResponse.fromEntity(entity));
                    revertedCount++;
                }
            }
        }

        List<BoardObjectResponse> restoredList = List.copyOf(restored.values());
        List<UUID> deletedList = List.copyOf(deletedIds);
        runAfterCommit(() -> broadcaster.publishBatchReverted(boardId, aiBatchId, restoredList, deletedList));
        return new BatchUndoResult(aiBatchId, revertedCount, restoredList, deletedList);
    }

    private BoardObjectEntity createEntityInternal(
        UUID boardId,
        CreateObjectRequest request,
        UUID aiBatchId,
        String actorRole,
        Instant now
    ) {
        if (request == null || request.type() == null) {
            throw new IllegalArgumentException("type is required");
        }

        double x = requireFiniteOrDefault("x", request.x(), DEFAULT_X);
        double y = requireFiniteOrDefault("y", request.y(), DEFAULT_Y);
        double w = requireFiniteOrDefault("w", request.w(), DEFAULT_W);
        double h = requireFiniteOrDefault("h", request.h(), DEFAULT_H);
        String text = request.text() == null ? DEFAULT_TEXT : request.text();

        UUID objectId = UUID.randomUUID();
        BoardObjectEntity entity = new BoardObjectEntity(
            objectId,
            boardId,
            request.type(),
            x,
            y,
            w,
            h,
            text,
            1L,
            now,
            now
        );
        entity.setAiBatchId(aiBatchId);
        entity = boardObjectRepository.saveAndFlush(entity);

        Map<String, Object> payload = snapshot(entity);
        payload.put("id", entity.getId().toString());
        payload.put("before", null);
        if (aiBatchId != null) {
            payload.put("ai_batch_id", aiBatchId.toString());
        }

        boardEventRepository.save(new BoardEventEntity(
            boardId,
            entity.getId(),
            "object.created",
            payload,
            actorRole,
            now
        ));

        return entity;
    }

    private BoardObjectEntity patchEntityInternal(
        UUID boardId,
        UUID objectId,
        PatchObjectRequest request,
        UUID aiBatchId,
        String actorRole,
        Instant now
    ) {
        if (request == null) {
            throw new IllegalArgumentException("Request body is required");
        }

        BoardObjectEntity entity = boardObjectRepository.findByIdAndBoardId(objectId, boardId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Object not found: " + objectId));

        Map<String, Object> before = snapshot(entity);
        Map<String, Object> changes = new LinkedHashMap<>();
        if (request.type() != null) {
            entity.setType(request.type());
            changes.put("type", request.type().getValue());
        }
        if (request.x() != null) {
            double x = requireFinite("x", request.x());
            entity.setX(x);
            changes.put("x", x);
        }
        if (request.y() != null) {
            double y = requireFinite("y", request.y());
            entity.setY(y);
            changes.put("y", y);
        }
        if (request.w() != null) {
            double w = requireFinite("w", request.w());
            entity.setW(w);
            changes.put("w", w);
        }
        if (request.h() != null) {
            double h = requireFinite("h", request.h());
            entity.setH(h);
            changes.put("h", h);
        }
        if (request.text() != null) {
            entity.setText(request.text());
            changes.put("text", request.text());
        }
        if (aiBatchId != null) {
            entity.setAiBatchId(aiBatchId);
        }

        entity.setVersion(entity.getVersion() + 1L);
        entity.setUpdatedAt(now);
        entity = boardObjectRepository.saveAndFlush(entity);

        changes.put("version", entity.getVersion());
        changes.put("before", before);
        if (aiBatchId != null) {
            changes.put("ai_batch_id", aiBatchId.toString());
        }
        boardEventRepository.save(new BoardEventEntity(
            boardId,
            entity.getId(),
            "object.updated",
            changes,
            actorRole,
            now
        ));

        return entity;
    }

    private static Map<String, Object> snapshot(BoardObjectEntity entity) {
        Map<String, Object> snap = new LinkedHashMap<>();
        snap.put("type", entity.getType().getValue());
        snap.put("x", entity.getX());
        snap.put("y", entity.getY());
        snap.put("w", entity.getW());
        snap.put("h", entity.getH());
        snap.put("text", entity.getText());
        snap.put("version", entity.getVersion());
        return snap;
    }

    private static void runAfterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    public void requireBoardAccess(UUID boardId, BoardPrincipal principal) {
        if (principal == null || !principal.boardId().equals(boardId)) {
            throw new AccessDeniedException("Token is not valid for this board");
        }
    }

    public void requireEditAccess(UUID boardId, BoardPrincipal principal) {
        requireBoardAccess(boardId, principal);
        if (!principal.role().canEdit()) {
            throw new AccessDeniedException("Role " + principal.role().getValue() + " cannot modify board objects");
        }
    }

    private static double requireFiniteOrDefault(String field, Double value, double defaultValue) {
        return value == null ? defaultValue : requireFinite(field, value);
    }

    private static double requireFinite(String field, double value) {
        if (!Double.isFinite(value)) {
            throw new IllegalArgumentException(field + " must be a finite number");
        }
        return value;
    }

    private static String asString(Object value, String fallback) {
        return value == null ? fallback : String.valueOf(value);
    }

    private static Double asDouble(Object value) {
        if (value == null) return null;
        if (value instanceof Number n) return n.doubleValue();
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Expected number, got: " + value);
        }
    }

    private static double asDoubleOr(Object value, double fallback) {
        Double parsed = asDouble(value);
        return parsed == null ? fallback : parsed;
    }

    private static long asLongOr(Object value, long fallback) {
        if (value == null) return fallback;
        if (value instanceof Number n) return n.longValue();
        try {
            return Long.parseLong(String.valueOf(value));
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }

    private static UUID parseUuid(Object value, String field) {
        if (value == null) {
            throw new IllegalArgumentException(field + " is required");
        }
        try {
            return UUID.fromString(String.valueOf(value));
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("Invalid UUID for " + field + ": " + value);
        }
    }

    private static List<UUID> parseUuidList(Object value) {
        if (!(value instanceof List<?> rawList)) {
            return List.of();
        }
        List<UUID> ids = new ArrayList<>();
        for (Object item : rawList) {
            if (item != null) {
                ids.add(parseUuid(item, "object_ids[]"));
            }
        }
        return ids;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        if (value instanceof Map<?, ?> map) {
            return (Map<String, Object>) map;
        }
        return null;
    }

    public record CreateObjectRequest(
        ObjectType type,
        Double x,
        Double y,
        Double w,
        Double h,
        String text
    ) {
    }

    public record PatchObjectRequest(
        ObjectType type,
        Double x,
        Double y,
        Double w,
        Double h,
        String text
    ) {
    }

    public record BoardObjectResponse(
        UUID id,
        ObjectType type,
        double x,
        double y,
        double w,
        double h,
        String text,
        long version,
        UUID aiBatchId
    ) {
        public static BoardObjectResponse fromEntity(BoardObjectEntity entity) {
            return new BoardObjectResponse(
                entity.getId(),
                entity.getType(),
                entity.getX(),
                entity.getY(),
                entity.getW(),
                entity.getH(),
                entity.getText(),
                entity.getVersion(),
                entity.getAiBatchId()
            );
        }
    }

    public record SeedResult(UUID boardId, int count) {
    }

    public record AiToolCall(String name, Map<String, Object> args, String description) {
    }

    public record BatchApplyResult(
        UUID aiBatchId,
        List<BoardObjectResponse> objects,
        List<String> summaries
    ) {
    }

    public record BatchUndoResult(
        UUID aiBatchId,
        int revertedCount,
        List<BoardObjectResponse> restored,
        List<UUID> deletedIds
    ) {
    }
}
