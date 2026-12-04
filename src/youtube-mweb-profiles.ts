export type MwebProfile = {
	name: string;
	userAgent: string;
};

export const MWEB_PROFILES: readonly MwebProfile[] = [
	{
		name: "ipad",
		userAgent:
			"Mozilla/5.0 (iPad; CPU OS 16_7_10 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1,gzip(gfe)",
	},
	{
		name: "iphone",
		userAgent:
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1,gzip(gfe)",
	},
	{
		name: "android",
		userAgent:
			"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36,gzip(gfe)",
	},
];

type Score = { served: number; refused: number };

const REFUSAL_COOLDOWN_MS = 45_000;
const DECAY = 0.9;

export type MwebProfileStats = MwebProfile & Score & { active: boolean; successRate: number };

export class MwebProfileRotation {
	private index = 0;
	private lastRefusal = Number.NEGATIVE_INFINITY;
	private readonly scores: Score[];

	constructor(
		private readonly profiles: readonly MwebProfile[],
		private readonly now: () => number = Date.now,
	) {
		if (profiles.length === 0) throw new Error("at least one MWEB profile is required");
		this.scores = profiles.map(() => ({ served: 0, refused: 0 }));
	}

	current(): MwebProfile {
		return this.profiles[this.index] as MwebProfile;
	}

	noteServed(userAgent: string): void {
		const score = this.scoreOf(userAgent);
		if (score) score.served += 1;
	}

	noteRefused(): MwebProfile {
		const at = this.now();
		if (at - this.lastRefusal < REFUSAL_COOLDOWN_MS) return this.current();
		this.lastRefusal = at;
		const from = this.current();
		for (const score of this.scores) {
			score.served *= DECAY;
			score.refused *= DECAY;
		}
		(this.scores[this.index] as Score).refused += 1;
		if (this.profiles.length > 1) this.index = this.bestOther();
		const to = this.current();
		console.log(`[mweb] ${from.name} refused, now ${to.name} ${this.summary()}`);
		return to;
	}

	stats(): MwebProfileStats[] {
		return this.profiles.map((profile, index) => {
			const score = this.scores[index] as Score;
			return {
				...profile,
				...score,
				active: index === this.index,
				successRate: successRate(score),
			};
		});
	}

	private bestOther(): number {
		let best = -1;
		for (let offset = 1; offset < this.profiles.length; offset += 1) {
			const candidate = (this.index + offset) % this.profiles.length;
			if (
				best === -1 ||
				successRate(this.scores[candidate] as Score) > successRate(this.scores[best] as Score)
			) {
				best = candidate;
			}
		}
		return best;
	}

	private scoreOf(userAgent: string): Score | undefined {
		const index = this.profiles.findIndex((profile) => profile.userAgent === userAgent);
		return index === -1 ? undefined : this.scores[index];
	}

	private summary(): string {
		return this.stats()
			.map(
				(profile) => `${profile.name}=${Math.round(profile.served)}/${Math.round(profile.refused)}`,
			)
			.join(" ");
	}
}

function successRate(score: Score): number {
	return (score.served + 1) / (score.served + score.refused + 2);
}

export const mwebProfiles = new MwebProfileRotation(MWEB_PROFILES);
