import { verificationHeader } from "../verification-header.ts";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { gunzipSync } from "node:zlib";
import ipaddr from "ipaddr.js";

export const limit = 16 * 1024 * 1024;
export const browserAdvice = "Never bypass access controls or CAPTCHAs. Use the shared browser only if authorized and the site permits it, or report what remains unverified.";
const accept = "text/markdown, text/html;q=0.9, application/xhtml+xml;q=0.8, text/plain;q=0.7, */*;q=0.5";

export function publicAddress(address: string) {
	const ip = ipaddr.process(address);
	return ip.range() === "unicast" && (ip.kind() === "ipv4" || ip.match(ipaddr.parse("2000::"), 3));
}

// Never hand the name back to a resolver after checking it. Preserve Host and TLS identity.
async function request(url: URL, allowPrivate: boolean, asset: boolean) {
	const hostname = url.hostname.replace(/^\[|\]$/g, "");
	const addresses = await lookup(hostname, { all: true });
	if (!allowPrivate && !addresses.every(({ address }) => publicAddress(address))) throw Error("Private or non-public destination blocked");
	let failure: unknown = Error("No address found");
	for (const { address } of addresses) {
		try {
			return await new Promise<http.IncomingMessage>((resolve, reject) => {
				const transport = url.protocol === "https:" ? https : http;
				const options = {
					hostname: address, servername: hostname, port: url.port || undefined, agent: false as const,
					path: url.pathname + url.search, rejectUnauthorized: true,
					headers: { Host: url.host, Accept: asset ? "*/*" : accept, "Accept-Encoding": "gzip" },
				};
				transport.get(options, resolve).on("error", reject);
			});
		} catch (error) { failure = error; }
	}
	throw failure;
}

export async function capped(stream: AsyncIterable<Uint8Array>, maximum = limit) {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of stream) {
		size += chunk.length;
		if (size > maximum) throw Error("Size limit exceeded");
		chunks.push(chunk);
	}
	return Buffer.concat(chunks, size);
}

export async function download(input: string, allowPrivate = false, maximum = limit, asset = false) {
	let previous: URL | undefined;
	for (let hop = 0; hop <= 10; hop++) {
		if (input.includes("\\") || /^(?:[\w+.-]+:)?\/\/[^/?#]*[@%]/.test(input)) throw Error("Expected HTTP(S) URL without credentials");
		const url: URL = new URL(input, previous);
		if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port === "0") throw Error("Expected HTTP(S) URL without credentials");
		if (previous?.protocol === "https:" && url.protocol !== "https:") throw Error("HTTPS downgrade blocked");
		const response = await request(url, allowPrivate, asset);
		try {
			const { statusCode, headers } = response;
			if (Object.entries(headers).some(([name, value]) => typeof value === "string" && verificationHeader(name, value))) {
				throw Error(`Site requested human verification (HTTP ${statusCode}). ${browserAdvice}`);
			}
			if (!asset && [301,302,303,307,308].includes(statusCode!) && headers.location) {
				previous = url;
				input = headers.location;
				continue;
			}
			if (statusCode !== 200) throw Error(`HTTP ${statusCode} at ${url}. ${browserAdvice}`);
			const bytes = await capped(response, maximum);
			if (!response.complete || (headers['content-length'] && Number(headers['content-length']) !== bytes.length)) throw Error("Incomplete HTTP body");
			const encoding = headers["content-encoding"]?.toLowerCase() ?? "identity";
			if (!["gzip", "identity"].includes(encoding)) throw Error(`Unsupported content encoding: ${encoding}`);
			const body = encoding === "gzip" ? gunzipSync(bytes, { maxOutputLength: maximum }) : bytes;
			if (body.length > maximum) throw Error("Size limit exceeded");
			return { url, headers, body, statusCode };
		} finally { response.destroy(); }
	}
	throw Error("Too many redirects");
}
