package com.mirro.ws;

import com.mirro.security.BoardPrincipal;
import com.mirro.security.JwtService;
import io.jsonwebtoken.JwtException;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

/**
 * Validates JWT query param (?token=...) against the requested /ws/boards/{board_id} path.
 * Auth failures are recorded in session attributes and immediately closed with WebSocket
 * policy-violation code 1008 in BoardWsHandler.afterConnectionEstablished.
 */
@Component
public class BoardWsHandshakeInterceptor implements HandshakeInterceptor {

    public static final String ATTR_BOARD_ID = "mirro.boardId";
    public static final String ATTR_PRINCIPAL = "mirro.principal";
    public static final String ATTR_AUTH_ERROR = "mirro.authError";

    private static final String PATH_PREFIX = "/ws/boards/";

    private final JwtService jwtService;

    public BoardWsHandshakeInterceptor(JwtService jwtService) {
        this.jwtService = jwtService;
    }

    @Override
    public boolean beforeHandshake(
        ServerHttpRequest request,
        ServerHttpResponse response,
        WebSocketHandler wsHandler,
        Map<String, Object> attributes
    ) {
        URI uri = request.getURI();
        UUID boardId = extractBoardId(uri.getPath());
        if (boardId == null) {
            attributes.put(ATTR_AUTH_ERROR, "Invalid board_id path");
            return true;
        }
        attributes.put(ATTR_BOARD_ID, boardId);

        String token = extractQueryParam(uri.getRawQuery(), "token");
        if (token == null || token.isBlank()) {
            attributes.put(ATTR_AUTH_ERROR, "Missing token query parameter");
            return true;
        }

        try {
            BoardPrincipal principal = jwtService.parseToken(token);
            if (!boardId.equals(principal.boardId())) {
                attributes.put(ATTR_AUTH_ERROR, "Token board_id does not match requested board");
                return true;
            }
            attributes.put(ATTR_PRINCIPAL, principal);
        } catch (JwtException | IllegalArgumentException ex) {
            attributes.put(ATTR_AUTH_ERROR, "Invalid or expired token");
        }

        return true;
    }

    @Override
    public void afterHandshake(
        ServerHttpRequest request,
        ServerHttpResponse response,
        WebSocketHandler wsHandler,
        Exception exception
    ) {
        // No-op
    }

    private static UUID extractBoardId(String path) {
        if (path == null || !path.startsWith(PATH_PREFIX)) {
            return null;
        }
        String rest = path.substring(PATH_PREFIX.length());
        int slash = rest.indexOf('/');
        String candidate = slash >= 0 ? rest.substring(0, slash) : rest;
        if (candidate.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(candidate);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private static String extractQueryParam(String rawQuery, String key) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return null;
        }
        String[] pairs = rawQuery.split("&");
        for (String pair : pairs) {
            int idx = pair.indexOf('=');
            String k = idx >= 0 ? pair.substring(0, idx) : pair;
            String decodedKey = URLDecoder.decode(k, StandardCharsets.UTF_8);
            if (key.equals(decodedKey)) {
                String v = idx >= 0 ? pair.substring(idx + 1) : "";
                return URLDecoder.decode(v, StandardCharsets.UTF_8);
            }
        }
        return null;
    }
}
