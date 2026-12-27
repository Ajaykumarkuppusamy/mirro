package com.mirro.service;

import com.mirro.domain.BoardObjectEntity;
import com.mirro.security.BoardPrincipal;
import com.mirro.service.BoardObjectService.AiToolCall;
import com.mirro.service.BoardObjectService.BatchApplyResult;
import com.mirro.service.BoardObjectService.BatchUndoResult;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Service
public class AiFacilitatorService {

    private static final int MAX_CONTEXT_OBJECTS = 80;
    private static final String GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models/";

    private final BoardObjectService boardObjectService;
    private final JsonMapper jsonMapper;
    private final HttpClient httpClient;
    private final String apiKey;
    private final String model;

    public AiFacilitatorService(
        BoardObjectService boardObjectService,
        JsonMapper jsonMapper,
        @Value("${mirro.gemini.api-key:}") String apiKey,
        @Value("${mirro.gemini.model:gemini-2.5-flash}") String model
    ) {
        this.boardObjectService = boardObjectService;
        this.jsonMapper = jsonMapper;
        this.httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.model = (model == null || model.isBlank()) ? "gemini-2.5-flash" : model.trim();
    }

    /**
     * Dry-run plan: calls Gemini REST API with structured tool declarations and returns
     * proposed tool calls without mutating the database.
     */
    public AiPlanResponse plan(UUID boardId, String prompt, BoardPrincipal principal) {
        boardObjectService.requireEditAccess(boardId, principal);
        if (prompt == null || prompt.isBlank()) {
            throw new IllegalArgumentException("prompt is required");
        }
        if (apiKey.isEmpty()) {
            throw new ResponseStatusException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "GEMINI_API_KEY is not configured on the server"
            );
        }

        List<BoardObjectEntity> boardObjects = boardObjectService.listRawObjects(boardId, principal);
        String contextJson = buildBoardContext(boardObjects);
        Map<String, Object> requestBody = buildGeminiRequest(prompt, contextJson);

        String endpoint = GEMINI_BASE_URL
            + URLEncoder.encode(model, StandardCharsets.UTF_8)
            + ":generateContent?key="
            + URLEncoder.encode(apiKey, StandardCharsets.UTF_8);

        String responseBody;
        try {
            String json = jsonMapper.writeValueAsString(requestBody);
            HttpRequest httpRequest = HttpRequest.newBuilder()
                .uri(URI.create(endpoint))
                .timeout(Duration.ofSeconds(30))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8))
                .build();

            HttpResponse<String> httpResponse = httpClient.send(httpRequest, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (httpResponse.statusCode() >= 400) {
                String detail = extractGeminiErrorMessage(httpResponse.body());
                throw new ResponseStatusException(
                    HttpStatus.BAD_GATEWAY,
                    "Gemini API returned HTTP " + httpResponse.statusCode() + (detail.isEmpty() ? "" : ": " + detail)
                );
            }
            responseBody = httpResponse.body();
        } catch (ResponseStatusException ex) {
            throw ex;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Gemini request interrupted");
        } catch (Exception ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Failed to call Gemini API: " + ex.getMessage());
        }

        return parseGeminiPlan(responseBody);
    }

    public BatchApplyResult apply(UUID boardId, List<AiToolCall> toolCalls, BoardPrincipal principal) {
        return boardObjectService.applyAiBatch(boardId, toolCalls, principal);
    }

    public BatchUndoResult undo(UUID boardId, UUID aiBatchId, BoardPrincipal principal) {
        return boardObjectService.undoAiBatch(boardId, aiBatchId, principal);
    }

    private String buildBoardContext(List<BoardObjectEntity> objects) {
        List<Map<String, Object>> summary = new ArrayList<>();
        int limit = Math.min(objects.size(), MAX_CONTEXT_OBJECTS);
        for (int i = 0; i < limit; i++) {
            BoardObjectEntity o = objects.get(i);
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", o.getId().toString());
            item.put("type", o.getType().getValue());
            item.put("x", Math.round(o.getX()));
            item.put("y", Math.round(o.getY()));
            item.put("w", Math.round(o.getW()));
            item.put("h", Math.round(o.getH()));
            String txt = o.getText() == null ? "" : o.getText();
            item.put("text", txt.length() > 140 ? txt.substring(0, 140) : txt);
            summary.add(item);
        }
        try {
            return jsonMapper.writeValueAsString(Map.of(
                "total_objects", objects.size(),
                "sample_objects", summary
            ));
        } catch (Exception ex) {
            return "{\"total_objects\":" + objects.size() + "}";
        }
    }

    private Map<String, Object> buildGeminiRequest(String prompt, String contextJson) {
        String systemPrompt = "You are Mirro's AI whiteboard facilitator. "
            + "Respond by calling the declared tools to fulfill the user's request. "
            + "Always reference exact object_id UUIDs from the board context sample_objects when moving, updating, or clustering. "
            + "When asked to cluster or group objects, call the cluster tool once (it automatically creates a labeled frame and repositions the objects). "
            + "When asked to summarize the board, call the summarize tool with a concise summary of the objects in context. "
            + "Allowed object types for create_object: sticky, rect, ellipse, text, connector, frame. "
            + "Board context: " + contextJson;

        Map<String, Object> typeProp = new LinkedHashMap<>();
        typeProp.put("type", "string");
        typeProp.put("enum", List.of("sticky", "rect", "ellipse", "text", "connector", "frame"));
        typeProp.put("description", "Object type to create");

        List<Map<String, Object>> declarations = List.of(
            toolDecl("create_object", "Create a new board object", Map.of(
                "type", typeProp,
                "x", prop("number", "World X coordinate"),
                "y", prop("number", "World Y coordinate"),
                "w", prop("number", "Width in pixels"),
                "h", prop("number", "Height in pixels"),
                "text", prop("string", "Text content")
            ), List.of("type", "x", "y", "w", "h", "text")),
            toolDecl("move_object", "Move an existing object to new coordinates", Map.of(
                "object_id", prop("string", "Existing object UUID from board context"),
                "x", prop("number", "New world X coordinate"),
                "y", prop("number", "New world Y coordinate")
            ), List.of("object_id", "x", "y")),
            toolDecl("update_text", "Update text content on an existing object", Map.of(
                "object_id", prop("string", "Existing object UUID from board context"),
                "text", prop("string", "New text content")
            ), List.of("object_id", "text")),
            toolDecl("cluster", "Create a labeled frame and arrange existing objects into a grid inside it", Map.of(
                "label", prop("string", "Cluster frame label"),
                "object_ids", Map.of("type", "array", "items", Map.of("type", "string"), "description", "Existing object UUIDs to cluster"),
                "x", prop("number", "Origin X for cluster"),
                "y", prop("number", "Origin Y for cluster")
            ), List.of("label", "object_ids")),
            toolDecl("summarize", "Place a summary sticky note on the board", Map.of(
                "text", prop("string", "Concise summary text"),
                "x", prop("number", "World X coordinate"),
                "y", prop("number", "World Y coordinate")
            ), List.of("text"))
        );

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("system_instruction", Map.of("parts", List.of(Map.of("text", systemPrompt))));
        body.put("contents", List.of(Map.of("role", "user", "parts", List.of(Map.of("text", prompt)))));
        body.put("tools", List.of(Map.of("functionDeclarations", declarations)));
        body.put("toolConfig", Map.of("functionCallingConfig", Map.of("mode", "AUTO")));
        return body;
    }

    private AiPlanResponse parseGeminiPlan(String responseBody) {
        JsonNode root;
        try {
            root = jsonMapper.readTree(responseBody);
        } catch (Exception ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Invalid JSON response from Gemini");
        }

        List<AiToolCall> toolCalls = new ArrayList<>();
        StringBuilder messageBuilder = new StringBuilder();
        JsonNode parts = root.path("candidates").path(0).path("content").path("parts");
        if (parts.isArray()) {
            for (JsonNode part : parts) {
                JsonNode fc = part.has("functionCall")
                    ? part.get("functionCall")
                    : (part.has("function_call") ? part.get("function_call") : null);
                if (fc != null && !fc.isNull()) {
                    String name = fc.path("name").asString("");
                    Map<String, Object> args = jsonNodeToMap(fc.get("args"));
                    toolCalls.add(new AiToolCall(name, args, describeToolCall(name, args)));
                } else if (part.has("text")) {
                    if (!messageBuilder.isEmpty()) messageBuilder.append('\n');
                    messageBuilder.append(part.get("text").asString(""));
                }
            }
        }
        return new AiPlanResponse(model, messageBuilder.toString(), toolCalls);
    }

    private String extractGeminiErrorMessage(String body) {
        if (body == null || body.isBlank()) {
            return "";
        }
        try {
            JsonNode root = jsonMapper.readTree(body);
            String msg = root.path("error").path("message").asString("");
            if (!msg.isBlank()) {
                return msg.length() > 200 ? msg.substring(0, 200) : msg;
            }
        } catch (Exception ignored) {
            // ignore parse error
        }
        return "";
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> jsonNodeToMap(JsonNode node) {
        if (node == null || node.isNull()) {
            return Map.of();
        }
        try {
            return jsonMapper.treeToValue(node, Map.class);
        } catch (Exception ex) {
            return Map.of();
        }
    }

    private static String describeToolCall(String name, Map<String, Object> args) {
        return switch (name) {
            case "create_object" -> "Create " + args.getOrDefault("type", "sticky")
                + " at (" + args.getOrDefault("x", 0) + ", " + args.getOrDefault("y", 0) + ")"
                + (args.get("text") != null ? ": \"" + args.get("text") + "\"" : "");
            case "move_object" -> "Move " + args.get("object_id")
                + " to (" + args.getOrDefault("x", 0) + ", " + args.getOrDefault("y", 0) + ")";
            case "update_text" -> "Update text on " + args.get("object_id")
                + " to \"" + args.getOrDefault("text", "") + "\"";
            case "cluster" -> {
                Object rawIds = args.get("object_ids");
                int count = rawIds instanceof List<?> list ? list.size() : 0;
                yield "Create frame \"" + args.getOrDefault("label", "Cluster") + "\" at ("
                    + args.getOrDefault("x", 100) + ", " + args.getOrDefault("y", 100)
                    + ") and group " + count + " object(s)";
            }
            case "summarize" -> "Summarize onto sticky: \"" + args.getOrDefault("text", "") + "\"";
            default -> name;
        };
    }

    private static Map<String, Object> toolDecl(
        String name,
        String description,
        Map<String, Object> properties,
        List<String> required
    ) {
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put("type", "object");
        parameters.put("properties", properties);
        parameters.put("required", required);
        return Map.of("name", name, "description", description, "parameters", parameters);
    }

    private static Map<String, Object> prop(String type, String description) {
        return Map.of("type", type, "description", description);
    }

    public record AiPlanResponse(String model, String message, List<AiToolCall> toolCalls) {
    }
}
