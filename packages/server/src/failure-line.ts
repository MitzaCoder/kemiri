/**
 * One plain sentence for a thread's raw failure text, so a list can say what went wrong without showing a provider's
 * error. The raw text stays on the job page. Web and Android read the result from `ThreadSummary.failureLine`.
 */
const RETRY = "Message it to try again.";

/** First match wins: a spend limit is not the same advice as a rate limit. */
const FAILURE_LINES: readonly { when: RegExp; line: string }[] = [
	{ when: /spend(ing)?[ _-]?limit|monthly (limit|cap)|usage limit|insufficient[ _](quota|credit|funds)|exceeded your (current )?quota|billing|out of credits?|credit balance/i, line: `The monthly spend limit was reached. ${RETRY}` },
	{ when: /\b429\b|rate[ _-]?limit|too many requests|quota/i, line: `The model is rate limited right now. ${RETRY}` },
	{ when: /\b40[13]\b|unauthori[sz]ed|forbidden|authenticat|invalid[ _-]?(api[ _-]?)?key|api key|permission denied|token (expired|invalid)|sign[ -]?in/i, line: `The model account was not accepted. Check its sign-in in settings. ${RETRY}` },
	{ when: /overloaded|\b(502|503|504|529)\b|capacity|temporarily unavailable|bad gateway|service unavailable/i, line: `The model was too busy. ${RETRY}` },
	{ when: /ECONN(RESET|REFUSED|ABORTED)|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|network|socket|fetch failed|connection (error|reset|closed|lost|refused)|timed? ?out|terminated|unable to connect/i, line: `The connection to the model dropped. ${RETRY}` },
];

/** Null when nothing failed. Anything not recognised still gets a calm sentence. */
export function failureLine(raw: string | null | undefined): string | null {
	if (raw === null || raw === undefined) return null;
	const text = raw.trim();
	return FAILURE_LINES.find(({ when }) => when.test(text))?.line ?? `It stopped because of an error. ${RETRY}`;
}
