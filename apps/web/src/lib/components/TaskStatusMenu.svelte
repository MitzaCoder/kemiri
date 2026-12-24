<script lang="ts">
 import { DropdownMenu } from 'bits-ui';
 import type { BoardTaskStatus, BoardTask } from '@kemiri/protocol';
 import TaskStatusBadge from './TaskStatusBadge.svelte';
 import TaskStateMascot from './TaskStateMascot.svelte';
 import { taskMascotKind } from '#lib/task-mascot.js';
 import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
 import { taskDisplayWords, taskDisplayToneClass, taskStatusToneClass, taskStatusWords } from '#lib/tasks.js';
 import { TASK_STATUS_CHOICES } from '#lib/task-waiting.js';
 let {task, status, supportsWaiting, label, disabled=false, onpick}: {task?:BoardTask; status:BoardTaskStatus; supportsWaiting:boolean; label?:string; disabled?:boolean; onpick:(status:BoardTaskStatus)=>void}=$props();
 const statusTone = $derived(task ? taskDisplayToneClass(task) : taskStatusToneClass(status));
 const statusLabel = $derived(label ?? (task ? taskDisplayWords(task) : taskStatusWords(status)));
</script>
{#snippet statusGlyph()}
 <TaskStateMascot kind={taskMascotKind(task)} identity={`header:${task?.id ?? ''}`} stamp={task?.state?.since} size={24} decorative>
  {#snippet fallback()}<span class="task-status-dot shrink-0 {statusTone}" aria-hidden="true"></span>{/snippet}
 </TaskStateMascot>
{/snippet}
{#if disabled}
 {#if label || task?.state}<span class="task-status-pill {statusTone}" title={statusLabel}>{@render statusGlyph()}<span class="truncate">{statusLabel}</span></span>{:else}<TaskStatusBadge {status}/>{/if}
{:else}
<DropdownMenu.Root>
 <DropdownMenu.Trigger class="group task-status-touch cursor-pointer rounded-full" aria-label="Change task status: {statusLabel}" title="Change task status: {statusLabel}" data-status-trigger>
  <span class="task-status-pill">
   {@render statusGlyph()}
   <span class="truncate">{statusLabel}</span>
   <ChevronDownIcon class="size-3.5 shrink-0 text-(--chat-fg-muted) transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none" aria-hidden="true"/>
  </span>
 </DropdownMenu.Trigger>
 <DropdownMenu.Portal><DropdownMenu.Content sideOffset={6} align="start" class="z-[100] max-h-[70dvh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-(--chat-border) bg-(--chat-surface) p-1 shadow-xl" data-status-menu>
  <DropdownMenu.RadioGroup value={status} onValueChange={(value)=>onpick(value as BoardTaskStatus)}>
   {#each TASK_STATUS_CHOICES.filter(choice=>supportsWaiting || choice.status!=='waiting') as choice}
    <DropdownMenu.RadioItem value={choice.status} class="flex cursor-pointer items-center gap-3 rounded-lg p-2.5 outline-none data-highlighted:bg-(--chat-surface-2)">
     <span class="task-status-dot shrink-0 {taskStatusToneClass(choice.status)}" aria-hidden="true"></span>
     <span><span class="block text-sm font-medium">{choice.label}</span><span class="block text-xs text-(--chat-fg-subtle)">{choice.hint}</span></span>
    </DropdownMenu.RadioItem>
   {/each}
  </DropdownMenu.RadioGroup>
 </DropdownMenu.Content></DropdownMenu.Portal>
</DropdownMenu.Root>
{/if}
