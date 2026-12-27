package com.mirro.service;

import com.mirro.domain.BoardEventEntity;
import com.mirro.domain.CommentEntity;
import com.mirro.repo.BoardEventRepository;
import com.mirro.repo.BoardObjectRepository;
import com.mirro.repo.BoardRepository;
import com.mirro.repo.CommentRepository;
import com.mirro.security.BoardPrincipal;
import com.mirro.ws.RedisBoardBroadcaster;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

@Service
public class CommentService {

    private final BoardRepository boardRepository;
    private final BoardObjectRepository boardObjectRepository;
    private final CommentRepository commentRepository;
    private final BoardEventRepository boardEventRepository;
    private final RedisBoardBroadcaster broadcaster;

    public CommentService(
        BoardRepository boardRepository,
        BoardObjectRepository boardObjectRepository,
        CommentRepository commentRepository,
        BoardEventRepository boardEventRepository,
        RedisBoardBroadcaster broadcaster
    ) {
        this.boardRepository = boardRepository;
        this.boardObjectRepository = boardObjectRepository;
        this.commentRepository = commentRepository;
        this.boardEventRepository = boardEventRepository;
        this.broadcaster = broadcaster;
    }

    @Transactional(readOnly = true)
    public List<CommentResponse> listComments(UUID boardId, BoardPrincipal principal) {
        requireBoardAccess(boardId, principal);
        return commentRepository.findByBoardIdOrderByCreatedAtDesc(boardId).stream()
            .map(CommentResponse::fromEntity)
            .toList();
    }

    @Transactional
    public CommentResponse createComment(UUID boardId, CreateCommentRequest request, BoardPrincipal principal) {
        requireBoardAccess(boardId, principal);
        if (!principal.role().canComment()) {
            throw new AccessDeniedException("Role " + principal.role().getValue() + " cannot comment");
        }
        if (request == null || request.body() == null || request.body().isBlank()) {
            throw new IllegalArgumentException("body is required");
        }
        if (!boardRepository.existsById(boardId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Board not found");
        }
        UUID objectId = request.objectId();
        if (objectId != null && boardObjectRepository.findByIdAndBoardId(objectId, boardId).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Object not found on this board");
        }

        Instant now = Instant.now();
        UUID commentId = UUID.randomUUID();
        String authorRole = principal.role().getValue();
        String trimmedBody = request.body().trim();

        CommentEntity entity = commentRepository.saveAndFlush(new CommentEntity(
            commentId,
            boardId,
            objectId,
            authorRole,
            trimmedBody,
            now
        ));

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("id", entity.getId().toString());
        payload.put("object_id", objectId == null ? null : objectId.toString());
        payload.put("author_role", authorRole);
        payload.put("body", trimmedBody);
        payload.put("created_at", now.toString());
        payload.put("before", null);

        boardEventRepository.save(new BoardEventEntity(
            boardId,
            objectId,
            "comment.created",
            payload,
            authorRole,
            now
        ));

        CommentResponse response = CommentResponse.fromEntity(entity);
        runAfterCommit(() -> broadcaster.publishCommentCreated(boardId, response));
        return response;
    }

    private static void requireBoardAccess(UUID boardId, BoardPrincipal principal) {
        if (principal == null || !principal.boardId().equals(boardId)) {
            throw new AccessDeniedException("Token is not valid for this board");
        }
    }

    private static void runAfterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    public record CreateCommentRequest(UUID objectId, String body) {
    }

    public record CommentResponse(
        UUID id,
        UUID boardId,
        UUID objectId,
        String authorRole,
        String body,
        Instant createdAt
    ) {
        public static CommentResponse fromEntity(CommentEntity entity) {
            return new CommentResponse(
                entity.getId(),
                entity.getBoardId(),
                entity.getObjectId(),
                entity.getAuthorRole(),
                entity.getBody(),
                entity.getCreatedAt()
            );
        }
    }
}
