import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { relaySetup, simulatedPhone } from "./push-relay-support.ts";
import { authClient, httpEnroll } from "./device-auth-test-support.ts";

const event = { kind: "reply" as const, title: "Encrypted subject", body: "Encrypted preview", projectId: null };

test("relay success decrypts and admits; sequences increase; acceptance is not described as delivery", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	const answer = await phone.activate(f.client);
	for (let i = 0; i < 3; i++) {
		expect((await f.setup.server.notifications.deliver(event)).deliveries).toMatchObject([{ ok: true, message: "accepted" }]);
		const plaintext = await phone.admit(f.relay.sends()[i]!, f.clock.now);
		expect(plaintext.sequence).toBe(String(i));
		expect(plaintext.payload).toMatchObject({ kind: "reply", title: event.title, body: event.body });
	}
	expect(await f.client.request({ type: "notifications.test", deviceId: answer.deviceId })).toMatchObject({
		type: "notifications.test", ok: true, message: "accepted",
	});
	expect(f.setup.server.notifications.relay!.store.snapshot().sends).toHaveLength(0);
	await f.setup.restart();
	await f.tick(60_000);
	expect(f.relay.sends()).toHaveLength(4);
});

test("lost acceptance reply retries identical HTTP bytes/message/nonce/event and phone admits once", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	await phone.activate(f.client);
	f.relay.replies.push({ status: 200, lost: true });
	expect((await f.setup.server.notifications.deliver(event)).deliveries[0]?.message).toBe("relay_unavailable");
	await phone.admit(f.relay.sends()[0]!, f.clock.now);
	const initial = await phone.decrypt(f.relay.sends()[0]!);
	await f.tick(4999);
	expect(f.relay.sends()).toHaveLength(1);
	await f.tick(1);
	expect(f.relay.sends()).toHaveLength(2);
	expect(f.relay.sends()[1]!.body).toBe(f.relay.sends()[0]!.body);
	expect((await phone.decrypt(f.relay.sends()[1]!)).eventId).toBe(initial.eventId);
	await expect(phone.admit(f.relay.sends()[1]!, f.clock.now)).rejects.toThrow("replay");
	expect(f.setup.server.notifications.relay!.store.snapshot().sends).toHaveLength(0);
});

test("quiet relay clear follows an accepted retry and bypasses notice mutes", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	phone.registration.preferences.quietResolutions = true;
	await phone.activate(f.client);
	f.relay.replies.push({ status: 200, lost: true });
	const notifier = f.setup.server.notifications;
	await notifier.deliver({ ...event, tag: "chat:desk", entryId: 3, key: "reply:3", projectId: "desk", coordinatorId: "main" });
	const original = (await phone.admit(f.relay.sends()[0]!, f.clock.now)).payload;
	notifier.readChat("desk", "main", 3);
	await f.tick(1000);
	expect(f.relay.sends()).toHaveLength(1);
	await f.tick(4000);
	expect(f.relay.sends()[1]?.body).toBe(f.relay.sends()[0]?.body);
	await notifier.relay!.sync(f.credentials.sessionId, { routeId: phone.registration.routeId, preferences: { ...phone.registration.preferences, kinds: [] } });
	await f.tick(1000);
	const [,, clear] = f.relay.sends();
	expect(JSON.parse(clear!.body)).toMatchObject({ priority: "normal" });
	const plaintext = await phone.admit(clear!, f.clock.now);
	expect(plaintext.expiresAt - plaintext.createdAt).toBe(300_000);
	expect(plaintext.payload).toMatchObject({ kind: "resolved", title: "", body: "",
		resolved: [{ tag: original.tag, at: original.at, key: original.key }] });
});

test("old relays skip quiet clears and a mixed-version refusal never pauses ordinary delivery", async () => {
	const f = await relaySetup();
	f.relay.advertiseQuietClears(false);
	const phone = await simulatedPhone();
	phone.registration.preferences.quietResolutions = true;
	await phone.activate(f.client);
	const notifier = f.setup.server.notifications;
	const reply = (entryId: number) => ({ ...event, tag: "chat:desk", entryId, key: `reply:${entryId}`, projectId: "desk", coordinatorId: "main" });
	await notifier.deliver(reply(1));
	notifier.readChat("desk", "main", 1);
	await f.tick(1000);
	expect(f.relay.sends()).toHaveLength(1);
	const probes = () => f.relay.requests.filter(request => request.path === "/v1/capabilities");
	expect(probes()).toMatchObject([{ authorization: null, body: "{}" }]);
	expect((await notifier.deliver(reply(2))).deliveries).toMatchObject([{ ok: true }]);
	notifier.readChat("desk", "main", 2);
	await f.tick(1000);
	expect(probes()).toHaveLength(1);
	f.relay.advertiseQuietClears(true);
	await f.tick(60_000);
	await notifier.deliver(reply(3));
	notifier.readChat("desk", "main", 3);
	f.relay.replies.push({ status: 404, code: "not_found" });
	await f.tick(1000);
	expect(probes()).toHaveLength(2);
	expect(JSON.parse(f.relay.sends().at(-1)!.body)).toMatchObject({ priority: "normal" });
	expect(notifier.relay!.store.snapshot().routes[0]!.state).toBe("active");
	expect(notifier.relay!.status(f.credentials.sessionId).lastDelivery).toBe("accepted");
	expect((await notifier.deliver(reply(4))).deliveries).toMatchObject([{ ok: true }]);
});

test("pending exact envelope survives restart and accepted events never replay", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	await phone.activate(f.client);
	f.relay.replies.push({ status: 503 });
	await f.setup.server.notifications.deliver(event);
	const before = f.setup.server.notifications.relay!.store.snapshot().routes[0]!.nextSequence;
	await f.setup.restart();
	await f.tick(5000);
	expect(f.relay.sends()).toHaveLength(2);
	expect(f.relay.sends()[1]!.body).toBe(f.relay.sends()[0]!.body);
	expect(f.setup.server.notifications.relay!.store.snapshot().routes[0]!.nextSequence).toBe(before);
	await f.setup.restart();
	await f.tick(60_000);
	expect(f.relay.sends()).toHaveLength(2);
	await f.setup.server.notifications.deliver(event);
	expect((await phone.admit(f.relay.sends()[2]!, f.clock.now)).sequence).toBe("1");
});

for (const code of ["fcm_rate_limited", "route_rate", "account_rate", "ip_rate", "request_rate", "challenge_rate", "enrollment_rate", "relay_capacity", "enrollment_capacity", "future_rate"]) {
	test(`429 ${code} respects Retry-After with identical envelope and safe rate-limited status`, async () => {
		const f = await relaySetup();
		const phone = await simulatedPhone();
		await phone.activate(f.client);
		f.relay.replies.push({ status: 429, code, retryAfter: "120" });
		const expected = code === "future_rate" ? "rate_limited" : code;
		expect((await f.setup.server.notifications.deliver(event)).deliveries[0]).toMatchObject({ ok: false, status: 429, message: expected });
		expect(f.setup.server.notifications.relay!.status(f.credentials.sessionId).lastDelivery).toBe(expected);
		await f.tick(119_999);
		expect(f.relay.sends()).toHaveLength(1);
		await f.tick(1);
		expect(f.relay.sends()).toHaveLength(2);
		expect(f.relay.sends()[1]!.body).toBe(f.relay.sends()[0]!.body);
	});
}

for (const code of ["fcm_unavailable", "relay_unavailable", "relay_disabled", "enrollment_disabled", "enrollment_capacity", "client_address_unavailable", "future_unavailable"]) {
	test(`503 ${code} is transient, including unknown codes`, async () => {
		const f = await relaySetup();
		await (await simulatedPhone()).activate(f.client);
		f.relay.replies.push({ status: 503, code, retryAfter: new Date(f.clock.now + 30_000).toUTCString() });
		expect((await f.setup.server.notifications.deliver(event)).deliveries[0]?.message)
			.toBe(code === "future_unavailable" ? "relay_unavailable" : code);
		await f.tick(29_999);
		expect(f.relay.sends()).toHaveLength(1);
		await f.tick(1);
		expect(f.relay.sends()).toHaveLength(2);
	});
}

for (const failure of [
	{ status: 404, code: "not_found", expected: "not_found" },
	{ status: 410, code: "route_expired", expected: "route_expired" },
	{ status: 410, code: "route_inactive", expected: "route_inactive" },
	{ status: 410, code: "token_invalid", expected: "token_invalid" },
	{ status: 410, code: "message_expired", expected: "message_expired" },
	{ status: 410, code: "account_deleted", expected: "account_deleted" },
	{ status: 403, code: "account_disabled", expected: "account_disabled" },
	{ status: 409, code: "message_conflict", expected: "message_conflict" },
	{ status: 400, code: "invalid_request", expected: "rejected" },
	{ status: 401, code: "unauthorized", expected: "rejected" },
	{ status: 401, code: "recent_auth_required", expected: "rejected" },
	{ status: 403, code: "admission_denied", expected: "rejected" },
	{ status: 405, code: "method_not_allowed", expected: "rejected" },
	{ status: 413, code: "body_too_large", expected: "rejected" },
	{ status: 415, code: "unsupported_encoding", expected: "rejected" },
	{ status: 415, code: "unsupported_content_type", expected: "rejected" },
	{ status: 409, code: "operation_conflict", expected: "message_conflict" },
	{ status: 409, code: "installation_inactive", expected: "message_conflict" },
	{ status: 409, code: "installation_exists", expected: "message_conflict" },
	{ status: 409, code: "phone_limit", expected: "message_conflict" },
	{ status: 409, code: "route_limit", expected: "message_conflict" },
	{ status: 409, code: "challenge_invalid", expected: "message_conflict" },
	{ status: 409, code: "challenge_expired", expected: "message_conflict" },
	{ status: 409, code: "cleanup_pending", expected: "message_conflict" },
	{ status: 409, code: "account_not_disabled", expected: "message_conflict" },
	{ status: 409, code: "route_inactive", expected: "route_inactive" },
	{ status: 400, code: "private upstream text", expected: "rejected" },
	{ status: 200, code: "token_invalid", state: "failed", expected: "token_invalid" },
]) {
	test(`terminal ${failure.status}/${failure.code} stops retries and records safe status`, async () => {
		const f = await relaySetup();
		const phone = await simulatedPhone();
		await phone.activate(f.client);
		f.relay.replies.push(failure);
		expect((await f.setup.server.notifications.deliver(event)).deliveries[0]?.message).toBe(failure.expected);
		expect(f.setup.server.notifications.relay!.status(f.credentials.sessionId).lastDelivery).toBe(failure.expected);
		if (["not_found", "route_expired", "route_inactive", "token_invalid", "account_deleted", "account_disabled"].includes(failure.expected)) {
			expect(f.setup.server.notifications.relay!.store.snapshot().routes[0]!.state).toBe("paused");
			await f.setup.server.notifications.deliver(event);
			expect(f.relay.sends()).toHaveLength(1);
		}
		await f.tick(60_000);
		expect(f.relay.sends()).toHaveLength(1);
		expect(f.setup.server.notifications.relay!.store.snapshot().sends).toHaveLength(0);
	});
}

test("timeouts, 500 and pending acceptance use bounded exponential retry with jitter", async () => {
	const f = await relaySetup({ notifications: { relayRandom: () => 0.5, relayRequestTimeoutMs: 50 } });
	await (await simulatedPhone()).activate(f.client);
	f.relay.replies.push({ status: 200, timeout: true }, { status: 500 }, { status: 200, state: "pending" });
	await f.setup.server.notifications.deliver(event);
	const next = () => f.setup.server.notifications.relay!.store.snapshot().sends[0]!.dueAt - f.clock.now;
	expect(next()).toBe(5500);
	await f.tick(5500);
	expect(next()).toBe(11000);
	await f.tick(11000);
	expect(f.setup.server.notifications.relay!.status(f.credentials.sessionId).lastDelivery).toBe("retrying");
	expect(next()).toBe(22000);
	await f.tick(22000);
	expect(f.relay.sends()).toHaveLength(4);
});

test("redirects are never followed and have safe unknown-acceptance status", async () => {
	const f = await relaySetup();
	await (await simulatedPhone()).activate(f.client);
	f.relay.replies.push({ status: 307, redirect: `${f.relay.endpoint}forbidden` });
	await f.setup.server.notifications.deliver(event);
	expect(f.relay.requests.every((r) => r.path === "/v1/send")).toBe(true);
	// Fetch redirect:error rejects; it is conservatively unknown acceptance, and retried without forwarding the bearer.
	expect(f.setup.server.notifications.relay!.status(f.credentials.sessionId).lastDelivery).toBe("relay_unavailable");
});

test("100-message cap drops newest without allocating a sequence, bounds retry delay, and stops at twelve hours", async () => {
	const f = await relaySetup();
	await (await simulatedPhone()).activate(f.client);
	for (let i = 0; i < 100; i++) {
		f.relay.replies.push({ status: 503 });
		await f.setup.server.notifications.deliver(event);
	}
	const store = f.setup.server.notifications.relay!.store;
	expect(store.snapshot().sends).toHaveLength(100);
	expect(store.snapshot().routes[0]!.nextSequence).toBe("100");
	expect((await f.setup.server.notifications.deliver(event)).deliveries[0]?.message).toBe("queue_full");
	expect(store.snapshot().routes[0]!.nextSequence).toBe("100");
	await store.transaction((draft) => {
		draft.sends = draft.sends.slice(0, 1);
		draft.sends[0]!.attempts = 30;
	});
	f.relay.replies.push({ status: 503 });
	await f.tick(5000);
	expect(store.snapshot().sends[0]!.dueAt - f.clock.now).toBe(900_000);
	await f.tick(43_200_000);
	expect(store.snapshot().sends).toHaveLength(0);
	expect(f.relay.sends()).toHaveLength(101);
}, 20_000);

test("queued sends obey new mutes, quiet hours, disabled kinds and revoke, and never drain after repair", async () => {
	for (const change of [
		{ kinds: [] }, { quietHours: { start: "00:00", end: "23:59", timezone: "UTC", allowFailures: false } },
		{ mutedProjects: ["synthetic-project"] },
	]) {
		const f = await relaySetup();
		const phone = await simulatedPhone();
		await phone.activate(f.client);
		f.relay.replies.push({ status: 503 });
		await f.setup.server.notifications.deliver({ ...event, projectId: "synthetic-project" });
		await f.client.request({ type: "notifications.syncRelay", routeId: phone.registration.routeId,
			preferences: { ...phone.registration.preferences, ...change } });
		await f.tick(5000);
		expect(f.relay.sends()).toHaveLength(1);
		expect(f.setup.server.notifications.relay!.store.snapshot().sends).toHaveLength(0);
	}
});

test("relay preference sync honors timed project and backend mutes and prunes expired fields", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	const until = f.clock.now + 60_000;
	phone.registration.preferences.projectMutes = [{ projectId: "synthetic-project", until }];
	const device = await phone.activate(f.client);
	const scoped = { ...event, projectId: "synthetic-project" };
	await f.setup.server.notifications.deliver(scoped);
	expect(f.relay.sends()).toHaveLength(0);
	await f.setup.server.notifications.deliver(event);
	expect(f.relay.sends()).toHaveLength(1);
	await f.client.request({ type: "notifications.syncRelay", routeId: phone.registration.routeId,
		preferences: { ...phone.registration.preferences, backendMute: { until } } });
	await f.setup.server.notifications.deliver(event);
	expect(f.relay.sends()).toHaveLength(1);
	await f.tick(60_000);
	expect(f.setup.server.notifications.device(device.deviceId)?.preferences).not.toHaveProperty("backendMute");
	expect(f.setup.server.notifications.relay!.store.snapshot().routes[0]?.device.preferences).not.toHaveProperty("projectMutes");
	await f.setup.server.notifications.deliver(scoped);
	expect(f.relay.sends()).toHaveLength(2);
});

test("interaction uses its screen snapshot before relay encryption, even if presence lags", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	const answer = await phone.activate(f.client);
	const held = { ...event, projectId: "synthetic-project", key: "synthetic-once" };
	await f.client.request({ type: "notifications.presence", deviceId: answer.deviceId, visible: true, projectId: held.projectId });
	expect(await f.setup.server.notifications.deliver(held)).toMatchObject({ skipped: "held" });
	expect(await f.setup.server.notifications.deliver(held)).toMatchObject({ skipped: "duplicate" });
	const interaction = { type: "notifications.interaction", deviceId: answer.deviceId } as const;
	expect(await f.client.request({ ...interaction, onScreenProjectId: null })).toMatchObject({ dropped: 0 });
	await f.client.request({ type: "notifications.presence", deviceId: answer.deviceId, visible: true, projectId: "previous-project" });
	expect(await f.client.request({ ...interaction, onScreenProjectId: held.projectId })).toMatchObject({ dropped: 1 });
	await f.tick(15_000);
	expect(f.relay.sends()).toHaveLength(0);
	expect(f.setup.server.notifications.relay!.store.snapshot().routes[0]!.nextSequence).toBe("0");
	await f.setup.server.notifications.deliver(event);
	await f.tick(15_000);
	expect(f.relay.sends()).toHaveLength(1);
});

test("revoke during outage is local immediately; delete-only retries survive restart and erase secret after 204", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	await phone.activate(f.client);
	f.relay.replies.push({ status: 503 });
	await f.setup.server.notifications.deliver(event);
	f.relay.deleteReplies.push({ status: 503 });
	await f.setup.server.auth.revoke(f.credentials.sessionId);
	const relay = f.setup.server.notifications.relay!;
	const before = relay.store.snapshot();
	expect(before.routes).toHaveLength(0);
	expect(before.sends).toHaveLength(0);
	expect(before.deletes[0]).toMatchObject({ routeId: phone.registration.routeId, deleteBearer: phone.registration.deleteBearer });
	expect(Object.keys(before.deletes[0]!).sort()).toEqual(["absoluteExpiresAt", "attempts", "deleteBearer", "dueAt", "routeId", "sessionId"]);
	expect(JSON.stringify(before)).not.toContain(phone.registration.sendBearer);
	expect(relay.status(f.credentials.sessionId)).toMatchObject({ state: "revoked", cleanup: "pending" });
	await f.tick(0);
	expect(f.relay.deletes()).toHaveLength(1);
	await f.setup.restart();
	await f.tick(5000);
	expect(f.relay.sends()).toHaveLength(1);
	expect(f.relay.deletes()).toHaveLength(2);
	expect(f.relay.deletes()[1]?.authorization).toBe(`Bearer ${phone.registration.deleteBearer}`);
	expect(f.setup.server.notifications.relay!.status(f.credentials.sessionId)).toMatchObject({ state: "revoked", cleanup: "done" });
	expect(await readFile(join(f.setup.dataDir, "notifications", "push-relay.json"), "utf8")).not.toContain(phone.registration.deleteBearer);
});

test("unregister and session expiry both leave delete-only cleanup, independent across three sessions", async () => {
	const f = await relaySetup();
	const phones = [await simulatedPhone(), await simulatedPhone(), await simulatedPhone()];
	const second = await authClient(f.setup, await httpEnroll(f.setup));
	const third = await authClient(f.setup, await httpEnroll(f.setup));
	const answers = [await phones[0]!.activate(f.client), await phones[1]!.activate(second.client), await phones[2]!.activate(third.client)];
	f.relay.replies.push({ status: 503 }, { status: 503 }, { status: 503 });
	await f.setup.server.notifications.deliver(event);
	expect(f.relay.sends()).toHaveLength(3);
	expect(await f.client.request({ type: "notifications.unregister", deviceId: answers[0]!.deviceId })).toMatchObject({ type: "notifications.unregister" });
	await f.tick(5000);
	expect(f.relay.sends()).toHaveLength(5);
	for (let i = 0; i < 3; i++) expect((await phones[i]!.decrypt(f.relay.sends()[i]!)).sessionId).toBe(answers[i]!.sessionId);
	await f.tick(181 * 86_400_000);
	expect(f.setup.server.notifications.relay!.store.snapshot().routes).toHaveLength(0);
	expect(f.relay.sends()).toHaveLength(5);
});

test("stop() aborts an in-flight stalled relay send so flush() finishes quickly without losing the queued send", async () => {
	let arrivedResolve!: () => void;
	const arrived = new Promise<void>((resolve) => { arrivedResolve = resolve; });
	const f = await relaySetup({
		notifications: {
			relayRequestTimeoutMs: 30_000,
			relayFetch: ((_input: unknown, init?: RequestInit) => {
				arrivedResolve();
				return new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError")), { once: true });
				});
			}) as typeof fetch,
		},
	});
	await (await simulatedPhone()).activate(f.client);
	f.setup.server.notifications.notify(event);
	await arrived;
	const stopStarted = Date.now();
	f.setup.server.notifications.stop();
	await f.setup.server.notifications.flush();
	expect(Date.now() - stopStarted).toBeLessThan(2000);
	expect(f.setup.server.notifications.relay!.store.snapshot().sends).toHaveLength(1);
});

test("a signed-in phone missing its relay route raises one computer alert until the keys match", async () => {
	const f = await relaySetup();
	const phone = await simulatedPhone();
	await phone.activate(f.client);
	const alerts = async () => (await f.setup.server.notifications.recent(0))?.events.filter(entry =>
		entry.type === "alert" && entry.alert.kind === "relay_recovery");
	const config = async (relayRouteIds?: string[]) => {
		expect(await f.client.request({ type: "notifications.config", relayRouteIds })).toMatchObject({ type: "notifications.config" });
	};
	await config();
	await config([phone.registration.routeId]);
	expect(await alerts()).toEqual([]);
	await config([]);
	await config(["different-route"]);
	expect(await alerts()).toMatchObject([{ resolved: false }]);
	expect(f.relay.sends()).toHaveLength(0);
	await config([phone.registration.routeId]);
	expect(await alerts()).toMatchObject([{ resolved: true }]);
});
