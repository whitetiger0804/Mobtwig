package com.mobtwig;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Objects;
import com.atlassian.oai.validator.OpenApiInteractionValidator;
import com.atlassian.oai.validator.model.Request;
import com.atlassian.oai.validator.model.SimpleResponse;
import io.swagger.v3.core.util.Json;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.parser.OpenAPIV3Parser;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ContextConfiguration;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

/** 전용 MySQL과 실제 HTTP로 공개 검색 및 OpenAPI 계약을 확인합니다. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "mobtwig.admin.bootstrap-enabled=false")
@ContextConfiguration(initializers = CatalogApiTest.TestDatabaseOnly.class)
class WorkSearchApiTest {
    private static final String BOOK_IDS = "-96001,-96002,-96003,-96004,-96005,-96006";
    private static OpenApiInteractionValidator validator;
    private static OpenAPI specification;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ObjectMapper mapper;
    @Value("${local.server.port}") private int port;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    @BeforeAll
    static void prepareContract() throws Exception {
        String document = new ClassPathResource("static/openapi.yaml")
                .getContentAsString(Objects.requireNonNull(StandardCharsets.UTF_8));
        var parsed = new OpenAPIV3Parser().readContents(document);
        assertTrue(parsed.getMessages().isEmpty(), () -> parsed.getMessages().toString());
        specification = parsed.getOpenAPI();
        validator = OpenApiInteractionValidator.createForInlineApiSpecification(document).build();
    }

    @BeforeEach
    void prepare() {
        cleanup();
        assertEquals(0L, jdbc.queryForObject("SELECT COUNT(*) FROM book", Long.class),
                "시험 DB에 다른 작품이 있어 검색 검증을 중단합니다.");
        jdbc.update("""
                INSERT INTO author(id,name) VALUES(-96101,'검색검증 김과학'),(-96102,'검색검증 이과학')
                """);
        jdbc.update("""
                INSERT INTO book(id,content_type,slug,title,publisher,cover_image_url,published_date,publish_status) VALUES
                (-96001,'BOOK','search-science','과학 입문','모북출판','/media/도서/과학 표지.png','2026-01-03','PUBLISHED'),
                (-96002,'MAGAZINE','search-magazine','과학 월간','다른출판','/media/magazine.png','2026-01-02','PUBLISHED'),
                (-96003,'WEBNOVEL','search-novel','도시의 밤','북빛출판','/media/novel.png','2026-01-01','PUBLISHED'),
                (-96004,'BOOK','search-private','과학 비밀','모북출판','/media/private.png','2026-02-01','HIDDEN'),
                (-96005,'BOOK','search-literal','100% 자바_입문!, 실전','예시출판','/media/literal.png','2025-01-01','PUBLISHED'),
                (-96006,'BOOK','search-other','100점 자바X입문','예시출판','/media/other.png','2025-01-01','PUBLISHED')
                """);
        jdbc.update("""
                INSERT INTO book_author(book_id,author_id) VALUES
                (-96001,-96101),(-96001,-96102),(-96003,-96101),(-96004,-96101)
                """);
        jdbc.update("INSERT INTO genre(id,name) VALUES(-96201,'판타지'),(-96202,'로맨스'),(-96203,'현대판타지'),(-96204,'특수%_!')");
        jdbc.update("""
                INSERT INTO book_genre(book_id,genre_id) VALUES
                (-96001,-96201),(-96001,-96203),(-96003,-96201),(-96003,-96202),(-96004,-96201),(-96005,-96204)
                """);
        jdbc.update("INSERT INTO category(id,name,display_order) VALUES(96801,'검색검증 과학',20),(96802,'검색검증 문학',10)");
        jdbc.update("INSERT INTO book_category(book_id,category_id) VALUES(-96001,96801),(-96001,96802),(-96003,96802),(-96004,96801)");
    }

    @AfterEach
    void cleanup() {
        String database = jdbc.queryForObject("SELECT DATABASE()", String.class);
        assertTrue(database != null && (database.equals("mobtwig_ci") || database.matches("[A-Za-z0-9_]+_test")));
        jdbc.update("DELETE FROM book_stat_daily WHERE book_id IN (" + BOOK_IDS + ")");
        jdbc.update("DELETE FROM purchase_product WHERE book_id IN (" + BOOK_IDS + ")");
        jdbc.update("DELETE FROM chapter WHERE book_id IN (" + BOOK_IDS + ")");
        jdbc.update("DELETE FROM book_author WHERE book_id IN (" + BOOK_IDS + ")");
        jdbc.update("DELETE FROM book_genre WHERE book_id IN (" + BOOK_IDS + ")");
        jdbc.update("DELETE FROM book_category WHERE book_id IN (" + BOOK_IDS + ")");
        jdbc.update("DELETE FROM book WHERE id IN (" + BOOK_IDS + ")");
        jdbc.update("DELETE FROM author WHERE id IN (-96101,-96102)");
        jdbc.update("DELETE FROM genre WHERE id IN (-96201,-96202,-96203,-96204)");
        jdbc.update("DELETE FROM category WHERE id IN (96801,96802)");
    }

    @Test
    void searchesTitlesAuthorsAndPublishersWithoutDuplicateWorks() throws Exception {
        var response = search("과", "all");
        assertEquals(List.of("search-science", "search-magazine", "search-novel"), ids(results(response)));
        assertEquals(List.of("search-science", "search-novel"), ids(results(search("김과학", "all"))));
        var science = results(search("모북출", "all"));
        assertEquals(List.of("search-science"), ids(science));
        assertEquals("과학 입문", science.path(0).path("title").asString());
        assertEquals("/media/도서/과학 표지.png", science.path(0).path("imageUrl").asString());
        assertEquals("book", science.path(0).path("kind").asString());
    }

    @Test
    void combinesGenreWithQueryAndKindWithoutDuplicatesOrGenrelessWorks() throws Exception {
        assertEquals(List.of("search-science", "search-novel"), ids(results(search("과학", "all", "판타지"))));
        assertEquals(List.of("search-novel"), ids(results(search("과학", "novel", "판타지"))));
        assertEquals(List.of("search-science"), ids(results(search("과학", "book", "현대판타지"))));
        assertEquals(List.of("search-science", "search-novel"), ids(results(search("과학", "all", " \u00A0판타지\uFEFF "))));
        assertEquals(List.of("search-science", "search-magazine", "search-novel"), ids(results(search("과학", "all"))));
        assertEquals(List.of(), ids(results(search("과학", "magazine", "판타지"))));
    }

    @Test
    void matchesLiteralGenreNamesAndReturnsEmptyForUnknownNames() throws Exception {
        assertEquals(List.of("search-literal"), ids(results(search("자바", "all", "특수%_!"))));
        assertEquals(List.of(), ids(results(search("자바", "all", "%"))));
        assertEquals(List.of(), ids(results(search("과학", "novel", "등록되지 않은 장르"))));
        for (String genre : List.of("", " \u00A0\uFEFF ", "😀".repeat(51))) {
            assertEquals(List.of(), ids(results(search("과학", "all", genre))));
        }
        assertEquals(List.of("search-science", "search-novel"), ids(results(get("/works?query=" + encode("과학")
                + "&genre=" + encode("판타지") + "&genre=" + encode("로맨스")))));
    }

    @Test
    void filtersKindsAndDefaultsToAllKinds() throws Exception {
        for (var pair : List.of(List.of("book", "search-science"), List.of("magazine", "search-magazine"),
                List.of("novel", "search-novel"))) {
            assertEquals(List.of(pair.get(1)), ids(results(search("과학", pair.get(0)))));
        }
        assertEquals(3, results(get("/works?query=" + encode("과학"))).size());
        assertEquals(3, results(search(" \u00A0과학\uFEFF ", "all")).size());
    }

    @Test
    void excludesEveryNonPublicStatusIncludingAuthorMatches() throws Exception {
        for (String status : List.of("DRAFT", "PENDING_REVIEW", "REJECTED", "HIDDEN")) {
            jdbc.update("UPDATE book SET publish_status=? WHERE id=-96004", status);
            assertEquals(3, results(search("과학", "all")).size());
        }
        jdbc.update("UPDATE book SET publish_status='PUBLISHED' WHERE id=-96004");
        assertEquals(4, results(search("과학", "all")).size());
    }

    @Test
    void treatsSqlWildcardsAndCommaAsLiteralSearchCharacters() throws Exception {
        for (String query : List.of("%", "_", "!", "입문!, 실전")) {
            assertEquals(List.of("search-literal"), ids(results(search(query, "all"))), query);
        }
        assertEquals(0, results(search("' OR 1=1 --", "all")).size());
    }

    @Test
    void returnsAnEmptyArrayAndUsesDatabaseCaseInsensitiveMatching() throws Exception {
        assertEquals("[]", get("/works?query=not-found-search-104").body());
        jdbc.update("UPDATE book SET title='Java 실전' WHERE id=-96001");
        assertEquals(List.of("search-science"), ids(results(search("jAvA", "all"))));
    }

    @Test
    void ordersEqualPublicationDatesByDescendingDatabaseId() throws Exception {
        jdbc.update("UPDATE book SET published_date='2026-01-01' WHERE id IN (-96001,-96002,-96003)");
        assertEquals(List.of("search-science", "search-magazine", "search-novel"), ids(results(search("과학", "all"))));
    }

    @Test
    void returnsDatabaseCategoriesInDisplayOrderWithStringIdentifiers() throws Exception {
        var response = get("/works/search-filters");
        assertEquals(200, response.statusCode(), response.body());
        var categories = mapper.readTree(response.body()).path("categories").valueStream()
                .filter(category -> List.of("96801", "96802").contains(category.path("id").asString())).toList();
        assertEquals(List.of("96802", "96801"), categories.stream().map(category -> category.path("id").asString()).toList());
        assertEquals(List.of("검색검증 문학", "검색검증 과학"), categories.stream().map(category -> category.path("name").asString()).toList());
        assertTrue(categories.stream().allMatch(category -> category.path("id").isString()));
    }

    @Test
    void combinesCategoryDatesKindAndGenreAndIncludesBothDateBoundaries() throws Exception {
        String path = "/works?query=" + encode("과학") + "&categoryId=96802&genre=" + encode("판타지");
        assertEquals(List.of("search-science", "search-novel"), ids(results(get(path))));
        assertEquals(List.of("search-novel"), ids(results(get(path + "&kind=novel"))));
        assertEquals(List.of("search-science", "search-novel"), ids(results(get(path + "&publishedFrom=2026-01-01&publishedTo=2026-01-03"))));
        assertEquals(List.of("search-science"), ids(results(get(path + "&publishedFrom=2026-01-03&publishedTo=2026-01-03"))));
        assertEquals(List.of("search-novel"), ids(results(get(path + "&publishedTo=2026-01-01"))));
        assertEquals(List.of(), ids(results(get(path + "&publishedFrom=2026-01-04"))));
        assertEquals(List.of(), ids(results(get("/works?query=" + encode("과학") + "&categoryId=96803"))));
        jdbc.update("UPDATE book SET published_date=NULL WHERE id=-96003");
        assertEquals(List.of("search-science", "search-novel"), ids(results(get(path))));
        assertEquals(List.of("search-science"), ids(results(get(path + "&publishedFrom=2026-01-01"))));
    }

    @Test
    void classifiesOnlyPublicPaidProductsAndTreatsUnconfiguredOrZeroProductsAsFree() throws Exception {
        jdbc.update("INSERT INTO purchase_product(book_id,price) VALUES(-96001,5000),(-96002,0)");
        jdbc.update("""
                INSERT INTO chapter(id,book_id,chapter_no,title,published_at) VALUES
                (-96301,-96003,1,'무료 회차',CURRENT_TIMESTAMP - INTERVAL 1 DAY),
                (-96302,-96003,2,'예약 유료 회차',CURRENT_TIMESTAMP + INTERVAL 1 DAY),
                (-96303,-96003,3,'미공개 회차',NULL)
                """);
        jdbc.update("INSERT INTO purchase_product(book_id,chapter_id,price) VALUES(-96003,-96301,0),(-96003,-96302,100),(-96003,-96303,100)");
        String path = "/works?query=" + encode("과학");
        assertEquals(List.of("search-science"), ids(results(get(path + "&price=paid"))));
        assertEquals(List.of("search-magazine", "search-novel"), ids(results(get(path + "&price=free"))));
        assertEquals(List.of("search-literal", "search-other"), ids(results(get("/works?query=" + encode("자바") + "&price=free"))));
        jdbc.update("UPDATE chapter SET published_at=CURRENT_TIMESTAMP - INTERVAL 1 DAY WHERE id=-96302");
        assertEquals(List.of("search-science", "search-novel"), ids(results(get(path + "&price=paid"))));
        assertEquals(List.of("search-magazine"), ids(results(get(path + "&price=free"))));
        assertEquals(List.of("search-novel"), ids(results(get(path + "&price=paid&kind=novel&categoryId=96802"))));
    }

    @Test
    void sortsByWishlistAndRatingWithoutChangingTheDefaultLatestOrder() throws Exception {
        jdbc.update("UPDATE book SET wishlist_count=3,average_rating=3.0 WHERE id=-96001");
        jdbc.update("UPDATE book SET wishlist_count=7,average_rating=2.0 WHERE id=-96002");
        jdbc.update("UPDATE book SET wishlist_count=3,average_rating=5.0 WHERE id=-96003");
        String path = "/works?query=" + encode("과학");
        assertEquals(List.of("search-science", "search-magazine", "search-novel"), ids(results(get(path))));
        assertEquals(ids(results(get(path))), ids(results(get(path + "&sort=latest"))));
        assertEquals(List.of("search-magazine", "search-novel", "search-science"), ids(results(get(path + "&sort=popular"))));
        assertEquals(List.of("search-novel", "search-science", "search-magazine"), ids(results(get(path + "&sort=rating"))));
        jdbc.update("UPDATE book SET average_rating=5.0,published_date='2026-01-01' WHERE id IN (-96001,-96002,-96003)");
        assertEquals(List.of("search-science", "search-magazine", "search-novel"), ids(results(get(path + "&sort=rating"))));
    }

    @Test
    void rejectsInvalidOrRepeatedAdditionalConditions() throws Exception {
        for (String condition : List.of("categoryId=", "categoryId=-1", "categoryId=0", "categoryId=abc",
                "categoryId=9999999999999999999", "price=", "price=unknown", "sort=", "sort=oldest",
                "publishedFrom=", "publishedFrom=0000-01-01", "publishedFrom=2026-02-30", "publishedTo=2026-2-01",
                "publishedFrom=2026-10-01&publishedTo=2026-01-01", "categoryId=1&categoryId=1",
                "price=all&price=paid", "sort=latest&sort=popular", "publishedFrom=2026-01-01&publishedFrom=2026-01-01",
                "publishedTo=2026-01-01&publishedTo=2026-01-01")) {
            assertEquals(400, get("/works?query=a&" + condition).statusCode(), condition);
        }
        assertEquals(200, get("/works?query=a&publishedFrom=2024-02-29&publishedTo=2024-02-29").statusCode());
    }

    @Test
    void rejectsMissingBlankRepeatedOversizedOrUnsupportedConditions() throws Exception {
        for (String parameters : List.of("", "query=", "query=" + encode(" \u00A0\uFEFF "),
                "query=a&query=b", "query=a&kind=", "query=a&kind=other", "query=a&kind=book&kind=book",
                "query=" + encode("😀".repeat(201)))) {
            assertEquals(400, get("/works?" + parameters).statusCode(), parameters);
        }
        assertEquals(0, results(search("😀".repeat(200), "all")).size());
        assertEquals(0, results(search("a", "all", "😀".repeat(50))).size());
    }

    @Test
    void doesNotChangeViewCountsOrReaderRecordsAndAllowsPublicCors() throws Exception {
        for (String table : List.of("book_stat_daily", "recent_view", "reading_progress")) {
            long before = Objects.requireNonNull(jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class));
            results(search("과학", "all"));
            assertEquals(before, jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class));
        }
        assertEquals(0L, jdbc.queryForObject("SELECT SUM(view_count) FROM book WHERE id IN (" + BOOK_IDS + ")", Long.class));
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/works?query=a"))
                .header("Origin", "http://localhost:8081").GET().build();
        var response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertEquals(200, response.statusCode());
        assertEquals("*", response.headers().firstValue("Access-Control-Allow-Origin").orElseThrow());
    }

    @Test
    void rejectsBrokenPublicMetadataInsteadOfReturningPartialResults() throws Exception {
        jdbc.update("UPDATE book SET cover_image_url=NULL WHERE id=-96001");
        assertEquals(500, search("과학", "all").statusCode());
    }

    @Test
    void validatesThePublishedFoundAndEmptyExamples() throws Exception {
        var examples = specification.getPaths().get("/works").getGet().getResponses().get("200")
                .getContent().get("application/json").getExamples();
        assertEquals(2, examples.size());
        for (var example : examples.values()) validate(Json.mapper().writeValueAsString(example.getValue()));
    }

    private HttpResponse<String> search(String query, String kind) throws Exception {
        return get("/works?query=" + encode(query) + "&kind=" + encode(kind));
    }

    private HttpResponse<String> search(String query, String kind, String genre) throws Exception {
        return get("/works?query=" + encode(query) + "&kind=" + encode(kind) + "&genre=" + encode(genre));
    }

    private HttpResponse<String> get(String path) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .timeout(Duration.ofSeconds(10)).GET().build();
        return http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private JsonNode results(HttpResponse<String> response) {
        assertEquals(200, response.statusCode(), response.body());
        validate(response.body());
        return mapper.readTree(response.body());
    }

    private static List<String> ids(JsonNode results) {
        return results.valueStream().map(value -> value.path("id").asString()).toList();
    }

    private static void validate(String body) {
        var report = validator.validateResponse("/works", Request.Method.GET,
                SimpleResponse.Builder.ok().withContentType("application/json").withBody(body).build());
        assertFalse(report.hasErrors(), () -> report.getMessages().toString());
    }
}
