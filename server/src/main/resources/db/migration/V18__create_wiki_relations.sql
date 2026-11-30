-- 같은 작품의 항목·공개 회차만 관계도로 연결합니다.
ALTER TABLE wiki_entry ADD CONSTRAINT uk_wiki_entry_id_book UNIQUE (id, book_id);

CREATE TABLE wiki_relation (
    id BIGINT NOT NULL AUTO_INCREMENT,
    book_id BIGINT NOT NULL,
    from_entry_id BIGINT NOT NULL,
    to_entry_id BIGINT NOT NULL,
    reveal_chapter_id BIGINT NOT NULL,
    label VARCHAR(100) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    CONSTRAINT uk_wiki_relation_pair UNIQUE (from_entry_id, to_entry_id),
    CONSTRAINT fk_wiki_relation_book FOREIGN KEY (book_id) REFERENCES book (id) ON DELETE RESTRICT,
    CONSTRAINT fk_wiki_relation_from FOREIGN KEY (from_entry_id, book_id) REFERENCES wiki_entry (id, book_id) ON DELETE RESTRICT,
    CONSTRAINT fk_wiki_relation_to FOREIGN KEY (to_entry_id, book_id) REFERENCES wiki_entry (id, book_id) ON DELETE RESTRICT,
    CONSTRAINT fk_wiki_relation_reveal FOREIGN KEY (reveal_chapter_id, book_id) REFERENCES chapter (id, book_id) ON DELETE RESTRICT,
    CONSTRAINT ck_wiki_relation_distinct CHECK (from_entry_id <> to_entry_id),
    CONSTRAINT ck_wiki_relation_label CHECK (CHAR_LENGTH(TRIM(label)) >= 1)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci;
