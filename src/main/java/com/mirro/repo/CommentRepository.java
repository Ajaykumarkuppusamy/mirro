package com.mirro.repo;

import com.mirro.domain.CommentEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CommentRepository extends JpaRepository<CommentEntity, UUID> {

    List<CommentEntity> findByBoardIdOrderByCreatedAtDesc(UUID boardId);
}
