'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bounded, sleep } = require('../../tests/desktop/runtime.cjs');
const {
  selectProtagonistInUi,
  writeSlotInUi,
  loadSlotInUi,
  recordSlotRoundtrip,
  recruitCrewAtPub,
  buyMarketGoodInUi,
  sellFirstCargoInUi,
  assertSingleBgm,
} = require('../verify-four-protagonists-desktop.cjs');

const PROVISION_TYPES = new Set(['water', 'food', 'lumber', 'shot']);

const ALI_INVESTORS = [
  ['3', 'shipyard', 'ali.original-core.istanbul-shipyard-repay'],
  ['7', 'guild', 'ali.original-core.istanbul-guild-repay'],
  ['2', 'pub', 'ali.original-core.istanbul-pub-repay'],
  ['4', 'harbor', 'ali.original-core.istanbul-harbor-repay'],
];

async function buyNewShipInUi(runtime, journey, shipId, shipName) {
  await journey.settle();
  await journey.menu('New Ship');
  await journey.menu(String(shipId), 'menu2');
  await bounded('shipyard model description', () =>
    runtime.exists('[data-acknowledge-continue]'),
  );
  await runtime.click('[data-acknowledge-continue]');
  await bounded('shipyard purchase confirm', () =>
    runtime.exists('[data-test=confirmYes]'),
  );
  await runtime.click('[data-test=confirmYes]');
  await bounded('shipyard ship name input', () =>
    runtime.exists('[data-test=inputNameInput]'),
  );
  await runtime.type('[data-test=inputNameInput]', shipName);
  await sleep(80);
  await runtime.click('button[type=submit]');
  await bounded(
    'shipyard ship name submitted',
    async () => !(await runtime.exists('[data-test=inputNameInput]')),
  );
  await sleep(100);
  if (await runtime.exists('[data-test=menu2]')) {
    await runtime.click('[data-test=building]', { button: 'right' });
    await sleep(100);
  }
  await journey.settle();
  const sAfterBuy = await journey.state();
  assert(
    sAfterBuy.fleets['1'].ships.some((sh) => sh.name === shipName),
    `Expected newly purchased ship ${shipName} in fleet`,
  );
}

async function sellShipInUi(runtime, journey, shipIndex) {
  await journey.settle();
  await journey.menu('Sell');
  await journey.menu(String(shipIndex), 'menu2');
  await bounded('shipyard sell confirm', () =>
    runtime.exists('[data-test=confirmYes]'),
  );
  await runtime.click('[data-test=confirmYes]');
  await sleep(100);
  if (await runtime.exists('[data-test=menu2]')) {
    await runtime.click('[data-test=building]', { button: 'right' });
    await sleep(100);
  }
  await journey.settle();
}

async function buyStacksInUi(runtime, journey, buys) {
  for (const [goodId, stacks] of buys) {
    for (let i = 0; i < stacks; i += 1) {
      await buyMarketGoodInUi(runtime, journey, String(goodId), 50);
    }
  }
}

async function sellAllCargoInUi(runtime, journey) {
  for (let step = 0; step < 30; step += 1) {
    const s = await journey.state();
    let firstQty = 0;
    for (const ship of s.fleets['1'].ships) {
      const cargoItem = ship.cargo.find(
        (c) => !PROVISION_TYPES.has(c.type) && c.quantity > 0,
      );
      if (cargoItem) {
        firstQty = cargoItem.quantity;
        break;
      }
    }
    if (!firstQty) break;
    await sellFirstCargoInUi(runtime, journey, firstQty);
  }
}

async function restAtLodgeDaysInUi(runtime, journey, portId, days) {
  if (days <= 0) return;
  await journey.enter(portId, '5', { night: true });
  for (let d = 0; d < days; d += 1) {
    await journey.settle();
    await journey.menu('Check In');
    await bounded(
      'lodge check-in fade exit',
      async () => !(await runtime.exists('[data-test=building]')),
    );
    await sleep(60);
    journey.position = journey.outside(portId, '5');
    journey.lastBuilding = '5';
    if (d + 1 < days) {
      await journey.tile('w', true, portId);
    }
  }
  await journey.save();
  await journey.closeSidebar();
}

async function investInMarketInUi(runtime, journey, amount) {
  await journey.settle();
  await journey.menu('Invest');
  await bounded('market invest input visible', () =>
    runtime.exists('[data-test=inputNumberInput]'),
  );
  await runtime.type('[data-test=inputNumberInput]', String(amount));
  await sleep(80);
  await runtime.click('[data-test=inputNumberButton]');
  await sleep(100);
  await journey.settle();
}

async function depositInBankInUi(runtime, journey, amount) {
  await journey.settle();
  await journey.menu('Deposit');
  await bounded('bank deposit step 0 acknowledge', () =>
    runtime.exists('[data-acknowledge-continue]'),
  );
  await runtime.click('[data-acknowledge-continue]');
  await bounded('bank deposit input visible', () =>
    runtime.exists('[data-test=inputNumberInput]'),
  );
  await runtime.type('[data-test=inputNumberInput]', String(amount));
  await sleep(80);
  await runtime.click('[data-test=inputNumberButton]');
  await sleep(100);
  await journey.settle();
}

async function withdrawInBankInUi(runtime, journey, amount) {
  await journey.settle();
  await journey.menu('Withdraw');
  await bounded('bank withdraw step 0 acknowledge', () =>
    runtime.exists('[data-acknowledge-continue]'),
  );
  await runtime.click('[data-acknowledge-continue]');
  await bounded('bank withdraw input visible', () =>
    runtime.exists('[data-test=inputNumberInput]'),
  );
  await runtime.type('[data-test=inputNumberInput]', String(amount));
  await sleep(80);
  await runtime.click('[data-test=inputNumberButton]');
  await sleep(100);
  await journey.settle();
}

async function chooseInBuildingStory(runtime, journey, choice) {
  const targetSelector =
    choice === 'no' ? '[data-test=confirmNo]' : '[data-test=confirmYes]';
  await bounded(`story choice ${choice} visible`, async () => {
    if (await runtime.exists(targetSelector)) return true;
    if (await runtime.exists('[data-acknowledge-continue]')) {
      await runtime.click('[data-acknowledge-continue]');
    } else if (await runtime.exists('[data-test=building]')) {
      await journey.buildingClick();
    }
    await sleep(80);
    return runtime.exists(targetSelector);
  });
  await runtime.click(targetSelector);
  await sleep(100);
  await journey.settle();
}

async function getLiveDayAtSea(journey) {
  const s = await journey.state();
  return s?.dayAtSea ?? 0;
}

async function pulseOffshoreUntilDay(journey, targetDay, timeoutMs = 90000) {
  const dirs = ['s', 'a', 'w', 'd'];
  let idx = 0;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const curDay = await getLiveDayAtSea(journey);
    if (curDay >= targetDay) return curDay;
    await journey.pulse(dirs[idx % dirs.length], 380, false);
    idx += 1;
    await sleep(45);
  }
  throw new Error(`Did not reach dayAtSea >= ${targetDay} within timeout`);
}

async function ensureEveningBeforeShipyard(journey, portId) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const s = await journey.state();
    const minute = s.timePassed % 1440;
    if (minute >= 1200 && minute <= 1340) return;
    await journey.enter(portId, '10', {
      night: minute >= 100 && minute < 1200,
    });
    await journey.settle();
    await journey.exit();
  }
  throw new Error(
    'Could not reach safe evening window [1200..1340] before Shipyard',
  );
}

async function ensureAliStartupLoansCollected(
  runtime,
  journey,
  tracker,
  caseId,
) {
  let s = await journey.state();
  if (
    s?.protagonistId !== 'ali' ||
    !s.storyEvents?.includes('ali.original-core.istanbul-harbor-departure')
  ) {
    s = await selectProtagonistInUi(runtime, journey, 'ali');
    assert.equal(s.protagonistId, 'ali');
    assert.equal(s.scenarioEdition, 'original-core-v1');
    assert.equal(s.portId, '3');
    await runtime.screenshot('d1-ali-istanbul-start');

    for (const [bld, eventId] of [
      ['3', 'ali.original-core.istanbul-shipyard-loan'],
      ['7', 'ali.original-core.istanbul-guild-loan'],
      ['2', 'ali.original-core.istanbul-pub-loan'],
      ['4', 'ali.original-core.istanbul-harbor-departure'],
      ['5', 'ali.original-core.istanbul-lodge-gift'],
    ]) {
      if (bld === '3') {
        await ensureEveningBeforeShipyard(journey, '3');
      }
      await journey.enter('3', bld, { night: true });
      await journey.event(eventId);
      await journey.settle();
      await journey.exit();
    }
    await recruitCrewAtPub(runtime, journey, '3');
    s = await journey.state();
    tracker.recordAction(caseId, 'collected_startup_loans_and_lodge_gift', {
      gold: s.gold,
      flagship: s.fleets['1']?.ships?.[0]?.name,
    });
  }
  return s;
}

async function repayAllIstanbulInvestorsNaturally(
  runtime,
  journey,
  tracker,
  caseId,
) {
  let s = await journey.state();
  if (s.portId !== '3') {
    await journey.path([s.portId, '3'], { water: 15, food: 15 });
    await journey.settle();
    await journey.exit();
    s = await journey.state();
  }

  const remainingDebt = () =>
    Object.values(s.originalCore?.investorDebts || {}).reduce(
      (sum, val) => sum + (val || 0),
      0,
    );

  let roundTrips = 0;
  while (remainingDebt() > 0 && s.gold < remainingDebt() + 1200) {
    roundTrips += 1;
    assert(roundTrips <= 5, 'Exceeded 5 Athens round-trips for 8,000g debt');
    await journey.enter('3', '1', { night: true });
    await sellAllCargoInUi(runtime, journey);
    const sMarket3 = await journey.state();
    const cottonQty = sMarket3.gold >= 2200 ? 25 : 10;
    await buyMarketGoodInUi(runtime, journey, '6', cottonQty);
    if (roundTrips === 1) {
      await runtime.screenshot('d2-ali-market-trade');
    }
    await journey.exit();

    await journey.enter('3', '4', { night: true });
    await journey.path(['3', '17'], { water: 10, food: 10 });
    await journey.settle();
    await journey.exit();

    await journey.enter('17', '1', { night: true });
    await sellAllCargoInUi(runtime, journey);
    const sMarket17 = await journey.state();
    const glassQty = sMarket17.gold >= 3800 ? 25 : 10;
    await buyMarketGoodInUi(runtime, journey, '22', glassQty);
    await journey.exit();

    await journey.enter('17', '4', { night: true });
    await journey.path(['17', '3'], { water: 10, food: 10 });
    await journey.settle();
    await journey.exit();

    await journey.enter('3', '1', { night: true });
    await sellAllCargoInUi(runtime, journey);
    await journey.exit();
    s = await journey.state();
  }

  for (const [bld, investorKey, repayEventId] of ALI_INVESTORS) {
    s = await journey.state();
    if (!s.originalCore.investorRepaid[investorKey]) {
      if (bld === '3') {
        await ensureEveningBeforeShipyard(journey, '3');
      }
      await journey.enter('3', bld, { night: true });
      if (bld === '3') {
        await runtime.screenshot('d2-ali-shipyard-repay');
      }
      await journey.event(repayEventId);
      await journey.settle();
      await journey.exit();
    }
  }

  s = await journey.save();
  await journey.closeSidebar();
  tracker.recordAction(caseId, 'repaid_all_four_istanbul_investors', {
    goldAfterRepay: s.gold,
    investorRepaid: s.originalCore.investorRepaid,
  });
  tracker.assertCondition(
    caseId,
    'All four Istanbul startup investors repaid naturally',
    true,
    ALI_INVESTORS.every(
      ([, key]) => s.originalCore.investorRepaid[key] === true,
    ),
  );
  return s;
}

async function tradeNaturallyToOneMillionAtIstanbul(
  runtime,
  journey,
  tracker,
  caseId,
) {
  // Upgrade fleet in Istanbul Shipyard ('3', '3') to 2 Xebecs ('12', 600 capacity each, 50 total crew)
  await ensureEveningBeforeShipyard(journey, '3');
  await journey.enter('3', '3', { night: true });
  await buyNewShipInUi(runtime, journey, '12', 'Anatolia');
  await sellShipInUi(runtime, journey, 0);
  await buyNewShipInUi(runtime, journey, '12', 'Bosphorus');
  await journey.exit();

  await recruitCrewAtPub(runtime, journey, '3');
  const sUpgraded = await journey.state();
  tracker.recordAction(caseId, 'upgraded_fleet_to_two_xebecs_in_shipyard', {
    ships: sUpgraded.fleets['1'].ships.map((sh) => ({
      id: sh.id,
      name: sh.name,
      crew: sh.crew,
    })),
    gold: sUpgraded.gold,
  });

  // Outbound leg: Istanbul ('3') -> Palma ('13') -> Algiers ('5')
  await journey.enter('3', '1', { night: true });
  await buyStacksInUi(runtime, journey, [
    ['14', 1],
    ['13', 1],
    ['8', 1],
    ['10', 1],
    ['6', 2],
  ]);
  await journey.exit();

  await journey.enter('3', '4', { night: true });
  await journey.path(['3', '13'], { water: 65, food: 65 });
  await journey.settle();
  await journey.exit();

  await journey.enter('13', '1', { night: true });
  await sellAllCargoInUi(runtime, journey);
  await buyStacksInUi(runtime, journey, [
    ['22', 2],
    ['3', 2],
    ['18', 1],
  ]);
  await journey.exit();

  await journey.enter('13', '4', { night: true });
  await journey.path(['13', '5'], { water: 50, food: 50 });
  await journey.settle();
  await journey.exit();

  await journey.enter('5', '1', { night: true });
  await sellAllCargoInUi(runtime, journey);
  await journey.exit();

  // Western Med demand-arbitrage cycles: Algiers ('5', m4) <-> Barcelona ('4', m1)
  // Always sell 100% of cargo (never leave unsold cargo on Ship 0!).
  // Exiting at >= 955,000g (~968k) keeps Barcelona/Algiers/Palma strictly < 1,000,000g
  // and crosses 1,000,000g inside Istanbul Market ('3', '1')!
  let cycles = 0;
  while ((await journey.state()).gold < 955000) {
    cycles += 1;
    assert(cycles <= 22, 'Exceeded 22 Algiers<->Barcelona trade cycles');
    await journey.enter('5', '1', { night: true });
    await buyStacksInUi(runtime, journey, [
      ['14', 2],
      ['8', 1],
      ['11', 1],
      ['20', 1],
      ['10', 1],
    ]);
    await journey.exit();

    await journey.enter('5', '4', { night: true });
    await journey.path(['5', '4'], { water: 45, food: 45 });
    await journey.settle();
    await journey.exit();

    await journey.enter('4', '1', { night: true });
    await sellAllCargoInUi(runtime, journey);
    await buyStacksInUi(runtime, journey, [
      ['7', 2],
      ['3', 2],
      ['18', 1],
    ]);
    await journey.exit();

    await journey.enter('4', '4', { night: true });
    await journey.path(['4', '5'], { water: 45, food: 45 });
    await journey.settle();
    await journey.exit();

    await journey.enter('5', '1', { night: true });
    await sellAllCargoInUi(runtime, journey);
    await journey.exit();

    await restAtLodgeDaysInUi(runtime, journey, '5', 34);
  }

  // Return leg: Algiers ('5') -> Palma ('13') -> Istanbul ('3') keeping carried gold < 1,000,000g until inside Istanbul Market!
  await journey.enter('5', '1', { night: true });
  await buyStacksInUi(runtime, journey, [
    ['14', 2],
    ['8', 1],
    ['10', 1],
  ]);
  await journey.exit();

  await journey.enter('5', '4', { night: true });
  await journey.path(['5', '13'], { water: 50, food: 50 });
  await journey.settle();
  await journey.exit();

  await journey.enter('13', '1', { night: true });
  await sellAllCargoInUi(runtime, journey);
  await buyStacksInUi(runtime, journey, [
    ['22', 2],
    ['16', 2],
    ['7', 2],
    ['18', 1],
  ]);
  await journey.exit();

  const sBeforeIstanbulSail = await journey.state();
  assert(
    sBeforeIstanbulSail.gold < 1000000,
    `Expected gold < 1,000,000 before entering Palma Harbor so Istanbul premise can be verified in Istanbul, got ${sBeforeIstanbulSail.gold}`,
  );

  await journey.enter('13', '4', { night: true });
  await journey.path(['13', '3'], { water: 65, food: 65 });
  await journey.settle();
  await journey.exit();

  await journey.enter('3', '1', { night: true });
  await sellAllCargoInUi(runtime, journey);
  await journey.exit();

  // Safety top-up if slightly below 1,000,000g at Istanbul
  let sIstanbul = await journey.state();
  while (sIstanbul.gold < 1001000) {
    await restAtLodgeDaysInUi(runtime, journey, '3', 35);
    await journey.enter('3', '1', { night: true });
    await buyStacksInUi(runtime, journey, [
      ['6', 2],
      ['14', 1],
    ]);
    await journey.exit();

    await journey.enter('3', '4', { night: true });
    await journey.path(['3', '17'], { water: 50, food: 50 });
    await journey.settle();
    await journey.exit();

    await journey.enter('17', '1', { night: true });
    await sellAllCargoInUi(runtime, journey);
    await buyStacksInUi(runtime, journey, [
      ['22', 2],
      ['16', 1],
    ]);
    await journey.exit();

    await journey.enter('17', '4', { night: true });
    await journey.path(['17', '3'], { water: 50, food: 50 });
    await journey.settle();
    await journey.exit();

    await journey.enter('3', '1', { night: true });
    await sellAllCargoInUi(runtime, journey);
    await journey.exit();
    sIstanbul = await journey.state();
  }

  sIstanbul = await journey.save();
  await journey.closeSidebar();
  tracker.recordAction(caseId, 'reached_one_million_gold_via_natural_trade', {
    cycles,
    gold: sIstanbul.gold,
    savings: sIstanbul.savings,
    portId: sIstanbul.portId,
  });
  return sIstanbul;
}

async function runAliNaturalDecoy(runtime, journey, tracker) {
  tracker.setActiveDiagnosticSession(false);
  const caseId = 'A-NATURAL-DECOY';
  tracker.startCase(caseId, {
    hero: 'ali',
    evidenceClass: 'D-NATURAL',
    startingLineage: 'natural-new-game',
    fixtureUsed: false,
  });

  await ensureAliStartupLoansCollected(runtime, journey, tracker, caseId);
  const sRepaid = await repayAllIstanbulInvestorsNaturally(
    runtime,
    journey,
    tracker,
    caseId,
  );

  // 1. First Palace Audience ('3', '6'): +500,000g (50 Gold Ingots) + Tax Permit ('30')
  const goldBeforeAudience = sRepaid.gold;
  await journey.enter('3', '6', { night: true });
  await journey.event('ali.original-core.istanbul-palace-first-audience');
  await journey.settle();
  await journey.exit();
  const sAfterAudience = await journey.save();
  await journey.closeSidebar();

  tracker.recordAction(caseId, 'completed_first_palace_audience', {
    goldDelta: sAfterAudience.gold - goldBeforeAudience,
    hasTaxPermit30: sAfterAudience.items.includes('30'),
  });
  tracker.assertCondition(
    caseId,
    'First Palace Audience awarded exact DOS 500,000g (50 Gold Ingots)',
    goldBeforeAudience + 500000,
    sAfterAudience.gold,
  );
  tracker.assertCondition(
    caseId,
    'First Palace Audience awarded Tax Permit item 30',
    true,
    sAfterAudience.items.includes('30'),
  );

  // 2. Negative checks at < 1,000,000g (~502,000g): neither Bank premise nor Pub Joao decoy fires!
  await journey.enter('3', '9', { night: true });
  await journey.settle();
  await journey.exit();
  await journey.enter('3', '2', { night: true });
  await journey.settle();
  await journey.exit();
  const sBelow1M = await journey.state();
  tracker.recordAction(caseId, 'verified_negative_gate_below_100_ingots', {
    gold: sBelow1M.gold,
    premiseCompleted: Boolean(
      sBelow1M.storyEvents?.includes(
        'ali.original-core.istanbul-gold-bar-premise',
      ),
    ),
    joaoPubCompleted: Boolean(
      sBelow1M.storyEvents?.includes('ali.original-core.istanbul-pub-joao'),
    ),
  });
  tracker.assertCondition(
    caseId,
    '100-ingot premise blocked below 1,000,000g carried gold',
    false,
    Boolean(
      sBelow1M.storyEvents?.includes(
        'ali.original-core.istanbul-gold-bar-premise',
      ),
    ),
  );
  tracker.assertCondition(
    caseId,
    'Istanbul Pub Joao decoy blocked below 1,000,000g (no bypass)',
    false,
    Boolean(
      sBelow1M.storyEvents?.includes('ali.original-core.istanbul-pub-joao'),
    ),
  );

  // 3. Natural UI ship upgrade + market trade loop to >= 1,000,000g carried gold (savings === 0)
  const sAt1M = await tradeNaturallyToOneMillionAtIstanbul(
    runtime,
    journey,
    tracker,
    caseId,
  );
  tracker.assertCondition(
    caseId,
    'Carried gold reached >= 1,000,000g with zero bank savings',
    true,
    sAt1M.gold >= 1000000 && sAt1M.savings === 0,
  );

  // 4. Untested Istanbul buildings ('12' Fortune Teller, '5' Lodge, '8' House) must NOT trigger istanbulGoldBarPremise
  // Enter '12' first without { night: true } so joaoJourney does not re-enter '1' (Market) to advance to night!
  await journey.enter('3', '12');
  await journey.settle();
  await journey.exit();
  await journey.enter('3', '5', { night: true });
  await journey.settle();
  await journey.exit();
  await journey.enter('3', '8', { night: true });
  await journey.settle();
  await journey.exit();
  const sAfterUntested = await journey.state();
  tracker.recordAction(
    caseId,
    'verified_untested_istanbul_buildings_do_not_trigger_premise',
    {
      untestedBuildingsVisited: ['12', '5', '8'],
      premiseCompleted: Boolean(
        sAfterUntested.storyEvents?.includes(
          'ali.original-core.istanbul-gold-bar-premise',
        ),
      ),
    },
  );
  tracker.assertCondition(
    caseId,
    'Untested Istanbul buildings (12 Fortune, 5 Lodge, 8 House) do not fire 100-ingot premise',
    false,
    Boolean(
      sAfterUntested.storyEvents?.includes(
        'ali.original-core.istanbul-gold-bar-premise',
      ),
    ),
  );

  // 5. Tested Istanbul building ('7' Guild) triggers istanbulGoldBarPremise!
  await journey.enter('3', '7', { night: true });
  await journey.event('ali.original-core.istanbul-gold-bar-premise');
  await journey.settle();
  await journey.exit();
  const sAfterPremise = await journey.state();
  tracker.assertCondition(
    caseId,
    'Tested Istanbul Guild (building 7) fired istanbulGoldBarPremise',
    true,
    Boolean(
      sAfterPremise.storyEvents?.includes(
        'ali.original-core.istanbul-gold-bar-premise',
      ),
    ),
  );

  // 6. Pre-sail negative check: Istanbul Market ('1') & Pub ('2') CANNOT fire Joao rumor/decoy before setting sail (dayAtSea >= 1)!
  await journey.enter('3', '1', { night: true });
  await journey.settle();
  await journey.exit();
  await journey.enter('3', '2', { night: true });
  await journey.settle();
  await journey.exit();
  const sPreSail = await journey.state();
  tracker.recordAction(
    caseId,
    'verified_joao_decoy_blocked_before_voyage_day_1',
    {
      rumorTriggered: Boolean(
        sPreSail.storyEvents?.includes('ali.original-core.istanbul-rumor-joao'),
      ),
      joaoPubTriggered: Boolean(
        sPreSail.storyEvents?.includes('ali.original-core.istanbul-pub-joao'),
      ),
    },
  );
  tracker.assertCondition(
    caseId,
    'Istanbul Joao decoy blocked immediately after premise before setting sail (voyage day 1)',
    false,
    Boolean(
      sPreSail.storyEvents?.includes('ali.original-core.istanbul-rumor-joao') ||
        sPreSail.storyEvents?.includes('ali.original-core.istanbul-pub-joao'),
    ),
  );

  // 7. Set sail to dayAtSea >= 1 -> records gold-premise-voyage-day-1 -> dock Istanbul ('3')
  await journey.enter('3', '4', { night: true });
  await journey.depart({ water: 55, food: 55 });
  await pulseOffshoreUntilDay(journey, 1);
  const sAtSeaDay1 = await journey.state();
  tracker.assertCondition(
    caseId,
    'gold-premise-voyage-day-1 latched upon reaching dayAtSea >= 1',
    true,
    Boolean(
      sAtSeaDay1.storyEvents?.includes(
        'ali.original-core.gold-premise-voyage-day-1',
      ),
    ),
  );
  await journey.sail('3');
  await journey.dockedHarbor('3');
  await journey.settle();
  await journey.exit();

  // 8. Istanbul Market rumor -> Istanbul Pub Joao decoy -> Istanbul Harbor decoy sail
  await journey.enter('3', '1', { night: true });
  await journey.event('ali.original-core.istanbul-rumor-joao');
  await journey.settle();
  await journey.exit();

  await journey.enter('3', '2', { night: true });
  await journey.event('ali.original-core.istanbul-pub-joao');
  await journey.settle();
  await journey.exit();

  await journey.enter('3', '4', { night: true });
  await journey.event('ali.original-core.istanbul-harbor-decoy-sail');
  await journey.settle();
  await journey.exit();
  const sAfterDecoySail = await journey.state();
  tracker.recordAction(caseId, 'equipped_joao_decoy_sail_at_istanbul_harbor', {
    completed: Boolean(
      sAfterDecoySail.storyEvents?.includes(
        'ali.original-core.istanbul-harbor-decoy-sail',
      ),
    ),
  });
  tracker.assertCondition(
    caseId,
    'Istanbul rumor, Joao Pub decoy, and Harbor decoy sail completed in order',
    true,
    Boolean(
      sAfterDecoySail.storyEvents?.includes(
        'ali.original-core.istanbul-rumor-joao',
      ) &&
        sAfterDecoySail.storyEvents?.includes(
          'ali.original-core.istanbul-pub-joao',
        ) &&
        sAfterDecoySail.storyEvents?.includes(
          'ali.original-core.istanbul-harbor-decoy-sail',
        ),
    ),
  );

  // 9. Depart to sea and trigger real Catalina naval encounter pre-battle cancellation
  await journey.enter('3', '4', { night: true });
  await journey.depart({ water: 65, food: 65 });
  const seaBeforeIntercept = await journey.state();
  const flagshipBefore = seaBeforeIntercept.fleets['1'].ships[0];

  let interceptVisible = false;
  for (let step = 0; step < 35; step += 1) {
    if (await runtime.exists('[data-test=seaStory]')) {
      interceptVisible = true;
      break;
    }
    await journey.pulse('s', 260, false);
    await sleep(50);
  }
  assert(
    interceptVisible,
    'Expected Catalina sea encounter [data-test=seaStory] at dayAtSea >= 1',
  );
  await journey.seaStory();
  await bounded(
    'Catalina seaStory closed',
    async () => !(await runtime.exists('[data-test=seaStory]')),
  );

  const sAfterCancel = await journey.state();
  const flagshipAfter = sAfterCancel.fleets['1'].ships[0];
  tracker.recordAction(caseId, 'catalina_pre_battle_cancellation_verified', {
    activeCombat: sAfterCancel.activeCombat,
    combatResult:
      sAfterCancel.combatResults?.['ali.catalina-decoy-intercept'] ?? null,
    goldDelta: sAfterCancel.gold - seaBeforeIntercept.gold,
    pirateFameDelta: sAfterCancel.fame.pirate - seaBeforeIntercept.fame.pirate,
    tradeFameDelta: sAfterCancel.fame.trade - seaBeforeIntercept.fame.trade,
    hullDelta: flagshipAfter.durability - flagshipBefore.durability,
    crewDelta: flagshipAfter.crew - flagshipBefore.crew,
  });
  tracker.assertCondition(
    caseId,
    'Pre-battle cancellation latched and oceanCatalinaIntercept completed',
    true,
    Boolean(
      sAfterCancel.storyEvents?.includes(
        'ali.original-core.catalina-pre-battle-cancelled',
      ) &&
        sAfterCancel.storyEvents?.includes(
          'ali.original-core.ocean-catalina-intercept',
        ),
    ),
  );
  tracker.assertCondition(
    caseId,
    'activeCombat stays null and combatResults is not victory',
    true,
    sAfterCancel.activeCombat === null &&
      sAfterCancel.combatResults?.['ali.catalina-decoy-intercept'] !==
        'victory',
  );
  tracker.assertCondition(
    caseId,
    'Zero battle spoils, zero pirate/trade fame, zero hull/crew loss',
    true,
    sAfterCancel.gold === seaBeforeIntercept.gold &&
      sAfterCancel.fame.pirate === seaBeforeIntercept.fame.pirate &&
      sAfterCancel.fame.trade === seaBeforeIntercept.fame.trade &&
      flagshipAfter.durability === flagshipBefore.durability &&
      flagshipAfter.crew === flagshipBefore.crew,
  );

  tracker.passCase(caseId);
}

async function runAliNaturalVoyages(runtime, journey, tracker) {
  tracker.setActiveDiagnosticSession(false);
  const caseId = 'A-NATURAL-VOYAGES';
  tracker.startCase(caseId, {
    hero: 'ali',
    evidenceClass: 'D-NATURAL',
    startingLineage: 'natural-new-game',
    fixtureUsed: false,
  });

  // 1. Voyage 1: Continue the Catalina intercept voyage to dayAtSea >= 6!
  // Proves both that the intercept voyage counts when reaching day 5 AND that >= 6 days still counts once (+1).
  let s = await journey.state();
  if (s.portId === null && (s.originalCore?.aliDayFiveVoyages ?? 0) === 0) {
    await pulseOffshoreUntilDay(journey, 6);
    await journey.sail('3');
    await journey.dockedHarbor('3');
    await journey.settle();
    await journey.exit();
    s = await journey.save();
    await journey.closeSidebar();
    tracker.recordAction(
      caseId,
      'intercept_voyage_extended_to_day_6_counted_once',
      {
        aliDayFiveVoyages: s.originalCore.aliDayFiveVoyages,
      },
    );
    tracker.assertCondition(
      caseId,
      'Intercept voyage reaching day >= 6 counted exactly once (voyage 1)',
      1,
      s.originalCore.aliDayFiveVoyages,
    );
  } else if (s.portId === null) {
    await journey.sail('3');
    await journey.dockedHarbor('3');
    await journey.settle();
    await journey.exit();
    s = await journey.state();
  }

  // 2. Short voyage (< 5 days) negative check: 2 days at sea must NOT increment counter
  const countBeforeShort = s.originalCore.aliDayFiveVoyages ?? 0;
  await journey.enter('3', '4', { night: true });
  await journey.depart({ water: 55, food: 55 });
  await pulseOffshoreUntilDay(journey, 2);
  const sShortSea = await journey.state();
  assert(sShortSea.dayAtSea < 5, 'Short voyage check must stay < 5 days');
  await journey.sail('3');
  await journey.dockedHarbor('3');
  await journey.settle();
  await journey.exit();
  const sAfterShort = await journey.state();
  tracker.recordAction(caseId, 'verified_short_voyage_under_5_days_ignored', {
    aliDayFiveVoyages: sAfterShort.originalCore.aliDayFiveVoyages,
  });
  tracker.assertCondition(
    caseId,
    'Voyage shorter than 5 days did not increment aliDayFiveVoyages',
    countBeforeShort,
    sAfterShort.originalCore.aliDayFiveVoyages,
  );

  // 3. Complete remaining qualifying voyages up to 5
  while (((await journey.state()).originalCore.aliDayFiveVoyages ?? 0) < 5) {
    const targetCount =
      ((await journey.state()).originalCore.aliDayFiveVoyages ?? 0) + 1;
    await journey.enter('3', '4', { night: true });
    await journey.depart({ water: 60, food: 60 });
    await pulseOffshoreUntilDay(journey, 5);
    await journey.sail('3');
    await journey.dockedHarbor('3');
    await journey.settle();
    await journey.exit();
    const sV = await journey.save();
    await journey.closeSidebar();
    tracker.recordAction(caseId, `completed_qualifying_voyage_${targetCount}`, {
      aliDayFiveVoyages: sV.originalCore.aliDayFiveVoyages,
    });
    tracker.assertCondition(
      caseId,
      `aliDayFiveVoyages incremented to ${targetCount}`,
      targetCount,
      sV.originalCore.aliDayFiveVoyages,
    );
  }

  // 4. Negative check at 5 voyages: Istanbul Pub Sapha rumor MUST NOT fire
  await journey.enter('3', '2', { night: true });
  await journey.settle();
  await journey.exit();
  const sAt5 = await journey.state();
  tracker.recordAction(caseId, 'verified_sapha_rumor_blocked_at_5_voyages', {
    aliDayFiveVoyages: sAt5.originalCore.aliDayFiveVoyages,
    rumorCompleted: Boolean(
      sAt5.storyEvents?.includes('ali.original-core.istanbul-pub-sapha-rumor'),
    ),
  });
  tracker.assertCondition(
    caseId,
    'Istanbul Pub Sapha rumor strictly blocked at 5 qualifying voyages (< 6)',
    false,
    Boolean(
      sAt5.storyEvents?.includes('ali.original-core.istanbul-pub-sapha-rumor'),
    ),
  );

  // 5. 6th qualifying voyage -> Istanbul Pub ('3', '2') Sapha rumor unlocks!
  await journey.enter('3', '4', { night: true });
  await journey.depart({ water: 60, food: 60 });
  await pulseOffshoreUntilDay(journey, 5);
  await journey.sail('3');
  await journey.dockedHarbor('3');
  await journey.settle();
  await journey.exit();
  const sAt6 = await journey.save();
  await journey.closeSidebar();
  tracker.assertCondition(
    caseId,
    'aliDayFiveVoyages reached 6 after 6th qualifying voyage',
    6,
    sAt6.originalCore.aliDayFiveVoyages,
  );

  await journey.enter('3', '2', { night: true });
  await journey.event('ali.original-core.istanbul-pub-sapha-rumor');
  await journey.settle();
  await journey.exit();
  const sAfterRumor = await journey.state();
  tracker.assertCondition(
    caseId,
    'Istanbul Pub Sapha rumor completed after 6th qualifying voyage',
    true,
    Boolean(
      sAfterRumor.storyEvents?.includes(
        'ali.original-core.istanbul-pub-sapha-rumor',
      ),
    ),
  );

  // 6. Visit Alexandria Pub ('19', '2') en route to lend 5,000g to Pietro naturally
  await journey.enter('3', '4', { night: true });
  await journey.path(['3', '19'], { water: 60, food: 60 });
  await journey.settle();
  await journey.exit();

  await journey.enter('19', '2', { night: true });
  await journey.event('ali.original-core.alexandria-pietro-clue');
  await journey.settle();
  await journey.exit();
  const sAfterPietro = await journey.state();
  tracker.recordAction(caseId, 'lent_5000g_to_pietro_in_alexandria_pub', {
    pietroLoan: sAfterPietro.originalCore.pietroLoan,
  });
  tracker.assertCondition(
    caseId,
    'Lent 5,000g to Pietro in Alexandria Pub (pietro-loan-lent)',
    true,
    sAfterPietro.originalCore.pietroLoan === 'lent' &&
      Boolean(
        sAfterPietro.storyEvents?.includes(
          'ali.original-core.pietro-loan-lent',
        ),
      ),
  );

  // 7. Sail from Alexandria ('19') to Basra ('77') -> Basra Pub ('77', '2') awards +1,000 Trade Fame!
  await journey.enter('19', '4', { night: true });
  await journey.path(['19', '1', '58', '61', '60', '103', '105', '73', '77'], {
    water: 200,
    food: 200,
  });
  await journey.settle();
  await journey.exit();

  const fameBeforeBasra = (await journey.state()).fame.trade;
  await journey.enter('77', '2', { night: true });
  await journey.event('ali.original-core.basra-sasha-reunion');
  await journey.settle();
  await journey.exit();
  const sAfterBasra = await journey.save();
  await journey.closeSidebar();

  tracker.recordAction(caseId, 'reunited_with_sapha_in_basra_pub', {
    tradeFameAwarded: sAfterBasra.fame.trade - fameBeforeBasra,
    aliDayFiveVoyages: sAfterBasra.originalCore.aliDayFiveVoyages,
  });
  tracker.assertCondition(
    caseId,
    'Basra Sapha reunion awarded exact DOS +1,000 Trade Fame',
    fameBeforeBasra + 1000,
    sAfterBasra.fame.trade,
  );

  // 8. Sail back to Istanbul ('3') -> Istanbul Pub ('3', '2') Tell Ladia advances to Section 3!
  await journey.enter('77', '4', { night: true });
  await journey.path(['77', '73', '105', '103', '60', '61', '58', '1', '3'], {
    water: 200,
    food: 200,
  });
  await journey.settle();
  await journey.exit();

  await journey.enter('3', '2', { night: true });
  await journey.event('ali.original-core.istanbul-pub-tell-ladia');
  await journey.settle();
  await journey.exit();
  const sAfterTellLadia = await journey.save();
  await journey.closeSidebar();

  tracker.recordAction(caseId, 'reported_sapha_reunion_to_ladia_in_istanbul', {
    completed: Boolean(
      sAfterTellLadia.storyEvents?.includes(
        'ali.original-core.istanbul-pub-tell-ladia',
      ),
    ),
    aliDayFiveVoyages: sAfterTellLadia.originalCore.aliDayFiveVoyages,
  });
  tracker.assertCondition(
    caseId,
    'Istanbul Pub Tell Ladia completed and aliDayFiveVoyages remained 6',
    true,
    Boolean(
      sAfterTellLadia.storyEvents?.includes(
        'ali.original-core.istanbul-pub-tell-ladia',
      ),
    ) && sAfterTellLadia.originalCore.aliDayFiveVoyages === 6,
  );

  tracker.passCase(caseId);
}

async function runAliSaveRoundtrip(
  runtime,
  journey,
  tracker,
  { afterRelaunch } = {},
) {
  tracker.setActiveDiagnosticSession(false);
  const caseId = 'SAVE-D-roundtrip/ali';
  const savedSlot = await writeSlotInUi(runtime, journey, 1, '알사파보고');
  await journey.closeSidebar();

  await runtime.close();
  await runtime.launch();
  if (typeof afterRelaunch === 'function') {
    await afterRelaunch();
  }
  await assertSingleBgm(runtime, 'ali-save-roundtrip-relaunch-bgm');

  const loadedState = await loadSlotInUi(runtime, journey, 1);
  tracker.startCase(caseId, {
    hero: 'ali',
    evidenceClass: 'D-NATURAL',
    startingLineage:
      'natural-new-game -> UI slot 1 save after Tell Ladia -> full app exit -> relaunch -> UI slot 1 load',
    fixtureUsed: false,
  });
  recordSlotRoundtrip(tracker, caseId, savedSlot, loadedState);

  tracker.assertCondition(
    caseId,
    'aliDayFiveVoyages counter 6 preserved across full app restart',
    6,
    loadedState.originalCore?.aliDayFiveVoyages,
  );
  tracker.assertCondition(
    caseId,
    'Tell Ladia and Basra Sapha reunion preserved across full app restart',
    true,
    Boolean(
      loadedState.storyEvents?.includes(
        'ali.original-core.basra-sasha-reunion',
      ) &&
        loadedState.storyEvents?.includes(
          'ali.original-core.istanbul-pub-tell-ladia',
        ),
    ),
  );

  await journey.enter('3', '4', { night: true });
  await journey.settle();
  const nextActionState = await journey.state();
  tracker.recordAction(caseId, 'next_action_entered_istanbul_harbor', {
    portId: nextActionState.portId,
    buildingId: nextActionState.buildingId,
  });
  tracker.assertCondition(
    caseId,
    'Next UI action after reload entered Istanbul Harbor 3:4 without counter drift',
    true,
    nextActionState.portId === '3' &&
      nextActionState.buildingId === '4' &&
      nextActionState.originalCore?.aliDayFiveVoyages === 6,
  );
  await journey.exit();
  tracker.passCase(caseId);
  return loadedState;
}

const NATURAL_OTTOMAN_EXPANSION_PORTS = [
  '24',
  '25',
  '18',
  '17',
  '16',
  '15',
  '14',
  '12',
  '11',
  '10',
  '8',
  '4',
  '13',
  '7',
  '27',
  '5',
  '6',
];

async function runAliNaturalDebt(runtime, journey, tracker) {
  tracker.setActiveDiagnosticSession(false);
  const caseId = 'A-NATURAL-DEBT';
  tracker.startCase(caseId, {
    hero: 'ali',
    evidenceClass: 'D-NATURAL',
    startingLineage:
      'natural-new-game -> A-NATURAL-DECOY -> A-NATURAL-VOYAGES -> SAVE-D-roundtrip/ali',
    fixtureUsed: false,
  });

  let sStart = await journey.state();
  if (sStart.buildingId) {
    await journey.settle();
    await journey.exit();
    sStart = await journey.state();
  }
  if (sStart.portId !== '3') {
    await journey.enter(sStart.portId, '4', { night: true });
    await journey.path([sStart.portId, '3'], { water: 65, food: 65 });
    await journey.settle();
    await journey.exit();
    sStart = await journey.state();
  }
  assert.equal(sStart.protagonistId, 'ali');
  assert.equal(sStart.originalCore?.aliDayFiveVoyages, 6);
  assert.equal(sStart.originalCore?.pietroLoan, 'lent');
  assert(
    sStart.storyEvents?.includes('ali.original-core.istanbul-pub-tell-ladia'),
    'Expected Tell Ladia completed on natural save lineage before A-NATURAL-DEBT',
  );
  if ((sStart.fleets?.['1']?.ships?.length ?? 0) > 1) {
    await ensureEveningBeforeShipyard(journey, '3');
    await journey.enter('3', '3', { night: true });
    while ((await journey.state()).fleets['1'].ships.length > 1) {
      await sellShipInUi(runtime, journey, 1);
    }
    await journey.exit();
    sStart = await journey.state();
  }

  // 1. Negative check at 13 Ottoman ports (< 30): Istanbul Bank ('3', '9') must NOT trigger Radino transfer
  await journey.enter('3', '9', { night: true });
  await journey.settle();
  await journey.exit();
  const sBefore30 = await journey.state();
  tracker.recordAction(caseId, 'verified_radino_blocked_below_30_ports', {
    investedPortCount: Object.keys(sBefore30.portInvestments || {}).length,
    radinoCompleted: Boolean(
      sBefore30.storyEvents?.includes(
        'ali.original-core.istanbul-bank-radino-transfer',
      ),
    ),
  });
  tracker.assertCondition(
    caseId,
    'Radino transfer blocked in Istanbul Bank while Ottoman ports < 30',
    false,
    Boolean(
      sBefore30.storyEvents?.includes(
        'ali.original-core.istanbul-bank-radino-transfer',
      ),
    ),
  );

  // 2. Naturally ally 17 non-capital ports via UI Market Invest (13 base + 17 = 30 Ottoman ports)
  for (let i = 0; i < NATURAL_OTTOMAN_EXPANSION_PORTS.length; i += 1) {
    const prevPort = i === 0 ? '3' : NATURAL_OTTOMAN_EXPANSION_PORTS[i - 1];
    const portId = NATURAL_OTTOMAN_EXPANSION_PORTS[i];
    await journey.enter(prevPort, '4', { night: true });
    if (i === 16) {
      // At prevPort === '5' (Algiers Harbor 5:4), 16 ports have been invested -> exact 29 Ottoman ports (< 30)!
      await journey.settle();
      const sAt29Ports = await journey.state();
      tracker.recordAction(
        caseId,
        'verified_30_port_harbor_blocked_at_29_ports',
        {
          portId: prevPort,
          investedPortCount: Object.keys(sAt29Ports.portInvestments || {})
            .length,
          ottomanPortCount:
            13 + Object.keys(sAt29Ports.portInvestments || {}).length,
        },
      );
      tracker.assertCondition(
        caseId,
        'ottoman-30-ports-harbor strictly blocked at 29 Ottoman ports (13 base + 16 invested)',
        false,
        Boolean(
          sAt29Ports.storyEvents?.includes(
            'ali.original-core.ottoman-30-ports-harbor',
          ),
        ),
      );
    }
    await journey.path([prevPort, portId], { water: 70, food: 70 });
    await journey.settle();
    await journey.exit();

    await journey.enter(portId, '1', { night: true });
    await investInMarketInUi(runtime, journey, 600);
    await journey.exit();
  }

  const sAfter17Investments = await journey.state();
  const investedCount = Object.keys(
    sAfter17Investments.portInvestments || {},
  ).length;
  tracker.recordAction(
    caseId,
    'expanded_to_30_ottoman_ports_via_ui_market_invest',
    {
      investedPortCount: investedCount,
      totalOttomanPorts: 13 + investedCount,
      goldRemaining: sAfter17Investments.gold,
    },
  );
  tracker.assertCondition(
    caseId,
    'Natural UI Market Invest reached 30 Ottoman-allied ports (13 base + 17 invested)',
    30,
    13 + investedCount,
  );

  // 3. Enter Tunis Harbor ('6', '4') at exact 30 Ottoman ports -> ottoman-30-ports-harbor fires naturally!
  await journey.enter('6', '4', { night: true });
  await journey.event('ali.original-core.ottoman-30-ports-harbor');
  await journey.settle();
  const sAfter30Harbor = await journey.state();
  tracker.assertCondition(
    caseId,
    'Non-Istanbul Harbor (Tunis 6:4) naturally completed ottoman-30-ports-harbor at 30 ports',
    true,
    Boolean(
      sAfter30Harbor.storyEvents?.includes(
        'ali.original-core.ottoman-30-ports-harbor',
      ),
    ),
  );

  // 4. Sail Tunis ('6') -> Istanbul ('3') -> Istanbul Bank ('3', '9') Radino transfer
  await journey.path(['6', '3'], { water: 75, food: 75 });
  await journey.settle();
  await journey.exit();

  await journey.enter('3', '9', { night: true });
  await journey.event('ali.original-core.istanbul-bank-radino-transfer');
  await journey.settle();
  await journey.exit();
  const sAfterRadino = await journey.state();
  tracker.recordAction(caseId, 'completed_istanbul_bank_radino_transfer', {
    completed: Boolean(
      sAfterRadino.storyEvents?.includes(
        'ali.original-core.istanbul-bank-radino-transfer',
      ),
    ),
  });
  tracker.assertCondition(
    caseId,
    'Istanbul Bank Radino transfer completed naturally after 30-port Harbor trigger',
    true,
    Boolean(
      sAfterRadino.storyEvents?.includes(
        'ali.original-core.istanbul-bank-radino-transfer',
      ),
    ),
  );

  // 5. Sail Istanbul ('3') -> Venice ('14') -> Venice Bank ('14', '9') accept Howell commission -> Venice Harbor ('14', '4') search plan
  await journey.enter('3', '4', { night: true });
  await journey.path(['3', '14'], { water: 70, food: 70 });
  await journey.settle();
  await journey.exit();

  await journey.enter('14', '9', { night: true });
  await chooseInBuildingStory(runtime, journey, 'yes');
  await journey.exit();
  const sAcceptedHowell = await journey.state();
  tracker.recordAction(caseId, 'accepted_howell_commission_in_venice_bank', {
    accepted: Boolean(
      sAcceptedHowell.storyEvents?.includes(
        'ali.original-core.venice-howell-loan-accepted',
      ),
    ),
  });
  tracker.assertCondition(
    caseId,
    'Venice Bank Howell debt-collection commission accepted naturally',
    true,
    Boolean(
      sAcceptedHowell.storyEvents?.includes(
        'ali.original-core.venice-howell-loan-accepted',
      ),
    ),
  );

  await journey.enter('14', '4', { night: true });
  await journey.event('ali.original-core.venice-harbor-search-plan');
  await journey.settle();

  // 6. Sail Venice ('14') -> Lisbon ('1') -> Franco Residence ('1', '8') Duchess sponsor (+100,000g & +150 fame) -> Lisbon Harbor ('1', '4')
  await journey.path(['14', '1'], { water: 75, food: 75 });
  await journey.settle();
  await journey.exit();

  const beforeDuchess = await journey.state();
  await journey.enter('1', '8', { night: true });
  await journey.event('ali.original-core.lisbon-duchess-sponsor');
  await journey.settle();
  await journey.exit();
  const afterDuchess = await journey.state();
  tracker.recordAction(caseId, 'received_lisbon_duchess_sponsorship', {
    goldDelta: afterDuchess.gold - beforeDuchess.gold,
    tradeFameDelta: afterDuchess.fame.trade - beforeDuchess.fame.trade,
  });
  tracker.assertCondition(
    caseId,
    'Lisbon Duchess sponsor awarded +100,000g and +150 Trade Fame naturally',
    true,
    afterDuchess.gold === beforeDuchess.gold + 100000 &&
      afterDuchess.fame.trade === beforeDuchess.fame.trade + 150,
  );

  await journey.enter('1', '4', { night: true });
  await journey.event('ali.original-core.lisbon-harbor-departure');
  await journey.settle();

  // 7. Sail Lisbon ('1') -> Nagasaki ('100') -> Pub clue ('100', '2') -> Sakai ('99') -> Pietro collection ('99', '2')
  await journey.path(
    ['1', '58', '61', '60', '103', '105', '73', '93', '84', '87', '95', '100'],
    { water: 240, food: 240 },
  );
  await journey.settle();
  await journey.exit();

  await journey.enter('100', '2', { night: true });
  await journey.event('ali.original-core.nagasaki-pub-clue');
  await journey.settle();
  await journey.exit();

  await journey.enter('100', '4', { night: true });
  await journey.path(['100', '99'], { water: 55, food: 55 });
  await journey.settle();
  await journey.exit();

  const beforeSakai = await journey.state();
  await journey.enter('99', '2', { night: true });
  await journey.event('ali.original-core.sakai-pub-pietro-repay');
  await journey.settle();
  await journey.exit();
  const afterSakai = await journey.state();
  tracker.recordAction(
    caseId,
    'collected_pietro_repayment_in_sakai_pub_naturally',
    {
      goldAwarded: afterSakai.gold - beforeSakai.gold,
      tradeFameAwarded: afterSakai.fame.trade - beforeSakai.fame.trade,
      pietroLoanAfter: afterSakai.originalCore?.pietroLoan,
    },
  );
  tracker.assertCondition(
    caseId,
    'Sakai Pub Pietro repayment (natural lent lineage) awarded +2,100,000g and +1,000 Trade Fame',
    true,
    afterSakai.gold === beforeSakai.gold + 2100000 &&
      afterSakai.fame.trade === beforeSakai.fame.trade + 1000 &&
      afterSakai.originalCore?.pietroLoan === 'repaid',
  );

  // 8. Sail Sakai ('99') -> Venice ('14') -> Venice Bank ('14', '9') settlement (-400,000g & +1,000 Trade Fame)
  await journey.enter('99', '4', { night: true });
  await journey.path(
    [
      '99',
      '95',
      '87',
      '84',
      '93',
      '73',
      '105',
      '103',
      '60',
      '61',
      '58',
      '1',
      '14',
    ],
    { water: 240, food: 240 },
  );
  await journey.settle();
  await journey.exit();

  const beforeVeniceSettlement = await journey.state();
  await journey.enter('14', '9', { night: true });
  await journey.event('ali.original-core.venice-bank-settlement');
  await journey.settle();
  await journey.exit();
  const afterVeniceSettlement = await journey.state();
  tracker.recordAction(caseId, 'settled_howell_account_in_venice_bank', {
    goldDelta: afterVeniceSettlement.gold - beforeVeniceSettlement.gold,
    tradeFameDelta:
      afterVeniceSettlement.fame.trade - beforeVeniceSettlement.fame.trade,
  });
  tracker.assertCondition(
    caseId,
    'Venice Bank settlement deducted 400,000g carried gold and awarded +1,000 Trade Fame',
    true,
    afterVeniceSettlement.gold === beforeVeniceSettlement.gold - 400000 &&
      afterVeniceSettlement.fame.trade ===
        beforeVeniceSettlement.fame.trade + 1000,
  );

  // 9. Sail Venice ('14') -> Istanbul ('3') -> Palace ('3', '6') Section 4 Sultan reward (+1,000,000g & +1,000 Trade Fame at 30 ports < 50)
  await journey.enter('14', '4', { night: true });
  await journey.path(['14', '3'], { water: 70, food: 70 });
  await journey.settle();
  await journey.exit();

  const beforeSultan = await journey.state();
  await journey.enter('3', '6', { night: true });
  await journey.event('ali.original-core.istanbul-palace-sultan-reward');
  await journey.settle();
  await journey.exit();
  const afterSultan = await journey.state();
  tracker.recordAction(caseId, 'completed_section4_sultan_reward_naturally', {
    goldDelta: afterSultan.gold - beforeSultan.gold,
    tradeFameAfter: afterSultan.fame.trade,
    goldAfter: afterSultan.gold,
  });
  tracker.assertCondition(
    caseId,
    'Section 4 Sultan Audience awarded +1,000,000g and +1,000 Trade Fame naturally at 30 Ottoman ports (< 50)',
    true,
    afterSultan.gold === beforeSultan.gold + 1000000 &&
      afterSultan.fame.trade === beforeSultan.fame.trade + 1000,
  );

  // 10. Natural Section 5 progression through Howell carried-gold mansion quote (R2-F1 + R2-F2 live natural verification)
  await journey.enter('3', '4', { night: true });
  await journey.path(['3', '19'], { water: 60, food: 60 });
  await journey.settle();
  const sBelow40k = await journey.state();
  tracker.assertCondition(
    caseId,
    'ottoman-40k-fame-harbor blocked below 40,000 Trade Fame in natural play',
    false,
    Boolean(
      sBelow40k.storyEvents?.includes(
        'ali.original-core.ottoman-40k-fame-harbor',
      ),
    ),
  );
  await journey.exit();

  const fameGap = Math.max(0, 40000 - sBelow40k.fame.trade);
  const fameInvestGold = (fameGap + 15) * 100;
  assert(
    sBelow40k.gold >= fameInvestGold + 90000,
    `Expected enough natural gold (${sBelow40k.gold}) for 40k fame invest (${fameInvestGold}) + bank deposit`,
  );
  await journey.enter('19', '1', { night: true });
  await investInMarketInUi(runtime, journey, fameInvestGold);
  await journey.exit();
  const sAt40k = await journey.state();
  tracker.recordAction(
    caseId,
    'reached_40000_trade_fame_via_ui_market_invest',
    {
      investedGold: fameInvestGold,
      tradeFameAfter: sAt40k.fame.trade,
      goldRemaining: sAt40k.gold,
    },
  );
  tracker.assertCondition(
    caseId,
    'Reached >= 40,000 Trade Fame naturally via Alexandria Market Invest',
    true,
    sAt40k.fame.trade >= 40000,
  );

  // Verify Pub blocked before Harbor at >= 40k, then Harbor -> Pub -> Basra Rustem -> Istanbul Family Intro
  await journey.enter('19', '2', { night: true });
  await journey.settle();
  await journey.exit();
  const sPubBeforeHarbor = await journey.state();
  tracker.assertCondition(
    caseId,
    'ottoman-40k-fame-pub blocked before non-Istanbul Harbor trigger in natural play',
    false,
    Boolean(
      sPubBeforeHarbor.storyEvents?.includes(
        'ali.original-core.ottoman-40k-fame-pub',
      ),
    ),
  );

  await journey.enter('19', '4', { night: true });
  await journey.event('ali.original-core.ottoman-40k-fame-harbor');
  await journey.settle();
  await journey.exit();

  await journey.enter('19', '2', { night: true });
  await journey.event('ali.original-core.ottoman-40k-fame-pub');
  await journey.settle();
  await journey.exit();

  await journey.enter('19', '4', { night: true });
  await journey.path(['19', '1', '58', '61', '60', '103', '105', '73', '77'], {
    water: 200,
    food: 200,
  });
  await journey.settle();
  await journey.exit();

  await journey.enter('77', '2', { night: true });
  await journey.event('ali.original-core.basra-pub-rustem-intro');
  await journey.settle();
  await journey.exit();

  await journey.enter('77', '4', { night: true });
  await journey.path(['77', '73', '105', '103', '60', '61', '58', '1', '3'], {
    water: 200,
    food: 200,
  });
  await journey.settle();
  await journey.exit();

  await journey.enter('3', '2', { night: true });
  await journey.event('ali.original-core.istanbul-pub-family-intro');
  await journey.settle();
  await journey.exit();

  // Deposit bank savings in Istanbul Bank ('3', '9') BEFORE sailing to Venice so live natural quote proves savings are excluded!
  const sBeforeBankDeposit = await journey.state();
  const bankDepositGold = Math.min(
    100000,
    Math.max(
      50000,
      Math.floor((sBeforeBankDeposit.gold - 35000) / 10000) * 10000,
    ),
  );
  await journey.enter('3', '9', { night: true });
  await depositInBankInUi(runtime, journey, bankDepositGold);
  await journey.exit();

  await journey.enter('3', '4', { night: true });
  await journey.path(['3', '14'], { water: 65, food: 65 });
  await journey.settle();
  await journey.exit();

  const beforeNaturalQuote = await journey.state();
  const expectedCarriedQuote = Math.min(
    Math.floor(beforeNaturalQuote.gold / 10000) + 500,
    10000,
  );
  const combinedWealthQuoteWouldBe = Math.min(
    Math.floor((beforeNaturalQuote.gold + beforeNaturalQuote.savings) / 10000) +
      500,
    10000,
  );
  assert(
    beforeNaturalQuote.savings >= 50000 &&
      expectedCarriedQuote < combinedWealthQuoteWouldBe,
    `Expected positive bank savings creating strict separation between carried quote (${expectedCarriedQuote}) and combined quote (${combinedWealthQuoteWouldBe})`,
  );

  await journey.enter('14', '9', { night: true });
  await journey.event('ali.original-core.venice-howell-price-quote');
  await journey.settle();
  await journey.exit();
  const afterNaturalQuote = await journey.save();
  await journey.closeSidebar();

  tracker.recordAction(
    caseId,
    'observed_natural_howell_quote_excluding_bank_savings',
    {
      carriedGold: beforeNaturalQuote.gold,
      bankSavings: beforeNaturalQuote.savings,
      quotedIngots: afterNaturalQuote.originalCore.howellHousePriceIngots,
      expectedCarriedQuote,
      combinedWealthQuoteWouldBe,
    },
  );
  tracker.assertCondition(
    caseId,
    'Natural Venice Bank Howell quote equals floor(carriedGold / 10000) + 500 and excludes bank savings',
    expectedCarriedQuote,
    afterNaturalQuote.originalCore.howellHousePriceIngots,
  );

  // Re-enter Venice Bank ('14', '9') below quoted carried gold: quote persists and settlement remains blocked
  await journey.enter('14', '9', { night: true });
  await journey.settle();
  await journey.exit();
  const afterNaturalRevisit = await journey.state();
  tracker.assertCondition(
    caseId,
    'Natural revisit below quoted carried gold preserves howellHousePriceIngots without opening test',
    true,
    afterNaturalRevisit.originalCore.howellHousePriceIngots ===
      expectedCarriedQuote &&
      !afterNaturalRevisit.storyEvents?.includes(
        'ali.original-core.venice-howell-test-settlement',
      ),
  );

  tracker.passCase(caseId);
  return afterNaturalQuote;
}

function buildSection3DiagnosticSlot(baseState, name, overrides = {}) {
  // 34 Ottoman-allied ports (>= 30 and strictly < 50!) excluding Lisbon ('1') and Venice ('14')
  const ottomanInvestments34 = {};
  for (const pid of [
    '5',
    '6',
    '8',
    '9',
    '10',
    '11',
    '12',
    '13',
    '15',
    '16',
    '17',
    '18',
    '19',
    '20',
    '21',
    '22',
    '23',
    '24',
    '25',
    '26',
    '73',
    '74',
    '75',
    '76',
    '77',
    '78',
    '79',
    '80',
    '81',
    '82',
  ]) {
    ottomanInvestments34[pid] = { economy: 1000, industry: 1000 };
  }

  const hasLargeFlagship =
    baseState.fleets?.['1']?.ships?.[0] &&
    baseState.fleets['1'].ships[0].id !== '2';

  return {
    schema: 1,
    savedAtEpochMs: Date.now(),
    name,
    state: {
      ...baseState,
      fleets: hasLargeFlagship
        ? baseState.fleets
        : {
            ...baseState.fleets,
            1: {
              ...baseState.fleets['1'],
              ships: [
                {
                  id: '12',
                  name: 'Anatolia',
                  crew: 25,
                  durability: 70,
                  guns: 30,
                  cargo: [
                    { type: 'water', quantity: 200 },
                    { type: 'food', quantity: 200 },
                  ],
                },
              ],
            },
          },
      timePassed: 28800,
      portId: '3',
      buildingId: null,
      gold: 500000,
      savings: 0,
      debt: 0,
      fame: { adventure: 500, trade: 36500, pirate: 0 },
      portInvestments: ottomanInvestments34,
      originalCore: {
        ...baseState.originalCore,
        investorCollected: {
          shipyard: true,
          guild: true,
          pub: true,
          harbor: true,
        },
        investorRepaid: {
          shipyard: true,
          guild: true,
          pub: true,
          harbor: true,
        },
        investorDebts: {
          shipyard: 0,
          guild: 0,
          pub: 0,
          harbor: 0,
        },
        aliDayFiveVoyages: 6,
        aliCurrentVoyageCounted: false,
        howellHousePriceIngots: 0,
        howellHouseAcquired: false,
        pietroLoan: 'lent',
      },
      combatResults: {},
      storyEvents: [
        'ali.original-core.istanbul-shipyard-loan',
        'ali.original-core.istanbul-guild-loan',
        'ali.original-core.istanbul-pub-loan',
        'ali.original-core.istanbul-harbor-departure',
        'ali.original-core.istanbul-lodge-gift',
        'ali.original-core.istanbul-shipyard-repay',
        'ali.original-core.istanbul-guild-repay',
        'ali.original-core.istanbul-pub-repay',
        'ali.original-core.istanbul-harbor-repay',
        'ali.original-core.istanbul-palace-first-audience',
        'ali.original-core.alexandria-pietro-clue',
        'ali.original-core.pietro-loan-lent',
        'ali.original-core.istanbul-gold-bar-premise',
        'ali.original-core.gold-premise-voyage-day-1',
        'ali.original-core.istanbul-rumor-joao',
        'ali.original-core.istanbul-pub-joao',
        'ali.original-core.istanbul-harbor-decoy-sail',
        'ali.original-core.catalina-pre-battle-cancelled',
        'ali.original-core.ocean-catalina-intercept',
        'ali.original-core.istanbul-pub-sapha-rumor',
        'ali.original-core.basra-sasha-reunion',
        'ali.original-core.istanbul-pub-tell-ladia',
      ],
      ...overrides,
    },
  };
}

async function runAliDiagnosticDebt(runtime, journey, tracker) {
  tracker.setActiveDiagnosticSession(true);
  const caseId = 'A-DIAGNOSTIC-DEBT';
  try {
    tracker.startCase(caseId, {
      hero: 'ali',
      evidenceClass: 'D-DIAGNOSTIC',
      startingLineage: 'diagnostic-fixture',
      fixtureUsed: true,
    });

    const liveBase = await journey.state();

    // 1. Branch 1 (Howell Loan 'no' refusal -> Venice Harbor search plan blocked -> Sultan Audience < 50 ports)
    const preHowellLoanSlot = buildSection3DiagnosticSlot(
      liveBase,
      'DIAG_하웰선택직전',
      {
        portId: '14',
        buildingId: null,
        storyEvents: [
          ...buildSection3DiagnosticSlot(liveBase, 'tmp').state.storyEvents,
          'ali.original-core.ottoman-30-ports-harbor',
          'ali.original-core.istanbul-bank-radino-transfer',
        ],
      },
    );
    fs.writeFileSync(
      path.join(runtime.slots, 'uw2-slot-3.json'),
      JSON.stringify(preHowellLoanSlot, null, 2),
    );
    await loadSlotInUi(runtime, journey, 3);
    tracker.recordAction(caseId, 'loaded_pre_howell_loan_diagnostic_fixture', {
      fixtureName: 'DIAG_하웰선택직전',
      portId: '14',
    });

    await journey.enter('14', '9', { night: true });
    await chooseInBuildingStory(runtime, journey, 'no');
    await journey.exit();
    const sRefusedHowell = await journey.state();
    tracker.recordAction(caseId, 'verified_howell_loan_no_branch_refusal', {
      refusedCompleted: Boolean(
        sRefusedHowell.storyEvents?.includes(
          'ali.original-core.venice-howell-loan-refused',
        ),
      ),
    });
    tracker.assertCondition(
      caseId,
      'Choosing No on Howell loan latches venice-howell-loan-refused without search plan',
      true,
      Boolean(
        sRefusedHowell.storyEvents?.includes(
          'ali.original-core.venice-howell-loan-refused',
        ),
      ) &&
        !sRefusedHowell.storyEvents?.includes(
          'ali.original-core.venice-howell-loan-accepted',
        ),
    );

    await journey.enter('14', '4', { night: true });
    await journey.settle();
    const sVeniceHarborRefused = await journey.state();
    tracker.assertCondition(
      caseId,
      'Venice Harbor search plan blocked when Howell loan refused',
      false,
      Boolean(
        sVeniceHarborRefused.storyEvents?.includes(
          'ali.original-core.venice-harbor-search-plan',
        ),
      ),
    );
    await journey.path(['14', '3'], { water: 65, food: 65 });
    await journey.settle();
    await journey.exit();

    const goldBeforeRefusedSultan = (await journey.state()).gold;
    const fameBeforeRefusedSultan = (await journey.state()).fame.trade;
    await journey.enter('3', '6', { night: true });
    await journey.event('ali.original-core.istanbul-palace-sultan-reward');
    await journey.settle();
    await journey.exit();
    const sAfterRefusedSultan = await journey.state();
    tracker.assertCondition(
      caseId,
      'Sultan Audience fires after Howell No branch without 50 ports (+1,000,000g & +1,000 Trade Fame)',
      true,
      sAfterRefusedSultan.gold === goldBeforeRefusedSultan + 1000000 &&
        sAfterRefusedSultan.fame.trade === fameBeforeRefusedSultan + 1000,
    );

    // 2. Branch 2: Sakai refused-loan branch (+400,000g & +500 Trade Fame)
    const sakaiRefusedBase = buildSection3DiagnosticSlot(
      liveBase,
      'DIAG_사카이거절분기',
      {
        portId: '99',
        buildingId: null,
        gold: 600000,
      },
    );
    sakaiRefusedBase.state.originalCore.pietroLoan = 'refused';
    sakaiRefusedBase.state.storyEvents = sakaiRefusedBase.state.storyEvents
      .filter(
        (id) =>
          id !== 'ali.original-core.pietro-loan-lent' &&
          id !== 'ali.original-core.lisbon-pietro-loan',
      )
      .concat([
        'ali.original-core.ottoman-30-ports-harbor',
        'ali.original-core.istanbul-bank-radino-transfer',
        'ali.original-core.venice-howell-loan-accepted',
        'ali.original-core.venice-howell-loan-request',
        'ali.original-core.venice-harbor-search-plan',
        'ali.original-core.lisbon-duchess-sponsor',
        'ali.original-core.lisbon-harbor-departure',
        'ali.original-core.nagasaki-pub-clue',
      ]);
    fs.writeFileSync(
      path.join(runtime.slots, 'uw2-slot-3.json'),
      JSON.stringify(sakaiRefusedBase, null, 2),
    );
    const beforeRefusedSakai = await loadSlotInUi(runtime, journey, 3);
    await journey.enter('99', '2', { night: true });
    await journey.event('ali.original-core.sakai-pub-pietro-repay-refused');
    await journey.settle();
    await journey.exit();
    const afterRefusedSakai = await journey.state();
    tracker.assertCondition(
      caseId,
      'Sakai Pietro repayment (refused branch) awarded +400,000g and +500 Trade Fame',
      true,
      afterRefusedSakai.gold === beforeRefusedSakai.gold + 400000 &&
        afterRefusedSakai.fame.trade === beforeRefusedSakai.fame.trade + 500,
    );

    // 3. Pre-Howell mansion quote base state (Section 5 after Istanbul Pub family intro)
    const preQuoteEvents = [
      ...buildSection3DiagnosticSlot(liveBase, 'tmp').state.storyEvents,
      'ali.original-core.ottoman-30-ports-harbor',
      'ali.original-core.istanbul-bank-radino-transfer',
      'ali.original-core.venice-howell-loan-accepted',
      'ali.original-core.venice-howell-loan-request',
      'ali.original-core.venice-harbor-search-plan',
      'ali.original-core.lisbon-duchess-sponsor',
      'ali.original-core.lisbon-harbor-departure',
      'ali.original-core.nagasaki-pub-clue',
      'ali.original-core.sakai-pub-pietro-repay',
      'ali.original-core.venice-bank-settlement',
      'ali.original-core.istanbul-palace-sultan-reward',
      'ali.original-core.ottoman-40k-fame-harbor',
      'ali.original-core.ottoman-40k-fame-pub',
      'ali.original-core.basra-pub-rustem-intro',
      'ali.original-core.istanbul-pub-family-intro',
    ];

    // 3A. 10,000-ingot cap check in live EXE
    const capProbeSlot = buildSection3DiagnosticSlot(
      liveBase,
      'DIAG_하웰상한10000',
      {
        portId: '14',
        buildingId: null,
        gold: 98000000,
        savings: 0,
        fame: { adventure: 500, trade: 41000, pirate: 0 },
        storyEvents: preQuoteEvents,
      },
    );
    fs.writeFileSync(
      path.join(runtime.slots, 'uw2-slot-2.json'),
      JSON.stringify(capProbeSlot, null, 2),
    );
    await loadSlotInUi(runtime, journey, 2);
    await journey.enter('14', '9', { night: true });
    await journey.event('ali.original-core.venice-howell-price-quote');
    await journey.settle();
    await journey.exit();
    const sCapProbe = await journey.state();
    tracker.assertCondition(
      caseId,
      'Live Howell mansion quote caps at 10,000 ingots when carriedIngots + 500 > 10,000',
      10000,
      sCapProbe.originalCore.howellHousePriceIngots,
    );

    // 3B. R2-F1 Counterexample 1 in live EXE: gold=1,000,000 + savings=1,000,000 -> quote 600 ingots (NOT 700)
    const quote600Slot = buildSection3DiagnosticSlot(
      liveBase,
      'DIAG_하웰호가600',
      {
        portId: '14',
        buildingId: null,
        gold: 1000000,
        savings: 1000000,
        fame: { adventure: 500, trade: 41000, pirate: 0 },
        storyEvents: preQuoteEvents,
      },
    );
    fs.writeFileSync(
      path.join(runtime.slots, 'uw2-slot-2.json'),
      JSON.stringify(quote600Slot, null, 2),
    );
    await loadSlotInUi(runtime, journey, 2);
    await journey.enter('14', '9', { night: true });
    await journey.event('ali.original-core.venice-howell-price-quote');
    await journey.settle();
    await journey.exit();
    const sQuote600 = await journey.state();
    tracker.recordAction(caseId, 'verified_r2_f1_quote_600_counterexample', {
      gold: sQuote600.gold,
      savings: sQuote600.savings,
      quotedIngots: sQuote600.originalCore.howellHousePriceIngots,
    });
    tracker.assertCondition(
      caseId,
      'Live Howell quote at gold=1,000,000 & savings=1,000,000 equals 600 ingots (excludes savings)',
      600,
      sQuote600.originalCore.howellHousePriceIngots,
    );

    // 3C. R2-F1 Counterexample 2 in live EXE: quote=700, gold=5,000,000 + savings=2,000,000 -> blocked; withdraw 2,000,000 -> gold=7,000,000 -> opens!
    const quote700Slot = buildSection3DiagnosticSlot(
      liveBase,
      'DIAG_하웰호가700시험',
      {
        portId: '14',
        buildingId: null,
        gold: 5000000,
        savings: 2000000,
        fame: { adventure: 500, trade: 41000, pirate: 0 },
        storyEvents: [
          ...preQuoteEvents,
          'ali.original-core.venice-howell-price-quote',
        ],
      },
    );
    quote700Slot.state.originalCore.howellHousePriceIngots = 700;
    quote700Slot.state.originalCore.howellHouseAcquired = false;
    fs.writeFileSync(
      path.join(runtime.slots, 'uw2-slot-3.json'),
      JSON.stringify(quote700Slot, null, 2),
    );
    await loadSlotInUi(runtime, journey, 3);

    // Enter Venice Bank ('14', '9') with gold=5,000,000 + savings=2,000,000: settlement MUST NOT fire; Bank menu opens!
    await journey.enter('14', '9', { night: true });
    await journey.settle();
    const sUnmetWithSavings = await journey.state();
    tracker.recordAction(
      caseId,
      'verified_r2_f1_savings_cannot_satisfy_howell_quote_700',
      {
        gold: sUnmetWithSavings.gold,
        savings: sUnmetWithSavings.savings,
        quotedIngots: sUnmetWithSavings.originalCore.howellHousePriceIngots,
      },
    );
    tracker.assertCondition(
      caseId,
      'Howell test settlement blocked at quote=700 when gold=5,000,000 & savings=2,000,000',
      false,
      Boolean(
        sUnmetWithSavings.storyEvents?.includes(
          'ali.original-core.venice-howell-test-settlement',
        ),
      ),
    );

    // Withdraw 2,000,000g via real Bank UI -> carried gold becomes 7,000,000g (700 ingots)!
    await withdrawInBankInUi(runtime, journey, 2000000);
    await journey.exit();
    const sAfterWithdraw = await journey.state();
    assert.equal(sAfterWithdraw.gold, 7000000);
    assert.equal(sAfterWithdraw.savings, 0);

    // First choose 'no' -> repeatable check!
    await journey.enter('14', '9', { night: true });
    await chooseInBuildingStory(runtime, journey, 'no');
    await journey.exit();
    const sAfterTestNo = await journey.state();
    tracker.assertCondition(
      caseId,
      'Choosing No on Howell test settlement leaves event repeatable and mansion unacquired',
      false,
      Boolean(
        sAfterTestNo.storyEvents?.includes(
          'ali.original-core.venice-howell-test-settlement',
        ),
      ) || sAfterTestNo.originalCore.howellHouseAcquired,
    );

    // Re-enter Venice Bank ('14', '9') and choose 'yes' -> 0g deducted & howellHouseAcquired === true!
    const goldBeforeTestYes = sAfterTestNo.gold;
    await journey.enter('14', '9', { night: true });
    await chooseInBuildingStory(runtime, journey, 'yes');
    await journey.exit();
    const sAfterTestYes = await journey.state();
    tracker.recordAction(caseId, 'completed_howell_mansion_free_grant_test', {
      goldBefore: goldBeforeTestYes,
      goldAfter: sAfterTestYes.gold,
      howellHouseAcquired: sAfterTestYes.originalCore.howellHouseAcquired,
    });
    tracker.assertCondition(
      caseId,
      'Howell mansion test granted house with 0 gold deducted at 7,000,000 carried gold',
      true,
      sAfterTestYes.gold === goldBeforeTestYes &&
        sAfterTestYes.originalCore.howellHouseAcquired === true &&
        Boolean(
          sAfterTestYes.storyEvents?.includes(
            'ali.original-core.venice-howell-test-settlement',
          ),
        ),
    );

    // 4. Sail Venice ('14') -> Istanbul ('3') -> Istanbul Pub ('3', '2') Wedding Proposal Finale!
    await journey.enter('14', '4', { night: true });
    await journey.path(['14', '3'], { water: 65, food: 65 });
    await journey.settle();
    await journey.exit();

    await journey.enter('3', '2', { night: true });
    await journey.event('ali.original-core.istanbul-sultan-coronation');
    await journey.settle();
    await journey.exit();
    const sEnding = await journey.save();
    await journey.closeSidebar();

    tracker.recordAction(caseId, 'completed_istanbul_pub_wedding_ending', {
      eventId: 'ali.original-core.istanbul-sultan-coronation',
      portId: sEnding.portId,
    });
    tracker.assertCondition(
      caseId,
      'Ali Istanbul Pub wedding proposal ending completed in storyEvents',
      true,
      Boolean(
        sEnding.storyEvents?.includes(
          'ali.original-core.istanbul-sultan-coronation',
        ),
      ),
    );

    // Verify Quest Journal ending banner & post-ending revisit idempotency
    await runtime.click('[data-test=journalTrigger]');
    const endingBanner = await bounded(
      'Ali ending banner visible in Quest Journal',
      async () => (await runtime.dom('[data-test=aliEnding]'))[0],
    );
    tracker.assertCondition(
      caseId,
      'Ali Quest Journal ending banner displays family home celebration without Sultan coronation claim',
      true,
      Boolean(
        endingBanner &&
          endingBanner.text.includes('알과 가족의 보금자리') &&
          !endingBanner.text.includes('술탄'),
      ),
    );
    await journey.closeSidebar();

    await journey.enter('3', '2', { night: true });
    await journey.settle();
    const sRevisit = await journey.state();
    tracker.assertCondition(
      caseId,
      'Post-ending Istanbul Pub revisit is idempotent (gold unchanged)',
      sEnding.gold,
      sRevisit.gold,
    );
    await journey.exit();

    tracker.passCase(caseId);
    return sEnding;
  } finally {
    tracker.setActiveDiagnosticSession(false);
  }
}

async function runAliNatural(runtime, journey, tracker, opts = {}) {
  await runAliNaturalDecoy(runtime, journey, tracker);
  await runAliNaturalVoyages(runtime, journey, tracker);
  await runAliSaveRoundtrip(runtime, journey, tracker, opts);
  await runAliNaturalDebt(runtime, journey, tracker);
  await runAliDiagnosticDebt(runtime, journey, tracker);
}

module.exports = {
  runAliNatural,
  runAliNaturalDecoy,
  runAliNaturalVoyages,
  runAliSaveRoundtrip,
  runAliNaturalDebt,
  runAliDiagnosticDebt,
};
