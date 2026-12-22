import { signal, effect, computed } from '@preact/signals';
import {
	Items, ItemsUnlocked,
	Recipes, RecipesUnlocked,
	TechsByID,
	Locale,
} from './lib/data.js';
import { persistentSignal, temporarySignal } from './lib/persistent-signal.js';


// If there is a conflicting change we might need to reset localStorage
const StateFormat = '1';
if('localStorage' in globalThis && localStorage.format !== StateFormat)
{
	localStorage.clear();
	localStorage.format = StateFormat;
}


const state = {
	recipe: temporarySignal('recipe', null), // signal(null),
	factor: temporarySignal('factor', 1), // signal(1),
	per: temporarySignal('per', 60), // signal(60),

	// Further products made on the same line as `recipe`, as { recipe, per } with per in items per minute
	extraProducts: temporarySignal('extraProducts', [], {
		restore: list => list.map(({ id, per }) => ({ recipe: Recipes.find(recipe => recipe.id === id), per })).filter(extra => extra.recipe),
		persist: list => list.map(extra => ({ id: extra.recipe.id, per: extra.per })),
	}),
	timeScale: persistentSignal('timeScale', 'minute'),
	
	research: persistentSignal('research', [], {
		restore: array => array.map(id => TechsByID.get(id)),
		persist: array => array.map(tech => tech.id)
	}),
	
	proliferator: temporarySignal('proliferator', 'none'),
	proliferatorPoints: temporarySignal('proliferatorPoints', 1),
	// Proliferator tier picked by hand as its points (1, 2 or 4); 0 uses the best one researched
	proliferatorLevel: persistentSignal('proliferatorLevel', 0),
	// Items that are not sprayed on their way into the buildings that use them. A step only gets its
	// proliferator bonus when every one of its inputs is sprayed, as in the game
	unsprayed: temporarySignal('unsprayed', []),
	// Items made elsewhere and brought in by an Interstellar Logistics Station. The graph and totals draw an ILS
	// in place of the part of the chain that would make them
	imported: temporarySignal('imported', []),
	// What the current line makes or gathers to feed its own steps, before anything is imported: [{ item, depth, needed }].
	// Set by the solver
	chainItems: signal([]),
	proliferatorPreset: temporarySignal('proliferatorPreset', new Map(), {
		restore: map => new Map(map),
		persist: map => Array.from(map.entries()),
	}),
	proliferatorCustom: temporarySignal('proliferatorCustom', new Map(), {
		restore: map => new Map(map),
		persist: map => Array.from(map.entries()),
	}),
	
	
	preferred: {
		assembler: persistentSignal('preferred.assembler', 2303 /* Assembling Machine Mk.I */),
		smelter: persistentSignal('preferred.smelter', 2302 /* Arc Smelter */),
		chemical: persistentSignal('preferred.chemical', 2309 /* Chemical Plant */),
		belt: persistentSignal('preferred.belt', 2001 /* Conveyor Belt MK.I */),
		miner: persistentSignal('preferred.miner', 2301 /* Mining Machine */),
		...Items.map(item => {
			let recipes = Recipes.filter(recipe => recipe.results.includes(item.id));
			return [item, recipes]
		})
		.filter(([item, recipes]) => recipes.length > (item.miningFrom? 0 : 1))
		.reduce((accumulator, [item, recipes]) => {
			// Should be fine with first recipe as default, except for Silicon Ore: it is mined unless smelting
			// it from Stone is picked. An item's own ID stands for gathering it
			const initial = item.id === 1003 /* Silicon Ore */? item.id : recipes[0].id;
			accumulator[item.id] = persistentSignal(`preferred.${item.id}`, initial);
			return accumulator;
		}, {})
	},
	
	recipesUsed: signal(new Set()),
	typesUsed: signal(new Set()),
	showHiddenUpgrades: temporarySignal('showHiddenUpgrades', false),
	showMatrixEpoch: temporarySignal('showMatrixEpoch', false),
	// Hide building recipes not researched yet in the calculator's recipe picker
	hideLockedBuildings: persistentSignal('hideLockedBuildings', false),
	nativeScroll: temporarySignal('nativeScroll', false),
	calculatorView: persistentSignal('calculatorView', 'list'), // 'list', 'graph' or 'totals'
	// What one oil seep gives, in crude oil per second as the game shows it on the seep. 0 when not filled in
	oilSeepRate: persistentSignal('oilSeepRate', 0),
	// Mining speed in percent as the game shows it, 100 without Vein Utilization research. Synced from the save
	miningSpeed: persistentSignal('miningSpeed', 100),
	// Levels done of each passive upgrade line, by the line's first tech ID: { '3601': 2, … }. Synced from the save
	upgrades: persistentSignal('upgrades', {}),
	showUpgrades: persistentSignal('showUpgrades', true),
	// The mining machines actually placed for a resource: { [item id]: [{ veins, speed }, …] }, one entry per machine.
	// speed is the collecting speed set on that Advanced Mining Machine in percent. Older saves hold plain vein counts
	miners: persistentSignal('miners', {}),
	graphLayout: persistentSignal('graphLayout', 'default'), // 'default', 'stages', 'prerequisites' or 'exact'
	
	recipesUnlocked: computed(() => RecipesUnlocked(state.research.value)),
	itemsUnlocked: computed(() => ItemsUnlocked(state.research.value)),
	recipesUnlockedSet: computed(() => RecipesUnlocked(state.research.value, true)),
	itemsUnlockedSet: computed(() => ItemsUnlocked(state.research.value, true)),
	// hasRecipeUnlocked(id) { state.recipesUnlocked.value }
	
	news: signal(null),
	
	lastVisit: localStorage.getItem('last-visit')? new Date(localStorage.getItem('last-visit')) : new Date(),
};

localStorage.setItem('last-visit', new Date());


// Building tiers, slowest first. A preferred building that the current research has not unlocked (for example
// after syncing a new game) falls back to the best unlocked tier below it, or the first unlocked one, or the
// first tier when none is unlocked yet
const BuildingTiers = {
	assembler: [2303, 2304, 2305, 2318],
	smelter: [2302, 2315, 2319],
	chemical: [2309, 2317],
	belt: [2001, 2002, 2003],
	miner: [2301, 2316],
};

effect(() => {
	const unlocked = state.itemsUnlockedSet.value;
	for(const [name, tiers] of Object.entries(BuildingTiers))
	{
		const preferred = state.preferred[name];
		const current = preferred.peek();
		if(unlocked.has(current)) continue;
		const below = tiers.slice(0, Math.max(tiers.indexOf(current), 0)).filter(id => unlocked.has(id));
		preferred.value = below.pop() ?? tiers.find(id => unlocked.has(id)) ?? tiers[0];
	}
});



(async () => {
	// Fetch the latest news, or cached network request if still fresh
	let language = 'english';
	if(Locale.locale === 'zh-CN') language = 'schinese';
	let response = await fetch(`https://steam-news-proxy.vercel.app/api/feed?l=${language}`, { mode: 'cors', credentials: 'omit', });
	let content = await response.json();
	
	// Convert pubData to Date
	content.item.pubDate = new Date(content.item.pubDate);
	
	// Clean the description
	content.item.description = content.item.description.trim().replaceAll(/(<br>)*?$/gm, '');
	
	// Create a snippet preview from the description
	let paragraphs = content.item.description.split('<br>');
	let snippet = [], length = 0;
	while(length < 200)
	{
		let paragraph = paragraphs.shift();
		length += paragraph.length;
		snippet.push(paragraph);
	}
	if(paragraphs.length)
	{
		content.item.snippet = snippet.join('<br>'); // .replaceAll(/(<\/?)iframe/g, '$1not-iframe');
	}
	
	// Mark as new if so
	content.item.isNew = state.lastVisit < content.item.pubDate;

	// Add locale to link
	content.item.link += `?l=${language}`;
	
	state.news.value = content;
})();



export default state;



