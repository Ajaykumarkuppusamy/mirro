package com.mirro.service;

import com.mirro.domain.BoardEventEntity;
import com.mirro.domain.BoardObjectEntity;
import com.mirro.domain.ObjectType;
import com.mirro.repo.BoardEventRepository;
import com.mirro.repo.BoardObjectRepository;
import com.mirro.repo.BoardRepository;
import com.mirro.security.BoardPrincipal;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class BoardObjectService {

    private static final double DEFAULT_X = 0.0;
    private static final double DEFAULT_Y = 0.0;
    private static final double DEFAULT_W = 120.0;
    private static final double DEFAULT_H = 80.0;
    private static final String DEFAULT_TEXT = "";

    private final BoardRepository boardRepository;
    private final BoardObjectRepository boardObjectRepository;
    private final BoardEventRepository boardEventRepository;

    public BoardObjectService(
        BoardRepository boardRepository,
        BoardObjectRepository boardObjectRepository,
        BoardEventRepository boardEventRepository
    ) {
        this.boardRepository = boardRepository;
        this.boardObjectRepository = boardObjectRepository;
        this.boardEventRepository = boardEventRepository;
    }

    @Transactional(readOnly = true)
    public List<BoardObjectResponse> listObjects(UUID boardId, BoardPrincipal principal) {
        requireBoardAccess(boardId, principal);
        return boardObjectRepository.findByBoardIdOrderByCreatedAtAsc(boardId).stream()
            .map(BoardObjectResponse::fromEntity)
            .toList();
    }

    @Transactional
    public BoardObjectResponse createObject(UUID boardId, CreateObjectRequest request, BoardPrincipal principal) {
        requireEditAccess(boardId, principal);
        if (!boardRepository.existsById(boardId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Board not found");
        }
        if (request == null || request.type() == null) {
            throw new IllegalArgumentException("type is required");
        }

        double x = requireFiniteOrDefault("x", request.x(), DEFAULT_X);
        double y = requireFiniteOrDefault("y", request.y(), DEFAULT_Y);
        double w = requireFiniteOrDefault("w", request.w(), DEFAULT_W);
        double h = requireFiniteOrDefault("h", request.h(), DEFAULT_H);
        String text = request.text() == null ? DEFAULT_TEXT : request.text();

        Instant now = Instant.now();
        UUID objectId = UUID.randomUUID();
        BoardObjectEntity entity = new BoardObjectEntity(
            objectId,
            boardId,
            request.type(),
            x,
            y,
            w,
            h,
            text,
            1L,
            now,
            now
        );
        entity = boardObjectRepository.saveAndFlush(entity);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("id", entity.getId().toString());
        payload.put("type", entity.getType().getValue());
        payload.put("x", entity.getX());
        payload.put("y", entity.getY());
        payload.put("w", entity.getW());
        payload.put("h", entity.getH());
        payload.put("text", entity.getText());
        payload.put("version", entity.getVersion());

        boardEventRepository.save(new BoardEventEntity(
            boardId,
            entity.getId(),
            "object.created",
            payload,
            principal.role().getValue(),
            now
        ));

        return BoardObjectResponse.fromEntity(entity);
    }

    @Transactional
    public BoardObjectResponse patchObject(
        UUID boardId,
        UUID objectId,
        PatchObjectRequest request,
        BoardPrincipal principal
    ) {
        requireEditAccess(boardId, principal);
        if (request == null) {
            throw new IllegalArgumentException("Request body is required");
        }

        BoardObjectEntity entity = boardObjectRepository.findByIdAndBoardId(objectId, boardId)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Object not found"));

        Map<String, Object> changes = new LinkedHashMap<>();
        if (request.type() != null) {
            entity.setType(request.type());
            changes.put("type", request.type().getValue());
        }
        if (request.x() != null) {
            double x = requireFinite("x", request.x());
            entity.setX(x);
            changes.put("x", x);
        }
        if (request.y() != null) {
            double y = requireFinite("y", request.y());
            entity.setY(y);
            changes.put("y", y);
        }
        if (request.w() != null) {
            double w = requireFinite("w", request.w());
            entity.setW(w);
            changes.put("w", w);
        }
        if (request.h() != null) {
            double h = requireFinite("h", request.h());
            entity.setH(h);
            changes.put("h", h);
        }
        if (request.text() != null) {
            entity.setText(request.text());
            changes.put("text", request.text());
        }

        Instant now = Instant.now();
        entity.setVersion(entity.getVersion() + 1L);
        entity.setUpdatedAt(now);
        entity = boardObjectRepository.saveAndFlush(entity);

        changes.put("version", entity.getVersion());
        boardEventRepository.save(new BoardEventEntity(
            boardId,
            entity.getId(),
            "object.updated",
            changes,
            principal.role().getValue(),
            now
        ));

        return BoardObjectResponse.fromEntity(entity);
    }

    private void requireBoardAccess(UUID boardId, BoardPrincipal principal) {
        if (principal == null || !principal.boardId().equals(boardId)) {
            throw new AccessDeniedException("Token is not valid for this board");
        }
    }

    private void requireEditAccess(UUID boardId, BoardPrincipal principal) {
        requireBoardAccess(boardId, principal);
        if (!principal.role().canEdit()) {
            throw new AccessDeniedException("Role " + principal.role().getValue() + " cannot modify board objects");
        }
    }

    private static double requireFiniteOrDefault(String field, Double value, double defaultValue) {
        return value == null ? defaultValue : requireFinite(field, value);
    }

    private static double requireFinite(String field, double value) {
        if (!Double.isFinite(value)) {
            throw new IllegalArgumentException(field + " must be a finite number");
        }
        return value;
    }

    public record CreateObjectRequest(
        ObjectType type,
        Double x,
        Double y,
        Double w,
        Double h,
        String text
    ) {
    }

    public record PatchObjectRequest(
        ObjectType type,
        Double x,
        Double y,
        Double w,
        Double h,
        String text
    ) {
    }

    public record BoardObjectResponse(
        UUID id,
        ObjectType type,
        double x,
        double y,
        double w,
        double h,
        String text,
        long version
    ) {
        public static BoardObjectResponse fromEntity(BoardObjectEntity entity) {
            return new BoardObjectResponse(
                entity.getId(),
                entity.getType(),
                entity.getX(),
                entity.getY(),
                entity.getW(),
                entity.getH(),
                entity.getText(),
                entity.getVersion()
            );
        }
    }
}
