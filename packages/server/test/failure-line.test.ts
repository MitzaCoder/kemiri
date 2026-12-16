import { expect, test } from "bun:test";
import { failureLine } from "../src/failure-line.ts";

test("a failure reads as one plain sentence by kind, and nothing failed gives nothing", () => {
	expect(failureLine(null)).toBeNull();
	expect(failureLine('429 {"type":"error","error":{"message":"You have reached your monthly spend limit"}}')).toBe("The monthly spend limit was reached. Message it to try again.");
	expect(failureLine("429 Too Many Requests: rate limit exceeded")).toBe("The model is rate limited right now. Message it to try again.");
	expect(failureLine("401 invalid x-api-key")).toBe("The model account was not accepted. Check its sign-in in settings. Message it to try again.");
	expect(failureLine("Overloaded")).toBe("The model was too busy. Message it to try again.");
	expect(failureLine("503 Service Unavailable")).toBe("The model was too busy. Message it to try again.");
	expect(failureLine("TypeError: fetch failed (ECONNRESET)")).toBe("The connection to the model dropped. Message it to try again.");
	expect(failureLine("Fixture failure")).toBe("It stopped because of an error. Message it to try again.");
});

test("the sentence never repeats the raw text", () => {
	for (const raw of ["sk-secret-123 rejected with 401", "stack at /home/someone/app.ts:4"]) expect(failureLine(raw)).not.toContain(raw.split(" ")[0]!);
});
