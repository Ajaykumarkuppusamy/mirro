package com.mirro.security;

import com.mirro.domain.BoardRole;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.UUID;
import javax.crypto.SecretKey;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class JwtService {

    private static final String CLAIM_BOARD_ID = "board_id";
    private static final String CLAIM_ROLE = "role";

    private final SecretKey secretKey;
    private final long ttlSeconds;

    public JwtService(
        @Value("${mirro.jwt.secret:}") String secret,
        @Value("${mirro.jwt.ttl-seconds:86400}") long ttlSeconds
    ) {
        byte[] keyBytes = secret == null ? new byte[0] : secret.getBytes(StandardCharsets.UTF_8);
        if (keyBytes.length < 32) {
            throw new IllegalStateException("JWT_SECRET must be set and at least 32 characters (256 bits)");
        }
        this.secretKey = Keys.hmacShaKeyFor(keyBytes);
        this.ttlSeconds = ttlSeconds;
    }

    public String issueToken(UUID boardId, BoardRole role) {
        Instant now = Instant.now();
        Instant exp = now.plusSeconds(ttlSeconds);
        return Jwts.builder()
            .subject(boardId + ":" + role.getValue())
            .claim(CLAIM_BOARD_ID, boardId.toString())
            .claim(CLAIM_ROLE, role.getValue())
            .issuedAt(Date.from(now))
            .expiration(Date.from(exp))
            .signWith(secretKey)
            .compact();
    }

    public BoardPrincipal parseToken(String token) {
        Claims claims = Jwts.parser()
            .verifyWith(secretKey)
            .build()
            .parseSignedClaims(token)
            .getPayload();

        String boardIdRaw = claims.get(CLAIM_BOARD_ID, String.class);
        String roleRaw = claims.get(CLAIM_ROLE, String.class);
        if (boardIdRaw == null || roleRaw == null) {
            throw new JwtException("Missing required board_id or role claim");
        }
        try {
            return new BoardPrincipal(UUID.fromString(boardIdRaw), BoardRole.fromValue(roleRaw));
        } catch (IllegalArgumentException ex) {
            throw new JwtException("Invalid board_id or role claim", ex);
        }
    }
}
