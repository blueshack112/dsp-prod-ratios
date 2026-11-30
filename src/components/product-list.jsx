import { useState } from 'preact/hooks';
import state from '../state.js';
import { Items } from '../lib/data.js';
import Recipe from './recipe.jsx';
import Item from './item.jsx';
import RecipeSelector from './recipe-selector.jsx';
import { recalculateFactor } from './combo-selector.jsx';


// The products to make on one production line, each with its own rate.
// Steps the products share (ingots, gears, …) are merged in the Graph and Totals views.
//
// The first product lives in state.recipe / state.per, as the rest of the calculator expects;
// any further ones live in state.extraProducts
export default function ProductList() {
	const [isPicking, setPicking] = useState(false);
	const first = state.recipe.value;
	const extras = first? state.extraProducts.value : [];
	const products = first? [{ recipe: first, per: state.per.value }, ...extras] : [];
	const perSecond = state.timeScale.value === 'second';

	function add(recipe) {
		setPicking(false);
		if(products.some(product => product.recipe.id === recipe.id)) return;

		if(!first)
		{
			state.recipe.value = recipe;
			if(!(state.per.value > 0)) state.per.value = 60;
			if(state.proliferator.value === 'custom') state.proliferator.value = 'none';
			recalculateFactor();
		}
		else state.extraProducts.value = [...extras, { recipe, per: state.per.value || 60 }];
	}

	function setPer(index, value) {
		if(!(value >= 0)) return;
		const per = perSecond? value * 60 : value;

		if(index === 0)
		{
			state.per.value = per;
			recalculateFactor();
		}
		else state.extraProducts.value = extras.map((extra, at) => at === index - 1? { ...extra, per } : extra);
	}

	function remove(index) {
		if(index > 0) return state.extraProducts.value = extras.filter((extra, at) => at !== index - 1);

		// Removing the first product: the next one takes its place
		const [next, ...rest] = extras;
		state.extraProducts.value = rest;
		state.recipe.value = next? next.recipe : null;
		if(next)
		{
			state.per.value = next.per;
			recalculateFactor();
		}
	}

	return (
		<div class="product-list">
			<span class="label">{products.length? 'Produce' : 'Choose what to produce:'}</span>
			{products.map((product, index) =>
				<label key={product.recipe.id} class="product">
					<Recipe recipe={product.recipe} named/>
					<input
						type="number"
						min="0"
						value={+(perSecond? product.per / 60 : product.per).toFixed(3)}
						onInput={event => setPer(index, event.currentTarget.valueAsNumber)}
					/>
					{/* A named recipe (Plasma Refining, …) is measured by the first thing it makes */}
					<span class="unit">{product.recipe.explicit && `${Items.find(item => item.id === product.recipe.results[0]).name} `}per {state.timeScale.value}</span>
					{/* Whatever else the recipe makes alongside, at the rate that follows from the first */}
					{product.recipe.results.slice(1).map((id, at) =>
						<span key={id} class="also">
							+ <Item id={id}/> <b>{+((perSecond? product.per / 60 : product.per) * product.recipe.resultCounts[at + 1] / product.recipe.resultCounts[0]).toFixed(2)}</b> {Items.find(item => item.id === id).name}
						</span>
					)}
					<button type="button" class="remove" onClick={() => remove(index)} title="Stop producing this">&times;</button>
				</label>
			)}
			<button type="button" class="add" onClick={() => setPicking(true)}>+ Add product</button>
			<RecipeSelector
				isOpen={isPicking}
				onRecipe={add}
				onDismiss={() => setPicking(false)}
			/>
		</div>
	);
}
