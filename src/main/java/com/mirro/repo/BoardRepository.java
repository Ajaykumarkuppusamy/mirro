package com.mirro.repo;

import com.mirro.domain.BoardEntity;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface BoardRepository extends JpaRepository<BoardEntity, UUID> {
}
