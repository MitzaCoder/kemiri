import { expect, test } from "bun:test";
import { shortenSharedModelName } from "../src/index.ts";
import vectors from "../../protocol/test-vectors/short-model-names.json";

test("short model names use the shared provider-prefix rule", () => {
	for (const { name, providerNames, short } of vectors) {
		expect(shortenSharedModelName(name, providerNames)).toBe(short);
	}
});
