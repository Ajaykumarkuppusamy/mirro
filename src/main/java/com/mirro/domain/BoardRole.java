package com.mirro.domain;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

public enum BoardRole {
    OWNER("owner"),
    EDITOR("editor"),
    COMMENTER("commenter"),
    VIEWER("viewer");

    private final String value;

    BoardRole(String value) {
        this.value = value;
    }

    @JsonValue
    public String getValue() {
        return value;
    }

    public boolean canEdit() {
        return this == OWNER || this == EDITOR;
    }

    public boolean canComment() {
        return this == OWNER || this == EDITOR || this == COMMENTER;
    }

    @JsonCreator
    public static BoardRole fromValue(String raw) {
        if (raw == null) {
            throw new IllegalArgumentException("role is required");
        }
        for (BoardRole role : values()) {
            if (role.value.equals(raw)) {
                return role;
            }
        }
        throw new IllegalArgumentException("Unsupported board role: " + raw);
    }
}
