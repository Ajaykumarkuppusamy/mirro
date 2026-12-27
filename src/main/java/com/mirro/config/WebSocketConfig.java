package com.mirro.config;

import com.mirro.ws.BoardWsHandler;
import com.mirro.ws.BoardWsHandshakeInterceptor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;

@Configuration
@EnableWebSocket
public class WebSocketConfig implements WebSocketConfigurer {

    private final BoardWsHandler boardWsHandler;
    private final BoardWsHandshakeInterceptor handshakeInterceptor;

    public WebSocketConfig(
        BoardWsHandler boardWsHandler,
        BoardWsHandshakeInterceptor handshakeInterceptor
    ) {
        this.boardWsHandler = boardWsHandler;
        this.handshakeInterceptor = handshakeInterceptor;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(boardWsHandler, "/ws/boards/{board_id}")
            .addInterceptors(handshakeInterceptor)
            .setAllowedOriginPatterns("*");
    }
}
