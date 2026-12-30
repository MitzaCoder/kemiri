import { expect, test } from "bun:test";
import type { ChatPage } from "@kemiri/protocol";
import cases from "../../../fixtures/chat-pages.json";
import { applyChatPagesChange, chatPageCards } from "../src/artifacts.ts";

for (const { name, pages, messages, cards } of cases) {
	test(`cards: ${name}`, () => {
		expect(chatPageCards(pages, messages).map(card => ({ ...card, pages: card.pages.map(page => page.id) }))).toEqual(cards);
	});
}

test("a change updates, adds and removes rows inside the loaded range only", () => {
	const page = (id: string, hour: number, pinned = false) => ({ id, at: `2026-01-10T0${hour}:00:00.000Z`, savedAt: `2026-01-10T0${hour}:00:00.000Z`, pinned }) as ChatPage;
	const loaded = [page("b~1", 5), page("c~1", 6)];
	const since = "2026-01-10T04:00:00.000Z";
	expect(applyChatPagesChange(loaded, { pages: [page("d~1", 7), page("b~1", 5, true), page("a~1", 3)], removed: ["c~1"] }, since))
		.toEqual([page("b~1", 5, true), page("d~1", 7)]);
	expect(applyChatPagesChange(loaded, { pages: [page("a~1", 3)], removed: [] }).map(row => row.id)).toEqual(["a~1", "b~1", "c~1"]);
});
