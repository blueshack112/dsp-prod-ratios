import { useEffect, useRef } from 'preact/hooks';
import { signal } from '@preact/signals';
import classNames from 'classnames';
import { Items, Proliferator } from '../lib/data.js';
import { buildFlow, layoutFlow, buildingForResource, placedMiners, setPlacedMiners, minerYield, collectingSpeed, splitRatio, bestSorter, sorterPlan, wholeBuildings, Layouts } from '../lib/flow.js';
import state from '../state.js';
import { recalculateFactor } from './combo-selector.jsx';
import Item from './item.jsx';


// The same zoom steps as the research grid
const ZoomLevels = [4, 3, 2, 1.5, 1.25, 1, 1/1.25, 1/1.5, 1/2, 1/3, 1/4];
const MaxZoom = ZoomLevels[0];
const MinZoom = 0.1; // Fitting a big graph on screen may go below the smallest step


function formatNumber(value) {
	if(value >= 100) return String(Math.round(value));
	return String(+value.toFixed(value >= 10? 1 : 2));
}

// Rates are kept per minute; these show them in the time scale picked above the calculator
function perSecond() {
	return state.timeScale.value === 'second';
}

function rateText(rate) {
	return `${formatNumber(perSecond()? rate / 60 : rate)}/${perSecond()? 's' : 'min'}`;
}

function Rate({ rate }) {
	const perSecond = state.timeScale.value === 'second';
	return (
		<span class="rate">
			{formatNumber(perSecond? rate / 60 : rate)}<span class="unit">/{perSecond? 's' : 'min'}</span>
		</span>
	);
}

function recipeName(recipe) {
	return recipe.explicit? recipe.name : Items.find(item => item.id === recipe.results[0]).name;
}

// Where cards were dragged to by hand, as offsets from the automatic layout. Kept per final recipe and layout
const movedCards = signal({ recipe: null, layout: null, offsets: new Map() });

// The card picked in the graph, whose amount can then be set from the bar above it
const selectedKey = signal(null);

// What a card counts in: buildings, veins under a mining machine, or failing that items per minute
function nodeAmount(node) {
	if(node.kind === 'recipe')
	{
		const building = Items.find(item => item.id === node.building);
		return { value: node.stepFacilities ?? node.facilities, icon: building, label: `${building?.name || 'buildings'} making ${recipeName(node.recipe)}` };
	}
	
	const gatherer = node.kind === 'source'? buildingForResource(node.item) : null;
	const building = gatherer && Items.find(item => item.id === gatherer.building);
	const scale = perSecond()? 60 : 1, per = perSecond()? 'second' : 'minute';
	if(node.kind === 'splitter') return { value: node.rate / scale, icon: node.item, label: `${node.item.name} per ${per} through this splitter` };
	if(gatherer?.perVein) return { value: (node.stepRate ?? node.rate) / gatherer.perVein, veinsOf: node.item, icon: building, label: `veins of ${node.item.name} under ${building.name}s` };
	if(gatherer?.perBuilding) return { value: node.rate / gatherer.perBuilding, icon: building, label: `${building.name} collecting ${node.item.name}` };
	return { value: node.rate / scale, icon: node.item, label: `${node.item.name} per ${per}` };
}

// Which of the line's products the card makes, when it is one of their own cards and the line makes more than one.
// Such a card is set on its own, without touching the other products
function productIndexOf(node, products) {
	if(products.length < 2 || node.kind !== 'recipe') return -1;
	return products.findIndex(({ solve }) => solve.recipe?.id === node.recipe.id);
}

// Changes only the one product's rate so its card ends up at the given number of buildings.
// The card may also feed another product (Gears for Electric Motors), so its buildings are not simply
// proportional to the product's rate: measure how many buildings one more item a minute adds, and solve from that
function setProductAmount(node, amount, products, index) {
	const step = node.unitOf || node.key;
	const facilitiesAt = throughput => {
		const flow = buildFlow(products.map((product, at) => at === index? { ...product, throughput } : product));
		return flow.nodes.find(other => other.key === step)?.facilities || 0;
	};
	const per = products[index].throughput;
	const current = facilitiesAt(per);
	const perBuilding = 1 / (facilitiesAt(per + 60) - current) * 60; // Items a minute one more building makes
	if(!(perBuilding > 0)) return;
	const next = Math.max(0, per + (amount - current) * perBuilding);
	
	if(index === 0)
	{
		state.per.value = next;
		recalculateFactor();
	}
	else state.extraProducts.value = state.extraProducts.value.map((extra, at) => at === index - 1? { ...extra, per: next } : extra);
}

// Scales the whole calculation so the picked card ends up at the given amount
function setNodeAmount(node, amount, products) {
	if(!(amount >= 0)) return;
	const index = productIndexOf(node, products);
	if(index >= 0) return setProductAmount(node, amount, products, index);
	
	const current = nodeAmount(node).value;
	if(!(amount > 0) || !(current > 0)) return;
	const ratio = amount / current;
	state.per.value = state.per.value * ratio;
	state.factor.value = state.factor.value * ratio;
	// Every product on the line scales together, keeping their proportions
	state.extraProducts.value = state.extraProducts.value.map(extra => ({ ...extra, per: extra.per * ratio }));
}

function FlowTarget({ node, products }) {
	if(!node) return (
		<div class="flow-target is-empty">Click a building in the graph to set how many of it you want to use.</div>
	);
	
	const { value, icon, label, veinsOf } = nodeAmount(node);
	const isOwnProduct = productIndexOf(node, products) >= 0;
	const gatherer = veinsOf && buildingForResource(veinsOf);
	const placed = veinsOf? placedMiners(veinsOf) : [];
	const have = placed.reduce((sum, miner) => sum + miner.veins, 0);
	const rate = node.stepRate ?? node.rate;
	const gives = gatherer? placed.reduce((sum, miner) => sum + minerYield(miner, gatherer), 0) : 0;
	// Editing the vein counts keeps each machine's collecting speed, matched by position
	const setPlaced = text => {
		const counts = text.split(/[^0-9.]+/).map(Number).filter(count => count > 0);
		setPlacedMiners(veinsOf, counts.map((veins, index) => ({ veins, speed: placed[index]?.speed ?? 100 })));
	};
	// A single placed machine's card is picked: its collecting speed can be set on its own
	const isAdvanced = gatherer?.building === 2316 /* Advanced Mining Machine */;
	const miner = isAdvanced && node.minerIndex !== undefined? placed[node.minerIndex] : null;
	const setSpeed = speed => setPlacedMiners(veinsOf, placed.map((other, index) => index === node.minerIndex? { ...other, speed: collectingSpeed(speed) } : other));

	return (
		<div class="flow-target">
			<span class="text">Use</span>
			<input
				type="number"
				min="0"
				step="1"
				value={+value.toFixed(3)}
				onInput={event => setNodeAmount(node, event.currentTarget.valueAsNumber, products)}
			/>
			<span class="text">&times;</span>
			{icon && <Item item={icon}/>}
			<span class="text">{label}</span>
			{isOwnProduct && <span class="text note">Only this product changes; the other products keep their rates.</span>}
			{veinsOf && (
				<label class="placed" title="The veins under each mining machine you have placed, separated by commas. Each one gets its own card.">
					<span class="text">Veins under each of your miners</span>
					<input
						key={veinsOf.id}
						type="text"
						inputMode="numeric"
						placeholder="e.g. 6, 9, 7, 6"
						defaultValue={placed.map(miner => miner.veins).join(', ')}
						onInput={event => setPlaced(event.currentTarget.value)}
					/>
					{have > 0 && (
						<span class={classNames('text', { 'is-short': gives < rate - 0.001 })}>
							{have} veins give {rateText(gives)}{gives < rate - 0.001? `, ${rateText(rate - gives)} short` : ', enough'}
						</span>
					)}
				</label>
			)}
			{miner && (
				<label class="placed" title="The collecting speed set on this Advanced Mining Machine in the game, from 100% to 300%. A faster machine drains its veins sooner and takes more power.">
					<span class="text">Collecting speed of miner {node.minerIndex + 1}</span>
					<input
						key={`${veinsOf.id}#${node.minerIndex}`}
						class="speed"
						type="number"
						min="100"
						max="300"
						step="10"
						defaultValue={miner.speed}
						onChange={event => setSpeed(event.currentTarget.valueAsNumber)}
					/>
					<span class="text">%</span>
				</label>
			)}
			<button type="button" class="clear" onClick={() => selectedKey.value = null} title="Deselect">&times;</button>
		</div>
	);
}

// Spraying is tracked per item: unticking an input marks that item unsprayed everywhere it is used
function toggleSprayed(id) {
	const unsprayed = state.unsprayed.value;
	state.unsprayed.value = unsprayed.includes(id)? unsprayed.filter(other => other !== id) : [...unsprayed, id];
}

function SprayBadge({ node }) {
	if(!node.wantedType) return null;
	const index = Proliferator.Ability.indexOf(state.proliferatorPoints.value);
	if(node.unsprayed.length) return (
		<span class="spray is-off" title={`No proliferator bonus: ${node.unsprayed.map(id => Items.find(item => item.id === id).name).join(', ')} not sprayed. The game uses the lowest spray level among a building's inputs.`}>
			no bonus
		</span>
	);
	return node.proliferatorType === 'extra'?
		<span class="spray is-extra" title="Extra products from sprayed inputs">+{Math.round((Proliferator.ExtraProducts[index] - 1) * 1000) / 10}%</span> :
		<span class="spray is-speedup" title="Production speedup from sprayed inputs">&times;{Proliferator.ProductionSpeed[index]} speed</span>;
}

function FlowNode({ node, isFinal, exact }) {
	const style = { left: node.x, top: node.y, width: node.width, height: node.height };
	const isSelected = selectedKey.value === node.key || (node.unitOf && selectedKey.value === node.unitOf);

	if(node.kind === 'splitter')
	{
		const rates = node.outputs.map(output => output.rate);
		const ratio = splitRatio(rates);
		const isEven = rates.every(rate => Math.abs(rate - rates[0]) < rates[0] * 0.001);
		const hint = isEven?
			'Even split: leave the splitter on its default setting.' :
			'Uneven split: a splitter shares evenly, but once a belt that needs less backs up, the rest flows on to the other outputs. No filter or priority setting is needed.';
		
		return (
			<div class={classNames('flow-node is-splitter', { 'is-selected': isSelected })} data-key={node.key} style={style}>
				<div class="flow-head" title={node.merge? `Splitter used as a merger: ${node.item.name} from ${node.inputs.length} belts onto one.` : `Splitter: ${node.item.name}. ${hint}`}>
					<Item id={2020 /* Splitter */}/>
					<Item item={node.item}/>
					<span class="ratio">
						{node.merge? 'merge' : ratio? ratio.join(' : ') : rates.map(rate => `${Math.round(rate / node.rate * 100)}%`).join(' : ')}
					</span>
				</div>
				<ul class="flow-inputs">
					{node.merge?
						node.inputs.map(link => <li key={link.key}><Rate rate={link.rate}/></li>) :
						<li><Rate rate={node.rate}/></li>
					}
				</ul>
				<ul class="flow-outputs">
					{node.outputs.map(output =>
						<li key={output.step || output.to}><Rate rate={output.rate}/></li>
					)}
				</ul>
			</div>
		);
	}
	
	if(node.kind === 'import') return (
		<div class={classNames('flow-node is-import', { 'is-selected': isSelected })} data-key={node.key} style={style}>
			<div class="flow-head" title={`${node.item.name} is made elsewhere and brought in by an Interstellar Logistics Station. Tick it again above the graph to make it on this line.`}>
				<Item id={2104 /* Interstellar Logistics Station */}/>
				<div class="flow-title">
					<span class="name">{Items.find(item => item.id === 2104).name}</span>
					<span class="making">importing {node.item.name}</span>
				</div>
			</div>
			<ul class="flow-outputs">
				<li><Rate rate={node.rate}/><Item item={node.item}/></li>
			</ul>
		</div>
	);

	if(node.kind === 'source')
	{
		const gatherer = buildingForResource(node.item);
		const building = gatherer && Items.find(item => item.id === gatherer.building);

		if(building) return (
			<div class={classNames('flow-node is-source', { 'is-selected': isSelected })} data-key={node.key} style={style}>
				<div class="flow-head" title={gatherer.perVein? `${rateText(gatherer.perVein)} from each vein at ${state.miningSpeed.value}% mining speed${building.id === 2316? ' and 100% collecting speed' : ''}` : undefined}>
					<Item item={building}/>
					<div class="flow-title">
						<span class="name">
							{gatherer.perBuilding && <><span class="count">{formatNumber(node.rate / gatherer.perBuilding)}&times;</span> </>}
							{building.name}
							{node.unitCount > 1 && <span class="unit-index"> {node.unitIndex}/{node.unitCount}</span>}
						</span>
						<span class="making">
							{node.veins?
								`mining ${node.item.name} from ${formatNumber(node.veins)} veins${building.id === 2316 && node.speed !== 100? ` at ${node.speed}%` : ''}` :
							gatherer.perVein?
								`mining ${node.item.name} from ${formatNumber(node.rate / gatherer.perVein)} veins` :
							node.item.id === 1007 && gatherer.perBuilding?
								`collecting ${node.item.name}, ${Math.round(node.rate / gatherer.perBuilding * 100)}% of one seep` :
							node.item.id === 1007?
								`collecting ${node.item.name} (enter your seep rate above)` :
								`collecting ${node.item.name}`
							}
						</span>
					</div>
					{node.veins > 0 && (
						<span
							class={classNames('load', { 'is-full': Math.round(node.load * 100) === 100, 'is-over': node.load > 1.0005 })}
							title={node.load > 1.0005? 'Your miners do not give enough for this line' : `The line takes ${Math.round(node.load * 100)}% of what these miners give`}
						>{Math.round(node.load * 100)}%</span>
					)}
				</div>
				<ul class="flow-outputs">
					<li><Rate rate={node.rate}/><Item item={node.item}/></li>
				</ul>
			</div>
		);
	}

	if(node.kind === 'source') return (
		<div class={classNames('flow-node is-source', { 'is-selected': isSelected })} data-key={node.key} style={style}>
			<div class="flow-head">
				<Item item={node.item}/>
				<div class="flow-title">
					<span class="name">{node.item.name}</span>
					{node.item.miningFrom &&
						<span class="making" dangerouslySetInnerHTML={{ __html: node.item.miningFrom }}/>
					}
				</div>
			</div>
			<ul class="flow-outputs">
				<li><Rate rate={node.rate}/><Item item={node.item}/></li>
			</ul>
		</div>
	);

	const building = Items.find(item => item.id === node.building);
	const needed = wholeBuildings(node.facilities);

	// Exact layouts: this card is a single building, with the sorters on each of its inputs and outputs
	// and how hard it is working when that is less than flat out
	const sorter = exact? bestSorter() : null;
	const sorters = exact? sorterPlan(node, sorter) : null;
	const load = exact? Math.round(Math.min(1, node.facilities) * 100) : 100;
	const sorterChip = count => sorters && (
		<span class="sorters" title={`${count}× ${sorter.item.name}`}>
			<Item item={sorter.item}/>{count}
		</span>
	);

	return (
		<div class={classNames('flow-node is-recipe', { 'is-final': isFinal, 'is-selected': isSelected, 'is-exact': exact })} data-key={node.key} style={style}>
			<div class="flow-head" title={`${+node.facilities.toFixed(6)}× ${building?.name || ''}, build ${needed}`}>
				{building && <Item item={building}/>}
				<div class="flow-title">
					<span class="name">
						{!exact && <><span class="count">{formatNumber(node.facilities)}&times;</span> </>}
						{building?.name}
						{exact && node.unitCount > 1 && <span class="unit-index"> {node.unitIndex}/{node.unitCount}</span>}
					</span>
					<span class="making">making {recipeName(node.recipe)}</span>
				</div>
				<SprayBadge node={node}/>
				{exact && <span class={classNames('load', { 'is-full': load >= 100 })} title={`Running at ${load}% of full speed`}>{load}%</span>}
			</div>
			<ul class="flow-inputs">
				{node.inputRows.map(row => {
					const sprayed = !state.unsprayed.value.includes(row.item);
					const miners = row.links.length > 1 && row.links.length;
					return (
						<li key={row.key} class={classNames({ 'is-grouped': miners })} title={miners? `Total from ${miners} mining machines, which can share belts: plan belts for this amount` : undefined}>
							{node.wantedType && (
								<label class="sprayed" title={sprayed? 'Sprayed: untick if this item reaches its buildings without proliferator' : 'Not sprayed: tick once this item is sprayed before it reaches its buildings'}>
									<input type="checkbox" checked={sprayed} onChange={() => toggleSprayed(row.item)}/>
								</label>
							)}
							<Item id={row.item} proliferated={node.wantedType && sprayed} points={state.proliferatorPoints.value}/>
							<Rate rate={row.rate}/>
							{miners && <span class="sources">from {miners} miners</span>}
							{sorterChip(sorters?.inputs.get(row.key))}
						</li>
					);
				})}
				{node.locked.map(id =>
					<li key={id} class="is-locked"><Item id={id}/><span class="rate">locked</span></li>
				)}
			</ul>
			<ul class="flow-outputs">
				{node.outputs.map(output =>
					<li key={output.item}>{sorterChip(sorters?.outputs.get(output.item))}<Rate rate={output.rate}/><Item id={output.item}/></li>
				)}
			</ul>
		</div>
	);
}


export default function FlowGraph({ solve, products }) {
	const layout = Layouts.some(([name]) => name === state.graphLayout.value)? state.graphLayout.value : 'default';
	const flow = buildFlow(products, { exact: layout === 'exact' });
	const moved = movedCards.value.recipe === solve.recipe && movedCards.value.layout === layout? movedCards.value.offsets : null;
	const size = layoutFlow(flow, moved, layout);
	const latestRecipe = useRef(solve.recipe);
	latestRecipe.current = solve.recipe;
	const latestLayout = useRef(layout);
	latestLayout.current = layout;

	const referenceRoot = useRef(null);
	const referencePan = useRef(null);
	const referenceZoom = useRef(null);
	const view = useRef({ x: 0, y: 0, z: 1 });
	const latestSize = useRef(size);
	latestSize.current = size;

	function apply() {
		const { x, y, z } = view.current;
		referencePan.current.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
		referenceZoom.current.textContent = `${Math.round(z * 1000) / 10}%`;
	}

	function fit() {
		const root = referenceRoot.current;
		const { width, height } = latestSize.current;

		// Fill the rest of the screen below the calculator's controls
		const top = root.getBoundingClientRect().top + window.scrollY;
		root.style.height = `${Math.max(420, window.innerHeight - top)}px`;

		const z = Math.max(MinZoom, Math.min(1, root.clientWidth / width, root.clientHeight / height));
		view.current = {
			x: (root.clientWidth - width * z) / 2,
			y: Math.max(0, (root.clientHeight - height * z) / 2),
			z,
		};
		apply();
	}

	function zoomAt(px, py, zoom) {
		const current = view.current;
		const z = Math.max(MinZoom, Math.min(MaxZoom, zoom));
		// Keep the point under the cursor in place
		current.x = px - (px - current.x) / current.z * z;
		current.y = py - (py - current.y) / current.z * z;
		current.z = z;
		apply();
	}

	// The next zoom level in or out from where we are now
	function nextZoom(direction) {
		const z = view.current.z;
		const level = direction > 0? ZoomLevels.findLast(level => level > z + 0.001) : ZoomLevels.find(level => level < z - 0.001);
		return level ?? z;
	}
	
	function zoomCentre(direction) {
		const root = referenceRoot.current;
		zoomAt(root.clientWidth / 2, root.clientHeight / 2, nextZoom(direction));
	}

	// Fit again whenever the shape of the graph changes, but not when only the amounts do
	useEffect(fit, [solve, products.length, layout, size.width, size.height]);

	useEffect(() => {
		const root = referenceRoot.current;
		let last = null;
		let travelled = 0;
		let draggedCard = null;

		function onWheel(event) {
			event.preventDefault();
			const bounds = root.getBoundingClientRect();
			const px = event.clientX - bounds.left - root.clientLeft;
			const py = event.clientY - bounds.top - root.clientTop;

			// Mouse wheel: one step per notch, whatever the OS scroll size is (same rules as the research grid)
			const isMouseWheel = event.deltaY !== 0 && (
				event.deltaMode !== 0
				|| (event.deltaX === 0 && event.wheelDeltaY && event.wheelDeltaY % 120 === 0)
				|| (event.ctrlKey? Math.abs(event.deltaY) >= 50 : event.deltaX === 0 && Math.abs(event.deltaY) >= 100)
			);

			if(isMouseWheel) zoomAt(px, py, nextZoom(event.deltaY < 0? 1 : -1));
			else if(event.ctrlKey) zoomAt(px, py, view.current.z * Math.exp(-event.deltaY / 100)); // Trackpad pinch
			else
			{
				// Trackpad scroll
				view.current.x -= event.deltaX;
				view.current.y -= event.deltaY;
				apply();
			}
		}

		function onPointerDown(event) {
			if(event.button !== 0 || event.target.closest('button, select, label')) return;
			last = { x: event.clientX, y: event.clientY };
			travelled = 0;
			draggedCard = event.target.closest('.flow-node')?.dataset.key || null;
			root.setPointerCapture(event.pointerId);
			root.classList.add('is-dragging');
		}

		function onPointerMove(event) {
			if(!last) return;
			const dx = event.clientX - last.x, dy = event.clientY - last.y;
			if(draggedCard)
			{
				// Dragging a card moves just that card, in graph units
				const recipe = latestRecipe.current;
				const layout = latestLayout.current;
				const offsets = new Map(movedCards.value.recipe === recipe && movedCards.value.layout === layout? movedCards.value.offsets : []);
				const offset = offsets.get(draggedCard) || { x: 0, y: 0 };
				offsets.set(draggedCard, { x: offset.x + dx / view.current.z, y: offset.y + dy / view.current.z });
				movedCards.value = { recipe, layout, offsets };
			}
			else
			{
				view.current.x += dx;
				view.current.y += dy;
			}
			travelled += Math.abs(event.clientX - last.x) + Math.abs(event.clientY - last.y);
			last = { x: event.clientX, y: event.clientY };
			apply();
		}

		function onPointerUp(event) {
			if(!last) return;
			last = null;
			root.releasePointerCapture(event.pointerId);
			root.classList.remove('is-dragging');
			
			// A press without a drag picks the card under the cursor (or clears the pick on empty space).
			// The pointer is captured by the graph, so the card has to be found by position
			if(event.type === 'pointerup' && travelled < 5)
			{
				const card = document.elementFromPoint(event.clientX, event.clientY)?.closest('.flow-node');
				const key = card?.dataset.key || null;
				selectedKey.value = key === selectedKey.value? null : key;
			}
		}

		window.addEventListener('resize', fit);
		root.addEventListener('wheel', onWheel, { passive: false });
		root.addEventListener('pointerdown', onPointerDown);
		root.addEventListener('pointermove', onPointerMove);
		root.addEventListener('pointerup', onPointerUp);
		root.addEventListener('pointercancel', onPointerUp);

		return () => {
			window.removeEventListener('resize', fit);
			root.removeEventListener('wheel', onWheel, { passive: false });
			root.removeEventListener('pointerdown', onPointerDown);
			root.removeEventListener('pointermove', onPointerMove);
			root.removeEventListener('pointerup', onPointerUp);
			root.removeEventListener('pointercancel', onPointerUp);
		};
	}, []);

	const selected = flow.nodes.find(node => node.key === selectedKey.value) || flow.nodes.find(node => node.unitOf === selectedKey.value);
	
	// Belts into the selected card (or any building of the selected step) and out of it get their own colours
	const picked = new Set(flow.nodes.filter(node => selectedKey.value && (node.key === selectedKey.value || node.unitOf === selectedKey.value)).map(node => node.key));
	const linkClass = link => picked.has(link.to)? 'is-in' : picked.has(link.from)? 'is-out' : undefined;

	return (
		<>
		<FlowTarget node={selected} products={products}/>
		<div class="flow-graph" ref={referenceRoot}>
			<div class="flow-pan" ref={referencePan} style={{ width: size.width, height: size.height }}>
				<svg class={classNames('flow-links', { 'has-selection': picked.size > 0 })} width={size.width} height={size.height} viewBox={`0 0 ${size.width} ${size.height}`}>
					{/* The selected card's belts are drawn last, so they lie on top of the rest */}
					{flow.links.slice().sort((a, b) => !!linkClass(a) - !!linkClass(b)).map(link =>
						<path key={link.key} class={linkClass(link)} d={link.path}/>
					)}
					{flow.links.map(link =>
						<circle key={link.key} class={linkClass(link)} cx={link.x1} cy={link.y1} r="4"/>
					)}
					{flow.links.map(link =>
						<circle key={link.key} class={linkClass(link)} cx={link.x2} cy={link.y2} r="4"/>
					)}
				</svg>
				{size.stages.map(stage =>
					<div key={stage.label} class="flow-stage" style={{ left: stage.x, width: stage.width }}>{stage.label}</div>
				)}
				{flow.nodes.map(node =>
					<FlowNode key={node.key} node={node} isFinal={flow.roots.has(node)} exact={size.exact}/>
				)}
			</div>
			<label class="flow-layout">
				Layout
				<select onInput={event => state.graphLayout.value = event.currentTarget.value}>
					{Layouts.map(([name, label]) =>
						<option key={name} value={name} selected={name === layout}>{label}</option>
					)}
				</select>
			</label>
			<div class="flow-controls">
				<button type="button" onClick={() => zoomCentre(-1)} title="Zoom out">-</button>
				<output ref={referenceZoom}>100%</output>
				<button type="button" onClick={() => zoomCentre(1)} title="Zoom in">+</button>
				<button type="button" onClick={fit} title="Fit the whole graph on screen">Fit</button>
				{moved?.size > 0 &&
					<button type="button" onClick={() => movedCards.value = { recipe: null, layout: null, offsets: new Map() }} title="Put the cards back where they were">Reset layout</button>
				}
			</div>
		</div>
		</>
	);
}
