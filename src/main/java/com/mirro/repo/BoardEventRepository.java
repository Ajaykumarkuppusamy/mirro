package com.mirro.repo;

import com.mirro.domain.BoardEventEntity;
import org.springframework.data.jpa.repository.JpaRepository;

public interface BoardEventRepository extends JpaRepository<BoardEventEntity, Long> {
}
