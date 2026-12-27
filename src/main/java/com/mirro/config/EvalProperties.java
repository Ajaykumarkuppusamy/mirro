package com.mirro.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "mirro.eval")
public record EvalProperties(boolean hooksEnabled) {
}
