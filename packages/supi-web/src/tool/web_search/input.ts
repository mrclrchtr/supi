import type { Static } from "typebox";
import { Type } from "typebox";

/** Short freshness filters accepted by the Brave context service. */
export const WEB_SEARCH_FRESHNESS_CODES = ["pd", "pw", "pm", "py"] as const;

/** Rolling publication windows for providers without Brave's short codes. */
export const WEB_SEARCH_FRESHNESS_DAYS: Record<
  (typeof WEB_SEARCH_FRESHNESS_CODES)[number],
  number
> = {
  pd: 1,
  pw: 7,
  pm: 31,
  py: 365,
};

/** Highest accepted `maxResults`; the provider returns at most 20 URLs by default. */
export const WEB_SEARCH_MAX_RESULTS = 20;

/** Highest number of entries in `domains`. */
export const WEB_SEARCH_MAX_DOMAINS = 10;

/** One DNS label: letters, digits, and inner hyphens, at most 63 characters. */
const DOMAIN_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

/** A bare host name with at least two labels, such as `eur-lex.europa.eu`. */
const DOMAIN_PATTERN = new RegExp(`^(?=.{1,253}$)${DOMAIN_LABEL}(?:\\.${DOMAIN_LABEL})+$`);

/** Parameter schema for web_search. */
export const webSearchParameters = Type.Object(
  {
    query: Type.String({
      minLength: 1,
      description: "Search terms or a question for the public web",
    }),
    freshness: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "Freshness filter: pd (24 hours), pw (7 days), pm (31 days), py (365 days), or an ordered YYYY-MM-DDtoYYYY-MM-DD range, by page publication or modification date.",
      }),
    ),
    maxResults: Type.Optional(
      Type.Integer({
        minimum: 1,
        maximum: WEB_SEARCH_MAX_RESULTS,
        description: `Maximum number of sources to return; default ${WEB_SEARCH_MAX_RESULTS}.`,
      }),
    ),
    domains: Type.Optional(
      Type.Array(Type.String({ minLength: 1, description: "Host name without scheme or path" }), {
        minItems: 1,
        maxItems: WEB_SEARCH_MAX_DOMAINS,
        description:
          "Return only sources from these domains and their subdomains, e.g. official docs, standards bodies, or statutes.",
      }),
    ),
  },
  { additionalProperties: false },
);

/** Input type for web_search. */
export type WebSearchInput = Static<typeof webSearchParameters>;

/** Input after runtime validation. */
export interface ValidWebSearchInput {
  query: string;
  freshness?: string;
  maxResults?: number;
  /** Lowercase, deduplicated host names. */
  domains?: string[];
}

/** Validate tool input used by direct callers as well as Pi. */
export function validateWebSearchInput(params: unknown): ValidWebSearchInput {
  if (!isRecord(params)) throw new Error("web_search input must be an object");

  const query = typeof params.query === "string" ? params.query.trim() : "";
  if (!query) throw new Error("'query' parameter is required");

  const freshness = params.freshness;
  if (freshness !== undefined) {
    if (typeof freshness !== "string" || !isValidFreshness(freshness)) {
      throw new Error(
        "'freshness' must be pd, pw, pm, py, or an ordered YYYY-MM-DDtoYYYY-MM-DD range",
      );
    }
  }

  const maxResults = validateMaxResults(params.maxResults);
  const domains = validateDomains(params.domains);

  return {
    query,
    ...(freshness === undefined ? {} : { freshness }),
    ...(maxResults === undefined ? {} : { maxResults }),
    ...(domains === undefined ? {} : { domains }),
  };
}

function validateMaxResults(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > WEB_SEARCH_MAX_RESULTS
  ) {
    throw new Error(`'maxResults' must be an integer from 1 to ${WEB_SEARCH_MAX_RESULTS}`);
  }
  return value;
}

/**
 * Accept only bare host names. bx turns each entry into a Goggles rule, so schemes, paths,
 * ports, wildcards, and rule syntax are rejected rather than passed through.
 */
function validateDomains(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > WEB_SEARCH_MAX_DOMAINS) {
    throw new Error(`'domains' must list 1 to ${WEB_SEARCH_MAX_DOMAINS} host names`);
  }

  const domains = value.map((entry) => {
    const domain = typeof entry === "string" ? entry.trim().toLowerCase() : "";
    if (!DOMAIN_PATTERN.test(domain)) {
      throw new Error(
        "'domains' entries must be host names such as example.org, without scheme, path, or port",
      );
    }
    return domain;
  });
  return [...new Set(domains)];
}

/** Return whether a freshness value is documented and valid. */
export function isValidFreshness(value: string): boolean {
  if ((WEB_SEARCH_FRESHNESS_CODES as readonly string[]).includes(value)) return true;

  const match = /^(\d{4})-(\d{2})-(\d{2})to(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const [, startYear, startMonth, startDay, endYear, endMonth, endDay] = match;
  if (
    !isValidIsoDate(`${startYear}-${startMonth}-${startDay}`) ||
    !isValidIsoDate(`${endYear}-${endMonth}-${endDay}`)
  ) {
    return false;
  }

  return value.slice(0, 10) <= value.slice(12);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Return whether a value is a real ISO calendar date. */
export function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;

  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= (daysInMonth[month - 1] ?? 0);
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
