package com.mirro.repo;

import com.mirro.domain.BoardEventEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface BoardEventRepository extends JpaRepository<BoardEventEntity, Long> {

    @Query(
        value = "SELECT * FROM board_events WHERE board_id = :boardId AND payload->>'ai_batch_id' = :aiBatchId ORDER BY seq DESC",
        nativeQuery = true
    )
    List<BoardEventEntity> findByBoardIdAndAiBatchIdDesc(
        @Param("boardId") UUID boardId,
        @Param("aiBatchId") String aiBatchId
    );
}
