// Turns the solver's recipe tree into a production flow graph:
// one node per recipe (merged wherever the tree repeats it), one node per gathered resource,
// and one link per item flowing between them. Also lays the graph out left to right.

import {
	Items,
	AssemblerProductionSpeed,
	SmelterProductionSpeed,
	ChemicalProductionSpeed,
	FractionationProductionSpeed,
	MiningSpeed,
	Proliferator,
} from './data.js';
import state from '../state.js';


// Which building a recipe is made in, following the preferred buildings where there is a choice
export function buildingForRecipe(recipe) {
	switch(recipe.type) {
		case 'ASSEMBLE': return state.preferred.assembler.value;
		case 'SMELT': return state.preferred.smelter.value;
		case 'CHEMICAL': return state.preferred.chemical.value;
		case 'RESEARCH': return 2901; // Matrix Lab
		case 'REFINE': return 2308; // Oil Refinery
		case 'PARTICLE': return 2310; // Miniature Particle Collider
		case 'FRACTIONATE': return 2314; // Fractionator
	}
}


// Which building gathers a raw resource, and how much one of them (or one vein under it) yields per minute.
// Vein and pump yields include the mining speed setting (Vein Utilization research); where it depends on the planet there is none.
const VeinItems = new Set([1001, 1002, 1003, 1004, 1005, 1006, 1011, 1012, 1013, 1014, 1015, 1016, 1117]);
const PumpItems = new Set([1000, 1116]); // Water, Sulfuric Acid
const OrbitItems = new Set([1120, 1121]); // Hydrogen, Deuterium

// A collecting speed in percent, kept within what the game allows on an Advanced Mining Machine
export function collectingSpeed(speed) {
	return speed > 0? Math.min(300, Math.max(100, speed)) : 100;
}

// The mining machines placed for a resource, one { veins, speed } per machine. Plain numbers are vein counts from older saves
export function placedMiners(item) {
	return (state.miners.value[item.id] || [])
		.map(entry => typeof entry === 'number'? { veins: entry, speed: 100 } : { veins: entry?.veins, speed: collectingSpeed(entry?.speed) })
		.filter(miner => miner.veins > 0);
}

export function setPlacedMiners(item, miners) {
	state.miners.value = { ...state.miners.value, [item.id]: miners.filter(miner => miner.veins > 0) };
}

// What one placed machine yields per minute. The collecting speed only counts on an Advanced Mining Machine
export function minerYield(miner, gatherer) {
	const speed = gatherer.building === 2316 /* Advanced Mining Machine */? miner.speed / 100 : 1;
	return miner.veins * gatherer.perVein * speed;
}

export function buildingForResource(item) {
	const research = (state.miningSpeed.value > 0? state.miningSpeed.value : 100) / 100;
	if(VeinItems.has(item.id))
	{
		// The preferred miner: a Mining Machine, or an Advanced Mining Machine (twice as fast per vein at 100% collecting speed).
		// The mining speed research applies to either. An Advanced Mining Machine's own collecting speed is set per placed machine
		const building = MiningSpeed.has(state.preferred.miner.value)? state.preferred.miner.value : 2301 /* Mining Machine */;
		return { building, perVein: MiningSpeed.get(building) * research };
	}
	if(PumpItems.has(item.id)) return { building: 2306 /* Water Pump */, perBuilding: 50 * research };
	if(item.id === 1007)
	{
		// Every seep is different, so one extractor's yield is only known once the seep's rate is filled in
		const perSecond = state.oilSeepRate.value;
		return perSecond > 0? { building: 2307 /* Oil Extractor */, perBuilding: perSecond * 60 } : { building: 2307 };
	}
	if(OrbitItems.has(item.id)) return { building: 2105 /* Orbital Collector */ };
	return null; // Gathered by hand or dropped by enemies
}


// Sorters, best first. The fastest one unlocked by the current research is the one to build with
const SorterItems = [2014, 2013, 2012, 2011];

// The sorter to use and how many items a minute one of them moves.
// Assumes the shortest reach (one grid cell) and no sorter stacking upgrades:
// a trip there and back takes twice the sorter's travel time, 60 ticks to the second
export function bestSorter() {
	const unlocked = state.itemsUnlockedSet.value;
	const id = SorterItems.find(id => unlocked.has(id)) || SorterItems[SorterItems.length - 1];
	const item = Items.find(item => item.id === id);
	const { stt, stackSize } = item._InserterDesc;
	const tripsPerMinute = 60 * 60 / (2 * stt / 10000);
	return { item, perMinute: tripsPerMinute * (stackSize || 1) };
}

// Sorters for one production step: every building needs enough of them on each input and each output
// to keep up with that building running flat out
export function sortersForNode(node, sorter) {
	const plan = sorterPlan(node, sorter);
	return plan? plan.total : 0;
}

// The same, broken down: how many sorters sit on each input and output across all of the step's buildings
export function sorterPlan(node, sorter) {
	if(node.kind !== 'recipe' || !(node.facilities > 0)) return null;
	const buildings = wholeBuildings(node.facilities);
	const perBuilding = rate => Math.max(1, Math.ceil(+(rate / node.facilities / sorter.perMinute).toFixed(6)));

	const inputs = new Map((node.inputRows || node.inputs).map(row => [row.key, perBuilding(row.rate) * buildings]));
	const outputs = new Map(node.outputs.map(output => [output.item, perBuilding(output.rate) * buildings]));
	let total = node.locked.length * buildings;
	for(const count of inputs.values()) total += count;
	for(const count of outputs.values()) total += count;
	return { buildings, inputs, outputs, total };
}

// Whole buildings needed for a step: 0.33 of a smelter still means building one
export function wholeBuildings(amount) {
	return Math.ceil(+amount.toFixed(6));
}


// Mirrors the maths of <SolveTree> in components/solver.jsx
// `products` is a list of { solve, throughput }: the solved tree of each product and how much of it to make a minute.
// With `exact`, every step is drawn as its individual buildings. `imports` are the item IDs brought in by an
// Interstellar Logistics Station: an ILS card feeds them in and the steps that would make them are left out
export function buildFlow(products, { exact = false, imports = new Set(state.imported.value) } = {}) {
	const nodes = new Map();
	const links = new Map();

	function getNode(key, create) {
		if(!nodes.has(key)) nodes.set(key, { key, inputs: [], ...create() });
		return nodes.get(key);
	}

	function addLink(from, to, item, rate) {
		const key = `${from}>${to}>${item}`;
		if(!links.has(key)) links.set(key, { key, from, to, item, rate: 0 });
		links.get(key).rate += rate;
	}

	function walk(solve, throughput, ingredient, parent, path) {
		if(!solve || path.length > 10) return;

		if('item' in solve)
		{
			if(!solve.item) return;
			const node = getNode(`item:${solve.item.id}`, () => ({ kind: 'source', item: solve.item, rate: 0 }));
			node.rate += throughput;
			if(parent) addLink(node.key, parent, solve.item.id, throughput);
			return;
		}

		const { recipe, children } = solve;
		if(path.includes(recipe)) return; // Recipes that feed themselves

		let modifier = 1.0;
		switch(recipe.type) {
			case 'ASSEMBLE': modifier = AssemblerProductionSpeed.get(state.preferred.assembler.value); break;
			case 'SMELT': modifier = SmelterProductionSpeed.get(state.preferred.smelter.value); break;
			case 'CHEMICAL': modifier = ChemicalProductionSpeed.get(state.preferred.chemical.value); break;
			case 'FRACTIONATE': modifier = FractionationProductionSpeed(state.research.value) / 60 / 60; break;
		}

		if(!ingredient) ingredient = recipe.results[0];
		const ingredientIndex = recipe.results.findIndex(result => result === ingredient);
		let ingredientsPerMinute = recipe.resultCounts[ingredientIndex] * (60/recipe.timeSpend*60);

		const proliferatorPoints = state.proliferatorPoints.value;
		const pickedType = state.proliferatorCustom.value.has(solve.id)? state.proliferatorCustom.value.get(solve.id) : state.proliferatorPreset.value.get(solve.id);
		// Ticked inputs only count once a proliferator type is picked: 'none' is no type at all
		const wantedType = proliferatorPoints && (pickedType === 'speedup' || pickedType === 'extra')? pickedType : null;
		// The game takes the lowest spray level among a craft's inputs, so one unsprayed input cancels the bonus
		const unsprayed = wantedType? recipe.items.filter(id => state.unsprayed.value.includes(id)) : [];
		const proliferatorType = unsprayed.length? null : wantedType;
		if(proliferatorPoints)
		{
			const index = Proliferator.Ability.indexOf(proliferatorPoints);
			switch(proliferatorType)
			{
				case 'speedup': modifier *= Proliferator.ProductionSpeed[index]; break;
				case 'extra': ingredientsPerMinute *= Proliferator.ExtraProducts[index]; break;
			}
		}

		const facilities = throughput / ingredientsPerMinute / modifier;

		const node = getNode(`recipe:${recipe.id}`, () => ({
			kind: 'recipe',
			recipe,
			building: buildingForRecipe(recipe),
			facilities: 0,
			outputs: recipe.results.map(item => ({ item, rate: 0 })),
			locked: [],
			proliferatorType,
			// The bonus this step would get if these inputs were sprayed too
			unsprayed,
			wantedType,
		}));
		node.facilities += facilities;
		recipe.results.forEach((result, index) => {
			node.outputs[index].rate += throughput * (recipe.resultCounts[index] / recipe.resultCounts[ingredientIndex]);
		});
		if(parent) addLink(node.key, parent, ingredient, throughput);

		if(children) children.forEach((child, index) => {
			const id = recipe.items[index];
			const rate = facilities * recipe.itemCounts[index] * (60/recipe.timeSpend*60) * modifier;

			// Each step that takes an imported item gets a station of its own, so no belt crosses the graph to reach it
			if(imports.has(id))
			{
				const station = getNode(`import:${id}>${node.key}`, () => ({ kind: 'import', item: Items.find(item => item.id === id), rate: 0, consumer: node.key }));
				station.rate += rate;
				addLink(station.key, node.key, id, rate);
				return;
			}

			if(Array.isArray(child))
			{
				const item = Items.find(item => item.id === recipe.items[index]);
				const preferredAltRecipe = state.preferred[item.id]?.value;
				const hasMiningFrom = preferredAltRecipe === item.id && item.miningFrom;

				if(!hasMiningFrom && !state.recipesUnlockedSet.value.has(preferredAltRecipe))
				{
					if(!node.locked.includes(item.id)) node.locked.push(item.id);
					return;
				}

				let preferredChild = child.find(d => d.recipe?.id === preferredAltRecipe);
				if(!preferredChild && hasMiningFrom) preferredChild = child.find(d => d.item === item);
				child = preferredChild;
			}

			if(!child) return;

			walk(child, rate, id, node.key, [...path, recipe]);
		});
	}

	for(const { solve, throughput } of products) walk(solve, throughput, null, null, []);

	expandDirect(nodes, links, exact);
	
	const flow = {
		nodes: Array.from(nodes.values()),
		links: Array.from(links.values()),
		roots: new Set(), // The products' own cards
	};
	const rootKeys = new Set(products.map(({ solve }) => `recipe:${solve.recipe?.id}`));
	for(const node of flow.nodes) if(rootKeys.has(node.unitOf || node.key)) flow.roots.add(node);
	for(const link of flow.links) nodes.get(link.to).inputs.push(link);
	for(const node of flow.nodes) node.inputRows = inputRows(node, nodes);
	return flow;
}

// The rows down the left of a card. What the mining machines of one split resource send in shares a row,
// with their total, since it all arrives the same way; every other link has a row of its own
function inputRows(node, nodes) {
	const rows = new Map();
	for(const link of node.inputs)
	{
		const from = nodes.get(link.from);
		const key = from.kind === 'source' && from.unitOf? `${from.unitOf}>${link.item}` : link.key;
		if(!rows.has(key)) rows.set(key, { key, item: link.item, rate: 0, links: [] });
		const row = rows.get(key);
		row.rate += link.rate;
		row.links.push(link);
	}
	return Array.from(rows.values());
}



// Every item the line sends from one of its steps to another, so each one could be brought in instead of made here.
// The products themselves are left out. `depth` is how far down the chain the item is made (0 for gathered),
// `needed` is false once something further up is imported and nothing else uses it
export function chainItems(products) {
	const full = buildFlow(products, { imports: new Set() });
	const byKey = new Map(full.nodes.map(node => [node.key, node]));
	const depths = new Map();
	const depth = (node, path = []) => {
		if(node.kind !== 'recipe' || path.includes(node)) return 0;
		if(!depths.has(node)) depths.set(node, 1 + Math.max(0, ...node.inputs.map(link => depth(byKey.get(link.from), [...path, node]))));
		return depths.get(node);
	};

	const made = new Set(Array.from(full.roots).flatMap(node => node.recipe.results));
	const items = new Map();
	for(const link of full.links)
	{
		if(made.has(link.item)) continue;
		const at = depth(byKey.get(link.from));
		const known = items.get(link.item);
		if(!known || known.depth < at) items.set(link.item, { item: Items.find(item => item.id === link.item), depth: at });
	}

	const current = new Set(buildFlow(products).links.map(link => link.item));
	return Array.from(items.values())
		.map(entry => ({ ...entry, needed: current.has(entry.item.id) }))
		.sort((a, b) => a.depth - b.depth || a.item.name.localeCompare(b.item.name));
}

// Individual cards: one per building in the exact layout, and one per mining machine that was filled in as
// placed (state.miners). They are joined by plain lines, with no splitters: where and how belts are split and
// joined is left to whoever builds it. What each building makes is handed to the
// buildings that need it in order, so the first smelters feed the first assemblers and no card gets more lines
// than it has to. A mining machine is asked for its share by veins; `load` over 1 means too few veins
function expandDirect(nodes, links, exact) {
	const unitsOf = new Map(); // key of a step → the cards that stand for it

	for(const step of Array.from(nodes.values()))
	{
		let units = null;

		if(step.kind === 'recipe' && exact && wholeBuildings(step.facilities) > 1)
		{
			const count = wholeBuildings(step.facilities);
			units = Array.from({ length: count }, (_, index) => {
				const facilities = index < count - 1? 1 : step.facilities - (count - 1);
				const share = facilities / step.facilities;
				return {
					...step,
					key: `${step.key}#${index + 1}`,
					facilities,
					share,
					inputs: [],
					outputs: step.outputs.map(output => ({ ...output, rate: output.rate * share })),
					unitOf: step.key,
					unitIndex: index + 1,
					unitCount: count,
					stepFacilities: step.facilities,
				};
			});
		}

		// A station feeding a step drawn as single buildings is split the same way: one per building
		else if(step.kind === 'import' && unitsOf.get(step.consumer)?.length > 1)
		{
			const consumers = unitsOf.get(step.consumer);
			units = consumers.map((consumer, index) => ({
				...step,
				key: `${step.key}#${index + 1}`,
				rate: step.rate * consumer.share,
				share: consumer.share,
				consumer: consumer.key,
			}));
		}

		else if(step.kind === 'source')
		{
			const gatherer = buildingForResource(step.item);
			const placed = gatherer?.perVein? placedMiners(step.item) : [];
			if(placed.length)
			{
				// Each machine takes its share by what it yields, so a faster one carries more of the line
				const yields = placed.map(miner => minerYield(miner, gatherer));
				const total = yields.reduce((sum, amount) => sum + amount, 0);
				const load = step.rate / total;
				units = placed.map((miner, index) => ({
					...step,
					key: placed.length > 1? `${step.key}#${index + 1}` : step.key,
					rate: step.rate * yields[index] / total,
					share: yields[index] / total,
					veins: miner.veins,
					speed: miner.speed,
					minerIndex: index,
					load,
					stepRate: step.rate,
					...(placed.length > 1? { unitOf: step.key, unitIndex: index + 1, unitCount: placed.length } : {}),
				}));
			}
		}

		if(units)
		{
			nodes.delete(step.key);
			for(const unit of units) nodes.set(unit.key, unit);
		}
		unitsOf.set(step.key, units || [step]);
	}

	// Hand out every item a step makes to the steps that take it
	const groups = new Map();
	for(const link of links.values())
	{
		const key = `${link.from}>${link.item}`;
		if(!groups.has(key)) groups.set(key, []);
		groups.get(key).push(link);
	}
	links.clear();

	for(const group of groups.values())
	{
		const made = group.reduce((sum, link) => sum + link.rate, 0);
		const supply = unitsOf.get(group[0].from).map(unit => ({ key: unit.key, left: made * (unit.share ?? 1) }));
		const demand = group.flatMap(link => unitsOf.get(link.to).map(unit => ({ key: unit.key, left: link.rate * (unit.share ?? 1) })));
		const item = group[0].item;
		const tiny = made * 1e-6;

		let giving = 0, taking = 0;
		while(giving < supply.length && taking < demand.length)
		{
			const from = supply[giving], to = demand[taking];
			const rate = Math.min(from.left, to.left);
			if(rate > tiny)
			{
				const key = `${from.key}>${to.key}>${item}`;
				if(!links.has(key)) links.set(key, { key, from: from.key, to: to.key, item, rate: 0 });
				links.get(key).rate += rate;
			}
			from.left -= rate;
			to.left -= rate;
			if(from.left <= tiny) ++giving;
			if(to.left <= tiny) ++taking;
		}
	}
}

// The smallest whole-number ratio between amounts, such as [2, 1], or null when there is no tidy one
export function splitRatio(rates) {
	const smallest = Math.min(...rates);
	if(!(smallest > 0)) return null;
	for(let multiplier = 1; multiplier <= 12; ++multiplier)
	{
		const parts = rates.map(rate => rate / smallest * multiplier);
		if(parts.every(part => Math.abs(part - Math.round(part)) < 0.01)) return parts.map(Math.round);
	}
	return null;
}



// Layout

export const Metrics = {
	width: 320,
	header: 56,
	row: 30,
	padding: 10,
	columnGap: 130,
	rowGap: 26,
	margin: 60,
};

// Splitters get a much smaller card than buildings do
const SplitterMetrics = { width: 136, header: 30, row: 22, padding: 6 };

function measureNode(node, exact) {
	const metrics = node.kind === 'splitter'? SplitterMetrics : Metrics;
	// A splitter shows what comes in as one row, however many buildings send it
	const rows = node.kind === 'source' || node.kind === 'import'? 1 : node.kind === 'splitter'? Math.max(node.outputs.length, 1) : Math.max((node.inputRows || node.inputs).length + node.locked.length, node.outputs.length, 1);
	node.width = metrics.width;
	node.header = metrics.header;
	node.row = metrics.row;
	node.height = metrics.header + rows * metrics.row + metrics.padding;

}

export const Layouts = [
	['default', 'Default'],
	['stages', 'Stages'],
	['prerequisites', 'N stages'],
	['exact', 'N stages, exact buildings'],
];

const StageGap = 300; // Room between stages for the splitters that sit there
const StationGap = 80; // Between an ILS card and the stage it feeds

// Smelting is split up when one smelted item is made from another: Iron Ingots in the first smelting stage,
// Steel in the second, and so on. Returns the stage of a smelting card, and the labels of all smelting stages
function smeltingStages(nodes, byKey, isFinal) {
	const depths = new Map();

	// How many smelting steps the longest chain up to and including this card has
	function depth(node, path = []) {
		if(node.kind === 'splitter') return depth(byKey.get(node.producer), path);
		if(node.kind !== 'recipe' || path.includes(node)) return 0;
		if(depths.has(node)) return depths.get(node);

		let deepest = 0;
		for(const link of node.inputs) deepest = Math.max(deepest, depth(byKey.get(link.from), [...path, node]));
		if(node.recipe.type === 'SMELT') ++deepest;
		depths.set(node, deepest);
		return deepest;
	}

	const smeltStage = node => `smelt-${depth(node)}`;
	const last = Math.max(0, ...nodes.filter(node => node.kind === 'recipe' && node.recipe.type === 'SMELT' && !isFinal(node)).map(node => depth(node)));
	const smeltLabels = [];
	for(let stage = 1; stage <= last; ++stage) smeltLabels.push([`smelt-${stage}`, last > 1? `Smelting ${stage}` : 'Smelting']);
	return { smeltStage, smeltLabels };
}

// Stages layout: gathering, smelting, components and the final product; splitters belong to none
function fixedStages(nodes, byKey, isFinal) {
	const { smeltStage, smeltLabels } = smeltingStages(nodes, byKey, isFinal);
	const stageOf = node => {
		if(node.kind === 'source') return 'gather';
		if(node.kind !== 'recipe') return null;
		if(isFinal(node)) return 'final';
		if(node.recipe.type === 'SMELT') return smeltStage(node);
		return 'make';
	};
	return { stageOf, labels: new Map([['gather', 'Gathering'], ...smeltLabels, ['make', 'Components'], ['final', 'Final product']]) };
}

// N stages layout: after gathering and smelting, a card's stage is one more than the latest stage
// any of its ingredients is made in. Things made straight from ingots and raw resources are stage 1,
// things needing a stage 1 part are stage 2, and so on up to the final product
function prerequisiteStages(nodes, byKey, isFinal) {
	const { smeltStage, smeltLabels } = smeltingStages(nodes, byKey, isFinal);
	const depths = new Map();

	function depth(node, path = []) {
		if(node.kind === 'splitter') return depth(byKey.get(node.producer), path);
		if(node.kind === 'source' || node.kind === 'import' || node.recipe.type === 'SMELT') return 0;
		if(depths.has(node)) return depths.get(node);
		if(path.includes(node)) return 0;

		let deepest = 0;
		for(const link of node.inputs) deepest = Math.max(deepest, depth(byKey.get(link.from), [...path, node]));
		depths.set(node, deepest + 1);
		return deepest + 1;
	}

	const stageOf = node => {
		if(node.kind === 'source') return 'gather';
		if(node.kind !== 'recipe') return null;
		if(isFinal(node)) return 'final';
		if(node.recipe.type === 'SMELT') return smeltStage(node);
		return depth(node);
	};

	const last = Math.max(0, ...nodes.filter(node => typeof stageOf(node) === 'number').map(depth));
	const labels = new Map([['gather', 'Gathering'], ...smeltLabels]);
	for(let stage = 1; stage <= last; ++stage) labels.set(stage, `Stage ${stage}`);
	labels.set('final', 'Final product');
	return { stageOf, labels };
}

// Default layout: the final product goes last, everything else as far from it as its longest chain
function columnsByChain(nodes, links, byKey) {
	for(const node of nodes) node.layer = 0;
	for(let pass = 0; pass < nodes.length; ++pass)
	{
		let changed = false;
		for(const link of links)
		{
			const from = byKey.get(link.from), to = byKey.get(link.to);
			if(from.layer < to.layer + 1) { from.layer = to.layer + 1; changed = true; }
		}
		if(!changed) break;
	}
	const layers = Math.max(...nodes.map(node => node.layer)) + 1;
	const columns = Array.from({ length: layers }, (_, index) => ({
		nodes: [],
		x: Metrics.margin + index * (Metrics.width + Metrics.columnGap),
		width: Metrics.width,
	}));
	for(const node of nodes)
	{
		// Everything that is gathered lines up in the first column, however short its chain is
		if(node.kind === 'source') node.layer = layers - 1;
		columns[layers - 1 - node.layer].nodes.push(node);
	}
	return { columns, stages: [], width: Metrics.margin * 2 + layers * Metrics.width + (layers - 1) * Metrics.columnGap };
}

// One column per stage, in the order of `labels`. Splitters go in the space after the stage whose output
// they split; splitters chained one into the next sit side by side there, so their links keep moving forward
function columnsByStage(nodes, byKey, { stageOf, labels }) {
	const present = Array.from(labels.keys()).filter(stage => nodes.some(node => stageOf(node) === stage));
	const splitters = new Map(present.map(stage => [stage, []])); // stage → its splitters, by place in the chain
	const stageNodes = new Map(present.map(stage => [stage, []]));
	const stations = new Map(present.map(stage => [stage, []])); // stage → the ILS cards feeding it

	for(const node of nodes)
	{
		const stage = stageOf(node);
		if(stage) stageNodes.get(stage).push(node);
		else if(node.kind === 'import') stations.get(stageOf(byKey.get(node.consumer))).push(node);
		else
		{
			const chains = splitters.get(stageOf(byKey.get(node.producer)));
			(chains[node.chain - 1] ||= []).push(node);
		}
	}

	const SplitterGap = (StageGap - SplitterMetrics.width) / 2; // Space either side of a splitter
	const columns = [];
	const stages = [];
	let x = Metrics.margin;

	present.forEach((stage, index) => {
		// Stations bringing in what this stage takes sit just before it, in a column of their own
		if(stations.get(stage).length)
		{
			columns.push({ nodes: stations.get(stage), x, width: Metrics.width, stations: true });
			x += Metrics.width + StationGap;
		}

		columns.push({ nodes: stageNodes.get(stage), x, width: Metrics.width });
		stages.push({ label: labels.get(stage), x, width: Metrics.width });
		x += Metrics.width;

		const chains = splitters.get(stage);
		const isLast = index === present.length - 1;
		if(!chains.length && isLast) return;

		x += SplitterGap;
		for(let chain = 0; chain < chains.length; ++chain)
		{
			if(chains[chain]?.length) columns.push({ nodes: chains[chain], x, width: SplitterMetrics.width });
			x += SplitterMetrics.width + SplitterGap;
		}
		if(!chains.length) x += SplitterMetrics.width + SplitterGap; // Keep the usual space between stages
	});

	return { columns, stages, width: x + Metrics.margin };
}

// Positions every node and link, returns the size of the whole graph.
// `offsets` maps node keys to { x, y } nudges for cards that were dragged by hand
export function layoutFlow(flow, offsets, layout = 'default') {
	const { nodes, links, roots } = flow;

	// A product goes in the last stage, unless another product is made from it: then it stays in line
	const feeding = new Set(links.map(link => link.from));
	const isFinal = node => roots.has(node) && !feeding.has(node.key);
	const byKey = new Map(nodes.map(node => [node.key, node]));

	const exact = layout === 'exact';
	for(const node of nodes) measureNode(node, exact);
	const { columns, stages, width } =
		layout === 'stages'? columnsByStage(nodes, byKey, fixedStages(nodes, byKey, isFinal)) :
		layout === 'prerequisites' || exact? columnsByStage(nodes, byKey, prerequisiteStages(nodes, byKey, isFinal)) :
		columnsByChain(nodes, links, byKey);
	const top = Metrics.margin + (stages.length? 30 : 0);

	function stack() {
		const heights = columns.map(column => column.nodes.reduce((sum, node) => sum + node.height, 0) + (column.nodes.length - 1) * Metrics.rowGap);
		const tallest = Math.max(...heights);
		columns.forEach((column, index) => {
			let y = top + (tallest - heights[index]) / 2;
			for(const node of column.nodes)
			{
				node.x = column.x + (column.width - node.width) / 2;
				node.y = y;
				y += node.height + Metrics.rowGap;
			}
		});
		return tallest;
	}

	// Order each column by where its neighbours sit, to keep links from crossing
	const centre = node => node.y + node.height / 2;
	const neighbours = new Map(nodes.map(node => [node, []]));
	for(const link of links)
	{
		neighbours.get(byKey.get(link.from)).push(byKey.get(link.to));
		neighbours.get(byKey.get(link.to)).push(byKey.get(link.from));
	}
	stack();

	// `family` puts cards that lean on the same raw resources next to each other, see below
	function sweeps(family) {
		for(let sweep = 0; sweep < 6; ++sweep)
		{
			const order = sweep % 2? columns : columns.slice().reverse();
			for(const { nodes: column } of order)
			{
				const weights = new Map(column.map(node => {
					const around = neighbours.get(node);
					return [node, around.length? around.reduce((sum, other) => sum + centre(other), 0) / around.length : centre(node)];
				}));

				// The buildings of one step stay together, in order
				const steps = new Map();
				for(const node of column)
				{
					const step = node.unitOf || node.key;
					if(!steps.has(step)) steps.set(step, []);
					steps.get(step).push(weights.get(node));
				}
				const stepWeight = node => {
					const all = steps.get(node.unitOf || node.key);
					return all.reduce((sum, weight) => sum + weight, 0) / all.length;
				};

				column.sort((a, b) =>
					(family? family(a, b) : 0) ||
					stepWeight(a) - stepWeight(b) ||
					(a.unitIndex || 0) - (b.unitIndex || 0) ||
					weights.get(a) - weights.get(b)
				);
				stack();
			}
		}
	}
	sweeps();

	// Now that the gathered resources have found their order, group every other column by the resources its
	// cards are made from: everything from the first resource alone, then what mixes it with later ones,
	// then the second resource, and so on. Keeps, say, the copper smelter from splitting up the iron ones
	// Imported items count as resources of their own here
	const isStart = node => node.kind === 'source' || node.kind === 'import';
	const sources = nodes.filter(isStart).sort((a, b) => centre(a) - centre(b));
	if(sources.length > 1)
	{
		const made = new Map(nodes.map(node => [node, new Set(isStart(node)? [sources.indexOf(node)] : [])]));
		for(let pass = 0; pass < nodes.length; ++pass)
		{
			let changed = false;
			for(const link of links)
			{
				const from = made.get(byKey.get(link.from)), to = made.get(byKey.get(link.to));
				for(const source of from) if(!to.has(source)) { to.add(source); changed = true; }
			}
			if(!changed) break;
		}
		const families = new Map(nodes.map(node => [node, Array.from(made.get(node)).sort((a, b) => a - b)]));
		sweeps((a, b) => {
			const first = families.get(a), second = families.get(b);
			if(a.kind === 'source' || b.kind === 'source') return a.kind === b.kind? first[0] - second[0] : 0;
			for(let index = 0; index < Math.max(first.length, second.length); ++index)
			{
				// Running out of resources first means being made from fewer of them: those go first
				if(first[index] === undefined) return -1;
				if(second[index] === undefined) return 1;
				if(first[index] !== second[index]) return first[index] - second[index];
			}
			return 0;
		});
	}
	let tallest = stack();

	// Each ILS card moves level with the card it feeds, pushed down only as far as it takes to not overlap
	for(const column of columns.filter(column => column.stations))
	{
		const wanted = node => {
			const consumer = byKey.get(node.consumer);
			return consumer.y + (consumer.height - node.height) / 2;
		};
		column.nodes.sort((a, b) => wanted(a) - wanted(b));
		let y = -Infinity;
		for(const node of column.nodes)
		{
			node.y = Math.max(wanted(node), y);
			y = node.y + node.height + Metrics.rowGap;
		}
		tallest = Math.max(tallest, y - Metrics.rowGap - top);
	}
	
	if(offsets) for(const node of nodes)
	{
		const offset = offsets.get(node.key);
		if(offset) { node.x += offset.x; node.y += offset.y; }
	}

	// A splitter's outputs are listed in the order of where they lead, top to bottom
	for(const node of nodes)
		if(node.kind === 'splitter') node.outputs.sort((a, b) => centre(byKey.get(a.to)) - centre(byKey.get(b.to)));
	
	// Ports: inputs down the left of a node (ordered by where they come from), outputs down the right
	for(const node of nodes)
	{
		const from = row => row.links.reduce((sum, link) => sum + centre(byKey.get(link.from)), 0) / row.links.length;
		const rows = node.inputRows || node.inputs.map(link => ({ key: link.key, links: [link] }));
		rows.sort((a, b) => from(a) - from(b));
		rows.forEach((row, index) => {
			for(const link of row.links)
			{
				link.x2 = node.x;
				link.y2 = node.y + node.header + index * node.row + node.row / 2;
			}
		});
	}
	for(const link of links)
	{
		const from = byKey.get(link.from);
		const to = byKey.get(link.to);
		const index = from.kind === 'source' || from.kind === 'import'? 0 : Math.max(0, from.outputs.findIndex(output => output.item === link.item && (!output.to || output.to === link.to || output.step === (to.unitOf || to.key))));
		link.x1 = from.x + from.width;
		link.y1 = from.y + from.header + index * from.row + from.row / 2;
		const bend = Math.max(50, (link.x2 - link.x1) / 2);
		link.path = `M${link.x1},${link.y1} C${link.x1 + bend},${link.y1} ${link.x2 - bend},${link.y2} ${link.x2},${link.y2}`;
	}

	return {
		width,
		height: top + tallest + Metrics.margin,
		stages,
		exact,
	};
}
