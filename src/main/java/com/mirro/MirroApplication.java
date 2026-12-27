package com.mirro;

import com.mirro.config.EvalProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

@SpringBootApplication
@EnableConfigurationProperties(EvalProperties.class)
public class MirroApplication {

    public static void main(String[] args) {
        SpringApplication.run(MirroApplication.class, args);
    }
}
