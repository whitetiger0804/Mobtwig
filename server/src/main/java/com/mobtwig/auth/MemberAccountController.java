package com.mobtwig.auth;

import java.util.Map;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** 쿠키·CSRF 인증 아래 계정 변경 요청을 연결합니다. */
@RestController
public class MemberAccountController {
    private final MemberAccountService accounts;
    private final AuthCookies cookies;

    public MemberAccountController(MemberAccountService accounts, AuthCookies cookies) {
        this.accounts = accounts;
        this.cookies = cookies;
    }

    @PostMapping(value = "/api/auth/password-reset", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> reset(@RequestBody Map<String, Object> input,
            HttpServletRequest request, HttpServletResponse response) {
        accounts.resetPassword(input);
        endCurrentSession(request, response);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @DeleteMapping(value = "/api/members/account", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> withdraw(Authentication authentication, @RequestBody Map<String, Object> input,
            HttpServletRequest request, HttpServletResponse response) {
        accounts.withdraw(authentication, input);
        endCurrentSession(request, response);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private void endCurrentSession(HttpServletRequest request, HttpServletResponse response) {
        var session = request.getSession(false);
        if (session != null) session.invalidate();
        SecurityContextHolder.clearContext();
        cookies.expireSession(request, response);
    }

    @ExceptionHandler(MemberAccountService.Failure.class)
    ResponseEntity<ErrorBody> invalid(MemberAccountService.Failure error) {
        return ResponseEntity.badRequest().cacheControl(CacheControl.noStore()).body(new ErrorBody(error.code));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ErrorBody> malformed() {
        return invalid(new MemberAccountService.Failure("INVALID_ACCOUNT_INPUT"));
    }

    public record ErrorBody(String code) { }
}
