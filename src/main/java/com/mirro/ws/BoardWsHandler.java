package com.mirro.ws;

import com.mirro.security.BoardPrincipal;
import com.mirro.ws.PresenceRegistry.PresenceEntry;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
public class BoardWsHandler extends TextWebSocketHandler {

    private static final Logger log = LoggerFactory.getLogger(BoardWsHandler.class);

    private static final long REJECT_CLOSE_DELAY_MS = 100L;

    private final PresenceRegistry presenceRegistry;
    private final JsonMapper jsonMapper;
    private final ConcurrentHashMap<UUID, Set<WebSocketSession>> rooms = new ConcurrentHashMap<>();
    private final ScheduledExecutorService closeScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "ws-policy-close");
        t.setDaemon(true);
        return t;
    });

    public BoardWsHandler(PresenceRegistry presenceRegistry, JsonMapper jsonMapper) {
        this.presenceRegistry = presenceRegistry;
        this.jsonMapper = jsonMapper;
    }

    @PreDestroy
    public void shutdown() {
        closeScheduler.shutdownNow();
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws Exception {
        String authError = (String) session.getAttributes().get(BoardWsHandshakeInterceptor.ATTR_AUTH_ERROR);
        BoardPrincipal principal = (BoardPrincipal) session.getAttributes().get(BoardWsHandshakeInterceptor.ATTR_PRINCIPAL);
        UUID boardId = (UUID) session.getAttributes().get(BoardWsHandshakeInterceptor.ATTR_BOARD_ID);

        if (authError != null || principal == null || boardId == null) {
            String reason = authError != null ? authError : "Unauthorized";
            log.warn("Rejecting WebSocket {} on board {} with 1008: {}", session.getId(), boardId, reason);
            schedulePolicyViolationClose(session, reason);
            return;
        }

        rooms.computeIfAbsent(boardId, k -> ConcurrentHashMap.newKeySet()).add(session);
        PresenceEntry joined = presenceRegistry.join(boardId, session.getId(), principal.role());

        List<Map<String, Object>> snapshotUsers = presenceRegistry.list(boardId).stream()
            .map(BoardWsHandler::toPresenceMap)
            .toList();
        sendJson(session, Map.of(
            "type", "presence.snapshot",
            "self_session_id", session.getId(),
            "users", snapshotUsers
        ));

        broadcastJson(boardId, Map.of(
            "type", "presence.join",
            "user", toPresenceMap(joined)
        ), session.getId());
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) throws Exception {
        BoardPrincipal principal = (BoardPrincipal) session.getAttributes().get(BoardWsHandshakeInterceptor.ATTR_PRINCIPAL);
        UUID boardId = (UUID) session.getAttributes().get(BoardWsHandshakeInterceptor.ATTR_BOARD_ID);
        if (principal == null || boardId == null) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("Unauthorized"));
            return;
        }

        JsonNode node;
        try {
            node = jsonMapper.readTree(message.getPayload());
        } catch (Exception ex) {
            return;
        }
        String type = node.path("type").asString("");
        if ("ping".equals(type)) {
            sendJson(session, Map.of("type", "pong"));
            return;
        }
        if ("cursor".equals(type)) {
            JsonNode xNode = node.get("x");
            JsonNode yNode = node.get("y");
            if (xNode == null || yNode == null || !xNode.isNumber() || !yNode.isNumber()) {
                return;
            }
            double x = xNode.asDouble();
            double y = yNode.asDouble();
            if (!Double.isFinite(x) || !Double.isFinite(y)) {
                return;
            }
            PresenceEntry updated = presenceRegistry.updateCursor(boardId, session.getId(), x, y);
            if (updated != null) {
                broadcastJson(boardId, Map.of(
                    "type", "cursor",
                    "session_id", updated.sessionId(),
                    "role", updated.role(),
                    "color", updated.color(),
                    "x", updated.x(),
                    "y", updated.y()
                ), session.getId());
            }
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        removeSession(session);
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        removeSession(session);
    }

    public void broadcastMutationJson(UUID boardId, String payloadJson) {
        Set<WebSocketSession> sessions = rooms.get(boardId);
        if (sessions == null || sessions.isEmpty()) {
            return;
        }
        TextMessage textMessage = new TextMessage(payloadJson);
        for (WebSocketSession session : sessions) {
            sendRaw(session, textMessage);
        }
    }

    private void removeSession(WebSocketSession session) {
        UUID boardId = (UUID) session.getAttributes().get(BoardWsHandshakeInterceptor.ATTR_BOARD_ID);
        if (boardId == null) {
            return;
        }
        Set<WebSocketSession> sessions = rooms.get(boardId);
        if (sessions != null) {
            sessions.remove(session);
            if (sessions.isEmpty()) {
                rooms.remove(boardId, sessions);
            }
        }
        PresenceEntry removed = presenceRegistry.leave(boardId, session.getId());
        if (removed != null) {
            broadcastJson(boardId, Map.of(
                "type", "presence.leave",
                "session_id", removed.sessionId()
            ), session.getId());
        }
    }

    private void broadcastJson(UUID boardId, Object payload, String excludeSessionId) {
        Set<WebSocketSession> sessions = rooms.get(boardId);
        if (sessions == null || sessions.isEmpty()) {
            return;
        }
        String json;
        try {
            json = jsonMapper.writeValueAsString(payload);
        } catch (Exception ex) {
            log.warn("Failed to serialize WS message for board {}: {}", boardId, ex.getMessage());
            return;
        }
        TextMessage textMessage = new TextMessage(json);
        for (WebSocketSession session : sessions) {
            if (excludeSessionId != null && excludeSessionId.equals(session.getId())) {
                continue;
            }
            sendRaw(session, textMessage);
        }
    }

    private void sendJson(WebSocketSession session, Object payload) {
        try {
            String json = jsonMapper.writeValueAsString(payload);
            sendRaw(session, new TextMessage(json));
        } catch (Exception ex) {
            log.debug("Failed to send WS message to {}: {}", session.getId(), ex.getMessage());
        }
    }

    private void sendRaw(WebSocketSession session, TextMessage message) {
        if (!session.isOpen()) {
            return;
        }
        synchronized (session) {
            try {
                if (session.isOpen()) {
                    session.sendMessage(message);
                }
            } catch (IOException ex) {
                log.debug("Failed to write WS message to {}: {}", session.getId(), ex.getMessage());
            }
        }
    }

    private static Map<String, Object> toPresenceMap(PresenceEntry entry) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("session_id", entry.sessionId());
        map.put("role", entry.role());
        map.put("color", entry.color());
        map.put("x", entry.x());
        map.put("y", entry.y());
        map.put("has_cursor", entry.hasCursor());
        return map;
    }

    private void schedulePolicyViolationClose(WebSocketSession session, String reason) {
        CloseStatus status = CloseStatus.POLICY_VIOLATION.withReason(truncateReason(reason));
        closeScheduler.schedule(() -> {
            synchronized (session) {
                try {
                    if (session.isOpen()) {
                        session.close(status);
                    }
                } catch (IOException ex) {
                    log.debug("Failed to close rejected WS session {}: {}", session.getId(), ex.getMessage());
                }
            }
        }, REJECT_CLOSE_DELAY_MS, TimeUnit.MILLISECONDS);
    }

    private static String truncateReason(String reason) {
        return reason.length() > 100 ? reason.substring(0, 100) : reason;
    }
}
