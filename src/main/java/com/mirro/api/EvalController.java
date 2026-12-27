package com.mirro.api;

import com.mirro.config.EvalProperties;
import com.mirro.service.EvalSessionService;
import com.mirro.service.EvalSessionService.EvalSessionResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/eval")
public class EvalController {

    private final EvalProperties evalProperties;
    private final EvalSessionService evalSessionService;

    public EvalController(EvalProperties evalProperties, EvalSessionService evalSessionService) {
        this.evalProperties = evalProperties;
        this.evalSessionService = evalSessionService;
    }

    @PostMapping("/session")
    public ResponseEntity<EvalSessionResponse> createSession() {
        if (!evalProperties.hooksEnabled()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(evalSessionService.createSession());
    }
}
