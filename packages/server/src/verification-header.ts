/** A site can return a verification challenge even on HTTP 200. Never echo the header value. */
export function verificationHeader(name: string, value: string): boolean {
	switch (name.toLowerCase()) {
		case "cf-mitigated": return /^challenge$/i.test(value.trim());
		case "x-amzn-waf-action": return /^(challenge|captcha)$/i.test(value.trim());
		case "x-dd-b": return true;
		default: return false;
	}
}
