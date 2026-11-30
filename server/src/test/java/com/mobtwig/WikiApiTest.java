package com.mobtwig;

import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ContextConfiguration;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

/** 전용 DB와 실제 HTTP로 설정집의 공개 범위·원문 차단·관리 권한을 확인합니다. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"mobtwig.admin.bootstrap-enabled=false", "server.servlet.session.cookie.secure=false"})
@ContextConfiguration(initializers = CatalogApiTest.TestDatabaseOnly.class)
class WikiApiTest {
    private static final String PUBLIC = "/works/wiki-test-public/wiki";
    private static final String MEMBER = "/api/members/works/wiki-test-public/wiki";
    private static final String ADMIN = "/api/admin/works/wiki-test-public/wiki";
    private static final String BOOKS = "-18101,-18102,-18103";
    @Value("${local.server.port}") int port;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper mapper;
    @Autowired PasswordEncoder passwords;

    /** 실제 개발 자료와 겹치지 않는 번호와 제목으로 공개 경계를 준비합니다. */
    @BeforeEach void seed() {
        cleanup();
        String hash = passwords.encode("WikiTestPass1234");
        jdbc.update("""
                INSERT INTO member(id,email,nickname,password_hash,role,status) VALUES
                (-18101,'wiki-user@example.test','설정집 독자',?,'USER','ACTIVE'),
                (-18102,'wiki-admin@example.test','설정집 관리자',?,'ADMIN','ACTIVE')
                """, hash, hash);
        jdbc.update("""
                INSERT INTO book(id,content_type,slug,title,publish_status,cover_image_url) VALUES
                (-18101,'WEBNOVEL','wiki-test-public','설정집 공개 작품','PUBLISHED','/test-cover.png'),
                (-18102,'WEBNOVEL','wiki-test-hidden','설정집 숨김 작품','HIDDEN','/test-cover.png'),
                (-18103,'WEBNOVEL','wiki-test-other','설정집 다른 작품','PUBLISHED','/test-cover.png')
                """);
        jdbc.update("""
                INSERT INTO chapter(id,book_id,chapter_no,title,published_at) VALUES
                (-18111,-18101,1,'공개 첫 회차','2000-01-01 00:00:00'),
                (-18112,-18101,2,'공개 둘째 회차','2000-01-01 00:00:00'),
                (-18113,-18101,3,'공개 셋째 회차','2000-01-01 00:00:00'),
                (-18114,-18101,4,'미래 회차 제목',DATE_ADD(CURRENT_TIMESTAMP,INTERVAL 1 DAY)),
                (-18115,-18101,5,'비공개 회차 제목',NULL),
                (-18121,-18103,1,'다른 작품 회차','2000-01-01 00:00:00')
                """);
        jdbc.update("""
                INSERT INTO wiki_entry(id,book_id,reveal_chapter_id,type,name,subtype,tagline,summary,body) VALUES
                (-18131,-18101,-18111,'CHARACTER','주인공의 이름','주인공','숨겨진 별칭','주인공 요약','주인공 본문'),
                (-18132,-18101,-18112,'CHARACTER','조력자의 이름','조력자','조력자 별칭','조력자 요약','조력자 본문'),
                (-18133,-18101,-18113,'WORLD','세계의 결말','장소','결말 별칭','결말 요약','결말 본문'),
                (-18134,-18101,-18114,'ITEM','미래 아이템',NULL,NULL,'미래 요약','미래 본문'),
                (-18135,-18101,-18115,'CONCEPT','미공개 설정',NULL,NULL,'미공개 요약','미공개 본문'),
                (-18141,-18103,-18121,'CHARACTER','다른 주인공',NULL,NULL,'다른 요약','다른 본문')
                """);
        jdbc.update("""
                INSERT INTO wiki_relation(id,book_id,from_entry_id,to_entry_id,reveal_chapter_id,label) VALUES
                (-18151,-18101,-18131,-18132,-18113,'마지막에 드러나는 관계'),
                (-18152,-18101,-18132,-18133,-18112,'잠긴 인물의 관계')
                """);
    }

    /** 시험용 DB 이름과 이번 검증의 식별자를 함께 확인하여 정리합니다. */
    @AfterEach void cleanup() {
        String database = jdbc.queryForObject("SELECT DATABASE()", String.class);
        assertTrue(database != null && (database.equals("mobtwig_ci") || database.matches("[A-Za-z0-9_]+_test")));
        jdbc.update("DELETE FROM SPRING_SESSION WHERE PRINCIPAL_NAME IN ('-18101','-18102')");
        for (String table : List.of("wiki_relation", "wiki_entry", "member_wiki_range", "reading_progress", "library_book", "chapter"))
            jdbc.update("DELETE FROM " + table + " WHERE book_id IN (" + BOOKS + ")");
        jdbc.update("DELETE FROM book WHERE id IN (" + BOOKS + ")");
        jdbc.update("DELETE FROM member_reading_setting WHERE member_id IN (-18101,-18102)");
        jdbc.update("DELETE FROM member WHERE id IN (-18101,-18102)");
    }

    @Test void guestAndUnreadMemberReceiveOnlyLockedMetadata() throws Exception {
        var guest = new Browser(false);
        var response = guest.get(PUBLIC);
        assertEquals("no-store", response.headers().firstValue("Cache-Control").orElse(""));
        JsonNode result = json(response, 200);
        assertEquals(3, result.path("entries").size());
        assertEquals(3, result.path("chapters").size());
        assertEquals(0, result.path("scope").path("chapterNumber").asInt());
        assertTrue(result.path("relations").isEmpty());
        for (var entry : result.path("entries")) {
            assertEquals(3, entry.size());
            assertTrue(entry.has("id") && entry.has("type") && entry.has("revealChapterNumber"));
        }
        for (String secret : List.of("주인공의 이름", "숨겨진 별칭", "주인공 요약", "주인공 본문", "주인공\"",
                "세계의 결말", "미래 아이템", "미래 회차 제목", "비공개 회차 제목", "잠긴 인물의 관계"))
            assertFalse(response.body().contains(secret), secret);
        var member = login(false);
        assertEquals(result, json(member.get(MEMBER), 200));
    }

    @Test void automaticScopeUsesMaximumReachedChapterAndDoesNotLeakRelations() throws Exception {
        progress(-18111, -18112L);
        var member = login(false);
        JsonNode result = json(member.get(MEMBER), 200);
        assertEquals("automatic", result.path("scope").path("mode").asString());
        assertEquals(2, result.path("scope").path("chapterNumber").asInt());
        assertEquals("주인공의 이름", result.path("entries").get(0).path("name").asString());
        assertEquals("조력자의 이름", result.path("entries").get(1).path("name").asString());
        assertFalse(result.path("entries").get(2).has("name"));
        assertTrue(result.path("relations").isEmpty());
        jdbc.update("UPDATE reading_progress SET max_chapter_id=NULL,chapter_id=-18113 WHERE member_id=-18101");
        result = json(member.get(MEMBER), 200);
        assertEquals(3, result.path("scope").path("readChapterNumber").asInt());
        assertEquals(2, result.path("relations").size());
    }

    @Test void manualRangeCanNarrowWidenAndResetWithoutChangingReadingOrOwnership() throws Exception {
        progress(-18111, -18112L);
        var before = jdbc.queryForMap("SELECT * FROM reading_progress WHERE member_id=-18101");
        var member = login(false);
        JsonNode result = json(member.change("PUT", MEMBER + "/range", Map.of("chapterId", "-18111"), true), 200);
        assertEquals("manual", result.path("scope").path("mode").asString());
        assertEquals(1, result.path("scope").path("chapterNumber").asInt());
        assertFalse(result.path("entries").get(1).has("name"));
        result = json(member.change("PUT", MEMBER + "/range", Map.of("chapterId", "-18113"), true), 200);
        assertEquals(3, result.path("scope").path("chapterNumber").asInt());
        assertEquals(2, result.path("relations").size());
        result = json(member.change("DELETE", MEMBER + "/range", Map.of(), true), 200);
        assertEquals("automatic", result.path("scope").path("mode").asString());
        assertEquals(2, result.path("scope").path("chapterNumber").asInt());
        assertEquals(before, jdbc.queryForMap("SELECT * FROM reading_progress WHERE member_id=-18101"));
        assertEquals(0, count("SELECT COUNT(*) FROM member_wiki_range WHERE member_id=-18101"));
        assertEquals(0, count("SELECT COUNT(*) FROM library_book WHERE member_id=-18101"));
    }

    @Test void scopeRejectsForeignUnpublishedMissingAndMalformedChapters() throws Exception {
        var member = login(false);
        for (String chapter : List.of("-18114", "-18115", "-18121", "-18199", "0", "9999999999999999999"))
            assertEquals(400, member.change("PUT", MEMBER + "/range", Map.of("chapterId", chapter), true).statusCode());
        assertEquals(400, member.change("PUT", MEMBER + "/range", Map.of("chapterId", -18111), true).statusCode());
        assertEquals(400, member.change("PUT", MEMBER + "/range", Map.of("chapterId", "-18111", "extra", true), true).statusCode());
        assertEquals(403, member.change("PUT", MEMBER + "/range", Map.of("chapterId", "-18111"), false).statusCode());
        assertEquals(0, count("SELECT COUNT(*) FROM member_wiki_range WHERE member_id=-18101"));
    }

    @Test void withdrawnPublicationNeverExposesChapterOrEntryContent() throws Exception {
        progress(-18111, -18113L);
        var member = login(false);
        json(member.change("PUT", MEMBER + "/range", Map.of("chapterId", "-18113"), true), 200);
        jdbc.update("UPDATE chapter SET published_at=NULL WHERE id=-18113");
        var response = member.get(MEMBER);
        JsonNode result = json(response, 200);
        assertEquals(2, result.path("scope").path("chapterNumber").asInt());
        assertEquals(2, result.path("entries").size());
        assertTrue(result.path("relations").isEmpty());
        assertFalse(response.body().contains("세계의 결말"));
        assertFalse(response.body().contains("공개 셋째 회차"));
        jdbc.update("UPDATE book SET publish_status='HIDDEN' WHERE id=-18101");
        assertEquals(404, member.get(MEMBER).statusCode());
        assertEquals(404, new Browser(false).get(PUBLIC).statusCode());
    }

    @Test void adminSessionAndCsrfAreRequiredForAllEditing() throws Exception {
        var guest = new Browser(true);
        assertEquals(401, guest.get(ADMIN).statusCode());
        assertEquals(403, guest.change("POST", ADMIN + "/entries", entry("관리 항목", "-18111"), false).statusCode());
        var userAdminSession = new Browser(true);
        userAdminSession.login("wiki-user@example.test");
        assertEquals(403, userAdminSession.get(ADMIN).statusCode());
        var member = login(false);
        assertEquals(401, member.get(ADMIN).statusCode());
        var admin = login(true);
        assertEquals(403, admin.change("POST", ADMIN + "/entries", entry("관리 항목", "-18111"), false).statusCode());
        assertEquals(200, admin.get("/api/admin/works/wiki-test-hidden/wiki").statusCode());
        assertEquals(404, new Browser(false).get("/works/wiki-test-hidden/wiki").statusCode());
    }

    @Test void adminCreatesUpdatesAndDeletesEntriesAndRelations() throws Exception {
        var admin = login(true);
        String entryId = json(admin.change("POST", ADMIN + "/entries", entry("새 인물", "-18111"), true), 201).path("id").asString();
        assertEquals(409, admin.change("POST", ADMIN + "/entries", entry("새 인물", "-18111"), true).statusCode());
        json(admin.change("PUT", ADMIN + "/entries/" + entryId, entry("수정한 인물", "-18112"), true), 200);
        var relationInput = Map.of("fromEntryId", entryId, "toEntryId", "-18131", "chapterId", "-18113", "label", "처음 관계");
        String relationId = json(admin.change("POST", ADMIN + "/relations", relationInput, true), 201).path("id").asString();
        assertEquals(409, admin.change("POST", ADMIN + "/relations", relationInput, true).statusCode());
        json(admin.change("PUT", ADMIN + "/relations/" + relationId,
                Map.of("fromEntryId", entryId, "toEntryId", "-18131", "chapterId", "-18113", "label", "바뀐 관계"), true), 200);
        JsonNode list = json(admin.get(ADMIN), 200);
        assertTrue(list.toString().contains("수정한 인물"));
        assertTrue(list.toString().contains("바뀐 관계"));
        assertEquals(204, admin.change("DELETE", ADMIN + "/relations/" + relationId, Map.of(), true).statusCode());
        json(admin.change("POST", ADMIN + "/relations", relationInput, true), 201);
        assertEquals(204, admin.change("DELETE", ADMIN + "/entries/" + entryId, Map.of(), true).statusCode());
        assertEquals(0, count("SELECT COUNT(*) FROM wiki_relation WHERE from_entry_id=" + entryId));
        assertEquals(404, admin.change("DELETE", ADMIN + "/entries/" + entryId, Map.of(), true).statusCode());
    }

    @Test void adminAndDatabaseRejectCrossWorkRelations() throws Exception {
        var admin = login(true);
        assertEquals(400, admin.change("POST", ADMIN + "/entries", entry("미래 항목", "-18114"), true).statusCode());
        assertEquals(400, admin.change("POST", ADMIN + "/entries", entry("다른 작품 항목", "-18121"), true).statusCode());
        assertEquals(404, admin.change("PUT", ADMIN + "/entries/-18141", entry("남의 항목", "-18111"), true).statusCode());
        assertEquals(404, admin.change("POST", ADMIN + "/relations",
                Map.of("fromEntryId", "-18131", "toEntryId", "-18141", "chapterId", "-18111", "label", "다른 작품 관계"), true).statusCode());
        assertEquals(400, admin.change("POST", ADMIN + "/relations",
                Map.of("fromEntryId", "-18131", "toEntryId", "-18131", "chapterId", "-18111", "label", "자기 관계"), true).statusCode());
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update("""
                INSERT INTO wiki_relation(book_id,from_entry_id,to_entry_id,reveal_chapter_id,label)
                VALUES(-18101,-18131,-18141,-18111,'작품 경계')
                """));
    }

    @Test void actualPublicMemberAndAdminResponsesMatchThePublishedContract() throws Exception {
        String specification = new ClassPathResource("static/openapi.yaml").getContentAsString(StandardCharsets.UTF_8);
        var validator = OpenApiInteractionValidator.createForInlineApiSpecification(specification).withResolveCombinators(true).build();
        progress(-18111, -18112L);
        for (var example : Map.of(PUBLIC, new Browser(false), MEMBER, login(false), ADMIN, login(true)).entrySet()) {
            var response = example.getValue().get(example.getKey());
            assertEquals(200, response.statusCode(), response.body());
            var report = validator.validateResponse(example.getKey(), Request.Method.GET, SimpleResponse.Builder.ok()
                    .withContentType("application/json").withBody(response.body()).build());
            assertFalse(report.hasErrors(), report.toString());
        }
    }

    private void progress(long current, Long maximum) {
        jdbc.update("""
                INSERT INTO reading_progress(member_id,book_id,chapter_id,max_chapter_id,chapter_offset,content_version)
                VALUES(-18101,-18101,?,?,17,1)
                """, current, maximum);
    }

    private static Map<String, Object> entry(String name, String chapter) {
        return Map.of("name", name, "chapterId", chapter, "type", "CHARACTER", "summary", "편집 요약", "body", "편집 본문");
    }

    private int count(String sql) { return jdbc.queryForObject(sql, Integer.class); }
    private JsonNode json(HttpResponse<String> response, int status) {
        assertEquals(status, response.statusCode(), response.body());
        return mapper.readTree(response.body());
    }
    private Browser login(boolean admin) throws Exception {
        var browser = new Browser(admin);
        browser.login(admin ? "wiki-admin@example.test" : "wiki-user@example.test");
        return browser;
    }

    private final class Browser {
        private final boolean admin;
        private final HttpClient client = HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL)).connectTimeout(Duration.ofSeconds(5)).build();
        Browser(boolean admin) { this.admin = admin; }
        HttpResponse<String> get(String path) throws Exception { return send("GET", path, "", false, "application/json"); }
        void login(String email) throws Exception {
            String path = admin ? "/api/admin/login" : "/api/auth/login";
            String key = admin ? "username" : "email";
            assertEquals(204, send("POST", path, key + "=" + URLEncoder.encode(email, StandardCharsets.UTF_8)
                    + "&password=WikiTestPass1234", true, "application/x-www-form-urlencoded").statusCode());
        }
        HttpResponse<String> change(String method, String path, Object body, boolean csrf) throws Exception {
            return send(method, path, mapper.writeValueAsString(body), csrf, "application/json");
        }
        private HttpResponse<String> send(String method, String path, String body, boolean csrf, String type) throws Exception {
            var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                    .timeout(Duration.ofSeconds(15)).header("Content-Type", type);
            if (csrf) {
                JsonNode token = json(get(admin ? "/api/admin/csrf" : "/api/auth/csrf"), 200);
                request.header(token.path("headerName").asString(), token.path("token").asString());
            }
            return client.send(request.method(method, method.equals("GET") ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        }
    }
}
