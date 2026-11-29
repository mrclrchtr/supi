# Changelog

## [16.1.0]

- New package for prompt rules that correct recurring model mistakes with Pi's built-in tools. It takes over the `<shell>` system prompt section from `@mrclrchtr/supi-agent` and `@mrclrchtr/supi-review`: with `bash` active, the model learns whether `sed` is GNU sed (`sed -i 's/a/b/' file`) or BSD sed (`sed -i '' ...`). Install this package to keep the section in the main session; Agent Runs and Reviewer Sessions get it without it.
- With `bash` and the file tools active, the `bash` rules keep models from bypassing `read` and `edit`: never run `cat`, `head`, `tail`, `sed`, or `perl` on a file of the repository; view files only with `read` and change them only with `edit`. A script stays valid for one replacement rule applied unchanged across many files. With `codemode` active, its rules add that scripts never view or change files of the repository. Agent Runs and Reviewer Sessions get the rules for their tools ([#705](https://github.com/mrclrchtr/supi/issues/705)).
- With `bash` active, its rules gain three usage hints: no leading `cd` into the working directory, `jq` instead of `head` or `tail` for single-line JSON, and the `rg` behaviors that cost a retry (`--hidden`, exit code 1 without a match, `-h`, `-I`).
