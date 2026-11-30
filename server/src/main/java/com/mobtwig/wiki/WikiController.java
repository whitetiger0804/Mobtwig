package com.mobtwig.wiki;

import java.security.Principal;
import java.util.Map;
import java.util.Set;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

/** 공개·회원 설정집 조회와 기존 관리자 세션으로 보호되는 설정집 편집 API입니다. */
@RestController
class WikiController {
    private final WikiService wiki;
    WikiController(WikiService wiki) { this.wiki = wiki; }

    @CrossOrigin(origins = "*")
    @GetMapping("/works/{slug}/wiki")
    ResponseEntity<WikiService.View> read(@PathVariable String slug) { return ok(wiki.read(slug, null)); }

    @GetMapping("/api/members/works/{slug}/wiki")
    ResponseEntity<WikiService.View> member(@PathVariable String slug, Principal principal) {
        return ok(wiki.read(slug, Long.parseLong(principal.getName())));
    }

    @PutMapping("/api/members/works/{slug}/wiki/range")
    ResponseEntity<WikiService.View> range(@PathVariable String slug, Principal principal, @RequestBody JsonNode body) {
        fields(body, Set.of("chapterId"));
        return ok(wiki.setRange(Long.parseLong(principal.getName()), slug, id(body.path("chapterId"))));
    }

    @DeleteMapping("/api/members/works/{slug}/wiki/range")
    ResponseEntity<WikiService.View> automatic(@PathVariable String slug, Principal principal) {
        return ok(wiki.setRange(Long.parseLong(principal.getName()), slug, null));
    }

    @GetMapping("/api/admin/works/{slug}/wiki")
    ResponseEntity<WikiService.AdminView> admin(@PathVariable String slug) { return ok(wiki.admin(slug)); }

    @PostMapping("/api/admin/works/{slug}/wiki/entries")
    ResponseEntity<WikiService.Id> createEntry(@PathVariable String slug, @RequestBody JsonNode body) {
        return created(wiki.saveEntry(slug, null, entry(body)));
    }

    @PutMapping("/api/admin/works/{slug}/wiki/entries/{id}")
    ResponseEntity<WikiService.Id> updateEntry(@PathVariable String slug, @PathVariable long id, @RequestBody JsonNode body) {
        return ok(wiki.saveEntry(slug, id, entry(body)));
    }

    @DeleteMapping("/api/admin/works/{slug}/wiki/entries/{id}")
    ResponseEntity<Void> deleteEntry(@PathVariable String slug, @PathVariable long id) {
        wiki.deleteEntry(slug, id); return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PostMapping("/api/admin/works/{slug}/wiki/relations")
    ResponseEntity<WikiService.Id> createRelation(@PathVariable String slug, @RequestBody JsonNode body) {
        return created(wiki.saveRelation(slug, null, relation(body)));
    }

    @PutMapping("/api/admin/works/{slug}/wiki/relations/{id}")
    ResponseEntity<WikiService.Id> updateRelation(@PathVariable String slug, @PathVariable long id, @RequestBody JsonNode body) {
        return ok(wiki.saveRelation(slug, id, relation(body)));
    }

    @DeleteMapping("/api/admin/works/{slug}/wiki/relations/{id}")
    ResponseEntity<Void> deleteRelation(@PathVariable String slug, @PathVariable long id) {
        wiki.deleteRelation(slug, id); return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private static WikiService.EntryInput entry(JsonNode body) {
        fields(body, Set.of("chapterId", "type", "name", "subtype", "tagline", "summary", "body"));
        String type = text(body.path("type"), 20, false);
        if (!Set.of("CHARACTER", "WORLD", "ITEM", "CONCEPT").contains(type)) throw WikiService.invalid();
        return new WikiService.EntryInput(id(body.path("chapterId")), type, text(body.path("name"), 100, false),
                text(body.path("subtype"), 30, true), text(body.path("tagline"), 100, true),
                text(body.path("summary"), 200, false), text(body.path("body"), 10000, false));
    }

    private static WikiService.RelationInput relation(JsonNode body) {
        fields(body, Set.of("fromEntryId", "toEntryId", "chapterId", "label"));
        return new WikiService.RelationInput(id(body.path("fromEntryId")), id(body.path("toEntryId")),
                id(body.path("chapterId")), text(body.path("label"), 100, false));
    }

    private static void fields(JsonNode body, Set<String> expected) {
        if (!body.isObject() || body.properties().stream().anyMatch(field -> !expected.contains(field.getKey()))) throw WikiService.invalid();
    }

    private static String text(JsonNode node, int limit, boolean optional) {
        if (optional && (node.isMissingNode() || node.isNull())) return null;
        if (!node.isString()) throw WikiService.invalid();
        String value = node.asString().strip();
        if (value.isEmpty() || value.codePointCount(0, value.length()) > limit) throw WikiService.invalid();
        return value;
    }

    private static long id(JsonNode node) {
        if (!node.isString() || !node.asString().matches("-?[1-9][0-9]{0,18}")) throw WikiService.invalid();
        try { return Long.parseLong(node.asString()); }
        catch (NumberFormatException failure) { throw WikiService.invalid(); }
    }

    private static <T> ResponseEntity<T> ok(T body) { return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body); }
    private static <T> ResponseEntity<T> created(T body) { return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(body); }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Map<String, String>> rejected(ResponseStatusException failure) {
        return ResponseEntity.status(failure.getStatusCode()).cacheControl(CacheControl.noStore())
                .body(Map.of("code", "WIKI_" + failure.getStatusCode().value(), "message", failure.getReason()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Map<String, String>> malformed() { return rejected(WikiService.invalid()); }

    @ExceptionHandler(DataIntegrityViolationException.class)
    ResponseEntity<Map<String, String>> conflict() {
        return rejected(new ResponseStatusException(HttpStatus.CONFLICT, "같은 이름의 항목 또는 연결 관계가 이미 있습니다."));
    }
}
