import { expect, test } from 'bun:test';
import { maskSecrets, splitInspectorParts } from '../src/inspector-parts.ts';

const M = '••••';

test('every cookie on a Cookie or Set-Cookie line is masked', () => {
	for (const [raw, masked] of [
		['Cookie: sid=one; theme=two; csrf=three', `Cookie: ${M}`],
		['cookie:a=one;b=two\r\nAccept: text/html', `cookie:${M}\r\nAccept: text/html`],
		['< Set-Cookie: sid=one; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly, other=two\n< Vary: x', `< Set-Cookie: ${M}\n< Vary: x`],
		['Set-Cookie: name="one two"; second=three', `Set-Cookie: ${M}`],
		["curl -H 'Cookie: a=one; b=two' https://example.test/page", `curl -H 'Cookie: ${M}' https://example.test/page`],
		['curl -H "Cookie: a=one; b=two"; echo done', `curl -H "Cookie: ${M}"; echo done`],
		["Cookie: name=O'Brien; second=two", `Cookie: ${M}`],
		['{ "cookie": "a=one; b=two", "accept": "*/*" }', `{ "cookie": ${M}, "accept": "*/*" }`],
		["'set-cookie': [ 'a=one; Path=/', 'b=two' ],\n  'vary': 'x'", `'set-cookie': ${M},\n  'vary': 'x'`],
		['{\n  "Set-Cookie": [\n    "a=one",\n    "b=two"\n  ],\n  "age": 1\n}', `{\n  "Set-Cookie": ${M},\n  "age": 1\n}`],
	])
		expect(maskSecrets(raw!)).toBe(masked!);
});

test('a quoted secret is masked whole, with its spaces and escapes', () => {
	for (const [raw, masked] of [
		['password="one two three" next', `password=${M} next`],
		['password: "one \\"two\\" three", user: "ana"', `password: ${M}, user: "ana"`],
		["secret = 'one \\'two\\' three' # note", `secret = ${M} # note`],
		["PASSWORD='one'\\''s two' ./run", `PASSWORD=${M} ./run`],
		["token: 'one''s two'", `token: ${M}`],
		["password=$'one two' ./run", `password=${M} ./run`],
		['api_key=`one two`', `api_key=${M}`],
		['password=one\\ two\\ three next', `password=${M} next`],
		['{"password":"one two\\\\","user":"ana"}', `{"password":${M},"user":"ana"}`],
		// Cut off before the closing quote, as truncated tool output is.
		['password="one two three', `password=${M}`],
		['password: "one two\nnext line', `password: ${M}\nnext line`],
		['{"credentials": {"password": "one two"}}', `{"credentials": {"password": ${M}}}`],
	])
		expect(maskSecrets(raw!)).toBe(masked!);
});

test('secrets stay masked inside JSON strings, one and two levels deep', () => {
	const secret = 'alpha "bravo" charlie';
	for (const inner of [
		JSON.stringify({ password: secret, user: 'ana' }),
		`Cookie: a=alpha; b=bravo\nSet-Cookie: c="charlie"; d=delta\nVary: x`,
		`curl -H "Cookie: a=alpha; b=bravo" -d 'password="charlie delta"' https://example.test`,
		`password="alpha bravo`,
	]) {
		for (const text of [JSON.stringify({ command: inner }), JSON.stringify({ outer: JSON.stringify({ command: inner }) }, null, 2)]) {
			const masked = maskSecrets(text);
			for (const word of ['alpha', 'bravo', 'charlie', 'delta']) expect(masked).not.toContain(word);
		}
	}
	expect(maskSecrets(JSON.stringify({ body: JSON.stringify({ password: secret, user: 'ana' }) }))).toBe(
		`{"body":"{\\"password\\":${M},\\"user\\":\\"ana\\"}"}`,
	);
	expect(maskSecrets(JSON.stringify({ out: 'Cookie: a=alpha\nVary: x' }))).toBe(`{"out":"Cookie: ${M}\\nVary: x"}`);
});

test('the part view of a tool call masks its arguments', () => {
	const parts: string[] = [];
	splitInspectorParts(
		{
			id: 1,
			kind: 'pi.assistant',
			model: [
				{
					role: 'assistant',
					content: [
						{
							type: 'toolCall',
							id: 'call',
							name: 'bash',
							arguments: { command: `curl -H "Cookie: a=alpha; b=bravo" -d '{"password": "charlie \\"delta\\" echo"}' https://example.test` },
						},
					],
					stopReason: 'toolUse',
				} as never,
			],
		},
		({ text }) => parts.push(maskSecrets(text)),
	);
	expect(parts).toHaveLength(1);
	for (const word of ['alpha', 'bravo', 'charlie', 'delta', 'echo']) expect(parts[0]).not.toContain(word);
	expect(parts[0]).toContain('https://example.test');
});

test('ordinary text is left alone', () => {
	for (const text of [
		'The cookie jar was empty; we baked more.',
		'Call it "Set-Cookie" and move on = fine',
		'"command": "echo \\"keyboard\\""',
		'{"arguments":"{\\"max_tokens\\": 100}"}',
		'She said "hello there" and left.',
	])
		expect(maskSecrets(text)).toBe(text);
});

test('long parts are masked quickly and completely', () => {
	const size = 1_000_000;
	const pairs = 'a=b; '.repeat(size / 5);
	const samples = [
		`Cookie: ${pairs}last=tail`,
		`password="${'x '.repeat(size / 2)}tail"`,
		`password="${'\\"'.repeat(size / 2)}tail`,
		`password=\\"${'x '.repeat(size / 2)}tail\\"`,
		`password=${'x'.repeat(size)}tail`,
		`"set-cookie": [${'"a=b", '.repeat(size / 7)}"c=tail"]`,
		'password="\\n '.repeat(size / 13),
		'Cookie: a="\\n '.repeat(size / 13),
		'key_'.repeat(size / 4),
	];
	const started = performance.now();
	for (const sample of samples) expect(maskSecrets(sample)).not.toContain('tail');
	expect(performance.now() - started).toBeLessThan(5_000);
});
