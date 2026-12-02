export const toolDescription =
  "Search the public web and return source titles, URLs, and source excerpts for current or external information. It does not generate an answer.";

export const promptSnippet = "search public web sources";

export const promptGuidelines = [
  "Use web_search to find external sources when the workspace and tools such as issue trackers, discussions, or other CLIs cannot answer, e.g. current facts, news, best practices, standards and specs, compatibility, or unfamiliar errors. For the docs of one specific library, framework, SDK, or tool, prefer web_docs_search.",
];
