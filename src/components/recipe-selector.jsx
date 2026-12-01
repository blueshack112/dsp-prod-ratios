import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import classNames from 'classnames';
import state from '../state.js';
import { Tabs, Tab } from './tabs.jsx';
import { ListBox, ListBoxOption } from './listbox.jsx';
import { Recipes, Items, RecipesUnlocked, t } from '../lib/data.js';
import Recipe from './recipe.jsx';



export default function RecipeSelector(props) {
	const { isOpen, onRecipe, onDismiss } = props;
	const refRecipeWindow = useRef(null);
	const refSearch = useRef(null);
	const [query, setQuery] = useState('');
	
	useEffect(() => {
		if(isOpen)
		{
			setQuery('');
			refRecipeWindow.current.showModal();
			refSearch.current.focus();
		}
		
		else
			refRecipeWindow.current.close();
	}, [isOpen]);
	
	const unlocked = useMemo(() => RecipesUnlocked(state.research.value, true), [state.research.value]);
	const gridOf = recipe => parseInt(recipe.gridIndex.toString().at(0), 10);
	
	// What each recipe can be found by: its own name and the names of everything it makes,
	// so "hydrogen" finds Plasma Refining
	const searchText = useMemo(() => new Map(Recipes.map(recipe => [
		recipe.id,
		[recipe.name, ...recipe.results.map(id => Items.find(i => i.id === id)?.name)]
			.filter(Boolean).join(' | ').toLowerCase(),
	])), []);
	
	const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const matches = useCallback(recipe => terms.every(term => searchText.get(recipe.id).includes(term)), [query]);
	
	const hideLockedBuildings = state.hideLockedBuildings.value;
	const isHidden = recipe => hideLockedBuildings && gridOf(recipe) === 2 && !unlocked.has(recipe.id);
	
	const renderRecipeGrid = useCallback((grid, recipe) => {
		if(!matches(recipe) || isHidden(recipe)) return null;
		let gridIndex = recipe.gridIndex.toString();
		let X = parseInt(gridIndex.at(2) + gridIndex.at(3), 10);
		let Y = parseInt(gridIndex.at(1), 10);
		let Z = parseInt(gridIndex.at(0), 10);
		if(Z !== grid) return null;
		
		let primaryItem = Items.find(i => i.id === recipe.results[0]);
		let icon = recipe.explicit? `recipe.${recipe.id}` : `item.${primaryItem.id}`;
		let name = recipe.explicit? recipe.name : primaryItem.name;
		
		// Named recipes (Plasma Refining, X-ray Cracking, …) do not say what they make, so spell it out
		let isLocked = !unlocked.has(recipe.id);
		let title = name;
		if(recipe.explicit) title += ': makes ' + recipe.results.map(id => Items.find(i => i.id === id).name).join(' and ');
		if(isLocked) title += ' (not researched yet)';
		
		return (
			<ListBoxOption
				key={recipe.id}
				class={classNames({ 'is-selected': props.selected?.id === recipe.id, 'is-locked': isLocked })}
				style={{ gridArea: `${Y} / ${X}` }}
				onSelect={() => onRecipe(recipe)}
			>
				<Recipe recipe={recipe} title={title}/>
			</ListBoxOption>
		);
	}, [onRecipe, unlocked, matches, hideLockedBuildings]);
	
	// Every recipe can be planned for; the ones research has not reached yet are dimmed rather than hidden
	const recipes = Recipes;
	const hasLocked = recipes.some(recipe => recipe.gridIndex && !unlocked.has(recipe.id) && !isHidden(recipe));
	const hasLockedBuildings = recipes.some(recipe => recipe.gridIndex && gridOf(recipe) === 2 && !unlocked.has(recipe.id));
	
	// How many recipes match on each tab, so a search that only finds buildings says so on the Items tab too
	const found = recipes.filter(recipe => recipe.gridIndex && matches(recipe) && !isHidden(recipe));
	const countFor = grid => found.filter(recipe => gridOf(recipe) === grid).length;
	const tabLabel = (label, grid) => terms.length? `${label} (${countFor(grid)})` : label;
	
	function onSearchKeyDown(event) {
		// Enter picks the recipe when the search has narrowed it down to one
		if(event.key === 'Enter' && found.length === 1)
		{
			event.preventDefault();
			onRecipe(found[0]);
		}
		
		// Escape clears the search first, and closes the window only once it is empty
		else if(event.key === 'Escape' && query)
		{
			event.preventDefault();
			event.stopPropagation();
			setQuery('');
		}
	}
	
	return (
		<dialog class="window recipes" ref={refRecipeWindow} onClose={onDismiss}>
			<header>
				{t('配方选取' /* Select a recipe */)}
			</header>
			<input
				ref={refSearch}
				class="search"
				type="search"
				placeholder="Search…"
				aria-label="Search recipes"
				value={query}
				onInput={event => setQuery(event.currentTarget.value)}
				onKeyDown={onSearchKeyDown}
			/>
			<Tabs>
				<Tab label={tabLabel(t('组件公式' /* Items */), 1)}>
					<ListBox class="recipe-grid" label="Select an item recipe">
						{recipes.map(recipe => renderRecipeGrid(1, recipe))}
					</ListBox>
				</Tab>
				<Tab label={tabLabel(t('建筑公式' /* Buildings */), 2)}>
					{hasLockedBuildings && (
						<label class="hide-locked">
							<input
								type="checkbox"
								checked={hideLockedBuildings}
								onInput={event => state.hideLockedBuildings.value = event.currentTarget.checked}
							/> Hide buildings not researched yet
						</label>
					)}
					<ListBox class="recipe-grid" label="Select a building recipe">
						{recipes.map(recipe => renderRecipeGrid(2, recipe))}
					</ListBox>
				</Tab>
			</Tabs>
			{terms.length > 0 && found.length === 0 && <p class="note">Nothing matches “{query.trim()}”.</p>}
			{hasLocked && <p class="note">Dimmed recipes are not researched yet. Fluids are under their recipe: Refined Oil and Hydrogen come from Plasma Refining. Crude Oil and Water are gathered, not made.</p>}
			<div class="corner-nav">
				<button class="close" onClick={onDismiss}/>
			</div>
		</dialog>
	);
}