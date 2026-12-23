// Individual organisms of abstract producer species that live on habitat cells, grouped into a community; see the README.
import { isWaterBiome } from "../planet/biomes.js";
import { createSeededRandom } from "../planet/seededRandom.js";
import { consumeResource, describeLimit, isWithinLimit, RESOURCES, stepHabitat } from "./habitat.js";

// Each heritable trait is the optimum of one habitat condition.
export const TRAIT_CONDITIONS = { temperatureOptimum: "temperature", moistureOptimum: "moisture" };
export const TRAITS = Object.keys(TRAIT_CONDITIONS);

// Selection and mutation are off by default, so these defaults behave exactly like the trait-free model.
export const DEFAULT_PRODUCER = {
	uptake: { water: 0.05, nutrients: 0.02 },
	growthRate: 0.2,
	maintenance: 0.05,
	maxBiomass: 1,
	reproductionBiomass: 0.6,
	offspringBiomass: 0.2,
	reproductionChance: 0.5,
	minBiomass: 0.05,
	maxAge: 400,
	mortalityChance: 0.01,
	maxPerCell: 50,
	maxOrganisms: 100000,
	founderTraits: { temperatureOptimum: 0.5, moistureOptimum: 0.5 },
	selectionStrength: 0,
	mutationRate: 0,
	mutationSize: 0.05,
	dispersalChance: 0,
};
// Species overrides that turn on selection and mutation.
export const EVOLVING_PRODUCER = {
	founderTraits: { temperatureOptimum: 0.5, moistureOptimum: 0.5 },
	selectionStrength: 2,
	mutationRate: 0.1,
	mutationSize: 0.05,
};
export const DEATH_CAUSES = ["starvation", "oldAge", "mortality"];

// A consumer eats `grazing` of its cell's producer biomass per tick (the cell's consumers share it), turns `efficiency` energy per unit of biomass eaten into energy, pays `upkeep` a tick,
// and at `reproductionEnergy` gives a child `offspringEnergy` of its own; before it eats, with `moveChance` it walks to a random land neighbour for `moveCost` energy; it has no random mortality. Energy is in the units of biomass.
export const DEFAULT_CONSUMER = {
	grazing: 0.02,
	efficiency: 0.5,
	upkeep: 0.005,
	reproductionEnergy: 1,
	offspringEnergy: 0.5,
	maxAge: 300,
	moveChance: 0.05,
	moveCost: 0.02,
};
export const CONSUMER_KINDS = {
	grazing: "fraction",
	efficiency: "nonNegative",
	upkeep: "nonNegative",
	reproductionEnergy: "nonNegative",
	offspringEnergy: "nonNegative",
	maxAge: "count",
	moveChance: "fraction",
	moveCost: "nonNegative",
};
export const ORGANISM_KINDS = ["producer", "consumer"];

// The limit kind (see `LIMIT_KINDS` in habitat.js) of each single-number species parameter; founder trait values are fractions.
export const SPECIES_KINDS = {
	growthRate: "fraction",
	maintenance: "fraction",
	reproductionChance: "fraction",
	mortalityChance: "fraction",
	mutationRate: "fraction",
	dispersalChance: "fraction",
	selectionStrength: "nonNegative",
	mutationSize: "nonNegative",
	maxAge: "count",
	maxPerCell: "count",
	maxOrganisms: "count",
};

// Below this total variance a trait is, for any real organism, identical everywhere: the rest is rounding noise, which must not read as a share.
const NEGLIGIBLE_VARIANCE = 1e-12;

function resolveSpecies(overrides) {
	for (const name of Object.keys(overrides)) {
		if (!(name in DEFAULT_PRODUCER)) throw new RangeError(`Unknown species parameter: ${name}.`);
	}
	for (const resource of Object.keys(overrides.uptake ?? {})) {
		if (!RESOURCES.includes(resource)) throw new RangeError(`Unknown resource: ${resource}.`);
	}
	for (const trait of Object.keys(overrides.founderTraits ?? {})) {
		if (!TRAITS.includes(trait)) throw new RangeError(`Unknown trait: ${trait}.`);
	}
	const species = {
		...DEFAULT_PRODUCER,
		...overrides,
		uptake: { ...DEFAULT_PRODUCER.uptake, ...overrides.uptake },
		founderTraits: { ...DEFAULT_PRODUCER.founderTraits, ...overrides.founderTraits },
	};
	const require = (valid, message) => {
		if (!valid) throw new RangeError(message);
	};
	for (const [resource, value] of Object.entries(species.uptake)) {
		require(Number.isFinite(value) && value >= 0, `${resource} uptake must be a non-negative number.`);
	}
	for (const [name, kind] of Object.entries(SPECIES_KINDS)) {
		require(isWithinLimit(kind, species[name]), `${name} must ${describeLimit(kind)}.`);
	}
	for (const [trait, value] of Object.entries(species.founderTraits)) {
		require(isWithinLimit("fraction", value), `founder ${trait} must ${describeLimit("fraction")}.`);
	}
	const { minBiomass, offspringBiomass, reproductionBiomass, maxBiomass } = species;
	require(
		[minBiomass, offspringBiomass, reproductionBiomass, maxBiomass].every(Number.isFinite) &&
			minBiomass >= 0 &&
			minBiomass < offspringBiomass &&
			offspringBiomass + minBiomass < reproductionBiomass &&
			reproductionBiomass <= maxBiomass,
		"Biomass thresholds must satisfy 0 <= minBiomass < offspringBiomass, offspringBiomass + minBiomass < reproductionBiomass <= maxBiomass."
	);
	return species;
}

// The message when a consumer's energy settings make no sense (a child must start with some energy, and the parent must still have some left), else null.
export function consumerThresholdProblem({ reproductionEnergy, offspringEnergy }) {
	return offspringEnergy > 0 && offspringEnergy < reproductionEnergy ? null : "Consumer offspring energy must be above 0 and below the energy at which a consumer reproduces.";
}

function resolveConsumer(overrides) {
	for (const name of Object.keys(overrides)) {
		if (!(name in DEFAULT_CONSUMER)) throw new RangeError(`Unknown consumer parameter: ${name}.`);
	}
	const species = { ...DEFAULT_CONSUMER, ...overrides };
	for (const [name, kind] of Object.entries(CONSUMER_KINDS)) {
		if (!isWithinLimit(kind, species[name])) throw new RangeError(`Consumer ${name} must ${describeLimit(kind)}.`);
	}
	const problem = consumerThresholdProblem(species);
	if (problem !== null) throw new RangeError(problem);
	return species;
}

function emptyTally() {
	return { births: 0, deaths: Object.fromEntries(DEATH_CAUSES.map((cause) => [cause, 0])) };
}

function mix32(value) {
	value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
	value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
	return (value ^ (value >>> 16)) >>> 0;
}

// An organism's draws for a tick depend only on (seed, tick, id), never on processing order.
function organismRandom(seed, tick, id) {
	return createSeededRandom(mix32(mix32(mix32(seed) ^ tick) ^ id));
}

// The cells holding a producer so far (`cellCounts` keys), ascending, within the `placement` cells (checked as `startCells` does) when there are any.
function producerCellIds(world, habitable, placement, cellCounts) {
	const ids = [...cellCounts.keys()].sort((a, b) => a - b);
	if (placement === undefined) return ids;
	const area = new Set(startCells(world, habitable, placement));
	return ids.filter((id) => area.has(id));
}

// The land cell ids founders may start on, ascending: all land, or the `placement` cells once they are checked to be on the globe and on land.
function startCells(world, habitable, placement) {
	if (placement === undefined) return world.cells.filter((cell) => habitable[cell.id]).map((cell) => cell.id);
	const ids = [...new Set(placement)].sort((a, b) => a - b);
	for (const id of ids) {
		if (!Number.isInteger(id) || id < 0 || id >= world.cells.length) {
			throw new RangeError(`Start cell ${id} is not on the globe (cells 0 to ${world.cells.length - 1}).`);
		}
		if (!habitable[id]) throw new RangeError(`Start cell ${id} is water; founders can only start on land.`);
	}
	return ids;
}

// The community each population belongs to; the community is where the state the species share lives.
const communityOf = new WeakMap();

/**
 * A community is one population per species on one world, `{ seed, tick, nextId, maxPerCell, maxOrganisms, habitable, views, populations }`, made by `createCommunity` and stepped by `stepCommunity`.
 * A population is the organisms of one species with that species' parameters (`species`), tallies and dispersal counts, and its `kind`: a `"producer"` (an organism is `{ id, cellId, biomass, age, parentId, traits }`)
 * or a `"consumer"` (`{ id, cellId, energy, age, parentId }`); an organism's species is the population it is in, and organisms carry no species field.
 * `populations` is in species-index order, which never changes. The species share what the community owns:
 * - `seed` and the founder stream: one seeded stream places every founder, populations in order, so a one-species community draws exactly what `createPopulation` always has;
 * - `nextId`: one counter, so organism ids are unique across the community and the per-organism random streams of two species never coincide;
 * - `maxPerCell` and `maxOrganisms`: one cap per cell and one on the whole community, plain properties set when the community is made (from the first species) and read by every species, which all offspring are admitted against (earlier populations first, then in parent-id order);
 * - `views`: one cell view per species, indexed like `populations`, as they were at the start of the latest tick (see `getCellViews`);
 * - `tick` and `habitable` (which cells are land), which each population also reads.
 * A tick runs in this order. (1) The views are built, one per species, before anything changes. (2) The consumer species, if any, acts: its organisms walk, then it grazes the producers in its cells, reading the producer views, and its organisms gain energy, pay upkeep, age, and die or are marked to reproduce.
 * (3) The producers feed from the habitat's stocks, grow, die and are marked to reproduce, on the biomass that is left after grazing, in population order. (4) All offspring are admitted against the shared caps in population order, parents in id order.
 * (5) The habitat steps once. Nothing in a tick depends on the order of organisms within a species except the order of ids.
 * Movement: each consumer, in id order, moves with probability `moveChance` to a uniformly chosen land neighbour (water and lakes are barriers) and pays `moveCost` energy. A target already holding `maxPerCell` organisms
 * (every species, as at the start of the tick and updated by the moves before this one) refuses the move, which then costs nothing. The draws are the consumer's own stream for the tick; with `moveChance` 0 none are made.
 * Grazing: a cell's consumers together eat `grazing` of the cell's producer biomass at the start of the tick (summed over the producer species), each an equal share; every producer in the cell gives up `grazing` of its own biomass, so what is taken is in proportion to biomass.
 * A consumer then gains `efficiency` energy per unit eaten and pays `upkeep`; it dies at energy 0 or less (`starvation`) or at age `maxAge` (`oldAge`); a survivor with at least `reproductionEnergy` gives a child in its own cell `offspringEnergy` of its energy
 * if the cell and community caps admit it. A consumer grazes the cell it is in after moving.
 *
 * Places each species' founders and returns the community. `members` has one entry per species, `{ kind, initialCount, species, placement }` as `createPopulation` takes them (`kind` is `"producer"` by default, and the first member must be a producer;
 * `species` being overrides of `DEFAULT_PRODUCER` or, for a consumer, `DEFAULT_CONSUMER`); founders go on seeded random land cells (biome other than "Water" and "Lake"), or, with `placement` (an array of cell ids), only on those land cells,
 * never more than `maxPerCell` per cell in all. A consumer member starts only on cells that hold a producer (and, with `placement`, are in it); with none it throws, like a count with no room; there is at most one consumer member and it comes after every producer member.
 * A founder consumer starts with `offspringEnergy`. `maxPerCell` and `maxOrganisms` default to the first species' values; a member that sets either to another value throws a RangeError.
 * Throws a RangeError for a bad seed, parameter, count, or placement; from the second species on the message names the species by index.
 */
export function createCommunity(world, { seed = 1, members = [{}], maxPerCell, maxOrganisms } = {}) {
	if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
		throw new RangeError("seed must be an unsigned 32-bit integer.");
	}
	if (!Array.isArray(members) || members.length === 0) throw new RangeError("A community needs at least one species.");
	const kinds = members.map(({ kind = "producer" }) => kind);
	if (kinds.some((kind) => !ORGANISM_KINDS.includes(kind))) throw new RangeError(`A species' kind must be one of: ${ORGANISM_KINDS.join(", ")}.`);
	if (kinds[0] !== "producer") throw new RangeError("The first species must be a producer.");
	if (kinds.filter((kind) => kind === "consumer").length > 1) throw new RangeError("A community has at most one consumer species.");
	if (kinds.lastIndexOf("producer") > (kinds.includes("consumer") ? kinds.indexOf("consumer") : Infinity)) throw new RangeError("The consumer species must come after every producer species.");
	const first = resolveSpecies(members[0].species ?? {});
	const caps = { maxPerCell: maxPerCell ?? first.maxPerCell, maxOrganisms: maxOrganisms ?? first.maxOrganisms };
	const resolved = members.map(({ species = {} }, index) => {
		if (kinds[index] === "consumer") return resolveConsumer(species);
		for (const [name, cap] of Object.entries(caps)) {
			if (species[name] !== undefined && species[name] !== cap) {
				const which = index === 0 ? "The first species" : `Species ${index}`;
				throw new RangeError(`${which} has ${name} ${species[name]}, but the community's is ${cap}; the cap is shared, so set it once.`);
			}
		}
		return resolveSpecies({ ...species, ...caps });
	});
	const habitable = world.cells.map((cell) => !isWaterBiome(cell.biome));
	const random = createSeededRandom(seed);
	const cellCounts = new Map();
	const organisms = members.map(() => []);
	let nextId = 0;
	members.forEach(({ initialCount = 0, placement }, index) => {
		const consumer = kinds[index] === "consumer";
		// Consumers start where the producers placed so far stand (within their `placement`, if they have one), because a founder with nothing to eat starves.
		const landCellIds = consumer ? producerCellIds(world, habitable, placement, cellCounts) : startCells(world, habitable, placement);
		const which = consumer ? "Consumers: " : index === 0 ? "" : `Species ${index}: `;
		let free = 0;
		for (const cellId of landCellIds) free += caps.maxPerCell - (cellCounts.get(cellId) ?? 0);
		const room = Math.min(caps.maxOrganisms - nextId, free);
		if (!Number.isInteger(initialCount) || initialCount < 0 || initialCount > room) {
			const area = consumer
				? ` (consumers start on cells${placement === undefined ? "" : " of the start area"} that hold a producer at tick 0: ${landCellIds.length} cells, with room for ${room}; ${placement === undefined ? "raise the founders" : "draw a larger area, or raise the founders"})`
				: placement === undefined
					? ""
					: ` (the start area has ${landCellIds.length} cells of at most ${caps.maxPerCell}; draw a larger area or lower the founders)`;
			throw new RangeError(`${consumer ? "Consumers" : `${which}initialCount`} must be an integer from 0 to ${room}${area}.`);
		}
		while (organisms[index].length < initialCount) {
			const cellId = landCellIds[Math.floor(random() * landCellIds.length)];
			const count = cellCounts.get(cellId) ?? 0;
			if (count >= caps.maxPerCell) continue;
			cellCounts.set(cellId, count + 1);
			organisms[index].push(
				consumer
					? { id: nextId++, cellId, energy: resolved[index].offspringEnergy, age: 0, parentId: null }
					: { id: nextId++, cellId, biomass: resolved[index].offspringBiomass, age: 0, parentId: null, traits: { ...resolved[index].founderTraits } }
			);
		}
	});
	const community = { seed, tick: 0, nextId, maxPerCell: caps.maxPerCell, maxOrganisms: caps.maxOrganisms, habitable, views: null, populations: [] };
	community.populations = resolved.map((species, index) => {
		// `tick` and `nextId` are the community's, read and set through the population, so a one-species community's population looks as `createPopulation` always returned it.
		const population = {
			kind: kinds[index],
			seed,
			get tick() {
				return community.tick;
			},
			set tick(value) {
				community.tick = value;
			},
			get nextId() {
				return community.nextId;
			},
			set nextId(value) {
				community.nextId = value;
			},
			species,
			organisms: organisms[index],
			lastTick: emptyTally(),
			totals: emptyTally(),
			habitable,
			dispersals: { lastTick: 0, total: 0 },
		};
		communityOf.set(population, community);
		return population;
	});
	community.views = getCellViews(community);
	return community;
}

// The one population of a new one-species community, `initialCount` founders placed as `createCommunity` places them; stepping it steps that community (see `getCommunity`).
export function createPopulation(world, { seed = 1, initialCount = 0, species = {}, placement } = {}) {
	return createCommunity(world, { seed, members: [{ initialCount, species, placement }] }).populations[0];
}

/**
 * The community a population belongs to. A population that was not made by `createCommunity` or `createPopulation` (one read back from JSON, say) is a one-species community
 * of its own: its `tick` and `nextId` are the community's, its caps are its species' `maxPerCell` and `maxOrganisms` as they are when the first call makes that community, and the community is kept for the population.
 * One population of a community of several species cannot stand for it: its `nextId` is the community's, so restoring the species one by one would give each its own counter and mint the same ids. Restore a whole community (see `restoreCommunity` in runFile.js).
 */
export function getCommunity(population) {
	let community = communityOf.get(population);
	if (community === undefined) {
		community = {
			seed: population.seed,
			get tick() {
				return population.tick;
			},
			set tick(value) {
				population.tick = value;
			},
			get nextId() {
				return population.nextId;
			},
			set nextId(value) {
				population.nextId = value;
			},
			maxPerCell: population.species.maxPerCell,
			maxOrganisms: population.species.maxOrganisms,
			habitable: population.habitable,
			views: null,
			populations: [population],
		};
		community.views = getCellViews(community);
		communityOf.set(population, community);
	}
	return community;
}

// The share of demand a cell can meet, taken from its stocks; the limiting resource sets it for all.
function feedCell(habitat, cellId, biomass, uptake) {
	let met = 1;
	for (const resource of RESOURCES) {
		const demand = uptake[resource] * biomass;
		if (demand > 0) met = Math.min(met, habitat.resources[resource][cellId] / demand);
	}
	for (const resource of RESOURCES) {
		consumeResource(habitat, cellId, resource, met * uptake[resource] * biomass);
	}
	return met;
}

// How well an organism's traits suit a cell: 1 when every optimum matches its condition.
function habitatMatch(habitat, cellId, traits, selectionStrength) {
	let mismatch = 0;
	for (const trait of TRAITS) {
		mismatch += (habitat.conditions[TRAIT_CONDITIONS[trait]][cellId] - traits[trait]) ** 2;
	}
	return Math.exp(-selectionStrength * mismatch);
}

// Offspring copy the parent's traits; each mutates with mutationRate by a Gaussian step, clamped to 0-1.
function inheritTraits(traits, species, random) {
	const inherited = { ...traits };
	if (species.mutationRate === 0) return inherited;
	for (const trait of TRAITS) {
		if (random() >= species.mutationRate) continue;
		const gaussian = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
		inherited[trait] = Math.min(1, Math.max(0, inherited[trait] + species.mutationSize * gaussian));
	}
	return inherited;
}

// With probability `chance`, a uniformly chosen land neighbor of the cell (sorted by id), else the cell itself; water is a barrier.
function randomStep(habitable, neighbors, cellId, chance, random) {
	if (chance === 0 || random() >= chance) return cellId;
	const landNeighbors = neighbors[cellId].filter((id) => habitable[id]).sort((a, b) => a - b);
	if (landNeighbors.length === 0) return cellId;
	return landNeighbors[Math.floor(random() * landNeighbors.length)];
}

// Per-cell scratch of one population, indexed by cell id: its organisms' biomass (a producer's) or energy (a consumer's) and their count in each cell, and the cells it occupies in first-seen order.
function scanCells(population) {
	const cellCount = population.habitable.length;
	const amount = new Float64Array(cellCount);
	const count = new Int32Array(cellCount);
	const occupied = [];
	const consumer = population.kind === "consumer";
	for (const organism of population.organisms) {
		const { cellId } = organism;
		if (count[cellId] === 0) occupied.push(cellId);
		count[cellId] += 1;
		amount[cellId] += consumer ? organism.energy : organism.biomass;
	}
	return consumer ? { energy: amount, count, occupied } : { biomass: amount, count, occupied };
}

// A scan without its list of occupied cells: a species' view.
function viewOf({ occupied: _occupied, ...view }) {
	return view;
}

/**
 * The community's species per cell right now, one entry per population in population order, each `{ biomass, count }` for a producer species or `{ energy, count }` for a consumer species:
 * a `Float64Array` of the biomass (or energy) in each cell and an `Int32Array` of the organisms in it, indexed by cell id. Each tick builds the views before anything changes and keeps them as `community.views`,
 * so the consumers read what the producers had at the start of the tick, however the species before them have eaten, grown or died. A view is never changed after it is built (the next tick makes new ones).
 */
export function getCellViews(community) {
	return community.populations.map((population) => viewOf(scanCells(population)));
}

// The consumers' random walk, before they eat (see `createCommunity`); `scans` are the tick-start scans, which are only read.
function moveConsumers(community, neighbors, consumers, scans) {
	const { species, organisms } = consumers;
	const { seed, tick, habitable, maxPerCell } = community;
	const occupants = new Int32Array(habitable.length);
	for (const { count, occupied } of scans) for (const cellId of occupied) occupants[cellId] += count[cellId];
	for (const organism of organisms) {
		const target = randomStep(habitable, neighbors, organism.cellId, species.moveChance, organismRandom(seed, tick, organism.id));
		if (target === organism.cellId || occupants[target] >= maxPerCell) continue;
		occupants[organism.cellId] -= 1;
		occupants[target] += 1;
		organism.cellId = target;
		organism.energy -= species.moveCost;
	}
}

// The consumer phase of a tick, before the producers feed. `scans` are the tick-start scans. The consumers walk first. The cell's consumers then share `grazing` of the cell's tick-start producer biomass, each an equal part,
// and every producer in a cell with consumers gives up `grazing` of its own biomass. Then each consumer, in id order, gains energy for what it ate, pays upkeep, ages, and dies or is marked to reproduce (it reproduces deterministically).
// Returns the consumers that survive, the ones that will bear a child, the tally of deaths, and the scans for the producers to feed from: the tick-start ones with the biomass of the grazed cells summed again
// (in organism order, as a new scan would, so the same numbers), as copies, since the tick-start scans are the views and a view is never changed.
function stepConsumers(community, neighbors, scans, index) {
	const { populations } = community;
	const { species, organisms } = populations[index];
	const tally = emptyTally();
	const alive = [];
	const willBear = [];
	if (organisms.length === 0) return { tally, alive, willBear, scans };
	if (species.moveChance > 0) moveConsumers(community, neighbors, populations[index], scans);
	// Where the consumers eat: where they are after walking.
	const eating = species.moveChance > 0 ? scanCells(populations[index]) : scans[index];
	const consumersPerCell = eating.count;
	const producerAts = populations.flatMap(({ kind }, at) => (kind === "consumer" ? [] : [at]));
	let producerBiomass = scans[producerAts[0]].biomass;
	if (producerAts.length > 1) {
		producerBiomass = new Float64Array(consumersPerCell.length);
		for (const at of producerAts) for (let cellId = 0; cellId < producerBiomass.length; cellId++) producerBiomass[cellId] += scans[at].biomass[cellId];
	}
	const kept = 1 - species.grazing;
	const grazed = scans.slice();
	for (const at of producerAts) {
		const biomass = scans[at].biomass.slice();
		for (const cellId of eating.occupied) biomass[cellId] = 0;
		grazed[at] = { ...scans[at], biomass };
		for (const organism of populations[at].organisms) {
			const { cellId } = organism;
			if (consumersPerCell[cellId] === 0) continue;
			organism.biomass *= kept;
			biomass[cellId] += organism.biomass;
		}
	}
	for (const organism of organisms) {
		const eaten = (species.grazing * producerBiomass[organism.cellId]) / consumersPerCell[organism.cellId];
		organism.energy += species.efficiency * eaten - species.upkeep;
		organism.age += 1;
		let cause = null;
		if (organism.energy <= 0) cause = "starvation";
		else if (organism.age >= species.maxAge) cause = "oldAge";
		if (cause) {
			tally.deaths[cause] += 1;
			continue;
		}
		alive.push(organism);
		if (organism.energy >= species.reproductionEnergy) willBear.push(organism);
	}
	return { tally, alive, willBear, scans: grazed };
}

function stepOnce(community, habitat) {
	const { populations, habitable, seed, tick, maxPerCell, maxOrganisms } = community;
	const tickStart = populations.map(scanCells);
	community.views = tickStart.map(viewOf);
	const tallies = [];
	const survivors = [];
	const parents = [];

	// Consumers act first, reading the tick-start views; the producers then feed on the biomass grazing has left (without consumers nothing has changed, so the first scans stand).
	const consumerIndex = populations.findIndex(({ kind }) => kind === "consumer");
	let scans = tickStart;
	if (consumerIndex >= 0) {
		const { tally, alive, willBear, scans: grazed } = stepConsumers(community, habitat.neighbors, tickStart, consumerIndex);
		tallies[consumerIndex] = tally;
		survivors[consumerIndex] = alive;
		parents[consumerIndex] = willBear;
		scans = grazed;
	}

	// Feeding comes next, for every producer species, from the cells' stocks as the tick finds them; cells are fed in first-seen order.
	const satisfactions = populations.map((population, index) => {
		if (population.kind === "consumer") return null;
		const satisfaction = new Float64Array(habitable.length);
		for (const cellId of scans[index].occupied) {
			satisfaction[cellId] = feedCell(habitat, cellId, scans[index].biomass[cellId], population.species.uptake);
		}
		return satisfaction;
	});

	populations.forEach((population, index) => {
		if (population.kind === "consumer") return;
		const { species } = population;
		const satisfaction = satisfactions[index];
		const tally = emptyTally();
		const alive = [];
		const willBear = [];
		for (const organism of population.organisms) {
			const light = habitat.conditions.light[organism.cellId];
			const match = habitatMatch(habitat, organism.cellId, organism.traits, species.selectionStrength);
			const growth = species.growthRate * light * satisfaction[organism.cellId] * match - species.maintenance;
			organism.biomass = Math.min(species.maxBiomass, organism.biomass * (1 + growth));
			organism.age += 1;
			const random = organismRandom(seed, tick, organism.id);
			const mortalityRoll = random();
			const reproductionRoll = random();
			let cause = null;
			if (organism.biomass < species.minBiomass) cause = "starvation";
			else if (organism.age >= species.maxAge) cause = "oldAge";
			else if (mortalityRoll < species.mortalityChance) cause = "mortality";
			if (cause) {
				tally.deaths[cause] += 1;
				continue;
			}
			alive.push(organism);
			if (organism.biomass >= species.reproductionBiomass && reproductionRoll < species.reproductionChance) {
				willBear.push({ parent: organism, random });
			}
		}
		tallies[index] = tally;
		survivors[index] = alive;
		parents[index] = willBear;
	});

	// Offspring are admitted species by species, in parent-id order, while the cell and global caps allow (survivors of every species count against them); a full target falls back to the parent's cell, and a consumer's child is always in its parent's cell.
	const cellCounts = new Int32Array(habitable.length);
	let total = 0;
	for (const alive of survivors) {
		for (const { cellId } of alive) cellCounts[cellId] += 1;
		total += alive.length;
	}
	populations.forEach((population, index) => {
		const { species } = population;
		const offspring = [];
		let dispersed = 0;
		if (population.kind === "consumer") {
			for (const parent of parents[index]) {
				const count = cellCounts[parent.cellId];
				if (count >= maxPerCell || total >= maxOrganisms) continue;
				cellCounts[parent.cellId] = count + 1;
				total += 1;
				parent.energy -= species.offspringEnergy;
				offspring.push({ id: community.nextId++, cellId: parent.cellId, energy: species.offspringEnergy, age: 0, parentId: parent.id });
			}
		} else {
			for (const { parent, random } of parents[index]) {
				const traits = inheritTraits(parent.traits, species, random);
				let cellId = randomStep(habitable, habitat.neighbors, parent.cellId, species.dispersalChance, random);
				if (cellCounts[cellId] >= maxPerCell) cellId = parent.cellId;
				const count = cellCounts[cellId];
				if (count >= maxPerCell || total >= maxOrganisms) continue;
				cellCounts[cellId] = count + 1;
				total += 1;
				parent.biomass -= species.offspringBiomass;
				if (cellId !== parent.cellId) dispersed += 1;
				offspring.push({
					id: community.nextId++,
					cellId,
					biomass: species.offspringBiomass,
					age: 0,
					parentId: parent.id,
					traits,
				});
			}
		}
		const tally = tallies[index];
		tally.births = offspring.length;
		population.dispersals.lastTick = dispersed;
		population.dispersals.total += dispersed;
		for (const organism of offspring) survivors[index].push(organism);
		population.organisms = survivors[index];
		population.lastTick = tally;
		population.totals.births += tally.births;
		for (const cause of DEATH_CAUSES) population.totals.deaths[cause] += tally.deaths[cause];
	});
	community.tick += 1;
	stepHabitat(habitat, 1);
}

/**
 * Steps a community `ticks` ticks (see `createCommunity` for the order within a tick) and steps the habitat once per tick; do not also call `stepHabitat`.
 * Throws a RangeError unless `ticks` is a non-negative integer. Returns the community.
 */
export function stepCommunity(community, habitat, ticks = 1) {
	if (!Number.isInteger(ticks) || ticks < 0) {
		throw new RangeError("ticks must be a non-negative integer.");
	}
	for (let tick = 0; tick < ticks; tick++) stepOnce(community, habitat);
	return community;
}

// Each tick feeds, grows, kills, and reproduces organisms, then steps the habitat once; do not also call stepHabitat. Steps the whole community the population belongs to.
export function stepPopulation(population, habitat, ticks = 1) {
	stepCommunity(getCommunity(population), habitat, ticks);
	return population;
}

export function getPopulationSummary(population) {
	const { organisms } = population;
	return {
		tick: population.tick,
		count: organisms.length,
		totalBiomass: organisms.reduce((total, organism) => total + organism.biomass, 0),
		occupiedCells: new Set(organisms.map((organism) => organism.cellId)).size,
		lastTick: structuredClone(population.lastTick),
		totals: structuredClone(population.totals),
		traits: summarizeTraits(organisms),
		dispersals: { ...population.dispersals },
	};
}

// A consumer population's counts: `{ count, totalEnergy, occupiedCells, lastTick, totals }`, with `lastTick` and `totals` as in `getPopulationSummary`.
export function getConsumerSummary(population) {
	const { organisms } = population;
	let totalEnergy = 0;
	const cells = new Set();
	for (const { energy, cellId } of organisms) {
		totalEnergy += energy;
		cells.add(cellId);
	}
	return { count: organisms.length, totalEnergy, occupiedCells: cells.size, lastTick: copyTally(population.lastTick), totals: copyTally(population.totals) };
}

// Mean and population standard deviation of each trait, or null for an empty population.
export function summarizeTraits(organisms) {
	if (organisms.length === 0) return null;
	return Object.fromEntries(
		TRAITS.map((trait) => {
			const mean = organisms.reduce((total, organism) => total + organism.traits[trait], 0) / organisms.length;
			const variance =
				organisms.reduce((total, organism) => total + (organism.traits[trait] - mean) ** 2, 0) / organisms.length;
			return [trait, { mean, sd: Math.sqrt(variance) }];
		})
	);
}

// Connected groups of land cells; dispersal never crosses between them. Regions are numbered by their lowest cell id.
export function getDispersalRegions(population, habitat) {
	const { habitable } = population;
	if (habitable.length !== habitat.neighbors.length) throw new RangeError("Population and habitat have different cells.");
	const regionOfCell = habitable.map(() => -1);
	let regionCount = 0;
	for (let start = 0; start < habitable.length; start++) {
		if (!habitable[start] || regionOfCell[start] !== -1) continue;
		regionOfCell[start] = regionCount;
		const stack = [start];
		while (stack.length > 0) {
			for (const neighborId of habitat.neighbors[stack.pop()]) {
				if (!habitable[neighborId] || regionOfCell[neighborId] !== -1) continue;
				regionOfCell[neighborId] = regionCount;
				stack.push(neighborId);
			}
		}
		regionCount += 1;
	}
	return { regionOfCell, regionCount };
}

// The reference for `getGroupDivergence`, which gives the same `divergence` from one pass; keep the two in step (a test compares them).
// Per-group counts and traits for occupied groups (groupOfCell maps cell id to a group id), plus how trait variance splits within and between groups.
export function summarizeGroups(population, groupOfCell) {
	const members = new Map();
	for (const organism of population.organisms) {
		const group = groupOfCell[organism.cellId];
		if (!Number.isInteger(group)) throw new RangeError(`Cell ${organism.cellId} has no group.`);
		if (!members.has(group)) members.set(group, []);
		members.get(group).push(organism);
	}
	const groups = [...members.keys()]
		.sort((a, b) => a - b)
		.map((group) => {
			const organisms = members.get(group);
			return {
				group,
				count: organisms.length,
				totalBiomass: organisms.reduce((total, organism) => total + organism.biomass, 0),
				occupiedCells: new Set(organisms.map((organism) => organism.cellId)).size,
				traits: summarizeTraits(organisms),
			};
		});
	const overall = summarizeTraits(population.organisms);
	if (overall === null) return { groups, divergence: null };
	const total = population.organisms.length;
	const divergence = Object.fromEntries(
		TRAITS.map((trait) => {
			let within = 0;
			let between = 0;
			for (const { count, traits } of groups) {
				within += (count * traits[trait].sd ** 2) / total;
				between += (count * (traits[trait].mean - overall[trait].mean) ** 2) / total;
			}
			return [trait, { within, between, betweenShare: within + between > NEGLIGIBLE_VARIANCE ? between / (within + between) : null }];
		})
	);
	return { groups, divergence };
}

// The number of organisms in each cell, indexed by cell id.
export function getCellCounts(population) {
	const counts = new Uint32Array(population.habitable.length);
	for (const { cellId } of population.organisms) counts[cellId] += 1;
	return counts;
}

// The mean of each trait in every cell as `{ traitName: Float32Array }` indexed by cell id, NaN where a cell has no organisms.
export function getCellTraitMeans(population) {
	const cellCount = population.habitable.length;
	const counts = new Uint32Array(cellCount);
	const sums = Object.fromEntries(TRAITS.map((trait) => [trait, new Float64Array(cellCount)]));
	for (const { cellId, traits } of population.organisms) {
		counts[cellId] += 1;
		for (const trait of TRAITS) sums[trait][cellId] += traits[trait];
	}
	return Object.fromEntries(
		TRAITS.map((trait) => [trait, Float32Array.from(sums[trait], (sum, id) => (counts[id] > 0 ? sum / counts[id] : Number.NaN))])
	);
}

/**
 * How each trait's variance splits within and between groups, as `{ occupied, divergence }`: the number of groups holding
 * organisms and the same `divergence` that `summarizeGroups` reports (null for an empty population), but from one pass over the
 * organisms, so it is cheap enough to run on every snapshot. `summarizeGroups` is the reference it is tested against; keep the two in step. `groupOfCell` maps each cell id to its group id.
 */
export function getGroupDivergence(population, groupOfCell) {
	const { organisms } = population;
	const groups = new Map();
	for (const { cellId, traits } of organisms) {
		const group = groupOfCell[cellId];
		if (!Number.isInteger(group)) throw new RangeError(`Cell ${cellId} has no group.`);
		if (!groups.has(group)) groups.set(group, { count: 0, sums: TRAITS.map(() => 0), squares: TRAITS.map(() => 0) });
		const entry = groups.get(group);
		entry.count += 1;
		TRAITS.forEach((trait, index) => {
			entry.sums[index] += traits[trait];
			entry.squares[index] += traits[trait] ** 2;
		});
	}
	if (organisms.length === 0) return { occupied: 0, divergence: null };
	const total = organisms.length;
	const divergence = Object.fromEntries(
		TRAITS.map((trait, index) => {
			let overall = 0;
			for (const { sums } of groups.values()) overall += sums[index];
			overall /= total;
			let within = 0;
			let between = 0;
			for (const { count, sums, squares } of groups.values()) {
				const mean = sums[index] / count;
				within += (count * Math.max(0, squares[index] / count - mean ** 2)) / total;
				between += (count * (mean - overall) ** 2) / total;
			}
			return [trait, { within, between, betweenShare: within + between > NEGLIGIBLE_VARIANCE ? between / (within + between) : null }];
		})
	);
	return { occupied: groups.size, divergence };
}

/**
 * Everything a snapshot reports about the organisms, from two passes over them instead of one pass for each of `getPopulationSummary`, `getCellCounts`,
 * `getCellTraitMeans`, and `getGroupDivergence`: `{ summary, occupied, divergence, counts, traitMeans }`, each exactly what that function returns
 * (every sum runs in organism order and groups are taken in first-seen order, so even the last bit of each float is the same).
 * Those functions are the reference it is tested against; keep them in step. `groupOfCell` maps each cell id to its group id.
 */
export function scanPopulation(population, groupOfCell) {
	const { organisms } = population;
	const total = organisms.length;
	const cellCount = population.habitable.length;
	const traitCount = TRAITS.length;
	const counts = new Uint32Array(cellCount);
	const cellSums = TRAITS.map(() => new Float64Array(cellCount));
	const traitTotals = TRAITS.map(() => 0);
	// A group's slot is its position in first-seen order; a cell looks its group up once, not once per organism.
	const slotOfCell = new Int32Array(cellCount).fill(-1);
	const slotOfGroup = new Map();
	const slotCounts = new Uint32Array(cellCount);
	const slotSums = TRAITS.map(() => new Float64Array(cellCount));
	const slotSquares = TRAITS.map(() => new Float64Array(cellCount));
	let totalBiomass = 0;
	for (let index = 0; index < total; index++) {
		const { cellId, biomass, traits } = organisms[index];
		let slot = slotOfCell[cellId];
		if (slot < 0) {
			const group = groupOfCell[cellId];
			if (!Number.isInteger(group)) throw new RangeError(`Cell ${cellId} has no group.`);
			if (!slotOfGroup.has(group)) slotOfGroup.set(group, slotOfGroup.size);
			slot = slotOfGroup.get(group);
			slotOfCell[cellId] = slot;
		}
		totalBiomass += biomass;
		counts[cellId] += 1;
		slotCounts[slot] += 1;
		for (let trait = 0; trait < traitCount; trait++) {
			const value = traits[TRAITS[trait]];
			traitTotals[trait] += value;
			cellSums[trait][cellId] += value;
			slotSums[trait][slot] += value;
			slotSquares[trait][slot] += value ** 2;
		}
	}
	let occupiedCells = 0;
	for (let cellId = 0; cellId < cellCount; cellId++) if (counts[cellId] > 0) occupiedCells += 1;

	const traitMeans = {};
	for (let trait = 0; trait < traitCount; trait++) {
		const means = new Float32Array(cellCount);
		for (let cellId = 0; cellId < cellCount; cellId++) means[cellId] = counts[cellId] > 0 ? cellSums[trait][cellId] / counts[cellId] : Number.NaN;
		traitMeans[TRAITS[trait]] = means;
	}
	const summary = {
		tick: population.tick,
		count: total,
		totalBiomass,
		occupiedCells,
		lastTick: copyTally(population.lastTick),
		totals: copyTally(population.totals),
		traits: null,
		dispersals: { ...population.dispersals },
	};
	if (total === 0) return { summary, occupied: 0, divergence: null, counts, traitMeans };

	const means = traitTotals.map((sum) => sum / total);
	const squaredDeviations = TRAITS.map(() => 0);
	for (let index = 0; index < total; index++) {
		const { traits } = organisms[index];
		for (let trait = 0; trait < traitCount; trait++) squaredDeviations[trait] += (traits[TRAITS[trait]] - means[trait]) ** 2;
	}
	summary.traits = Object.fromEntries(TRAITS.map((name, trait) => [name, { mean: means[trait], sd: Math.sqrt(squaredDeviations[trait] / total) }]));
	const slots = slotOfGroup.size;
	const divergence = Object.fromEntries(
		TRAITS.map((name, trait) => {
			let overall = 0;
			for (let slot = 0; slot < slots; slot++) overall += slotSums[trait][slot];
			overall /= total;
			let within = 0;
			let between = 0;
			for (let slot = 0; slot < slots; slot++) {
				const count = slotCounts[slot];
				const mean = slotSums[trait][slot] / count;
				within += (count * Math.max(0, slotSquares[trait][slot] / count - mean ** 2)) / total;
				between += (count * (mean - overall) ** 2) / total;
			}
			return [name, { within, between, betweenShare: within + between > NEGLIGIBLE_VARIANCE ? between / (within + between) : null }];
		})
	);
	return { summary, occupied: slots, divergence, counts, traitMeans };
}

function copyTally({ births, deaths }) {
	return { births, deaths: { ...deaths } };
}

export function getCellOrganisms(population, cellId) {
	if (!Number.isInteger(cellId) || cellId < 0) throw new RangeError(`Unknown cell id: ${cellId}.`);
	return population.organisms
		.filter((organism) => organism.cellId === cellId)
		.map((organism) => ({ ...organism, traits: { ...organism.traits } }));
}
