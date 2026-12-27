package com.mirro.ws;

import com.mirro.domain.BoardRole;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/**
 * Strictly in-memory cursor and active-user presence registry.
 * Never writes presence traffic to Redis so Upstash free-tier quota is reserved for object mutations.
 */
@Component
public class PresenceRegistry {

    private static final String[] PALETTE = {
        "#2563eb", "#dc2626", "#16a34a", "#d97706",
        "#7c3aed", "#0891b2", "#db2777", "#4f46e5"
    };

    private final ConcurrentHashMap<UUID, ConcurrentHashMap<String, PresenceEntry>> boards = new ConcurrentHashMap<>();

    public PresenceEntry join(UUID boardId, String sessionId, BoardRole role) {
        int colorIdx = Math.floorMod(sessionId.hashCode(), PALETTE.length);
        PresenceEntry entry = new PresenceEntry(sessionId, role.getValue(), PALETTE[colorIdx], 0.0, 0.0, false, Instant.now());
        boards.computeIfAbsent(boardId, k -> new ConcurrentHashMap<>()).put(sessionId, entry);
        return entry;
    }

    public PresenceEntry updateCursor(UUID boardId, String sessionId, double x, double y) {
        ConcurrentHashMap<String, PresenceEntry> board = boards.get(boardId);
        if (board == null) {
            return null;
        }
        return board.computeIfPresent(sessionId, (k, existing) ->
            new PresenceEntry(existing.sessionId(), existing.role(), existing.color(), x, y, true, Instant.now())
        );
    }

    public PresenceEntry leave(UUID boardId, String sessionId) {
        ConcurrentHashMap<String, PresenceEntry> board = boards.get(boardId);
        if (board == null) {
            return null;
        }
        PresenceEntry removed = board.remove(sessionId);
        if (board.isEmpty()) {
            boards.remove(boardId, board);
        }
        return removed;
    }

    public List<PresenceEntry> list(UUID boardId) {
        ConcurrentHashMap<String, PresenceEntry> board = boards.get(boardId);
        if (board == null) {
            return List.of();
        }
        return List.copyOf(board.values());
    }

    public record PresenceEntry(
        String sessionId,
        String role,
        String color,
        double x,
        double y,
        boolean hasCursor,
        Instant updatedAt
    ) {
    }
}
