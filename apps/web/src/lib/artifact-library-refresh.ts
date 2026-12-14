/** A route-scoped, single-flight reader. An invalidated response must not request another page or publish. */
export class ArtifactLibraryRefresh {
	#active = false;
	#loading = false;
	#pending = false;
	#revision = 0;

	constructor(private readonly load: (isCurrent: () => boolean) => Promise<void>) {}

	setActive(active: boolean) {
		if (active === this.#active) return;
		this.#active = active;
		if (active) this.refresh();
		else {
			this.#pending = false;
			this.#revision++;
		}
	}

	refresh() {
		if (!this.#active) return;
		this.#revision++;
		this.#pending = true;
		void this.#loadPending();
	}

	async #loadPending(): Promise<void> {
		while (this.#active && this.#pending && !this.#loading) {
			this.#pending = false;
			this.#loading = true;
			const revision = this.#revision;
			try {
				await this.load(() => this.#active && revision === this.#revision);
			} finally {
				this.#loading = false;
			}
		}
	}
}
