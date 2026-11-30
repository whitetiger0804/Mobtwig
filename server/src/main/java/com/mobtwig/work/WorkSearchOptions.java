package com.mobtwig.work;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.util.MultiValueMap;
import org.springframework.web.server.ResponseStatusException;

/** 공개 검색의 추가 조건을 검증하고 DB 조회에 사용할 값으로 변환합니다. */
public record WorkSearchOptions(@Nullable Long categoryId, String price, String sort,
        @Nullable LocalDate publishedFrom, @Nullable LocalDate publishedTo) {

    /**
     * 생략한 조건은 전체 카테고리·전체 가격·최신순·기간 제한 없음으로 처리합니다.
     * @param parameters 검색 요청의 쿼리 값입니다.
     * @return 검증을 마친 추가 검색 조건입니다.
     */
    public static WorkSearchOptions parse(MultiValueMap<String, String> parameters) {
        String category = single(parameters, "categoryId");
        Long categoryId = null;
        if (category != null) {
            if (!category.matches("[1-9][0-9]{0,18}")) {
                throw invalid("카테고리 식별자가 올바르지 않습니다.");
            }
            try {
                categoryId = Long.valueOf(category);
            } catch (NumberFormatException exception) {
                throw invalid("카테고리 식별자가 올바르지 않습니다.");
            }
        }
        String price = choice(parameters, "price", "all", List.of("all", "free", "paid"));
        String sort = choice(parameters, "sort", "latest", List.of("latest", "popular", "rating"));
        LocalDate from = date(single(parameters, "publishedFrom"));
        LocalDate to = date(single(parameters, "publishedTo"));
        if (from != null && to != null && from.isAfter(to)) {
            throw invalid("발행일 시작 날짜는 종료 날짜보다 늦을 수 없습니다.");
        }
        return new WorkSearchOptions(categoryId, price, sort, from, to);
    }

    private static @Nullable String single(MultiValueMap<String, String> parameters, String name) {
        List<String> values = parameters.get(name);
        if (values == null) return null;
        if (values.size() != 1) throw invalid("검색 조건은 각각 한 번만 지정하십시오.");
        return values.getFirst();
    }

    private static String choice(MultiValueMap<String, String> parameters, String name,
            String defaultValue, List<String> allowed) {
        String value = single(parameters, name);
        if (value == null) return defaultValue;
        if (!allowed.contains(value)) throw invalid("지원하지 않는 검색 조건입니다.");
        return value;
    }

    private static @Nullable LocalDate date(@Nullable String value) {
        if (value == null) return null;
        if (!value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) {
            throw invalid("발행일은 YYYY-MM-DD 형식으로 입력하십시오.");
        }
        try {
            LocalDate parsed = LocalDate.parse(value);
            if (parsed.getYear() < 1) throw invalid("발행일이 올바르지 않습니다.");
            return parsed;
        } catch (DateTimeParseException exception) {
            throw invalid("발행일이 올바르지 않습니다.");
        }
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
