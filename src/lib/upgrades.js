// Passive upgrade research (tech IDs 2000 and up): one line per upgrade, such as Vein Utilization I, II, … ∞.
// The research tree only shows the main technologies, these are tracked as a level per line instead.

import { Techs } from './data.js';


// A line's techs cover consecutive levels, the last one often repeats up to level 10000 (shown as ∞)
const Infinite = 10000;

function tabOf(id) {
	if(id >= 5000) return 'combat';
	if(id >= 3000 || (id >= 2701 && id <= 2705)) return 'automation'; // Mass Construction sets the blueprint size
	return 'mecha';
}

export const UpgradeTabs = [
	{ key: 'automation', name: 'Automation' },
	{ key: 'mecha', name: 'Mecha' },
	{ key: 'combat', name: 'Combat' },
];

export const UpgradeLines = (() => {
	const lines = new Map();
	for(const tech of Techs.filter(tech => tech.id >= 2000).sort((a, b) => a.id - b.id))
	{
		if(!lines.has(tech.name)) lines.set(tech.name, { key: String(tech.id), name: tech.name, tab: tabOf(tech.id), techs: [] });
		lines.get(tech.name).techs.push(tech);
	}
	for(const line of lines.values())
	{
		const last = line.techs[line.techs.length - 1];
		line.maxLevel = last.maxLevel ?? last.level ?? line.techs.length;
		line.infinite = line.maxLevel >= Infinite;
	}
	// Automation follows the game's panel: mining, exploration, logistics, building, Dyson sphere, then the rest
	const order = ['3601', '4101', '4001', '3401', '3501', '3701', '3101', '3201', '2701'];
	const rank = line => order.includes(line.key)? order.indexOf(line.key) : order.length;
	return Array.from(lines.values()).sort((a, b) => rank(a) - rank(b) || a.key - b.key);
})();

export const UpgradeLinesByKey = new Map(UpgradeLines.map(line => [line.key, line]));

// The tech that a level of a line falls into
export function techAtLevel(line, level) {
	return line.techs.find(tech => level >= (tech.level ?? 1) && level <= (tech.maxLevel ?? tech.level ?? 1)) || line.techs[line.techs.length - 1];
}

// Levels done per line from a save's tech states. A repeatable tech holds the level being researched in
// curLevel, so the levels done are curLevel minus its first level, or all of them once it is unlocked
export function upgradeLevelsFromStates(states) {
	const lineOf = new Map(UpgradeLines.flatMap(line => line.techs.map(tech => [tech.id, line])));
	const levels = {};
	for(const { id, unlocked, curLevel } of states)
	{
		const line = lineOf.get(id);
		if(!line) continue;
		const tech = line.techs.find(tech => tech.id === id);
		const first = tech.level ?? 1;
		const last = tech.maxLevel ?? first;
		const done = unlocked? last - first + 1 : Math.max(0, Math.min(curLevel, last + 1) - first);
		levels[line.key] = (levels[line.key] || 0) + done;
	}
	return levels;
}

// What every level done adds, per unlock function: Map(function → [value of level 1, value of level 2, …])
function functionValues(line, level) {
	const values = new Map();
	for(let at = 1; at <= level; ++at)
	{
		const tech = techAtLevel(line, at);
		(tech.unlockFunctions || []).forEach((fn, index) => {
			if(!values.has(fn)) values.set(fn, []);
			values.get(fn).push(tech.unlockValues[index]);
		});
	}
	return values;
}

const sum = list => (list || []).reduce((total, value) => total + value, 0);
const product = list => (list || []).reduce((total, value) => total * value, 1);
const round = (value, digits) => +value.toFixed(digits);

// The figures the game's "Current upgrade data" panel shows for a line, as [label, text] pairs.
// Base values are the game's, checked against its panel; lines without a known formula show only their level
const Stats = {
	3601: values => [ // Vein Utilization
		['Mining speed', `${round(100 * (1 + sum(values.get(21))), 1)}%`],
		['Ore loss per mining operation', `${round(100 * product(values.get(20)), 2)}%`],
	],
	4001: values => [ // Distribution Range
		['Logistics Bot range', `${40 + sum(values.get(36))}°`],
	],
	3401: values => [ // Logistics Carrier Engine
		['Logistics Bot speed', `${round(6 * (1 + sum(values.get(34))), 1)} m/s`],
		['Logistics Drone speed', `${round(8 * (1 + sum(values.get(15))), 1)} m/s`],
		['Logistics Vessel cruising speed', `${round(600 * (1 + sum(values.get(16))), 1)} m/s`],
		['Logistics Vessel warp', sum(values.get(17)) > 0? 'Unlocked' : 'Locked'],
	],
	3501: values => [ // Logistics Carrier Capacity
		['Logistics Bot capacity', 8 + sum(values.get(35))],
		['Logistics Drone capacity', 25 + sum(values.get(18))],
		['Logistics Vessel capacity', 200 + sum(values.get(19))],
	],
	3701: values => [ // Vertical Construction
		['Depot / Splitter layers', 2 + sum(values.get(24))],
		['Lab layers', 3 + sum(values.get(25))],
	],
	3101: values => [ // Solar Sail Life
		['Solar sail service life', `${5400 + sum(values.get(12))} s`],
	],
	3201: values => [ // Ray Transmission Efficiency
		['Ray basic power dissipation', `${round(70 * product(values.get(13)), 3)}%`],
	],
	2701: values => { // Mass Construction
		const sizes = values.get(28);
		return sizes? [['Blueprint building number', sizes[sizes.length - 1]]] : [];
	},
};

export function upgradeStats(line, level) {
	const stats = Stats[line.key];
	return stats? stats(functionValues(line, level)) : [];
}

// Mining speed in percent for a Vein Utilization level
export function miningSpeedForLevel(level) {
	const line = UpgradeLinesByKey.get('3601');
	return round(100 * (1 + sum(functionValues(line, level).get(21))), 1);
}
