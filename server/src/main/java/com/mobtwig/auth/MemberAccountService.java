package com.mobtwig.auth;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** 이메일 비밀번호 재설정·회원 익명화를 원자적으로 처리합니다. */
@Service
public class MemberAccountService {
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;

    public MemberAccountService(JdbcTemplate jdbc, PasswordEncoder passwords) {
        this.jdbc = jdbc;
        this.passwords = passwords;
    }

    /** 가입 이메일에 해당하는 활성 회원의 비밀번호를 변경합니다. */
    @Transactional
    public void resetPassword(Map<String, Object> input) {
        checkKeys(input, Set.of("email", "password", "passwordConfirmation"));
        String next = newPassword(input);
        String email = text(input, "email").strip().toLowerCase(Locale.ROOT);
        if (email.length() > 255 || !email.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+")) {
            throw new Failure("INVALID_EMAIL");
        }
        var members = jdbc.queryForList("SELECT id FROM member WHERE email=? AND status='ACTIVE' FOR UPDATE", Long.class, email);
        if (!members.isEmpty()) replacePassword(members.getFirst(), next);
    }

    /** 문서의 탈퇴 정책에 따라 개인 기록을 삭제하고 공개 활동의 작성자를 익명화합니다. */
    @Transactional
    public void withdraw(Authentication authentication, Map<String, Object> input) {
        checkKeys(input, Set.of("currentPassword"));
        checkCurrent(authentication, text(input, "currentPassword"));
        long member = Long.parseLong(authentication.getName());
        // 다른 회원의 찜 쓰기와 작품 잠금 순서를 맞춥니다.
        var wished = jdbc.queryForList("SELECT book_id FROM wishlist WHERE member_id=? ORDER BY book_id", Long.class, member);
        for (long book : wished) {
            jdbc.queryForObject("SELECT id FROM book WHERE id=? FOR UPDATE", Long.class, book);
            int removed = jdbc.update("DELETE FROM wishlist WHERE member_id=? AND book_id=?", member, book);
            jdbc.update("UPDATE book SET wishlist_count=wishlist_count-? WHERE id=?", removed, book);
        }
        for (String table : Set.of("member_reading_setting", "password_reset_token", "library_book", "reading_progress",
                "recent_view", "bookmark", "highlight", "member_wiki_range", "work_subscription")) {
            jdbc.update("DELETE FROM " + table + " WHERE member_id=?", member);
        }
        jdbc.update("DELETE FROM post WHERE member_id=? AND status='DRAFT'", member);
        jdbc.update("""
                UPDATE member SET status='WITHDRAWN',withdrawn_at=UTC_TIMESTAMP(),
                    email=?,nickname=NULL,password_hash=? WHERE id=?
                """, "withdrawn_" + member + "@invalid", passwords.encode(UUID.randomUUID().toString()), member);
        revokeSessions(member);
    }

    private void replacePassword(long member, String next) {
        jdbc.update("UPDATE member SET password_hash=? WHERE id=?", passwords.encode(next), member);
        jdbc.update("DELETE FROM password_reset_token WHERE member_id=?", member);
        revokeSessions(member);
    }

    private void revokeSessions(long member) {
        jdbc.update("DELETE FROM SPRING_SESSION WHERE PRINCIPAL_NAME=?", Long.toString(member));
    }

    private void checkCurrent(Authentication authentication, String current) {
        var hashes = jdbc.queryForList("SELECT password_hash FROM member WHERE id=? AND status='ACTIVE' FOR UPDATE", String.class, authentication.getName());
        if (hashes.isEmpty() || !(authentication.getPrincipal() instanceof CredentialPrincipal principal)
                || !principal.matchesVersion(hashes.getFirst())) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        if (current.isEmpty() || PasswordRules.invalidUnicode(current) || current.getBytes(StandardCharsets.UTF_8).length > 72
                || !passwords.matches(current, hashes.getFirst())) {
            throw new Failure("INVALID_CURRENT_PASSWORD");
        }
    }

    private static String newPassword(Map<String, Object> input) {
        String password = text(input, "password");
        String violation = PasswordRules.problemCode(password);
        if (violation != null) throw new Failure(violation);
        if (!password.equals(text(input, "passwordConfirmation"))) throw new Failure("PASSWORD_CONFIRMATION_MISMATCH");
        return password;
    }

    private static String text(Map<String, Object> input, String key) {
        return input.get(key) instanceof String value ? value : "";
    }

    private static void checkKeys(Map<String, Object> input, Set<String> allowed) {
        if (!allowed.containsAll(input.keySet())) throw new Failure("INVALID_ACCOUNT_INPUT");
    }

    /** 요청 원문과 계정 존재 여부를 응답하지 않는 입력 오류입니다. */
    static final class Failure extends RuntimeException {
        final String code;
        Failure(String code) { super(code); this.code = code; }
    }
}
