package com.mirro.domain;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Converter;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "board_objects")
public class BoardObjectEntity {

    @Id
    @Column(name = "id", nullable = false)
    private UUID id;

    @Column(name = "board_id", nullable = false)
    private UUID boardId;

    @Convert(converter = ObjectTypeConverter.class)
    @Column(name = "type", nullable = false, length = 32)
    private ObjectType type;

    @Column(name = "x", nullable = false)
    private double x;

    @Column(name = "y", nullable = false)
    private double y;

    @Column(name = "w", nullable = false)
    private double w;

    @Column(name = "h", nullable = false)
    private double h;

    @Column(name = "text", nullable = false, columnDefinition = "text")
    private String text;

    @Column(name = "version", nullable = false)
    private long version;

    @Column(name = "ai_batch_id")
    private UUID aiBatchId;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected BoardObjectEntity() {
    }

    public BoardObjectEntity(
        UUID id,
        UUID boardId,
        ObjectType type,
        double x,
        double y,
        double w,
        double h,
        String text,
        long version,
        Instant createdAt,
        Instant updatedAt
    ) {
        this.id = id;
        this.boardId = boardId;
        this.type = type;
        this.x = x;
        this.y = y;
        this.w = w;
        this.h = h;
        this.text = text;
        this.version = version;
        this.createdAt = createdAt;
        this.updatedAt = updatedAt;
    }

    public UUID getId() {
        return id;
    }

    public UUID getBoardId() {
        return boardId;
    }

    public ObjectType getType() {
        return type;
    }

    public void setType(ObjectType type) {
        this.type = type;
    }

    public double getX() {
        return x;
    }

    public void setX(double x) {
        this.x = x;
    }

    public double getY() {
        return y;
    }

    public void setY(double y) {
        this.y = y;
    }

    public double getW() {
        return w;
    }

    public void setW(double w) {
        this.w = w;
    }

    public double getH() {
        return h;
    }

    public void setH(double h) {
        this.h = h;
    }

    public String getText() {
        return text;
    }

    public void setText(String text) {
        this.text = text;
    }

    public long getVersion() {
        return version;
    }

    public void setVersion(long version) {
        this.version = version;
    }

    public UUID getAiBatchId() {
        return aiBatchId;
    }

    public void setAiBatchId(UUID aiBatchId) {
        this.aiBatchId = aiBatchId;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }

    @Converter
    public static class ObjectTypeConverter implements AttributeConverter<ObjectType, String> {
        @Override
        public String convertToDatabaseColumn(ObjectType attribute) {
            return attribute == null ? null : attribute.getValue();
        }

        @Override
        public ObjectType convertToEntityAttribute(String dbData) {
            return dbData == null ? null : ObjectType.fromValue(dbData);
        }
    }
}
