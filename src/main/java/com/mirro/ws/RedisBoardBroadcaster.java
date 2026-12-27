package com.mirro.ws;

import com.mirro.service.BoardObjectService.BoardObjectResponse;
import com.mirro.service.CommentService.CommentResponse;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Fans out object mutation events (created, updated, deleted) via Redis pub/sub
 * on channel board:{board_id}:mutations and local WebSocket broadcast.
 */
@Component
public class RedisBoardBroadcaster {

    private static final Logger log = LoggerFactory.getLogger(RedisBoardBroadcaster.class);
    public static final String CHANNEL_PATTERN = "board:*:mutations";

    private final StringRedisTemplate redisTemplate;
    private final BoardWsHandler wsHandler;
    private final JsonMapper jsonMapper;
    private final String nodeId = UUID.randomUUID().toString();

    public RedisBoardBroadcaster(
        StringRedisTemplate redisTemplate,
        BoardWsHandler wsHandler,
        JsonMapper jsonMapper
    ) {
        this.redisTemplate = redisTemplate;
        this.wsHandler = wsHandler;
        this.jsonMapper = jsonMapper;
    }

    public void publishCreated(UUID boardId, BoardObjectResponse object) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("type", "object.created");
        event.put("board_id", boardId.toString());
        event.put("object", object);
        publish(boardId, event);
    }

    public void publishUpdated(UUID boardId, BoardObjectResponse object) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("type", "object.updated");
        event.put("board_id", boardId.toString());
        event.put("object", object);
        publish(boardId, event);
    }

    public void publishDeleted(UUID boardId, UUID objectId) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("type", "object.deleted");
        event.put("board_id", boardId.toString());
        event.put("object_id", objectId.toString());
        publish(boardId, event);
    }

    public void publishBatchSeeded(UUID boardId, int count) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("type", "board.batch_updated");
        event.put("board_id", boardId.toString());
        event.put("reason", "objects.seeded");
        event.put("count", count);
        publish(boardId, event);
    }

    public void publishBatchApplied(
        UUID boardId,
        UUID aiBatchId,
        java.util.List<BoardObjectResponse> objects
    ) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("type", "board.batch_applied");
        event.put("board_id", boardId.toString());
        event.put("ai_batch_id", aiBatchId.toString());
        event.put("objects", objects);
        publish(boardId, event);
    }

    public void publishBatchReverted(
        UUID boardId,
        UUID aiBatchId,
        java.util.List<BoardObjectResponse> restored,
        java.util.List<UUID> deletedIds
    ) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("type", "board.batch_reverted");
        event.put("board_id", boardId.toString());
        event.put("ai_batch_id", aiBatchId.toString());
        event.put("restored", restored);
        event.put("deleted_ids", deletedIds.stream().map(UUID::toString).toList());
        publish(boardId, event);
    }

    public void publishCommentCreated(UUID boardId, CommentResponse comment) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("type", "comment.created");
        event.put("board_id", boardId.toString());
        event.put("comment", comment);
        publish(boardId, event);
    }

    public void onRedisMessage(String rawEnvelope) {
        try {
            JsonNode envelope = jsonMapper.readTree(rawEnvelope);
            String origin = envelope.path("node_id").asString("");
            if (nodeId.equals(origin)) {
                return;
            }
            String boardIdRaw = envelope.path("board_id").asString("");
            JsonNode eventNode = envelope.get("event");
            if (boardIdRaw.isBlank() || eventNode == null || eventNode.isNull()) {
                return;
            }
            UUID boardId = UUID.fromString(boardIdRaw);
            String eventJson = jsonMapper.writeValueAsString(eventNode);
            wsHandler.broadcastMutationJson(boardId, eventJson);
        } catch (Exception ex) {
            log.warn("Failed to process Redis mutation message: {}", ex.getMessage());
        }
    }

    private void publish(UUID boardId, Map<String, Object> event) {
        String eventJson;
        String envelopeJson;
        try {
            eventJson = jsonMapper.writeValueAsString(event);
            Map<String, Object> envelope = new LinkedHashMap<>();
            envelope.put("node_id", nodeId);
            envelope.put("board_id", boardId.toString());
            envelope.put("event", event);
            envelopeJson = jsonMapper.writeValueAsString(envelope);
        } catch (Exception ex) {
            log.warn("Failed to serialize mutation event for board {}: {}", boardId, ex.getMessage());
            return;
        }

        // Immediate local fanout
        wsHandler.broadcastMutationJson(boardId, eventJson);

        // Cross-instance fanout via Redis pub/sub (mutations only)
        String channel = channelFor(boardId);
        try {
            redisTemplate.convertAndSend(channel, envelopeJson);
        } catch (Exception ex) {
            log.warn("Failed to publish mutation to Redis channel {}: {}", channel, ex.getMessage());
        }
    }

    public static String channelFor(UUID boardId) {
        return "board:" + boardId + ":mutations";
    }
}
