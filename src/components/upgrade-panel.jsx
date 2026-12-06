import { Fragment } from 'preact';
import { signal } from '@preact/signals';
import classNames from 'classnames';
import state from '../state.js';
import { UpgradeTabs, UpgradeLines, techAtLevel, upgradeStats, miningSpeedForLevel } from '../lib/upgrades.js';


const activeTab = signal('automation');

function setLevel(line, level) {
	state.upgrades.value = { ...state.upgrades.value, [line.key]: level };
	// The calculator's mining speed follows Vein Utilization
	if(line.key === '3601') state.miningSpeed.value = miningSpeedForLevel(level);
}

function Upgrade({ line }) {
	const level = state.upgrades.value[line.key] || 0;
	// Shows the icon of the last level done, or of the first level while none is
	const tech = techAtLevel(line, Math.max(1, level));
	const stats = upgradeStats(line, level);

	return (
		<li class={classNames('upgrade', { 'is-started': level > 0, 'is-done': !line.infinite && level >= line.maxLevel })}>
			<div class="upgrade-head">
				<span class="tech icon" data-icon={`tech.${tech.id}`}/>
				<span class="name">{line.name}</span>
				<label class="level" title={`Levels of ${line.name} researched`}>
					Lv <input
						type="number"
						min="0"
						max={line.maxLevel}
						value={level}
						onInput={event => {
							const value = event.currentTarget.valueAsNumber;
							if(Number.isFinite(value)) setLevel(line, Math.max(0, Math.min(line.maxLevel, Math.round(value))));
						}}
					/> / {line.infinite? '∞' : line.maxLevel}
				</label>
			</div>
			{stats.length > 0 && (
				<dl>
					{stats.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}
				</dl>
			)}
		</li>
	);
}

export default function UpgradePanel() {
	if(!state.showUpgrades.value) return (
		<button class="upgrade-panel-open" onClick={() => state.showUpgrades.value = true} title="Show your upgrade levels">
			Upgrades
		</button>
	);

	const synced = Object.keys(state.upgrades.value).length > 0;

	return (
		<aside class="upgrade-panel">
			<header>
				<h2>Current upgrade data</h2>
				<button class="close" onClick={() => state.showUpgrades.value = false} title="Hide upgrades">×</button>
			</header>
			<div class="tabs" role="tablist">
				{UpgradeTabs.map(tab => (
					<button
						role="tab"
						aria-selected={activeTab.value === tab.key}
						class={classNames('tab', { 'is-active': activeTab.value === tab.key })}
						onClick={() => activeTab.value = tab.key}
					>{tab.name}</button>
				))}
			</div>
			{!synced && <p class="note">Sync from your game save to fill these in, or set the levels yourself.</p>}
			<ul>
				{UpgradeLines.filter(line => line.tab === activeTab.value).map(line => <Upgrade key={line.key} line={line}/>)}
			</ul>
		</aside>
	);
}
