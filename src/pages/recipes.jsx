import { useState, useMemo } from 'preact/hooks';
import { route } from 'preact-router';
import classNames from 'classnames';
import { Recipes, ItemsByID, StringFromTypes, Locale } from '../lib/data.js';
import state from '../state.js';
import { recalculateFactor } from '../components/combo-selector.jsx';


// Facilities in the order they show up in the game
const Types = ['SMELT', 'ASSEMBLE', 'CHEMICAL', 'REFINE', 'PARTICLE', 'FRACTIONATE', 'RESEARCH']
	.filter(type => Recipes.some(recipe => recipe.type === type));

// What a recipe makes, by its main product: buildings vs the materials that go into things
const Categories = [
	{ key: 'building', label: 'Buildings', test: item => item.canBuild },
	{ key: 'material', label: StringFromTypes.get('MATERIAL'), test: item => item.type === 'MATERIAL' || item.type === 'RESOURCE' },
	{ key: 'component', label: StringFromTypes.get('COMPONENT'), test: item => item.type === 'COMPONENT' },
	{ key: 'matrix', label: StringFromTypes.get('MATRIX'), test: item => item.type === 'MATRIX' },
	{ key: 'product', label: StringFromTypes.get('PRODUCT'), test: () => true }, // Fuel, ammo, drones and the rest
];
const CategoryByRecipe = new Map(Recipes.map(recipe => {
	const item = ItemsByID.get(recipe.results[0]);
	return [recipe.id, item? Categories.find(category => category.test(item)).key : 'product'];
}));

const IngredientCounts = Array.from(new Set(Recipes.map(recipe => recipe.items.length))).sort((a, b) => a - b);

const Sorts = {
	game: { label: 'Game order', compare: (a, b) => a.gridIndex - b.gridIndex },
	name: { label: 'Name', compare: (a, b) => recipeName(a).localeCompare(recipeName(b), Locale.locale) },
	ingredients: { label: 'Fewest ingredients', compare: (a, b) => a.items.length - b.items.length || a.gridIndex - b.gridIndex },
	ingredientsDesc: { label: 'Most ingredients', compare: (a, b) => b.items.length - a.items.length || a.gridIndex - b.gridIndex },
	time: { label: 'Craft time', compare: (a, b) => a.timeSpend - b.timeSpend || a.gridIndex - b.gridIndex },
};

// How many recipes use / make each item, for the counts shown on the focused item
const UsedIn = new Map();
const MadeBy = new Map();
for(let recipe of Recipes)
{
	for(let id of recipe.items) UsedIn.set(id, (UsedIn.get(id) || 0) + 1);
	for(let id of recipe.results) MadeBy.set(id, (MadeBy.get(id) || 0) + 1);
}


function recipeName(recipe) {
	return recipe.explicit? recipe.name : ItemsByID.get(recipe.results[0])?.name ?? recipe.name;
}

function seconds(recipe) {
	return +(recipe.timeSpend / 60).toFixed(2);
}

function toggle(set, value) {
	let next = new Set(set);
	if(next.has(value)) next.delete(value);
	else next.add(value);
	return next;
}

function openInCalculator(recipe) {
	state.recipe.value = recipe;
	state.extraProducts.value = [];
	if(!(state.per.value > 0)) state.per.value = 60;
	if(state.proliferator.value === 'custom') state.proliferator.value = 'none';
	recalculateFactor();
	route('/calculator');
}


function ItemButton({ id, count, focused, onFocus }) {
	const item = ItemsByID.get(id);
	if(!item) return null;
	return (
		<button
			type="button"
			class={classNames('explorer-item', { 'is-focused': focused === id })}
			title={`${item.name} — show what uses it and what makes it`}
			onClick={() => onFocus(focused === id? null : id)}
			lang={Locale.locale}
		>
			<span class="icon" data-icon={`item.${id}`} data-count={count > 1? count : null}/>
			<span class="name">{item.name}</span>
		</button>
	);
}


export default function RecipeExplorer() {
	const [search, setSearch] = useState('');
	const [counts, setCounts] = useState(new Set());
	const [types, setTypes] = useState(new Set());
	const [categories, setCategories] = useState(new Set());
	const [focus, setFocus] = useState(null);
	const [direction, setDirection] = useState('both'); // 'uses', 'makes' or 'both'
	const [sort, setSort] = useState('game');

	const hasResearch = state.research.value.length > 0;
	const showAll = !hasResearch || state.showHiddenUpgrades.value;
	const unlocked = state.recipesUnlockedSet.value;

	function onFocus(id) {
		setFocus(id);
		if(id !== null) window.scrollTo?.({ top: 0, behavior: 'smooth' });
	}

	// Recipes after the research and item focus, before the count/facility/search filters,
	// so the filter chips can say how many recipes each one would leave
	const pool = useMemo(() => Recipes.filter(recipe => {
		if(!showAll && !unlocked.has(recipe.id)) return false;
		if(focus !== null)
		{
			const uses = recipe.items.includes(focus);
			const makes = recipe.results.includes(focus);
			if(direction === 'uses' && !uses) return false;
			if(direction === 'makes' && !makes) return false;
			if(direction === 'both' && !uses && !makes) return false;
		}
		return true;
	}), [showAll, unlocked, focus, direction]);

	const query = search.trim().toLocaleLowerCase();
	const matchesSearch = recipe => !query
		|| recipeName(recipe).toLocaleLowerCase().includes(query)
		|| recipe.items.some(id => ItemsByID.get(id)?.name.toLocaleLowerCase().includes(query))
		|| recipe.results.some(id => ItemsByID.get(id)?.name.toLocaleLowerCase().includes(query));
	const matchesCount = recipe => !counts.size || counts.has(recipe.items.length);
	const matchesType = recipe => !types.size || types.has(recipe.type);
	const matchesCategory = recipe => !categories.size || categories.has(CategoryByRecipe.get(recipe.id));

	const results = pool
		.filter(recipe => matchesSearch(recipe) && matchesCount(recipe) && matchesType(recipe) && matchesCategory(recipe))
		.sort(Sorts[sort].compare);

	const isFiltered = query || counts.size || types.size || categories.size || focus !== null;
	const focusItem = focus !== null? ItemsByID.get(focus) : null;

	return (
		<main class="page explorer">
			<div class="page-content">
				<h2>Recipe Explorer</h2>
				<p class="intro">
					Click any item to see what it goes into and what makes it, then plan your lines from there.
				</p>

				<section class="explorer-filters" aria-label="Filters">
					<label class="filter-search">
						<span class="label">Search</span>
						<input
							type="search"
							placeholder="Item or recipe name…"
							value={search}
							onInput={event => setSearch(event.target.value)}
						/>
					</label>

					<div class="filter-group" role="group" aria-label="Produces">
						<span class="label">Produces</span>
						<div class="chips">
							{Categories.map(({ key, label }) => {
								const available = pool.filter(recipe => CategoryByRecipe.get(recipe.id) === key && matchesSearch(recipe) && matchesCount(recipe) && matchesType(recipe)).length;
								return (
									<button
										type="button"
										class={classNames('chip', { 'is-active': categories.has(key) })}
										aria-pressed={categories.has(key)}
										disabled={!available && !categories.has(key)}
										onClick={() => setCategories(toggle(categories, key))}
									>
										{label} <span class="chip-count">{available}</span>
									</button>
								);
							})}
						</div>
					</div>
					
					<div class="filter-group" role="group" aria-label="Number of ingredients">
						<span class="label">Ingredients</span>
						<div class="chips">
							{IngredientCounts.map(count => {
								const available = pool.filter(recipe => recipe.items.length === count && matchesSearch(recipe) && matchesType(recipe) && matchesCategory(recipe)).length;
								return (
									<button
										type="button"
										class={classNames('chip', { 'is-active': counts.has(count) })}
										aria-pressed={counts.has(count)}
										disabled={!available && !counts.has(count)}
										onClick={() => setCounts(toggle(counts, count))}
									>
										{count} <span class="chip-count">{available}</span>
									</button>
								);
							})}
						</div>
					</div>

					<div class="filter-group" role="group" aria-label="Facility">
						<span class="label">Made in</span>
						<div class="chips">
							{Types.map(type => {
								const available = pool.filter(recipe => recipe.type === type && matchesSearch(recipe) && matchesCount(recipe) && matchesCategory(recipe)).length;
								return (
									<button
										type="button"
										class={classNames('chip', { 'is-active': types.has(type) })}
										aria-pressed={types.has(type)}
										disabled={!available && !types.has(type)}
										onClick={() => setTypes(toggle(types, type))}
									>
										{StringFromTypes.get(type)} <span class="chip-count">{available}</span>
									</button>
								);
							})}
						</div>
					</div>

					<div class="filter-row">
						<label class="filter-sort">
							<span class="label">Sort</span>
							<select value={sort} onInput={event => setSort(event.target.value)}>
								{Object.entries(Sorts).map(([key, { label }]) => <option value={key}>{label}</option>)}
							</select>
						</label>
						{hasResearch && (
							<label class="spoilers">
								<input
									type="checkbox"
									checked={!state.showHiddenUpgrades.value}
									onInput={event => state.showHiddenUpgrades.value = !event.target.checked}
								/> Only researched recipes
							</label>
						)}
						{isFiltered? (
							<button
								type="button"
								class="clear"
								onClick={() => { setSearch(''); setCounts(new Set()); setTypes(new Set()); setCategories(new Set()); setFocus(null); }}
							>Clear filters</button>
						) : null}
					</div>
				</section>

				{focusItem && (
					<section class="explorer-focus" aria-label="Focused item">
						<span class="icon" data-icon={`item.${focus}`}/>
						<div class="focus-text">
							<b lang={Locale.locale}>{focusItem.name}</b>
							<span>
								Used in {UsedIn.get(focus) || 0} {(UsedIn.get(focus) || 0) === 1? 'recipe' : 'recipes'} ·
								Made by {MadeBy.get(focus) || 0} {(MadeBy.get(focus) || 0) === 1? 'recipe' : 'recipes'}
								{focusItem.miningFrom? ' · Mined' : ''}
							</span>
						</div>
						<div class="chips" role="group" aria-label="Show recipes that">
							{[['both', 'Both'], ['uses', 'Uses it'], ['makes', 'Makes it']].map(([key, label]) => (
								<button
									type="button"
									class={classNames('chip', { 'is-active': direction === key })}
									aria-pressed={direction === key}
									onClick={() => setDirection(key)}
								>{label}</button>
							))}
						</div>
						<button type="button" class="clear" onClick={() => setFocus(null)} aria-label="Stop focusing this item">✕</button>
					</section>
				)}

				<p class="explorer-summary">
					{results.length} {results.length === 1? 'recipe' : 'recipes'}
				</p>

				<ol class="explorer-list">
					{results.map(recipe => {
						const locked = !unlocked.has(recipe.id);
						return (
							<li
								key={recipe.id}
								class={classNames('explorer-recipe', {
									'is-locked': locked && hasResearch,
									'is-producer': focus !== null && recipe.results.includes(focus),
								})}
							>
								<div class="recipe-head">
									<span
										class="recipe-icon"
										data-icon={recipe.explicit? `recipe.${recipe.id}` : `item.${recipe.results[0]}`}
										aria-hidden="true"
									/>
									<div class="recipe-text">
										<span class="recipe-name" lang={Locale.locale}>{recipeName(recipe)}</span>
										<span class="recipe-meta">
											{StringFromTypes.get(recipe.type)} · {seconds(recipe)}s · {recipe.items.length} {recipe.items.length === 1? 'ingredient' : 'ingredients'}
											{locked && hasResearch? ' · Not researched' : ''}
										</span>
									</div>
								</div>
								<div class="recipe-flow">
									<div class="ingredients">
										{recipe.items.map((id, index) => (
											<ItemButton id={id} count={recipe.itemCounts[index]} focused={focus} onFocus={onFocus}/>
										))}
									</div>
									<span class="arrow" aria-label="makes">→</span>
									<div class="products">
										{recipe.results.map((id, index) => (
											<ItemButton id={id} count={recipe.resultCounts[index]} focused={focus} onFocus={onFocus}/>
										))}
									</div>
								</div>
								<button type="button" class="to-calculator" onClick={() => openInCalculator(recipe)}>
									Calculate
								</button>
							</li>
						);
					})}
				</ol>

				{!results.length && (
					<p class="explorer-empty">No recipes match these filters.</p>
				)}
			</div>
		</main>
	);
}
