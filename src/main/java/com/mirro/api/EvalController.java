package com.mirro.api;

import com.mirro.config.EvalProperties;
import com.mirro.service.BoardObjectService;
import com.mirro.service.BoardObjectService.SeedResult;
import com.mirro.service.EvalSessionService;
import com.mirro.service.EvalSessionService.EvalSessionResponse;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/eval")
public class EvalController {

    private final EvalProperties evalProperties;
    private final EvalSessionService evalSessionService;
    private final BoardObjectService boardObjectService;

    public EvalController(
        EvalProperties evalProperties,
        EvalSessionService evalSessionService,
        BoardObjectService boardObjectService
    ) {
        this.evalProperties = evalProperties;
        this.evalSessionService = evalSessionService;
        this.boardObjectService = boardObjectService;
    }

    @PostMapping("/session")
    public ResponseEntity<EvalSessionResponse> createSession() {
        if (!evalProperties.hooksEnabled()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(evalSessionService.createSession());
    }

    @PostMapping("/seed")
    public ResponseEntity<SeedResult> seedBoard(@RequestBody SeedRequest request) {
        if (!evalProperties.hooksEnabled()) {
            return ResponseEntity.notFound().build();
        }
        if (request == null || request.boardId() == null) {
            throw new IllegalArgumentException("board_id is required");
        }
        int count = request.count() == null ? 2000 : request.count();
        return ResponseEntity.ok(boardObjectService.bulkSeed(request.boardId(), count));
    }

    public record SeedRequest(UUID boardId, Integer count) {
    }
}
