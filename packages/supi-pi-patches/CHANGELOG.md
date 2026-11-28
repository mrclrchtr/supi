# Changelog

## [16.1.0]

- New package for prompt rules that correct recurring model mistakes with Pi's built-in tools. It takes over the `<shell>` system prompt section from `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review`: with `bash` active, the model learns whether `sed` is GNU sed (`sed -i 's/a/b/' file`) or BSD sed (`sed -i '' ...`). Install this package to keep the section in the main session; Agent Runs and Reviewer Sessions get it without it.
