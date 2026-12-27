package com.mirro.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum ObjectType {
    STICKY("sticky"),
    RECT("rect"),
    ELLIPSE("ellipse"),
    TEXT("text"),
    CONNECTOR("connector"),
    FRAME("frame");

    private final String value;

    ObjectType(String value) {
        this.value = value;
    }

    @JsonValue
    public String getValue() {
        return value;
    }

    @JsonCreator
    public static ObjectType fromValue(String raw) {
        if (raw == null) {
            throw new IllegalArgumentException("type is required");
        }
        for (ObjectType type : values()) {
            if (type.value.equals(raw)) {
                return type;
            }
        }
        throw new IllegalArgumentException(
            "Invalid object type '" + raw + "'. Allowed: sticky, rect, ellipse, text, connector, frame"
        );
    }
}
