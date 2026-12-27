package com.mirro.config;

import com.mirro.ws.RedisBoardBroadcaster;
import java.nio.charset.StandardCharsets;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.PatternTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;

@Configuration
public class RedisPubSubConfig {

    private static final Logger log = LoggerFactory.getLogger(RedisPubSubConfig.class);

    @Bean
    public RedisMessageListenerContainer redisMessageListenerContainer(
        RedisConnectionFactory connectionFactory,
        RedisBoardBroadcaster broadcaster
    ) {
        RedisMessageListenerContainer container = new RedisMessageListenerContainer();
        container.setConnectionFactory(connectionFactory);
        container.setErrorHandler(ex -> log.warn("Redis pub/sub listener error: {}", ex.getMessage()));
        container.addMessageListener(
            (message, pattern) -> broadcaster.onRedisMessage(new String(message.getBody(), StandardCharsets.UTF_8)),
            new PatternTopic(RedisBoardBroadcaster.CHANNEL_PATTERN)
        );
        return container;
    }
}
