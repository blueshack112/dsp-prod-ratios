import { Items } from '../lib/data.js';
import { buildFlow, buildingForResource, bestSorter, sortersForNode } from '../lib/flow.js';
import state from '../state.js';
import Item from './item.jsx';


function formatNumber(value) {
	if(value >= 100) return String(Math.round(value));
	return String(+value.toFixed(value >= 10? 1 : 2));
}

function formatRate(rate) {
	const perSecond = state.timeScale.value === 'second';
	return `${formatNumber(perSecond? rate / 60 : rate)} per ${perSecond? 'second' : 'minute'}`;
}

// Whole buildings needed for a step: 0.33 of a smelter still means building one
function wholeBuildings(amount) {
	return Math.ceil(+amount.toFixed(6));
}

function recipeName(recipe) {
	return recipe.explicit? recipe.name : Items.find(item => item.id === recipe.results[0]).name;
}


// Adds up every building in the production chain, from the same graph the Graph view draws
export default function FlowTotals({ products }) {
	// Count what the Graph view draws: in the exact buildings layout that includes the splitters
	// sharing a belt out between a step's buildings and gathering their output back up
	const exact = state.graphLayout.value === 'exact';
	const flow = buildFlow(products, { exact });

	const sorter = bestSorter();
	const buildings = new Map(); // building id → { build, exact, uses }
	const resources = []; // gathered resources that have no fixed building count
	// Every step that takes an imported item has its own station: add them up per item
	const imports = Array.from(flow.nodes.filter(node => node.kind === 'import').reduce((byItem, node) => {
		const entry = byItem.get(node.item.id) || { item: node.item, rate: 0, stations: 0 };
		entry.rate += node.rate;
		entry.stations += 1;
		return byItem.set(node.item.id, entry);
	}, new Map()).values());

	function add(id, need, use) {
		if(!buildings.has(id)) buildings.set(id, { id, build: 0, exact: 0, uses: [] });
		const total = buildings.get(id);
		total.build += wholeBuildings(need);
		total.exact += need;
		
		// One line per thing it is used for, however many cards that is spread over
		const same = total.uses.find(other => other.name === use.name);
		if(same) same.amount += wholeBuildings(use.amount);
		else total.uses.push({ name: use.name, amount: wholeBuildings(use.amount) });
	}

	for(const node of flow.nodes)
	{
		if(node.kind === 'recipe')
		{
			if(node.building) add(node.building, node.facilities, { amount: node.facilities, name: recipeName(node.recipe) });
			const sorters = sortersForNode(node, sorter);
			if(sorters) add(sorter.item.id, sorters, { amount: sorters, name: recipeName(node.recipe) });
		}

		else if(node.kind === 'splitter')
		{
			add(2020 /* Splitter */, 1, { amount: 1, name: node.item.name });
		}

		else if(node.kind === 'source')
		{
			const gatherer = buildingForResource(node.item);
			// A mining machine that was filled in as placed is a building like any other
			if(node.veins) add(gatherer.building, 1, { amount: 1, name: node.item.name });
			else if(gatherer?.perBuilding) add(gatherer.building, node.rate / gatherer.perBuilding, { amount: node.rate / gatherer.perBuilding, name: node.item.name });
			else resources.push({ node, gatherer });
		}
	}

	const rows = Array.from(buildings.values()).sort((a, b) => b.build - a.build);
	const totalBuild = rows.reduce((sum, row) => sum + row.build, 0);

	return (
		<div class="flow-totals">
			<table>
				<caption>Buildings to set up</caption>
				<thead>
					<tr>
						<th scope="col">Build</th>
						<th scope="col">Building</th>
						<th scope="col">Exact need</th>
						<th scope="col">Used for</th>
					</tr>
				</thead>
				<tbody>
					{rows.map(row =>
						<tr key={row.id}>
							<td class="build">{row.build}&times;</td>
							<td class="building"><Item id={row.id} named/></td>
							<td class="exact">{formatNumber(row.exact)}</td>
							<td class="uses">
								{row.uses
									.sort((a, b) => b.amount - a.amount)
									.map(use => `${use.amount}× ${use.name}`)
									.join(', ')
								}
							</td>
						</tr>
					)}
				</tbody>
				<tfoot>
					<tr>
						<td class="build">{totalBuild}&times;</td>
						<td colspan="3">buildings in total</td>
					</tr>
				</tfoot>
			</table>

			{resources.length > 0 && (
				<table>
					<caption>Resources to gather</caption>
					<thead>
						<tr>
							<th scope="col">Need</th>
							<th scope="col">Resource</th>
							<th scope="col">Gathered with</th>
							<th scope="col">Amount</th>
						</tr>
					</thead>
					<tbody>
						{resources.map(({ node, gatherer }) =>
							<tr key={node.key}>
								<td class="build">
									{gatherer?.perVein? `${wholeBuildings(node.rate / gatherer.perVein)} veins` : ''}
								</td>
								<td class="building"><Item item={node.item} named/></td>
								<td class="building">{gatherer? <Item id={gatherer.building} named/> : 'By hand'}</td>
								<td class="uses">{formatRate(node.rate)}</td>
							</tr>
						)}
					</tbody>
				</table>
			)}

			{imports.length > 0 && (
				<table>
					<caption>Brought in by Interstellar Logistics Station</caption>
					<thead>
						<tr>
							<th scope="col">Item</th>
							<th scope="col">Stations</th>
							<th scope="col">Amount</th>
						</tr>
					</thead>
					<tbody>
						{imports.map(entry =>
							<tr key={entry.item.id}>
								<td class="building"><Item item={entry.item} named/></td>
								<td class="build">{entry.stations}&times;</td>
								<td class="uses">{formatRate(entry.rate)}</td>
							</tr>
						)}
					</tbody>
				</table>
			)}

			<p class="note">
				Splitters, belts and the stations that bring in imported items are not counted.
				"Build" rounds every production step up to whole buildings, so it can be higher than the exact need.
				Sorters use the fastest type your research has unlocked ({sorter.item.name}, {formatRate(sorter.perMinute)} at the shortest reach, without stacking upgrades),
				with enough on every input and output of each building to keep it running flat out.
				Mining machines are counted in veins ({formatRate(buildingForResource({ id: 1001 }).perVein)} each
				under {state.preferred.miner.value === 2316? 'Advanced Mining Machines at 100% collecting speed' : 'Mining Machines'},
				at {state.miningSpeed.value}% mining speed), since one machine covers several veins.
			</p>
		</div>
	);
}
