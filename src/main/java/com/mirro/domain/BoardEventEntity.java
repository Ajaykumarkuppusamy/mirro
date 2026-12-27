package com.mirro.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "board_events")
public class BoardEventEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "seq")
    private Long seq;

    @Column(name = "board_id", nullable = false)
    private UUID boardId;

    @Column(name = "object_id")
    private UUID objectId;

    @Column(name = "event_type", nullable = false, length = 64)
    private String eventType;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "payload", nullable = false, columnDefinition = "jsonb")
    private Map<String, Object> payload;

    @Column(name = "actor_role", length = 32)
    private String actorRole;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected BoardEventEntity() {
    }

    public BoardEventEntity(
        UUID boardId,
        UUID objectId,
        String eventType,
        Map<String, Object> payload,
        String actorRole,
        Instant createdAt
    ) {
        this.boardId = boardId;
        this.objectId = objectId;
        this.eventType = eventType;
        this.payload = payload;
        this.actorRole = actorRole;
        this.createdAt = createdAt;
    }

    public Long getSeq() {
        return seq;
    }

    public UUID getBoardId() {
        return boardId;
    }

    public UUID getObjectId() {
        return objectId;
    }

    public String getEventType() {
        return eventType;
    }

    public Map<String, Object> getPayload() {
        return payload;
    }

    public String getActorRole() {
        return actorRole;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
