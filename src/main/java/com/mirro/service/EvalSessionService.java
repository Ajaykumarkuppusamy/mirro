package com.mirro.service;

import com.mirro.domain.BoardEntity;
import com.mirro.domain.BoardRole;
import com.mirro.repo.BoardRepository;
import com.mirro.security.JwtService;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class EvalSessionService {

    private final BoardRepository boardRepository;
    private final JwtService jwtService;

    public EvalSessionService(BoardRepository boardRepository, JwtService jwtService) {
        this.boardRepository = boardRepository;
        this.jwtService = jwtService;
    }

    @Transactional
    public EvalSessionResponse createSession() {
        UUID boardId = UUID.randomUUID();
        Instant now = Instant.now();
        boardRepository.save(new BoardEntity(boardId, "Eval Board " + boardId, now, now));

        return new EvalSessionResponse(
            boardId,
            jwtService.issueToken(boardId, BoardRole.OWNER),
            jwtService.issueToken(boardId, BoardRole.EDITOR),
            jwtService.issueToken(boardId, BoardRole.COMMENTER),
            jwtService.issueToken(boardId, BoardRole.VIEWER)
        );
    }

    public record EvalSessionResponse(
        UUID boardId,
        String ownerToken,
        String editorToken,
        String commenterToken,
        String viewerToken
    ) {
    }
}
