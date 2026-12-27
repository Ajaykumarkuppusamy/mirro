package com.mirro.api;

import com.mirro.security.BoardPrincipal;
import com.mirro.service.AiFacilitatorService;
import com.mirro.service.AiFacilitatorService.AiPlanResponse;
import com.mirro.service.BoardObjectService.AiToolCall;
import com.mirro.service.BoardObjectService.BatchApplyResult;
import com.mirro.service.BoardObjectService.BatchUndoResult;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/boards/{board_id}/ai")
public class AiFacilitatorController {

    private final AiFacilitatorService aiFacilitatorService;

    public AiFacilitatorController(AiFacilitatorService aiFacilitatorService) {
        this.aiFacilitatorService = aiFacilitatorService;
    }

    @PostMapping("/plan")
    public AiPlanResponse plan(
        @PathVariable("board_id") UUID boardId,
        @RequestBody PlanRequest request,
        @AuthenticationPrincipal BoardPrincipal principal
    ) {
        return aiFacilitatorService.plan(boardId, request == null ? null : request.prompt(), principal);
    }

    @PostMapping("/apply")
    public BatchApplyResult apply(
        @PathVariable("board_id") UUID boardId,
        @RequestBody ApplyRequest request,
        @AuthenticationPrincipal BoardPrincipal principal
    ) {
        return aiFacilitatorService.apply(boardId, request == null ? null : request.toolCalls(), principal);
    }

    @PostMapping("/undo")
    public BatchUndoResult undo(
        @PathVariable("board_id") UUID boardId,
        @RequestBody UndoRequest request,
        @AuthenticationPrincipal BoardPrincipal principal
    ) {
        return aiFacilitatorService.undo(boardId, request == null ? null : request.aiBatchId(), principal);
    }

    public record PlanRequest(String prompt) {
    }

    public record ApplyRequest(List<AiToolCall> toolCalls) {
    }

    public record UndoRequest(UUID aiBatchId) {
    }
}
