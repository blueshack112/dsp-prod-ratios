import { useState, useCallback, useMemo } from 'preact/hooks';
import classNames from 'classnames';
import {
	Recipes, Items, StringFromTypes, t,
	AssemblerProductionSpeed,
	SmelterProductionSpeed,
	ChemicalProductionSpeed,
	FractionationProductionSpeed,
	BeltTransportSpeed,
	MiningSpeed,
	Proliferator,
} from '../lib/data.js';
import state from '../state.js';
import RecipeSelector from './recipe-selector.jsx';
import Item from './item.jsx';
import Recipe from './recipe.jsx';
import Tech from './tech.jsx';





// Unticking an item brings it in by an Interstellar Logistics Station instead of making it on this line
function toggleImported(id) {
	const imported = state.imported.value;
	state.imported.value = imported.includes(id)? imported.filter(other => other !== id) : [...imported, id];
}

function ChainItems() {
	const items = state.chainItems.value;
	const imported = state.imported.value;
	const importing = items.filter(({ item }) => imported.includes(item.id));
	// Ingredients of an imported item are hidden: nothing on this line uses them any more.
	// Ones that are imported themselves stay, so they can still be ticked back on
	const shown = items.filter(({ item, needed }) => needed || imported.includes(item.id));
	// Spread across up to 4 columns before the list grows taller
	const rows = Math.max(1, Math.ceil(shown.length / 4));
	
	return (
		<details key="chain-items" class="chain-items" open>
			<summary>Made on this line{importing.length > 0 && <span class="count"> ({importing.length} imported)</span>}</summary>
			<p class="note">Untick what you already make elsewhere: the graph brings it in by an Interstellar Logistics Station instead of building it.</p>
			<div class="fields" style={{ '--rows': rows }}>
				{shown.map(({ item }) => {
					const isImported = imported.includes(item.id);
					return (
						<label
							key={item.id}
							class={classNames({ 'is-imported': isImported })}
							title={isImported? `${item.name} comes in by Interstellar Logistics Station` : `${item.name} is made on this line`}
						>
							<input type="checkbox" checked={!isImported} onChange={() => toggleImported(item.id)}/>
							<Item item={item} named/>
						</label>
					);
				})}
			</div>
			{importing.length > 0 && (
				<button type="button" class="reset" onClick={() => state.imported.value = imported.filter(id => !items.some(({ item }) => item.id === id))}>Make everything here</button>
			)}
		</details>
	);
}


function onFactor(event) {
	// setFactor w/ event.target.value
	state.factor.value = event.target.valueAsNumber;
	
	// setFactor w/ event.target.value / recipe's perMinute
	// let recipePerMinute = state.recipe.value.resultCounts[0] * 60 * (60 / state.recipe.value.timeSpend);
	recalculatePer();
}

function onFactorInc() {
	state.factor.value = Math.round(state.factor.value + 1);
	recalculatePer();
}

function onFactorDec() {
	state.factor.value = Math.max(0, Math.round(state.factor.value - 1));
	recalculatePer();
}



function onPer(event) {
	// setPer w/ event.target.value (check timeScale)
	let value = event.target.valueAsNumber;
	if(state.timeScale.value === 'second') value *= 60;
	state.per.value = value;
	
	// setFactor w/ event.target.value / recipe's perMinute
	// let recipePerMinute = state.recipe.value.resultCounts[0] * 60 * (60 / state.recipe.value.timeSpend);
	recalculateFactor();
}

function calcPerStep() {
	let recipe = state.recipe.value;
	if(state.timeScale.value === 'minute')
	{
		let recipePerMinute = recipe.resultCounts[0] * (60/recipe.timeSpend*60);
		let modifier = 1.0;
		switch(recipe.type) {
			case 'ASSEMBLE': modifier = AssemblerProductionSpeed.get(state.preferred.assembler.value); break;
			case 'SMELT': modifier = SmelterProductionSpeed.get(state.preferred.smelter.value); break;
			case 'CHEMICAL': modifier = ChemicalProductionSpeed.get(state.preferred.chemical.value); break;
			case 'FRACTIONATE': modifier = FractionationProductionSpeed(state.research.value) / 60 / 60; break;
		}
		
		return recipePerMinute * modifier;
	}
	else return 60;
}

function onPerInc() {
	let step = calcPerStep();
	
	let value = state.per.value + step;
	value = Math.round(value / step) * step;
	state.per.value = value;
	
	recalculateFactor();
}

function onPerDec() {
	let step = calcPerStep();
	
	let value = state.per.value - step;
	value = Math.round(value / step) * step;
	state.per.value = Math.max(0, value);
	
	recalculateFactor();
}


function onTimeScale(event) {
	state.timeScale.value = event.target.value;
}

function onPreferred(event) {
	state.preferred[event.target.name].value = +event.target.value;
	
	// The rates asked for stay as they are; only the number of buildings they take changes
	recalculateFactor();
}

function onProliferator(event) {
	state.proliferator.value = event.target.value;
}

function recalculatePer() {
	const recipe = state.recipe.value;
	let recipePerMinute = recipe.resultCounts[0] * (60/recipe.timeSpend*60);
	let modifier = 1.0;
	switch(recipe.type) {
		case 'ASSEMBLE': modifier = AssemblerProductionSpeed.get(state.preferred.assembler.value); break;
		case 'SMELT': modifier = SmelterProductionSpeed.get(state.preferred.smelter.value); break;
		case 'CHEMICAL': modifier = ChemicalProductionSpeed.get(state.preferred.chemical.value); break;
		case 'FRACTIONATE': modifier = FractionationProductionSpeed(state.research.value) / 60 / 60; break;
	}
	state.per.value = state.factor.value * recipePerMinute * modifier;
}

export function recalculateFactor() {
	const recipe = state.recipe.value;
	let recipePerMinute = recipe.resultCounts[0] * (60/recipe.timeSpend*60);
	let modifier = 1.0;
	switch(recipe.type) {
		case 'ASSEMBLE': modifier = AssemblerProductionSpeed.get(state.preferred.assembler.value); break;
		case 'SMELT': modifier = SmelterProductionSpeed.get(state.preferred.smelter.value); break;
		case 'CHEMICAL': modifier = ChemicalProductionSpeed.get(state.preferred.chemical.value); break;
		case 'FRACTIONATE': modifier = FractionationProductionSpeed(state.research.value) / 60 / 60; break;
	}
	state.factor.value = (state.per.value / recipePerMinute) / modifier;
}

function renderNumber(factor) {
	// let string = factor.toString();
	let string = factor.toFixed(3);
	if(!/\d\.\d/.test(string)) return string;
	let repeats = string.toString().match(/(\d+?)\1+\d$/);
	// if(!repeats || !repeats[1]) return +factor;//.toFixed(6);
	if(!repeats || !repeats[1]) return +factor.toFixed(3);
	
	let left = string.substr(0, repeats.index);
	let right = repeats[1];
	if(right === '0') return left.slice(0, -1);
	return <>{left}{right}&#773;</>
}

function renderTime(time) {
	if(state.timeScale.value === 'second') time /= 60;
	return renderNumber(time);
}



export default function ComboSelector(props) {
	const [isSelectorOpen, setSelectorOpen] = useState(false);
	
	const onSelectRecipe = useCallback(event => {
		event.preventDefault();
		setSelectorOpen(true);
	});
	
	const onRecipe = useCallback(recipe => {
		state.recipe.value = recipe;
		if(state.proliferator.value === 'custom') state.proliferator.value = 'none';
		recalculatePer();
		setSelectorOpen(false);
	}, [state.recipe.value, state.proliferator.value, setSelectorOpen]);
	
	
	// The products themselves are chosen in <ProductList>; this is the settings that apply to all of them
	if(!state.recipe.value) return null;
	
	const recipesUnlocked = state.recipesUnlockedSet.value; // useMemo(() => RecipesUnlocked(state.research.value, true), [state.research.value]);
	const itemsUnlocked = state.itemsUnlockedSet.value; // useMemo(() => ItemsUnlocked(state.research.value, true), [state.research.value]);
	
	const preferredBuildings = [
		{ name: 'assembler', label: StringFromTypes.get('ASSEMBLE'), baseBuilding: 2303, type: 'ASSEMBLE' },
		{ name: 'smelter', label: StringFromTypes.get('SMELT'), baseBuilding: 2302, type: 'SMELT' },
		{ name: 'chemical', label: StringFromTypes.get('CHEMICAL'), baseBuilding: 2309, type: 'CHEMICAL' },
		{ name: 'belt', label: StringFromTypes.get('LOGISTICS'), baseBuilding: 2001 },
		// Mining machines are not an upgrade line in the game data, so their choices are listed here
		{ name: 'miner', label: 'Mining', baseBuilding: 2301, options: Array.from(MiningSpeed.keys()) },
	]
	.map(row => ({ ...row, options: row.options || Items.find(item => item.id === row.baseBuilding)?.upgrades || [row.baseBuilding] }))
	.filter(building => !building.type || state.typesUsed.value.has(building.type))
	.filter(row => itemsUnlocked.has(row.baseBuilding) && (state.showHiddenUpgrades.value || row.options.some(upgrade => row.baseBuilding !== upgrade && itemsUnlocked.has(upgrade))))
	
	const usesPreferredBuilding = preferredBuildings.some(building => building.type && state.typesUsed.value.has(building.type));
	const hasDisabledPreferredBuilding = preferredBuildings.some(building =>
		building.options.some(id => !itemsUnlocked.has(id))
	);
	
	const [preferredRecipes, hasDisabledPreferredRecipe] = useMemo(() => {
		let preferredRecipes = Items
			.filter(item => itemsUnlocked.has(item.id))
			.map(item => [
				item,
				Recipes.filter(recipe => recipe.results.includes(item.id))
				       .filter(recipe => state.showHiddenUpgrades.value || recipesUnlocked.has(recipe.id))
			])
			.filter(([item, recipes]) => recipes.length > (item.miningFrom? 0 : 1));
		
		let hasDisabledPreferredRecipe = preferredRecipes.some(([item, recipes]) => recipes.some(recipe => !recipesUnlocked.has(recipe.id)));
		
		preferredRecipes = preferredRecipes.filter(([item, recipes]) => recipes.some(recipe => state.recipesUsed.value.has(recipe.id)));
		
		return [
			preferredRecipes,
			hasDisabledPreferredRecipe
		];
	}, [state.research.value, state.recipesUsed.value]);
	const usesPreferredRecipe = preferredRecipes.some(([item, recipes]) => recipes.some(recipe => state.recipesUsed.value.has(recipe.id)));
	
	const perStep = useMemo(() => {
		if(state.timeScale.value === 'minute') return calcPerStep();
		return 1;
	}, [state.recipe.value, state.timeScale.value]);
	
	const [unlockedProliferators, hasProliferators] = useMemo(() => {
		let unlocked = [];
		for(let id of Proliferator.Items)
		{
			if(!itemsUnlocked.has(id)) break;
			unlocked.push(id);
		}
		
		// A tier picked by hand wins, otherwise the best one researched
		const best = unlocked.length? Proliferator.Ability[unlocked.length - 1] : 0;
		const picked = state.proliferatorLevel.value;
		state.proliferatorPoints.value = unlocked.length && Proliferator.Ability.includes(picked)? picked : best;
		
		return [unlocked, unlocked.length > 0];
	}, [itemsUnlocked, state.proliferatorLevel.value]);
	
	return (
		<>
			<div class="combo-selector is-settings">
				<label class="specific">
					<span class="text">Rates <select
						class="timescale"
						onInput={onTimeScale}
						disabled={!state.recipe.value}
					>
						{['minute', 'second'].map(scale =>
							<option value={scale} selected={scale === state.timeScale.value}>per {scale}</option>
						)}
					</select></span>
				</label>
				
				<label class="seep" title="The rate the game shows on your oil seep. With it filled in, the Oil Extractor card shows how much of the seep a line uses, and you can click that card to plan for the whole seep.">
					<span class="text">Oil seep <input
						type="number"
						min="0"
						step="0.01"
						placeholder="e.g. 2.79"
						value={state.oilSeepRate.value || ''}
						onInput={event => state.oilSeepRate.value = event.currentTarget.valueAsNumber > 0? event.currentTarget.valueAsNumber : 0}
					/> per second</span>
				</label>
				
				<label class="mining" title="Mining speed as the game shows it: 100% plus 10% for every level of Vein Utilization research. Syncing research from your save fills it in.">
					<span class="text">Mining speed <input
						type="number"
						min="100"
						step="10"
						value={state.miningSpeed.value}
						onInput={event => state.miningSpeed.value = event.currentTarget.valueAsNumber > 0? event.currentTarget.valueAsNumber : 100}
					/>%</span>
				</label>
				
				{hasProliferators && (
					<label class={classNames('proliferator', `is-${state.proliferator.value?.split('.')[0] /*.replace(/\./g, '-')*/}`)}>
						<span title={`Highest unlocked tier will be used: ${Items.find(item => item.id === unlockedProliferators[unlockedProliferators.length - 1]).name}`}>
							Proliferator:
						</span>
						<select
							onInput={onProliferator}
							title={Proliferator.TypesTooltips[state.proliferator.value]}
						>
							{Array.from(
								Object.entries(Proliferator.Types)
							).map(([key, label]) =>
								<option value={key} selected={key === state.proliferator.value}>{label}</option>
							)}
							{state.proliferator.value === 'custom' && <option value="custom" selected disabled>Customised</option>}
						</select>
						{state.proliferator.value !== 'none' && (
							<select
								class="level"
								title="Which proliferator sprays the items. Defaults to the best one researched"
								onInput={event => state.proliferatorLevel.value = +event.currentTarget.value}
							>
								{Proliferator.Items.map((id, index) => {
									const points = Proliferator.Ability[index];
									return <option value={points} selected={points === state.proliferatorPoints.value}>{Items.find(item => item.id === id).name}</option>;
								})}
							</select>
						)}
					</label>
				)}
				
				<div class="preferred-row">
				<div class="preferred-stack">
				{preferredBuildings.length > 0 && (
					<details key="preferred-buildings" class="preferred preferred-buildings">
						<summary>Preferred Buildings</summary>
						{/* {usesPreferredBuilding && <p class="note">Highlighted are used in current recipe.</p>} */}
						{state.showHiddenUpgrades.value && hasDisabledPreferredBuilding && <p class="note">Disabled are due to current research progress.</p>}
						<div class="fields">
							{preferredBuildings
							.map(({ name, label, type, baseBuilding, options }, index) =>
								<>
									<span
										class={classNames('name', type && {
											// 'is-used': state.typesUsed.value.has(type),
										})}
										style={`grid-row: ${index + 1}/${index + 2}`}
									>
										{label}
									</span>
									{options.filter(upgrade => upgrade === baseBuilding || (state.showHiddenUpgrades.value || itemsUnlocked.has(upgrade)))
									.map(upgrade => Items.find(item => item.id === upgrade))
									.map(item => {
										let per, count, title = item.name;
										
										switch(name) {
											case 'assembler': count = renderNumber(AssemblerProductionSpeed.get(item.id)) + '×'; break;
											case 'smelter': count = renderNumber(SmelterProductionSpeed.get(item.id)) + '×'; break;
											case 'chemical': count = renderNumber(ChemicalProductionSpeed.get(item.id)) + '×'; break;
											case 'belt': per = renderTime(BeltTransportSpeed.get(item.id)); break;
											case 'miner': per = renderTime(MiningSpeed.get(item.id)); break;
										}
										
										switch(name) {
											case 'assembler':
											case 'smelter':
											case 'chemical':
												title += ' — ' + `${t('制造速度' /* Production Speed */)}: ${count}`.replace(/ /g, ' ');
												break;
											
											case 'belt':
												title += ' — ' + `${t('运载速度' /* Transport Speed */)}: ${per} items per ${state.timeScale.value}`.replace(/ /g, ' ');
												break;
											
											case 'miner':
												title += ' — ' + `${per} ore per ${state.timeScale.value} from each vein at 100% collecting speed`.replace(/ /g, ' ');
												break;
										}
										
										return (
											<label
												class={classNames({
													'is-selected': item.id === state.preferred[name].value,
													'is-disabled': !itemsUnlocked.has(item.id),
												})}
												style={`grid-row: ${index + 1}/${index + 2}`}
											>
												<input
													type="radio"
													name={name}
													value={item.id}
													title={title}
													checked={item.id === state.preferred[name].value}
													onClick={onPreferred}
													disabled={!itemsUnlocked.has(item.id)}
												/>
												<Item item={item} count={count} per={per}/>
											</label>
										);
									})}
								</>
							)}
						</div>
					</details>
				)}
				
				{preferredRecipes.length > 0 && (
					<details key="preferred-recipes" class="preferred preferred-recipes">
						<summary>Alternate Recipes</summary>
						<p class="note"><i>(advanced)</i> recipes are better but make sure to save special resources towards advanced buildings</p>
						{/* {usesPreferredRecipe && <p class="note">Highlighted are used in current recipe.</p>} */}
						{state.showHiddenUpgrades.value && hasDisabledPreferredRecipe && <p class="note">Disabled are due to current research progress.</p>}
						<div class="fields">
							{preferredRecipes
							.sort((a, b) => {
								let x = a[1].length + (a[0].miningFrom? 1 : 0);
								let y = b[1].length + (b[0].miningFrom? 1 : 0);
								if(a > b) return 1;
								if(a < b) return -1;
								return 0;
							})
							.map(([item, recipes], index, array) => {
								const MaxRows = window.outerWidth <= 640? Infinity : (window.outerWidth <= 920? 8 : 5);
								const MinColumnWidth = 1 + array.reduce((previous, [item, recipes]) => Math.min(previous, recipes.length + (item.miningFrom? 1 : 0), 0));
								const row = 1 + index % MaxRows;
								const column = 1 + Math.floor(index / MaxRows) * 6;
								
								return (
									<>
										<span
											class={classNames('name', {
												// 'is-used': recipes.some(recipe => state.recipesUsed.value.has(recipe.id)),
											})}
											style={{ gridArea: `${row} / ${column} / ${row + 1} / ${column + 1}` }}
										>
											{item.name}
										</span>
										{item.miningFrom && (
											<label
												class={classNames({ 'is-selected': item.id === state.preferred[item.id].value })}
												style={{ gridArea: `${row} / ${column + 1} / ${row + 1} / ${column + 2}` }}
											>
												{[1120, 1121].includes(item.id)? <Tech id={1606}/> : <Item item={item} data-lvl={0}/>}
												<input
													type="radio"
													name={item.id}
													value={item.id}
													title={item.miningFrom}
													checked={item.id === state.preferred[item.id].value}
													onClick={onPreferred}
													// disabled= Check if it can be actually gathered?
												/>
											</label>
										)}
										{recipes
										.filter(recipe => state.showHiddenUpgrades.value || recipesUnlocked.has(recipe.id))
										.map((recipe, index) =>
											<label
												class={classNames({
													'is-selected': recipe.id === state.preferred[item.id].value,
													'is-disabled': !recipesUnlocked.has(recipe.id),
												})}
												style={{ gridArea: `${row} / ${column + index + (item.miningFrom? 2 : 1)} / ${row + 1} / ${column + index + (item.miningFrom? 2 : 1)}` }}
											>
												{recipe.id === 40? <Tech id={1142}/> : <Recipe recipe={recipe}/>}
												<input
													type="radio"
													name={item.id}
													value={recipe.id}
													title={recipe.explicit? recipe.name : item.name}
													checked={recipe.id === state.preferred[item.id].value}
													onClick={onPreferred}
													disabled={!recipesUnlocked.has(recipe.id)}
												/>
											</label>
										)}
									</>
								);
							})}
						</div>
					</details>
				)}
				</div>
				{state.recipe.value && state.chainItems.value.length > 0 && <ChainItems/>}
				</div>
			</div>
			
		</>
	);
}