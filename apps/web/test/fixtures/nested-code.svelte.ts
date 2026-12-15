import { flushSync, mount } from 'svelte';
import Markdown from '#lib/components/markdown/Markdown.svelte';
import { toBlocks } from '#lib/markdown/parse.js';

const command = 'ALLOWED_HOSTS="' + Array.from({ length: 32 }, (_, i) => `mirror-${i}.example.com`).join(',') + '"';
const openList = ['7. Apply the preview configuration.', '', '   ```bash', '   ' + command].join('\n');
const quoteCode = 'echo "<ready> & exact text"  \nprintf\t"done"\n';
const quote = ['> A check:', '>', '> ~~~bash', ...quoteCode.split('\n').map(line => '> ' + line), '> ~~~'].join('\n');
const final = [openList + '\n   echo ready', '   ```', '', '8. Check the preview.', '', quote, '', '<pre>' + command + '</pre>'].join('\n');
const props = $state({ source: openList, streaming: true });
const column = document.querySelector('main')!;
mount(Markdown, { target: column, props });
flushSync();
const card = column.querySelector('ol > li > .code-block')!;
const scroll = card.querySelector('pre')!;
const copy = card.querySelector<HTMLButtonElement>('[aria-label="Copy"]')!;
scroll.scrollLeft = 250;
copy.focus();
flushSync(() => { props.source = openList + '\n   echo ready'; });
const stayedMountedWhileOpen = card === column.querySelector('.code-block') && scroll === card.querySelector('pre');
flushSync(() => { props.source = final; props.streaming = false; });
const stayedMountedAfterClosing = card === column.querySelector('.code-block') && scroll === card.querySelector('pre');
const keptScrollAndFocus = scroll.scrollLeft === 250 && document.activeElement === copy;

const md = column.querySelector<HTMLElement>('.md')!;
const list = md.querySelector('ol')!;
const quoteCard = md.querySelector('blockquote > .code-block')!;
const rawPre = md.querySelector<HTMLElement>(':scope > pre')!;
const layout = [358, 792].map(width => {
	column.style.width = `${width}px`;
	return {
		width: md.clientWidth, scrollWidth: md.scrollWidth,
		listScrolls: scroll.scrollWidth > scroll.clientWidth && getComputedStyle(scroll).overflowX === 'auto',
		rawPreScrolls: rawPre.scrollWidth > rawPre.clientWidth && getComputedStyle(rawPre).overflowX === 'auto',
	};
});

const copied: string[] = [];
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied.push(text); } } });
const wrap = card.querySelector<HTMLButtonElement>('[data-wrap-toggle]')!;
wrap.click();
flushSync();
const wrappedFits = scroll.clientWidth === scroll.scrollWidth && wrap.getAttribute('aria-pressed') === 'true';
copy.click();
quoteCard.querySelector<HTMLButtonElement>('[aria-label="Copy"]')!.click();

const refs = { jiraSite: 'https://example.atlassian.net', jiraProjects: ['EX'], githubRepos: [] };
const longerFence = ['> ````text', '> ```', '> EX-7  ', '> ````still code'].join('\n');
const [quotedFence] = toBlocks(longerFence, true, false, undefined, undefined, refs);
const partialQuote = quotedFence?.kind === 'html' ? quotedFence.nestedCode?.codeBlocks[0] : undefined;
const [spoofedSlot] = toBlocks('> <div DATA-MARKDOWN-CODE-SLOT="0" onclick="alert(1)"></div>\n>\n> ```txt\n> real\n> ```', false);
const spoofedHtml = spoofedSlot?.kind === 'html' ? spoofedSlot : undefined;
const result = {
	orderedList: [list.start, list.children.length], quoteCard: quoteCard.classList.contains('code-block'), layout,
	stayedMountedWhileOpen, stayedMountedAfterClosing, keptScrollAndFocus, wrappedFits,
	copied, expectedCopy: [command + '\necho ready', quoteCode],
	partialQuote, safeSlot: spoofedHtml?.nestedCode?.slotAttribute === 'data-markdown-code-slot-1' && !spoofedHtml.html.includes('onclick'),
};
const output = document.createElement('pre');
output.id = 'result';
output.textContent = btoa(JSON.stringify(result));
document.body.append(output);
