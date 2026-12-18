export type SpeedSample = {
	provider: string; model: string; at: number;
	tokens: number; wait: number; generation: number | null;
};

function median(values: number[]): number {
	values.sort((a, b) => a - b);
	return (values[Math.floor(values.length / 2)]! + values[Math.floor((values.length - 1) / 2)]!) / 2;
}

// Require spread in the middle half, not just one unusually long prompt.
function enoughSpread(sorted: SpeedSample[]): boolean {
	const quarter = Math.floor(sorted.length / 4);
	return sorted[sorted.length - 1 - quarter]!.tokens - sorted[quarter]!.tokens >= 512;
}

function fit(samples: SpeedSample[]) {
	const few = "Need 8 timed requests";
	const narrow = "Need more varied prompt sizes";
	const noisy = "No reliable timing trend";
	if (samples.length < 8) return few;
	const sorted = [...samples].sort((a, b) => a.tokens - b.tokens);
	if (!enoughSpread(sorted)) return narrow;

	// Seed from the shortest and longest thirds, then trim stalls by median absolute
	// residual before fitting wait = latency + msPerToken * uncachedTokens.
	const third = Math.floor(sorted.length / 3);
	const low = sorted.slice(0, third), high = sorted.slice(-third);
	const slope = (median(high.map(s => s.wait)) - median(low.map(s => s.wait))) /
		(median(high.map(s => s.tokens)) - median(low.map(s => s.tokens)));
	const residuals = sorted.map(s => s.wait - slope * s.tokens);
	const center = median([...residuals]);
	const deviations = residuals.map(r => Math.abs(r - center));
	const cutoff = Math.max(5, 4.5 * median([...deviations]));
	const kept = sorted.filter((_, i) => deviations[i]! <= cutoff);
	if (kept.length < 8) return few;
	if (!enoughSpread(kept)) return narrow;
	const meanTokens = kept.reduce((sum, s) => sum + s.tokens, 0) / kept.length;
	const meanWait = kept.reduce((sum, s) => sum + s.wait, 0) / kept.length;
	let xx = 0, yy = 0, xy = 0;
	for (const s of kept) {
		const x = s.tokens - meanTokens, y = s.wait - meanWait;
		xx += x * x;
		yy += y * y;
		xy += x * y;
	}
	const msPerToken = xy / xx;
	const latencyMs = meanWait - meanTokens * msPerToken;
	// Reject nonphysical fits and trends explaining less than half the variation.
	if (msPerToken <= 0 || latencyMs < 0 || xy * xy < 0.5 * xx * yy) return noisy;
	return { latencyMs, prompt: 1000 / msPerToken, samples: kept.length };
}

export function summarizeSpeeds(samples: SpeedSample[]) {
	const rates = samples.flatMap(s => s.generation === null ? [] : [s.generation]);
	const generation = rates.length ? median(rates) : null;
	const estimate = fit(samples);
	if (typeof estimate !== "string") return {
		generation, generationSamples: rates.length, prompt: estimate.prompt, promptSamples: estimate.samples,
		latencyMs: estimate.latencyMs, latencySamples: estimate.samples, latencySource: "fit", unavailable: "",
	};
	const small = samples.filter(s => s.tokens <= 512);
	const waits = (small.length ? small : samples).map(s => s.wait);
	return {
		generation, generationSamples: rates.length, prompt: null, promptSamples: 0, unavailable: estimate,
		latencyMs: waits.length ? median(waits) : null, latencySamples: waits.length, latencySource: small.length ? "small" : "all",
	};
}
