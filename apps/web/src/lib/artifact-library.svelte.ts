import type { Artifact, ArtifactLibraryProject, ArtifactTaskFacts, ArtifactsChangedEvent } from '@kemiri/protocol';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { ArtifactLibraryRefresh } from './artifact-library-refresh.js';
import { boardTaskFolders, fallbackLibrary, mergeLibraries, type BackendLibrary } from './artifact-library.js';
import { harness, type BackendConnection } from './harness.svelte.js';

export const supportsArtifactLibrary = (backend: BackendConnection) => backend.connection.features?.includes('artifact-library') === true;

function applyEventToLibrary(
	library: BackendLibrary,
	event: ArtifactsChangedEvent,
	knownProjects: readonly { id: string; name: string; archived?: boolean }[],
): BackendLibrary {
	const rest = library.artifacts.filter(artifact => artifact.projectId !== event.projectId || artifact.id !== event.artifact.id);
	let projects = library.projects;
	if (!event.deleted && !projects.some(project => project.id === event.projectId)) {
		const known = knownProjects.find(project => project.id === event.projectId);
		if (known) {
			projects = [...projects, { id: known.id, name: known.name, archived: known.archived === true }];
		}
	}
	return { ...library, projects, artifacts: event.deleted ? rest : [event.artifact, ...rest] };
}

function mergeLibraryMetadata(
	library: BackendLibrary,
	addedProjects: readonly ArtifactLibraryProject[],
	addedTasks: readonly ArtifactTaskFacts[],
): BackendLibrary {
	let projects = library.projects;
	if (addedProjects.length > 0) {
		const byId = new Map(projects.map(project => [project.id, project]));
		for (const project of addedProjects) byId.set(project.id, project);
		projects = [...byId.values()];
	}
	let tasks = library.tasks;
	if (addedTasks.length > 0) {
		const byKey = new Map(tasks.map(task => [`${task.projectId}\u0000${task.id}`, task]));
		for (const task of addedTasks) byKey.set(`${task.projectId}\u0000${task.id}`, task);
		tasks = [...byKey.values()];
	}
	if (projects === library.projects && tasks === library.tasks) return library;
	return { ...library, projects, tasks };
}

class BackendArtifactLibrary {
	library = $state.raw<BackendLibrary>({ artifacts: [], projects: [], tasks: [] });
	loaded = $state(false);
	problem = $state('');
	readonly refresh = new ArtifactLibraryRefresh(isCurrent => this.#load(isCurrent));
	#active = false;
	#loading = false;
	#pendingDuringLoad: ArtifactsChangedEvent[] = [];
	#hydrationGeneration = 0;
	#hydratingKeys = new Set<string>();
	#unsubscribe: (() => void) | undefined;
	stopLoading?: () => void;

	constructor(readonly backend: BackendConnection) {}

	setActive(active: boolean) {
		this.#active = active;
		this.#hydrationGeneration += 1;
		this.#hydratingKeys.clear();
		this.#pendingDuringLoad = [];
		if (active) {
			this.#unsubscribe ??= this.backend.client.onArtifactsChanged(event => this.#onArtifactsChanged(event));
			this.loaded = false;
		} else {
			this.#unsubscribe?.();
			this.#unsubscribe = undefined;
		}
		this.refresh.setActive(active);
	}

	apply(event: ArtifactsChangedEvent) {
		this.library = applyEventToLibrary(this.library, event, this.backend.projects);
	}

	#onArtifactsChanged(event: ArtifactsChangedEvent) {
		this.apply(event);
		if (this.#loading) {
			this.#pendingDuringLoad.push(event);
			return;
		}
		if (!event.deleted) void this.#hydrateMissingMetadata(event);
	}

	async #hydrateMissingMetadata(event: ArtifactsChangedEvent) {
		const missingProject = !this.library.projects.some(project => project.id === event.projectId);
		const taskId = event.artifact.taskId;
		const missingTask = taskId !== null && !this.library.tasks.some(task => task.projectId === event.projectId && task.id === taskId);
		if (!missingProject && !missingTask) return;

		const key = `${event.projectId}\u0000${missingProject ? 'p' : ''}\u0000${missingTask ? taskId : ''}`;
		if (this.#hydratingKeys.has(key)) return;
		this.#hydratingKeys.add(key);
		const generation = this.#hydrationGeneration;
		try {
			const addedProjects: ArtifactLibraryProject[] = [];
			const addedTasks: ArtifactTaskFacts[] = [];
			if (supportsArtifactLibrary(this.backend)) {
				if (missingProject) {
					const page = await this.backend.client.readArtifactLibrary(undefined, { projectIds: [event.projectId], limit: 1 });
					addedProjects.push(...page.projects);
					addedTasks.push(...page.tasks);
				}
				const stillMissingTask =
					missingTask &&
					!addedTasks.some(task => task.projectId === event.projectId && task.id === taskId) &&
					!this.library.tasks.some(task => task.projectId === event.projectId && task.id === taskId);
				if (stillMissingTask) {
					const trail = await this.backend.client.readArtifactTrail(event.projectId, event.artifact.id);
					addedTasks.push(...trail.tasks);
				}
			} else if (missingTask) {
				const board = await this.backend.client.readBoard(event.projectId, { includeArchived: true }).catch(() => undefined);
				if (board) addedTasks.push(...boardTaskFolders(event.projectId, board));
			}
			if (!this.#active || generation !== this.#hydrationGeneration) return;
			this.library = mergeLibraryMetadata(this.library, addedProjects, addedTasks);
		} catch {
			// Best-effort metadata hydration: the artifact itself is already applied.
		} finally {
			this.#hydratingKeys.delete(key);
		}
	}

	async #load(isCurrent: () => boolean) {
		this.#loading = true;
		this.#pendingDuringLoad = [];
		try {
			let library: BackendLibrary = { artifacts: [], projects: [], tasks: [] };
			let partial = false;
			if (supportsArtifactLibrary(this.backend)) {
				let before: string | undefined;
				const cursors = new Set<string>();
				do {
					const page = await this.backend.client.readArtifactLibrary(before);
					if (!isCurrent()) return;
					library.artifacts.push(...page.artifacts);
					library.projects.push(...page.projects);
					library.tasks.push(...page.tasks);
					before = page.nextBefore ?? undefined;
					if (before && cursors.has(before)) throw new Error('The artifact library repeated a page.');
					if (before) cursors.add(before);
				} while (before);
			} else {
				const projects = this.backend.projects;
				// Read a few projects at a time. A board read can be refused without losing that project's artifacts.
				for (let offset = 0; offset < projects.length; offset += 4) {
					const reads = await Promise.allSettled(projects.slice(offset, offset + 4).map(async project => {
						const [artifacts, board] = await Promise.all([
							this.backend.client.listArtifacts(project.id, { limit: 500 }),
							this.backend.client.readBoard(project.id, { includeArchived: true }).catch(() => undefined)
						]);
						return fallbackLibrary({ id: project.id, name: project.name, archived: project.archived === true }, artifacts, board);
					}));
					if (!isCurrent()) return;
					for (const read of reads) {
						if (read.status === 'rejected') { partial = true; continue; }
						library.artifacts.push(...read.value.artifacts);
						library.projects.push(...read.value.projects);
						library.tasks.push(...read.value.tasks);
					}
				}
			}
			if (!isCurrent()) return;
			const replayed = this.#pendingDuringLoad;
			this.#pendingDuringLoad = [];
			for (const event of replayed) {
				library = applyEventToLibrary(library, event, this.backend.projects);
			}
			this.library = library;
			this.problem = partial ? 'Some projects could not be read.' : '';
			for (const event of replayed) {
				if (!event.deleted) void this.#hydrateMissingMetadata(event);
			}
		} catch (error) {
			if (isCurrent()) this.problem = error instanceof Error ? error.message : String(error);
		} finally {
			this.#loading = false;
			if (isCurrent()) this.loaded = true;
		}
	}

	stop() {
		this.stopLoading?.();
		this.setActive(false);
	}
}

class ArtifactLibrary {
	#backends = new SvelteMap<string, BackendArtifactLibrary>();
	entries = $derived(mergeLibraries([...this.#backends].map(([id, feed]) => [id, feed.library])));
	loading = $derived([...this.#backends.values()].some(feed => feed.backend.ready && !feed.loaded));
	problems = $derived([...this.#backends.values()].flatMap(feed => feed.problem ? [`${feed.backend.name}: ${feed.problem}`] : []));

	upsert(backendId: string, artifact: Artifact) {
		this.#backends.get(backendId)?.apply({ type: 'artifacts.changed', projectId: artifact.projectId, artifact, deleted: false });
	}

	retry() { for (const feed of this.#backends.values()) feed.refresh.refresh(); }

	connect(isOpen: () => boolean) {
		$effect(() => {
			const backends = harness.backends;
			untrack(() => {
				for (const [id, feed] of this.#backends) {
					if (!backends.includes(feed.backend)) { feed.stop(); this.#backends.delete(id); }
				}
				for (const backend of backends) {
					if (this.#backends.has(backend.id)) continue;
					const feed = new BackendArtifactLibrary(backend);
					this.#backends.set(backend.id, feed);
					feed.stopLoading = $effect.root(() => {
						$effect(() => {
							if (!isOpen() || !backend.ready) return;
							if (!supportsArtifactLibrary(backend)) {
								// Reading the lazy getter subscribes before waiting for old backends' project lists.
								void backend.projects;
								if (!backend.projectsLoaded) return;
							}
							untrack(() => feed.setActive(true));
							return () => feed.setActive(false);
						});
					});
				}
			});
		});
	}
}

export const artifactLibrary = new ArtifactLibrary();
