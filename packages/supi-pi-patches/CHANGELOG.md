# Changelog

## [16.1.0]

- New package for prompt rules that correct recurring model mistakes with Pi's built-in tools. It takes over the `<shell>` system prompt section from `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review`: with `bash` active, the model learns whether `sed` is GNU sed (`sed -i 's/a/b/' file`) or BSD sed (`sed -i '' ...`). Install this package to keep the section in the main session; Agent Runs and Reviewer Sessions get it without it.
- With `bash` active, two rules name the situations in which models bypass Pi's file tools. The `read` rules gain: view several files or ranges with one `read` call per file or range in the same turn instead of one `bash` call that chains `cat`, `sed -n`, `head`, or `tail`. The `edit` rules gain: change existing files with `edit` instead of `sed -i`, `perl -pi`, or a replace script, except for the same mechanical change across many files. Agent Runs and Reviewer Sessions get both rules ([#705](https://github.com/mrclrchtr/supi/issues/705)).
