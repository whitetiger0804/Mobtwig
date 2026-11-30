package com.mobtwig.wiki;

import java.sql.Statement;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** 작품별 설정집을 읽은 범위에 맞추어 반환하고 관리자 등록을 처리합니다. */
@Service
public class WikiService {
    private final JdbcTemplate jdbc;

    public WikiService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    /** 공개 전 회차는 제외하고 잠긴 항목에는 식별자·유형·공개 회차만 남깁니다. */
    @Transactional(readOnly = true)
    public View read(String slug, Long member) {
        Work work = work(slug, false);
        var chapters = chapters(work.key());
        Scope scope = scope(work.key(), member, chapters);
        var entries = entries(work.key()).stream()
                .filter(entry -> chapters.stream().anyMatch(chapter -> chapter.id().equals(entry.chapterId())))
                .toList();
        Set<String> open = entries.stream().filter(entry -> entry.revealChapterNumber() <= scope.chapterNumber())
                .map(Entry::id).collect(Collectors.toSet());
        var exposed = entries.stream().map(entry -> {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", entry.id()); item.put("type", entry.type());
            item.put("revealChapterNumber", entry.revealChapterNumber());
            if (open.contains(entry.id())) {
                item.put("name", entry.name()); item.put("subtype", entry.subtype()); item.put("tagline", entry.tagline());
                item.put("summary", entry.summary()); item.put("body", entry.body());
            }
            return item;
        }).toList();
        var relations = relations(work.key()).stream()
                .filter(relation -> open.contains(relation.fromEntryId()) && open.contains(relation.toEntryId())
                        && relation.revealChapterNumber() <= scope.chapterNumber()
                        && chapters.stream().anyMatch(chapter -> chapter.id().equals(relation.chapterId())))
                .map(relation -> new RelationView(relation.id(), relation.fromEntryId(), relation.toEntryId(),
                        relation.label(), relation.revealChapterNumber())).toList();
        return new View(work.view(), scope, chapters, exposed, relations);
    }

    /** 수동 범위만 저장하며 독서 위치·최대 도달 회차·소장 정보는 변경하지 않습니다. */
    @Transactional
    public View setRange(long member, String slug, Long chapter) {
        lockMember(member);
        Work work = work(slug, false);
        if (chapter == null) {
            jdbc.update("DELETE FROM member_wiki_range WHERE member_id = ? AND book_id = ?", member, work.key());
        } else {
            requirePublishedChapter(work.key(), chapter);
            jdbc.update("""
                    INSERT INTO member_wiki_range(member_id, book_id, limit_chapter_id) VALUES(?,?,?)
                    ON DUPLICATE KEY UPDATE limit_chapter_id = ?, updated_at = CURRENT_TIMESTAMP
                    """, member, work.key(), chapter, chapter);
        }
        return read(slug, member);
    }

    /** 관리자는 항목 본문을 포함한 편집 자료와 선택 가능한 공개 회차를 받습니다. */
    @Transactional(readOnly = true)
    public AdminView admin(String slug) {
        Work work = work(slug, true);
        return new AdminView(work.view(), chapters(work.key()), entries(work.key()), relations(work.key()));
    }

    /** 공개 회차와 작품 내부 고유 이름을 확인한 뒤 항목을 등록·수정합니다. */
    @Transactional
    public Id saveEntry(String slug, Long id, EntryInput input) {
        Work work = lockWork(slug);
        requirePublishedChapter(work.key(), input.chapterId());
        if (id == null) {
            long created = insert("""
                    INSERT INTO wiki_entry(book_id,reveal_chapter_id,type,subtype,name,tagline,summary,body)
                    VALUES(?,?,?,?,?,?,?,?)
                    """, work.key(), input.chapterId(), input.type(), input.subtype(), input.name(), input.tagline(), input.summary(), input.body());
            return new Id(Long.toString(created));
        }
        requireEntry(work.key(), id);
        jdbc.update("""
                UPDATE wiki_entry SET reveal_chapter_id=?,type=?,subtype=?,name=?,tagline=?,summary=?,body=?
                WHERE id=? AND book_id=?
                """, input.chapterId(), input.type(), input.subtype(), input.name(), input.tagline(), input.summary(), input.body(), id, work.key());
        return new Id(Long.toString(id));
    }

    /** 항목의 관계를 먼저 정리한 뒤 항목 자체를 삭제합니다. */
    @Transactional
    public void deleteEntry(String slug, long id) {
        Work work = lockWork(slug);
        requireEntry(work.key(), id);
        jdbc.update("DELETE FROM wiki_relation WHERE book_id=? AND (from_entry_id=? OR to_entry_id=?)", work.key(), id, id);
        jdbc.update("DELETE FROM wiki_entry WHERE id=? AND book_id=?", id, work.key());
    }

    /** 같은 작품의 서로 다른 항목만 관계로 연결합니다. */
    @Transactional
    public Id saveRelation(String slug, Long id, RelationInput input) {
        Work work = lockWork(slug);
        requireEntry(work.key(), input.fromEntryId());
        requireEntry(work.key(), input.toEntryId());
        requirePublishedChapter(work.key(), input.chapterId());
        if (input.fromEntryId() == input.toEntryId()) throw invalid();
        if (id == null) {
            return new Id(Long.toString(insert("""
                    INSERT INTO wiki_relation(book_id,from_entry_id,to_entry_id,reveal_chapter_id,label) VALUES(?,?,?,?,?)
                    """, work.key(), input.fromEntryId(), input.toEntryId(), input.chapterId(), input.label())));
        }
        requireRelation(work.key(), id);
        jdbc.update("""
                UPDATE wiki_relation SET from_entry_id=?,to_entry_id=?,reveal_chapter_id=?,label=? WHERE id=? AND book_id=?
                """, input.fromEntryId(), input.toEntryId(), input.chapterId(), input.label(), id, work.key());
        return new Id(Long.toString(id));
    }

    @Transactional
    public void deleteRelation(String slug, long id) {
        Work work = lockWork(slug);
        requireRelation(work.key(), id);
        jdbc.update("DELETE FROM wiki_relation WHERE id=? AND book_id=?", id, work.key());
    }

    private Work work(String slug, boolean admin) {
        return jdbc.query("SELECT id,slug,title,content_type,cover_image_url FROM book WHERE slug=?"
                + (admin ? "" : " AND publish_status='PUBLISHED'"), (row, index) -> new Work(row.getLong("id"),
                row.getString("slug"), row.getString("title"), kind(row.getString("content_type")), row.getString("cover_image_url")), slug)
                .stream().findFirst().orElseThrow(WikiService::missing);
    }

    private Work lockWork(String slug) {
        if (jdbc.queryForList("SELECT id FROM book WHERE slug=? FOR UPDATE", Long.class, slug).isEmpty()) throw missing();
        return work(slug, true);
    }

    private void lockMember(long member) {
        if (jdbc.queryForList("SELECT id FROM member WHERE id=? AND status='ACTIVE' FOR UPDATE", Long.class, member).isEmpty())
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "로그인이 필요합니다.");
    }

    private List<Chapter> chapters(long book) {
        return jdbc.query("SELECT id,chapter_no,title FROM chapter WHERE book_id=? AND published_at<=? ORDER BY chapter_no",
                (row, index) -> new Chapter(row.getString("id"), row.getInt("chapter_no"), row.getString("title")), book, Timestamp.from(Instant.now()));
    }

    private Scope scope(long book, Long member, List<Chapter> chapters) {
        if (member == null) return new Scope("automatic", null, 0, 0);
        var manual = jdbc.queryForList("""
                SELECT c.chapter_no FROM member_wiki_range r JOIN chapter c ON c.id=r.limit_chapter_id
                WHERE r.member_id=? AND r.book_id=?
                """, Integer.class, member, book);
        var progress = jdbc.queryForList("""
                SELECT c.chapter_no FROM reading_progress p JOIN chapter c ON c.id=COALESCE(p.max_chapter_id,p.chapter_id)
                WHERE p.member_id=? AND p.book_id=?
                """, Integer.class, member, book);
        int read = progress.isEmpty() ? 0 : progress.getFirst();
        int limit = manual.isEmpty() ? read : manual.getFirst();
        // 공개가 취소된 회차의 제목이나 번호는 범위 응답에도 포함하지 않습니다.
        Chapter effective = chapters.stream().filter(chapter -> chapter.number() <= limit).reduce((a, b) -> b).orElse(null);
        int visibleRead = chapters.stream().filter(chapter -> chapter.number() <= read).mapToInt(Chapter::number).max().orElse(0);
        return new Scope(manual.isEmpty() ? "automatic" : "manual", effective == null ? null : effective.id(),
                effective == null ? 0 : effective.number(), visibleRead);
    }

    private List<Entry> entries(long book) {
        return jdbc.query("""
                SELECT e.*,c.chapter_no FROM wiki_entry e JOIN chapter c ON c.id=e.reveal_chapter_id
                WHERE e.book_id=? ORDER BY c.chapter_no,e.id
                """, (row, index) -> new Entry(row.getString("id"), row.getString("type"), row.getString("reveal_chapter_id"),
                row.getInt("chapter_no"), row.getString("name"), row.getString("subtype"), row.getString("tagline"),
                row.getString("summary"), row.getString("body")), book);
    }

    private List<Relation> relations(long book) {
        return jdbc.query("""
                SELECT r.*,c.chapter_no FROM wiki_relation r JOIN chapter c ON c.id=r.reveal_chapter_id
                WHERE r.book_id=? ORDER BY r.id
                """, (row, index) -> new Relation(row.getString("id"), row.getString("from_entry_id"), row.getString("to_entry_id"),
                row.getString("reveal_chapter_id"), row.getInt("chapter_no"), row.getString("label")), book);
    }

    private void requirePublishedChapter(long book, long chapter) {
        if (jdbc.queryForList("SELECT id FROM chapter WHERE id=? AND book_id=? AND published_at<=? FOR SHARE", Long.class,
                chapter, book, Timestamp.from(Instant.now())).isEmpty()) throw invalid();
    }

    private void requireEntry(long book, long id) {
        if (jdbc.queryForList("SELECT id FROM wiki_entry WHERE id=? AND book_id=?", Long.class, id, book).isEmpty()) throw missing();
    }

    private void requireRelation(long book, long id) {
        if (jdbc.queryForList("SELECT id FROM wiki_relation WHERE id=? AND book_id=?", Long.class, id, book).isEmpty()) throw missing();
    }

    private long insert(String sql, Object... values) {
        var key = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            var statement = connection.prepareStatement(sql, Statement.RETURN_GENERATED_KEYS);
            for (int index = 0; index < values.length; index++) statement.setObject(index + 1, values[index]);
            return statement;
        }, key);
        return key.getKey().longValue();
    }

    static ResponseStatusException invalid() { return new ResponseStatusException(HttpStatus.BAD_REQUEST, "항목·공개 회차·입력값을 확인하십시오."); }
    private static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND, "작품 또는 설정집 항목을 찾을 수 없습니다."); }
    private static String kind(String kind) { return switch (kind) { case "BOOK" -> "book"; case "MAGAZINE" -> "magazine"; case "WEBNOVEL" -> "novel"; default -> throw new IllegalStateException("알 수 없는 작품 유형입니다."); }; }

    private record Work(long key, String id, String title, String kind, String imageUrl) { WorkView view() { return new WorkView(id, title, kind, imageUrl); } }
    public record WorkView(String id, String title, String kind, String imageUrl) { }
    public record Chapter(String id, int number, String title) { }
    public record Scope(String mode, String chapterId, int chapterNumber, int readChapterNumber) { }
    public record Entry(String id, String type, String chapterId, int revealChapterNumber, String name, String subtype, String tagline, String summary, String body) { }
    public record Relation(String id, String fromEntryId, String toEntryId, String chapterId, int revealChapterNumber, String label) { }
    public record RelationView(String id, String fromEntryId, String toEntryId, String label, int revealChapterNumber) { }
    public record View(WorkView work, Scope scope, List<Chapter> chapters, List<Map<String, Object>> entries, List<RelationView> relations) { }
    public record AdminView(WorkView work, List<Chapter> chapters, List<Entry> entries, List<Relation> relations) { }
    public record EntryInput(long chapterId, String type, String name, String subtype, String tagline, String summary, String body) { }
    public record RelationInput(long fromEntryId, long toEntryId, long chapterId, String label) { }
    public record Id(String id) { }
}
