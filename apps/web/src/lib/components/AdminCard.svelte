<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { terminalHref } from '#lib/terminal.js';
	import { projectHref } from '#lib/backends.js';
	import { pathInCheckout } from '#lib/code/file-location.js';
	import Shield from '@lucide/svelte/icons/shield-check';
	import type { AdminRequest } from '@kemiri/protocol';
	import type { BackendConnection } from '#lib/harness.svelte.js';
	import { adminRequest, literal, sealPassword, uncheckedReason, verifyChallenge, type Challenge } from '#lib/admin-commands.js';
	import { Button } from './ui/button/index.js';

	let { backend, request: r }: { backend: BackendConnection; request: AdminRequest } = $props();
	const checkout = $derived(backend.projects.find((p) => p.id === r.projectId));
	const project = $derived(checkout?.name ?? r.projectId);
	const agent = $derived(r.workerId ?? (r.threadId === 'main' ? 'Main chat' : r.threadId));
	const states = $derived({
		waiting: 'Needs you',
		authenticating: 'Checking password…',
		running: 'Approved · Running',
		stopped: 'Stopped',
		terminal: 'Terminal chosen',
		ran: `Finished · exit ${r.exitCode}`,
		not_run: 'Not run',
		expired: 'Expired',
		unavailable: 'Unavailable',
		file_changed: 'File changed',
		interrupted: 'Interrupted',
		timed_out: `Timed out · exit ${r.exitCode ?? 124}`,
		could_not_sign_in: 'Sign-in failed',
	});
	const warning = $derived(r.pins.some((pin) => pin.uid !== 0 || (pin.mode & 0o022) !== 0));
	const script = $derived(/\/(?:\w*sh|python[\d.]*|perl|ruby|node|bun|env)$/.test(r.argv[0]) || r.pins.length > 1);
	const unchecked = $derived(r.pins.filter((pin) => pin.unchecked));
	// Files behind a folder only root can open have nothing to list among the checked ones.
	const checked = $derived(r.pins.filter((pin) => pin.unchecked !== 'hidden'));
	let privateOutput = $state(false);
	let output = $state<HTMLPreElement>();
	let followOutput = true;
	$effect(() => {
		if (output && r.output && followOutput) output.scrollTop = output.scrollHeight;
	});
	let dialog = $state<HTMLDialogElement>();
	let input = $state<HTMLInputElement>();
	let challenge = $state.raw<Challenge>();
	let formatError = $state('');
	let busy = $state(false),
		visible = $state(false),
		error = $state('');
	let expiry: ReturnType<typeof setTimeout>;
	let disposed = false;
	function close() {
		clearTimeout(expiry);
		if (input) input.value = '';
		visible = false;
		formatError = '';
		challenge = undefined;
		dialog?.close();
	}
	onDestroy(() => {
		disposed = true;
		close();
	});
	$effect(() => {
		if (r.status !== 'waiting' || !backend.authSessionId) close();
	});
	async function review() {
		if (busy || challenge) return;
		busy = true;
		error = '';
		try {
			const session = backend.authSessionId;
			if (!session || !crypto.subtle) throw Error('A secure connection and device sign-in are required.');
			const sheet = await adminRequest(backend.client, { type: 'admin.begin', requestId: r.requestId });
			await verifyChallenge(r, sheet, session);
			if (disposed || backend.authSessionId !== session || r.status !== 'waiting') return;
			challenge = sheet;
			expiry = setTimeout(
				() => {
					close();
					error = 'Approval expired. Review again to continue.';
				},
				Math.max(0, Date.parse(sheet.expiresAt) - Date.now()),
			);
			await tick();
			if (challenge === sheet) {
				dialog?.showModal();
				input?.focus();
			}
		} catch (e) {
			close();
			error = e instanceof Error ? e.message : 'Cannot open a protected approval sheet.';
		} finally {
			busy = false;
		}
	}
	async function run() {
		const sheet = challenge;
		if (!sheet || busy || !input) return;
		const password = new TextEncoder().encode(input.value);
		input.value = '';
		if (!password.length || password.length > 254 || password.some((byte) => byte === 0 || byte === 10 || byte === 13)) {
			password.fill(0);
			formatError = 'Enter 1–254 bytes without line breaks or NUL.';
			input.focus();
			return;
		}
		close();
		busy = true;
		error = '';
		try {
			const sealed = await sealPassword(sheet, password);
			if (disposed || r.status !== 'waiting') return;
			await verifyChallenge(r, sheet, backend.authSessionId ?? '');
			if (disposed || Date.now() >= Date.parse(sheet.expiresAt)) throw Error();
			await adminRequest(backend.client, {
				type: 'admin.submit',
				requestId: r.requestId,
				attempt: sheet.attempt,
				privateOutput,
				sealed,
			});
		} catch {
			error = 'Could not confirm submission. Check the latest status before trying again.';
			await backend.refreshAdminRequests();
		} finally {
			busy = false;
		}
	}
	let responding = $state(false);
	async function respond(action: 'admin.deny' | 'admin.stop') {
		if (responding || (busy && action === 'admin.deny')) return;
		responding = true;
		error = '';
		try {
			await adminRequest(backend.client, { type: action, requestId: r.requestId });
		} catch {
			error = action === 'admin.stop' ? 'Stop not confirmed. Check the latest status.' : 'Could not confirm refusal.';
			await backend.refreshAdminRequests();
		} finally {
			responding = false;
		}
	}
</script>
<svelte:window onpagehide={close}/>
{#snippet command()}
 <pre dir="ltr">{r.argv.map(literal).join(' ')}</pre>
 <p class="muted">In <code>{literal(r.cwd)}</code> · {r.pins[0]?.uid===0 ? 'Root-owned program' : `Program owner: UID ${r.pins[0]?.uid}`} · No input · {r.timeoutSeconds} s limit</p>
 {#if warning || script}<p class="warn">{warning?'A file may be writable outside root. ':''}{script?'Check scripts and file contents before approving.':''}</p>{/if}
 {#if unchecked.length}
  <div class="unchecked" role="note">
   <p class="warn"><strong>Contents not checked</strong></p>
   {#each unchecked as pin}
    <p class="warn"><code>{literal(pin.path)}</code><br/>{uncheckedReason(pin)}</p>
   {/each}
  </div>
 {/if}
 {#if warning || checked.length>1}
  <details><summary>Files checked before launch · {checked.length}</summary>
   {#each checked as pin}
    {@const path=pathInCheckout(pin.path,checkout?.path)}
    <p class="muted"><code>{literal(pin.path)}</code> · UID {pin.uid} · {(pin.mode & 0o7777).toString(8)}{pin.unchecked ? ' · contents not checked' : ''}
     {#if path && backend.features?.includes('project-files')}<a class="underline" href={`${projectHref(backend.id,r.projectId)}?file=${encodeURIComponent(path)}`} target="_blank" rel="noopener noreferrer">View file</a>{/if}
    </p>
   {/each}
  </details>
 {/if}
{/snippet}
{#snippet sharing()}
 <label class="sharing"><input type="checkbox" bind:checked={privateOutput}/>Only show me the output</label>
 <p class="muted">{privateOutput?'Only paired devices see output. The agent gets the exit code.':'Output goes to the agent.'}</p>
{/snippet}
<article class:pending={r.status==='waiting'}>
 <header><strong><Shield size={17}/>Run as administrator</strong><span role="status">{states[r.status]}</span></header>
 <p class="muted"><bdi>{project}</bdi> · <bdi>{agent}</bdi>{r.taskId ? ` · ${r.taskId}`:''} · on <bdi>{backend.name}</bdi> as root</p>
 {@render command()}
 <p><b>The agent says</b> <bdi>{r.reason}</bdi></p>
 {#if r.status==='waiting'}
  {#if r.tries}<p class="warn" role="alert">Wrong password or sign-in refused. Nothing ran. {3-r.tries} {r.tries===2?'try':'tries'} left.</p>{/if}
  <p class="muted">Expires {new Date(r.expiresAt).toLocaleString()}.</p>
  {@render sharing()}
  {#if error}<p role="alert" class="warn">{error}</p>{/if}
  <footer><Button variant="outline" disabled={busy || responding} onclick={()=>respond('admin.deny')}>Don’t run</Button><Button disabled={busy || responding} onclick={review}>Review and run…</Button></footer>
  {#if backend.features?.includes('terminal')}
   <a class="underline" href={`${terminalHref(backend.id)}?session=admin-${encodeURIComponent(r.requestId)}`}>Open in a terminal instead</a>
  {/if}
 {:else if r.status==='terminal'}<p>Manual run selected. No result goes to the agent.</p>
 {:else if r.status==='interrupted'}<p class="warn">Connection to the runner lost. Check the computer before running again.</p>
 {:else if r.status==='file_changed'}<p class="warn">Nothing ran. Ask for a new command after checking the files.</p>
 {:else if r.status==='unavailable'}<p class="warn">Approval unavailable. Check device sign-in, permissions and sudo support.</p>
 {:else if r.status==='could_not_sign_in'}<p class="warn">Nothing ran. Check the password and sudo policy.</p>
 {:else if r.status==='expired'}<p>Nothing ran. A new request is needed.</p>
 {:else if r.status==='not_run'}<p>Refused or withdrawn. {r.note ?? ''}</p>
 {/if}
 {#if ['running','ran','stopped','timed_out'].includes(r.status)}
  <pre class="output" bind:this={output} onscroll={(e)=>{const box=e.currentTarget; followOutput=box.scrollHeight-box.scrollTop<=box.clientHeight+1}}>{r.output || (r.status==='running'?'Waiting for output…':r.privateOutput && r.output===undefined?'Private output not saved':'No output')}</pre>
  <p class="muted">{r.privateOutput?'Private output · exit code only for the agent.':'Output shared with the agent.'}{r.used===false?' sudo did not ask for a password.':''}</p>
 {/if}
 {#if r.status==='running'}
  {#if error}<p role="alert" class="warn">{error}</p>{/if}
  <footer><Button variant="outline" disabled={responding || r.stopping} onclick={()=>respond('admin.stop')}>{r.stopping?'Stopping…':'Stop'}</Button></footer>
 {:else if r.status==='stopped' || r.status==='timed_out'}
  <p class="warn">Changes aren’t undone. Detached processes may still run on macOS.</p>
 {/if}
 {#if r.finishedAt}<p class="muted">{new Date(r.finishedAt).toLocaleString()}</p>{/if}
</article>
{#if challenge}
 <dialog bind:this={dialog} aria-label="Run as administrator" oncancel={close}>
  <section>
   <strong><Shield size={19}/>Run as administrator</strong>
   <p>On <bdi>{challenge.computer}</bdi> as <b>root</b>. Asked by <bdi>{agent}</bdi> · <bdi>{project}</bdi>.</p>
   {@render command()}
   <p class="warn">Root can change anything on this computer.</p>
   {@render sharing()}
   <label>Password for <bdi>{challenge.user}</bdi> on <bdi>{challenge.computer}</bdi>
    <input bind:this={input} type={visible?'text':'password'} autocomplete="off" autocapitalize="off" spellcheck="false" autocorrect="off" />
   </label>
   {#if formatError}<p class="warn" role="alert">{formatError}</p>{/if}
   <button class="show" onclick={()=>visible=!visible}>{visible?'Hide':'Show'} password</button>
   <p class="muted">Sealed for sudo on <bdi>{challenge.computer}</bdi>. Not saved or sent to the agent.</p>
   <footer><Button variant="outline" onclick={close}>Cancel</Button><Button disabled={busy} onclick={run}>Run command</Button></footer>
  </section>
 </dialog>
{/if}
<style>
 article,section {display:grid;grid-template-columns:minmax(0,1fr);gap:9px;padding:14px;color:var(--chat-fg);font:400 14px/1.45 var(--font-sans);overflow-wrap:anywhere}
 article,dialog {border:1px solid var(--chat-border);border-radius:16px;background:var(--chat-surface)}
 article.pending {border-color:color-mix(in srgb,var(--accent-2) 52%,var(--chat-border))}
 header,footer,strong {display:flex;align-items:center;gap:7px;flex-wrap:wrap}
 header {justify-content:space-between} strong {font-weight:650;font-size:15px}
 span {font-size:12px;font-weight:600;background:var(--chat-surface-2);border-radius:20px;padding:3px 9px}
 .pending span,.show {color:var(--accent-2)} .show {justify-self:end;padding:6px 0}
 .muted,b,.warn {font-size:12.5px;color:var(--chat-fg-muted)} .warn {color:color-mix(in srgb,var(--chat-warning) 68%,var(--chat-fg))}
 pre {white-space:pre-wrap;overflow-wrap:anywhere;font:500 14px/1.5 var(--font-mono);background:var(--chat-bg);padding:11px;border-radius:10px;font-variant-ligatures:none}
 .unchecked {display:grid;gap:6px;padding:9px 11px;border-radius:10px;background:color-mix(in srgb,var(--chat-warning) 11%,transparent)}
 .unchecked strong {font-size:12.5px} .unchecked code {color:var(--chat-fg);font-family:var(--font-mono)}
 .output {max-height:17rem;overflow:auto} footer {justify-content:flex-end;margin-top:3px}
 dialog {margin:auto;width:min(460px,calc(100% - 24px));max-height:92dvh;overflow:auto;box-shadow:var(--chat-shadow);pointer-events:auto}
 dialog::backdrop {background:#080b1166;backdrop-filter:blur(3px)} section {padding:20px;gap:12px} section strong {font-size:18px}
 .sharing {display:flex;align-items:center;gap:8px} label {font-weight:600} input:not([type=checkbox]) {display:block;margin-top:6px;width:100%;font-size:16px;background:var(--chat-bg);border-radius:9px;border:1px solid var(--chat-border);padding:10px}
 @media(max-width:540px){dialog {width:100%;max-width:none;margin:auto 0 0;border-radius:20px 20px 0 0;padding-bottom:env(safe-area-inset-bottom)}footer :global(button){min-height:44px}}
</style>
