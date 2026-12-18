import { releaseLabel } from '../packages/server/src/update-report.ts';
import type { RecoveryModeState } from './installed-supervisor.ts';

// A web origin is not proof of local ownership. Only the installed CLI can
// submit a decision. No scripts, forms, project details or account data here.
export function rescuePage(mode?: RecoveryModeState): string {
	const choices = mode && mode.options.length > 0;
	return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kemiri recovery</title>
<style>
:root{color-scheme:light dark;font:16px/1.5 system-ui;background:light-dark(#f5f6f7,#151619);color:light-dark(#232933,#ebedf1)}
main{max-width:34rem;margin:6vh auto;padding:clamp(16px,5vw,36px);background:light-dark(white,#202227);border-radius:20px}
strong{color:light-dark(#146958,#86dbbe)}h1{font-size:1.55rem;margin:.5rem 0}h2{font-size:1.04rem;margin:1.4rem 0 .25rem}p{margin:.25rem 0 1rem}code{display:block;background:light-dark(#eff3f5,#131519);padding:10px 12px;border-radius:8px;overflow-wrap:anywhere;user-select:all}
</style><main><strong>Kemiri · Recovery</strong>${mode ? `<h1>Choose how to go back</h1>
<p>${releaseLabel(mode.toVersion)} failed its checks. Kemiri paused to protect changes made since the update.</p>
${choices ? `<p>Run one command in a terminal on this computer to return to ${releaseLabel(mode.fromVersion)}.</p>
<h2>Keep current data</h2><p>Keep all recent work. The older version might not be able to read upgraded projects.</p><code>kemiri rollback --keep-data</code>
<h2>Restore backups</h2><p>Reopen upgraded projects as they were before the update. Later changes will disappear from Kemiri. The newer files stay separate for manual recovery.</p><code>kemiri rollback --restore-backups</code>` : '<p>The backups need inspection. Leave Kemiri paused and ask for help.</p>'}` : `<h1>Kemiri couldn’t start</h1><p>The server stopped before it could open the app. Kemiri will try again automatically.</p><h2>Go back to the previous version</h2><p>Run this in a terminal on this computer. It keeps current data, which older versions may not be able to read.</p><code>kemiri rollback</code>`}
<h2>Need help?</h2><p>Preview a private report before sharing it.</p><code>kemiri bug-report</code></main></html>`;
}
export function serveRescue(port: number, mode?: RecoveryModeState) {
	const page = rescuePage(mode);
	return Bun.serve({ hostname: '127.0.0.1', port, fetch(request) {
		if (request.method !== 'GET' || new URL(request.url).pathname !== '/') return new Response(null, {status:404});
		return new Response(page, { headers: { 'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" } });
	} });
}
