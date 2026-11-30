package com.mobtwig;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import com.mobtwig.auth.MemberAccountService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.session.SessionRepository;
import org.springframework.session.jdbc.JdbcIndexedSessionRepository;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

/** 격리 MySQL에서 비밀번호 복구·탈퇴와 기존 인증 흐름의 결합을 검증합니다. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "mobtwig.admin.bootstrap-enabled=false", "server.servlet.session.cookie.secure=false"
})
@ContextConfiguration(initializers = CatalogApiTest.TestDatabaseOnly.class)
class MemberAccountApiTest {
    private static final String OLD = "AccountOld19701";
    private static final String NEXT = "AccountNext19701";
    private static final String IDS = "(-19701,-19702,-19703,-19704)";
    private static final List<String> PERSONAL = List.of("member_reading_setting", "password_reset_token", "library_book",
            "wishlist", "reading_progress", "recent_view", "bookmark", "highlight", "member_wiki_range", "work_subscription");
    @Value("${local.server.port}") int port;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired ObjectMapper mapper;
    @Autowired JdbcIndexedSessionRepository sessions;
    @Autowired MemberAccountService accounts;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    final List<String> sessionIds = new ArrayList<>();
    record Session(String cookie, String csrf) { }

    @BeforeEach void prepare() {
        cleanup();
        String hash = passwords.encode(OLD);
        jdbc.update("""
                INSERT INTO member(id,email,nickname,password_hash,status) VALUES
                (-19701,'account-a@example.test','계정 검사 하나',?,'ACTIVE'),
                (-19702,'account-b@example.test','계정 검사 둘',?,'ACTIVE'),
                (-19703,'account-suspended@example.test','계정 검사 셋',?,'SUSPENDED')
                """, hash, hash, hash);
    }

    @AfterEach void cleanup() {
        String database = jdbc.queryForObject("SELECT DATABASE()", String.class);
        assertTrue(database != null && (database.equals("mobtwig_ci") || database.matches("[A-Za-z0-9_]+_test")));
        for (String id : sessionIds) jdbc.update("DELETE FROM SPRING_SESSION WHERE SESSION_ID=?", id);
        sessionIds.clear();
        jdbc.update("DELETE FROM SPRING_SESSION WHERE PRINCIPAL_NAME IN ('-19701','-19702','-19703','-19704')");
        for (String table : PERSONAL) jdbc.update("DELETE FROM " + table + " WHERE member_id IN " + IDS);
        jdbc.update("DELETE FROM purchase WHERE member_id IN " + IDS);
        jdbc.update("DELETE FROM purchase_product WHERE id=-19701");
        jdbc.update("DELETE FROM post_comment WHERE member_id IN " + IDS);
        jdbc.update("DELETE FROM post WHERE member_id IN " + IDS);
        jdbc.update("DELETE FROM board WHERE id=-19701");
        jdbc.update("DELETE FROM review_comment WHERE member_id IN " + IDS);
        jdbc.update("DELETE FROM review WHERE member_id IN " + IDS);
        jdbc.update("DELETE FROM chapter WHERE id=-19701");
        jdbc.update("DELETE FROM book WHERE id=-19701");
        jdbc.update("DELETE FROM member WHERE id IN " + IDS);
    }

    @Test void resetUsesEmailAndNewPasswordWithoutRevealingInactiveOrMissingAccounts() throws Exception {
        Session previous = login("account-a@example.test", OLD);
        Session another = login("account-a@example.test", OLD);
        Session otherMember = login("account-b@example.test", OLD);
        Session csrf = anonymous();
        Map<String, String> input = Map.of("email", " ACCOUNT-A@EXAMPLE.TEST ", "password", NEXT, "passwordConfirmation", NEXT);
        assertEquals(403, json("POST", "/api/auth/password-reset", new Session(csrf.cookie(), null), input).statusCode());
        assertEnded(json("POST", "/api/auth/password-reset", csrf, input));
        assertTrue(passwords.matches(NEXT, passwordHash(-19701)));
        assertEquals(0, count("SPRING_SESSION", "PRINCIPAL_NAME='-19701'"));
        assertEquals(401, get("/api/auth/session", previous).statusCode());
        assertEquals(401, get("/api/auth/session", another).statusCode());
        assertEquals(200, get("/api/auth/session", otherMember).statusCode());
        assertEquals(401, loginAttempt("account-a@example.test", OLD, anonymous()).statusCode());
        assertEquals(200, get("/api/auth/session", login("account-a@example.test", NEXT)).statusCode());
        for (String email : List.of("absent@example.test", "account-suspended@example.test")) {
            assertEnded(json("POST", "/api/auth/password-reset", anonymous(),
                    Map.of("email", email, "password", NEXT, "passwordConfirmation", NEXT)));
        }
        assertTrue(passwords.matches(OLD, passwordHash(-19703)));
        assertCode("INVALID_EMAIL", json("POST", "/api/auth/password-reset", anonymous(),
                Map.of("email", "invalid", "password", NEXT, "passwordConfirmation", NEXT)));
        assertCode("INVALID_PASSWORD", json("POST", "/api/auth/password-reset", anonymous(),
                Map.of("email", "account-a@example.test", "password", "short", "passwordConfirmation", "short")));
        String tooLong = "a1" + "가".repeat(24);
        assertCode("PASSWORD_TOO_LONG", json("POST", "/api/auth/password-reset", anonymous(),
                Map.of("email", "account-a@example.test", "password", tooLong, "passwordConfirmation", tooLong)));
        assertCode("PASSWORD_CONFIRMATION_MISMATCH", json("POST", "/api/auth/password-reset", anonymous(),
                Map.of("email", "account-a@example.test", "password", OLD, "passwordConfirmation", NEXT)));
        assertCode("INVALID_ACCOUNT_INPUT", json("POST", "/api/auth/password-reset", anonymous(),
                Map.of("email", "account-a@example.test", "password", OLD, "passwordConfirmation", OLD, "memberId", "-19702")));
        assertEquals(400, send("POST", "/api/auth/password-reset", anonymous(), "[]", "application/json").statusCode());
        assertTrue(passwords.matches(NEXT, passwordHash(-19701)));
    }

    @Test void resetRejectsLateSessionAndAllowsExistingPasswordChangeWithNewCredentials() throws Exception {
        Session previous = login("account-a@example.test", OLD);
        org.springframework.session.Session stale = sessions.findById(decode(previous));
        assertNotNull(stale);
        assertEnded(json("POST", "/api/auth/password-reset", anonymous(),
                Map.of("email", "account-a@example.test", "password", NEXT, "passwordConfirmation", NEXT)));
        // 복구 전에 시작한 요청이 이전 인증을 늦게 저장해도 새 비밀번호의 인증으로 취급하지 않습니다.
        org.springframework.session.Session late = sessions.createSession();
        for (String name : stale.getAttributeNames()) late.setAttribute(name, stale.getAttribute(name));
        persist(late);
        sessionIds.add(late.getId());
        String lateCookie = "MEMBER_SESSION=" + Base64.getEncoder().encodeToString(late.getId().getBytes(StandardCharsets.UTF_8));
        assertEquals(401, get("/api/auth/session", new Session(lateCookie, null)).statusCode());
        assertNull(sessions.findById(late.getId()));

        Session current = login("account-a@example.test", NEXT);
        assertEnded(json("POST", "/api/auth/password", current,
                Map.of("currentPassword", NEXT, "newPassword", OLD, "newPasswordConfirmation", OLD)));
        assertEquals(401, get("/api/auth/session", current).statusCode());
        assertEquals(200, get("/api/auth/session", login("account-a@example.test", OLD)).statusCode());
    }

    @Test void withdrawalRejectsAuthenticationInvalidatedAfterTheRequestStarted() throws Exception {
        Session previous = login("account-a@example.test", OLD);
        org.springframework.session.Session stored = sessions.findById(decode(previous));
        assertNotNull(stored);
        SecurityContext context = stored.getAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);
        assertNotNull(context);
        assertEnded(json("POST", "/api/auth/password-reset", anonymous(),
                Map.of("email", "account-a@example.test", "password", NEXT, "passwordConfirmation", NEXT)));
        // 필터를 먼저 통과한 요청도 회원 행 잠금 뒤 폐기된 인증 버전을 다시 확인합니다.
        var error = assertThrows(ResponseStatusException.class,
                () -> accounts.withdraw(context.getAuthentication(), Map.of("currentPassword", NEXT)));
        assertEquals(401, error.getStatusCode().value());
        assertEquals("ACTIVE", jdbc.queryForObject("SELECT status FROM member WHERE id=-19701", String.class));
        assertTrue(passwords.matches(NEXT, passwordHash(-19701)));
    }

    @Test void withdrawalDeletesPersonalDataAnonymizesActivityAndRevokesSessions() throws Exception {
        seedRecords();
        Session first = login("account-a@example.test", OLD);
        Session second = login("account-a@example.test", OLD);
        Session other = login("account-b@example.test", OLD);
        assertEquals(401, json("DELETE", "/api/members/account", anonymous(), Map.of("currentPassword", OLD)).statusCode());
        assertEquals(403, json("DELETE", "/api/members/account", new Session(first.cookie(), null), Map.of("currentPassword", OLD)).statusCode());
        assertCode("INVALID_CURRENT_PASSWORD", json("DELETE", "/api/members/account", first, Map.of("currentPassword", "wrong")));
        assertEquals(1, count("bookmark", "member_id=-19701"));
        assertEnded(json("DELETE", "/api/members/account", first, Map.of("currentPassword", OLD)));
        var member = jdbc.queryForMap("SELECT email,nickname,status,withdrawn_at FROM member WHERE id=-19701");
        assertEquals("WITHDRAWN", member.get("status"));
        assertEquals("withdrawn_-19701@invalid", member.get("email"));
        assertNull(member.get("nickname")); assertNotNull(member.get("withdrawn_at"));
        assertFalse(passwords.matches(OLD, passwordHash(-19701)));
        for (String table : PERSONAL) assertEquals(0, count(table, "member_id=-19701"), table);
        assertEquals(1, count("wishlist", "member_id=-19702"));
        assertEquals(1, jdbc.queryForObject("SELECT wishlist_count FROM book WHERE id=-19701", Integer.class));
        assertEquals(0, count("post", "member_id=-19701 AND status='DRAFT'"));
        assertEquals(0, count("post_image", "post_id=-19702"));
        assertEquals(1, count("post", "member_id=-19701 AND status='PUBLISHED'"));
        assertEquals(1, count("review", "member_id=-19701"));
        assertEquals(1, count("review_comment", "member_id=-19701"));
        assertEquals(1, count("purchase", "member_id=-19701"));
        assertTrue(get("/works/account-work/reviews", null).body().contains("탈퇴한 회원"));
        assertEquals(401, get("/api/auth/session", first).statusCode());
        assertEquals(401, get("/api/auth/session", second).statusCode());
        assertEquals(200, get("/api/auth/session", other).statusCode());
        assertEquals(401, loginAttempt("account-a@example.test", OLD, anonymous()).statusCode());
        jdbc.update("INSERT INTO member(id,email,nickname,password_hash) VALUES (-19704,'account-a@example.test','계정 검사 하나',?)", passwords.encode(NEXT));
    }

    private void seedRecords() {
        jdbc.update("INSERT INTO book(id,content_type,slug,title,publish_status,wishlist_count) VALUES (-19701,'WEBNOVEL','account-work','계정 검사 작품','PUBLISHED',2)");
        jdbc.update("INSERT INTO chapter(id,book_id,chapter_no,title,published_at) VALUES (-19701,-19701,1,'첫 회',UTC_TIMESTAMP())");
        jdbc.update("INSERT INTO member_reading_setting(member_id) VALUES (-19701)");
        jdbc.update("INSERT INTO password_reset_token(member_id,token_hash,expires_at) VALUES (-19701,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 HOUR))", "a".repeat(64));
        jdbc.update("INSERT INTO library_book(member_id,book_id) VALUES (-19701,-19701)");
        jdbc.update("INSERT INTO wishlist(member_id,book_id) VALUES (-19701,-19701),(-19702,-19701)");
        jdbc.update("INSERT INTO reading_progress(member_id,book_id,chapter_id,chapter_offset,content_version) VALUES (-19701,-19701,-19701,1,1)");
        jdbc.update("INSERT INTO recent_view(member_id,book_id) VALUES (-19701,-19701)");
        jdbc.update("INSERT INTO bookmark(member_id,book_id,chapter_id,chapter_offset,content_version) VALUES (-19701,-19701,-19701,1,1)");
        jdbc.update("INSERT INTO highlight(member_id,book_id,chapter_id,start_offset,end_offset,content_version) VALUES (-19701,-19701,-19701,1,2,1)");
        jdbc.update("INSERT INTO member_wiki_range(member_id,book_id,limit_chapter_id) VALUES (-19701,-19701,-19701)");
        jdbc.update("INSERT INTO work_subscription(member_id,book_id) VALUES (-19701,-19701)");
        jdbc.update("INSERT INTO review(id,member_id,book_id,rating,content) VALUES (-19701,-19701,-19701,5,'리뷰 유지')");
        jdbc.update("INSERT INTO review_comment(id,review_id,member_id,content) VALUES (-19701,-19701,-19701,'댓글 유지')");
        jdbc.update("INSERT INTO board(id,type,name) VALUES (-19701,'TOPIC','계정 검사 게시판')");
        jdbc.update("INSERT INTO post(id,board_id,member_id,head,title,body,status,published_at) VALUES (-19701,-19701,-19701,'FREE','글 유지','본문 유지','PUBLISHED',UTC_TIMESTAMP()),(-19702,-19701,-19701,'FREE','','','DRAFT',NULL)");
        jdbc.update("INSERT INTO post_image(id,post_id,image_url,width,height,sort_order) VALUES (-19701,-19702,'/test.png',1,1,1)");
        jdbc.update("INSERT INTO purchase_product(id,book_id,chapter_id,price) VALUES (-19701,-19701,-19701,0)");
        jdbc.update("""
                INSERT INTO purchase(member_id,product_id,request_key,work_slug,content_type,title,image_url,chapter_id,chapter_title,price)
                VALUES (-19701,-19701,'19701000-0000-4000-8000-000000000001','account-work','WEBNOVEL','계정 검사 작품','/test.png',-19701,'첫 회',0)
                """);
    }

    private String passwordHash(long member) { return jdbc.queryForObject("SELECT password_hash FROM member WHERE id=?", String.class, member); }
    private String decode(Session session) { return new String(Base64.getDecoder().decode(session.cookie().substring(session.cookie().indexOf('=') + 1)), StandardCharsets.UTF_8); }
    @SuppressWarnings({"rawtypes", "unchecked"})
    private void persist(org.springframework.session.Session session) { ((SessionRepository) sessions).save(session); }
    private int count(String table, String where) { return jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE " + where, Integer.class); }
    private void assertCode(String code, HttpResponse<String> response) {
        assertEquals(400, response.statusCode(), response.body());
        assertEquals(code, mapper.readTree(response.body()).get("code").asString());
        assertFalse(response.body().contains(OLD)); assertFalse(response.body().contains(NEXT));
    }
    private void assertEnded(HttpResponse<String> response) {
        assertEquals(204, response.statusCode(), response.body()); assertTrue(response.body().isEmpty());
        assertTrue(response.headers().firstValue("Cache-Control").orElseThrow().contains("no-store"));
        assertTrue(response.headers().allValues("Set-Cookie").stream().anyMatch(cookie -> cookie.startsWith("MEMBER_SESSION=") && cookie.contains("Max-Age=0")));
    }
    private Session anonymous() throws Exception {
        var response = get("/api/auth/csrf", null);
        assertEquals(200, response.statusCode());
        return new Session(cookie(response), mapper.readTree(response.body()).get("token").asString());
    }
    private Session login(String email, String password) throws Exception {
        var response = loginAttempt(email, password, anonymous());
        assertEquals(204, response.statusCode(), response.body());
        String cookie = cookie(response);
        var csrf = get("/api/auth/csrf", new Session(cookie, null));
        return new Session(cookie, mapper.readTree(csrf.body()).get("token").asString());
    }
    private HttpResponse<String> loginAttempt(String email, String password, Session session) throws Exception {
        return send("POST", "/api/auth/login", session, "email=" + URLEncoder.encode(email, StandardCharsets.UTF_8)
                + "&password=" + URLEncoder.encode(password, StandardCharsets.UTF_8), "application/x-www-form-urlencoded");
    }
    private String cookie(HttpResponse<?> response) {
        String value = response.headers().allValues("Set-Cookie").stream().filter(c -> c.startsWith("MEMBER_SESSION=")).findFirst().orElseThrow().split(";", 2)[0];
        sessionIds.add(new String(Base64.getDecoder().decode(value.substring(value.indexOf('=') + 1)), StandardCharsets.UTF_8));
        return value;
    }
    private HttpResponse<String> json(String method, String path, Session session, Map<String, String> body) throws Exception {
        return send(method, path, session, mapper.writeValueAsString(body), "application/json");
    }
    private HttpResponse<String> get(String path, Session session) throws Exception { return send("GET", path, session, null, null); }
    private HttpResponse<String> send(String method, String path, Session session, String body, String type) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(15));
        if (session != null) {
            request.header("Cookie", session.cookie());
            if (session.csrf() != null) request.header("X-CSRF-TOKEN", session.csrf());
        }
        if (type != null) request.header("Content-Type", type);
        request.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(request.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }
}
