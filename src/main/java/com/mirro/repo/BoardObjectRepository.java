package com.mirro.repo;

import com.mirro.domain.BoardObjectEntity;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface BoardObjectRepository extends JpaRepository<BoardObjectEntity, UUID> {

    List<BoardObjectEntity> findByBoardIdOrderByCreatedAtAsc(UUID boardId);

    List<BoardObjectEntity> findByBoardIdAndVersionGreaterThanOrderByCreatedAtAsc(UUID boardId, long version);

    Optional<BoardObjectEntity> findByIdAndBoardId(UUID id, UUID boardId);
}
