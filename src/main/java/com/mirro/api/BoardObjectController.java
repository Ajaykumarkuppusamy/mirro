package com.mirro.api;

import com.mirro.security.BoardPrincipal;
import com.mirro.service.BoardObjectService;
import com.mirro.service.BoardObjectService.BoardObjectResponse;
import com.mirro.service.BoardObjectService.CreateObjectRequest;
import com.mirro.service.BoardObjectService.PatchObjectRequest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/boards/{board_id}/objects")
public class BoardObjectController {

    private final BoardObjectService boardObjectService;

    public BoardObjectController(BoardObjectService boardObjectService) {
        this.boardObjectService = boardObjectService;
    }

    @GetMapping
    public Map<String, List<BoardObjectResponse>> listObjects(
        @PathVariable("board_id") UUID boardId,
        @RequestParam(required = false) Long sinceVersion,
        @AuthenticationPrincipal BoardPrincipal principal
    ) {
        return Map.of("objects", boardObjectService.listObjects(boardId, principal, sinceVersion));
    }

    @PostMapping
    public ResponseEntity<BoardObjectResponse> createObject(
        @PathVariable("board_id") UUID boardId,
        @RequestBody CreateObjectRequest request,
        @AuthenticationPrincipal BoardPrincipal principal
    ) {
        BoardObjectResponse created = boardObjectService.createObject(boardId, request, principal);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @PatchMapping("/{id}")
    public BoardObjectResponse patchObject(
        @PathVariable("board_id") UUID boardId,
        @PathVariable("id") UUID objectId,
        @RequestBody PatchObjectRequest request,
        @AuthenticationPrincipal BoardPrincipal principal
    ) {
        return boardObjectService.patchObject(boardId, objectId, request, principal);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteObject(
        @PathVariable("board_id") UUID boardId,
        @PathVariable("id") UUID objectId,
        @AuthenticationPrincipal BoardPrincipal principal
    ) {
        boardObjectService.deleteObject(boardId, objectId, principal);
        return ResponseEntity.noContent().build();
    }
}
