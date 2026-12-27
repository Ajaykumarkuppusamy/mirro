package com.mirro.config;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Forwards client-side SPA routes to index.html while leaving backend routes
 * (/api, /ws, /health, /actuator) and static assets untouched.
 */
@Controller
public class SpaForwardController {

    @GetMapping(value = {
        "/{p1:(?!api$|ws$|health$|actuator$|assets$|error$)[^\\.]+}",
        "/{p1:(?!api$|ws$|health$|actuator$|assets$|error$)[^\\.]+}/{p2:[^\\.]+}",
        "/{p1:(?!api$|ws$|health$|actuator$|assets$|error$)[^\\.]+}/{p2:[^\\.]+}/{p3:[^\\.]+}",
        "/{p1:(?!api$|ws$|health$|actuator$|assets$|error$)[^\\.]+}/{p2:[^\\.]+}/{p3:[^\\.]+}/{p4:[^\\.]+}"
    })
    public String forwardToIndex() {
        return "forward:/index.html";
    }
}
