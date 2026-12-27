package com.mirro.security;

import com.mirro.domain.BoardRole;
import java.util.UUID;

public record BoardPrincipal(UUID boardId, BoardRole role) {
}
