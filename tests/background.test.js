import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeMicroscapeXpTable } from '../src/xp.js';

const pietyDef = {
  durationMs: 16000,
  xpPerCycle: 4,
  inventoryChanges: {
    bones: -1,
    spiritRune: 1,
  },
};

function installChromeMock({ cachedDefs = null, localData = {}, storageSet = vi.fn(), sessionData = {} } = {}) {
  globalThis.chrome = {
    runtime: {
      getURL: vi.fn((path) => path),
      lastError: null,
      onMessage: { addListener: vi.fn() },
      sendMessage: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn((keys, callback) => {
          const stored = cachedDefs ? { ...localData, activityDefs: cachedDefs } : localData;
          callback(Object.fromEntries(keys.flatMap((key) => (
            Object.hasOwn(stored, key) ? [[key, stored[key]]] : []
          ))));
        }),
        remove: vi.fn(),
        set: storageSet,
      },
      session: {
        get: vi.fn((_keys, callback) => callback(sessionData)),
        remove: vi.fn(),
        set: vi.fn(),
      },
    },
    notifications: { create: vi.fn((id) => Promise.resolve(id)) },
    alarms: {
      create: vi.fn(),
      get: vi.fn((_name, callback) => callback(null)),
      clear: vi.fn(),
      onAlarm: { addListener: vi.fn() },
    },
    tabs: { sendMessage: vi.fn(() => Promise.resolve()) },
  };
}

async function loadBackground({ cachedDefs = null, localData, seed = {}, storageSet, sessionData } = {}) {
  vi.resetModules();
  installChromeMock({ cachedDefs, localData, storageSet, sessionData });
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
    json: () => Promise.resolve(seed),
  })));
  const mod = await import('../src/background.js');
  await Promise.resolve();
  await Promise.resolve();
  return mod;
}

function runtimeListener() {
  return globalThis.chrome.runtime.onMessage.addListener.mock.calls[0][0];
}

function sendRuntimeMessage(msg) {
  const respond = vi.fn();
  runtimeListener()(msg, { tab: { id: 1 } }, respond);
  return respond;
}

function sendServerUpdate(delta) {
  return sendRuntimeMessage({
    __mm: true,
    direction: 'server',
    frame: { event: 'update', args: [delta] },
  });
}

function fireAlarm(name) {
  const listener = chrome.alarms.onAlarm.addListener.mock.calls[0][0];
  return listener({ name });
}

describe('background activity definitions', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('merges missing seed definitions and planner metadata into an existing cache', async () => {
    const { __test } = await loadBackground();
    const cached = {
      'cook-bread': {
        durationMs: 28000,
        inventoryChanges: { dough: -1, bread: 1 },
      },
    };
    const seed = {
      'cook-bread': {
        durationMs: 1,
        level: 1,
        xpPerCycle: 40,
        inventoryChanges: { overwritten: 1 },
      },
      'bury-bones': pietyDef,
    };

    const result = __test.mergeMissingActivityDefs(cached, seed);

    expect(result.added).toBe(true);
    expect(result.defs['cook-bread']).toEqual({
      ...cached['cook-bread'],
      level: 1,
      xpPerCycle: 40,
    });
    expect(result.defs['cook-bread'].inventoryChanges).toEqual({ dough: -1, bread: 1 });
    expect(result.defs['bury-bones']).toEqual(pietyDef);
    expect(cached['cook-bread'].level).toBeUndefined();
    expect(cached['bury-bones']).toBeUndefined();
  });

  it('enriches cached combat definitions with missing drop routes', async () => {
    const { __test } = await loadBackground();
    const cached = {
      'fight-skeleton': {
        durationMs: 6000,
        inventoryChanges: {},
      },
    };
    const seed = {
      'fight-skeleton': {
        durationMs: 1,
        inventoryChanges: {},
        mob: 'skeleton',
        dropItems: { bones: 1, ironArmor: 1 },
      },
    };

    expect(__test.mergeMissingActivityDefs(cached, seed)).toEqual({
      added: true,
      defs: {
        'fight-skeleton': {
          ...cached['fight-skeleton'],
          mob: 'skeleton',
          dropItems: { bones: 1, ironArmor: 1 },
        },
      },
    });
  });

  it('preserves live drops and backfills missing levels when startup loading finishes later', async () => {
    vi.resetModules();
    installChromeMock({
      cachedDefs: {
        'forge-iron-armor': {
          durationMs: 72000,
          inventoryChanges: { ironBar: -5, ironArmor: 1 },
        },
        'mine-gold': {
          durationMs: 42000,
          level: 40,
          xpPerCycle: 66,
          inventoryChanges: { goldOre: 1 },
        },
      },
    });
    let resolveSeed;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      resolveSeed = () => resolve({
        json: () => Promise.resolve({
          'forge-iron-armor': {
            durationMs: 72000,
            inventoryChanges: { ironBar: -5, ironArmor: 1 },
          },
          'mine-gold': {
            durationMs: 42000,
            level: 40,
            xpPerCycle: 66,
            inventoryChanges: { goldOre: 1 },
          },
        }),
      });
    })));
    const { __test } = await import('../src/background.js');

    sendRuntimeMessage({
      __mm: true,
      type: 'ACTIVITY_DEFS',
      defs: {
        'forge-iron-armor': {
          durationMs: 72000,
          inventoryChanges: { ironBar: -5, ironArmor: 1 },
        },
        'fight-skeleton': {
          durationMs: 6000,
          inventoryChanges: {},
          mob: 'skeleton',
          dropItems: { ironArmor: 1 },
        },
        'mine-gold': {
          durationMs: 42000,
          xpPerCycle: 66,
          inventoryChanges: { goldOre: 1 },
        },
      },
    });
    resolveSeed();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const xpTable = computeMicroscapeXpTable();
    __test.setTestState({
      xpTable,
      state: { me: { inventory: {}, lootBag: {}, exp: { mining: xpTable[37] } } },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'gold', itemId: 'goldOre', itemName: 'Gold Ore', targetCount: 100 }],
    });

    expect(__test.buildStatus().goalItems.find(({ id }) => id === 'ironArmor'))
      .toMatchObject({
        craftable: true,
        chanceDrop: true,
        acquisitionSources: ['activity', 'craft', 'drops'],
      });
    expect(__test.buildStatus().goalStatuses[0].planning).toMatchObject({
      skill: 'mining',
      requiredLevel: 40,
      projectedLevelBefore: 37,
      levelFeasible: false,
      feasible: false,
      xpGained: 0,
    });
  });

  it('migrates a stored single goal to the ordered goals array', async () => {
    const legacyGoal = { itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 200 };
    const { __test } = await loadBackground({ sessionData: { goal: legacyGoal } });

    expect(__test.buildStatus().goalStatuses[0].goal).toMatchObject(legacyGoal);
    expect(__test.buildStatus().goalStatuses[0].goal.id).toBe('legacy-0-ironOre');
    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      goals: [{ id: 'legacy-0-ironOre', ...legacyGoal }],
    });
    expect(chrome.storage.session.remove).toHaveBeenCalledWith(['goals', 'goal']);
  });

  it('restores durable goals in their saved order', async () => {
    const goals = [
      { id: 'stone', itemId: 'stone', itemName: 'Stone', targetCount: 20 },
      { id: 'wood', itemId: 'woodLog', itemName: 'Wood Log', targetCount: 100 },
    ];
    const { __test } = await loadBackground({
      localData: { goals },
      sessionData: { goals: [...goals].reverse() },
    });

    expect(__test.buildStatus().goalStatuses.map(({ goal }) => goal.id)).toEqual([
      'stone',
      'wood',
    ]);
    expect(chrome.storage.local.set).not.toHaveBeenCalledWith({ goals });
  });

  it('keeps an empty durable goal list instead of reviving stale session goals', async () => {
    const { __test } = await loadBackground({
      localData: { goals: [] },
      sessionData: {
        goals: [{ id: 'stale', itemName: 'Coal', itemId: 'coal', targetCount: 50 }],
      },
    });

    expect(__test.buildStatus().goalStatuses).toEqual([]);
  });

  it('writes goal changes to durable storage in their submitted order', async () => {
    const goals = [
      { id: 'wood', itemName: 'Wood Log', itemId: 'woodLog', targetCount: 100 },
      { id: 'stone', itemName: 'Stone', itemId: 'stone', targetCount: 20 },
    ];
    await loadBackground({ localData: { goals: [] } });

    sendRuntimeMessage({ type: 'SET_GOALS', goals });

    expect(chrome.storage.local.set).toHaveBeenLastCalledWith({ goals });
    expect(chrome.storage.session.set).not.toHaveBeenCalledWith({ goals });
  });

  it('normalizes malformed goals and makes duplicate IDs unique', async () => {
    const { __test } = await loadBackground();

    expect(__test.normalizeGoals([
      { id: 'same', itemId: 'woodLog', targetCount: '10' },
      { id: 'same', itemName: 'Stone', targetCount: 20 },
      { id: 'bad', itemId: 'coal', targetCount: 0 },
      null,
    ])).toEqual([
      { id: 'same', itemId: 'woodLog', itemName: 'woodLog', targetCount: 10 },
      { id: 'same-2', itemId: null, itemName: 'Stone', targetCount: 20 },
    ]);
  });

  it('normalizes and retains zero only for Max goals', async () => {
    const { __test } = await loadBackground();

    expect(__test.normalizeGoals([
      { id: 'max', itemId: 'ironBar', targetCount: 0, maxCraftable: true },
      { id: 'manual', itemId: 'ironBar', targetCount: 0 },
    ])).toEqual([
      {
        id: 'max',
        itemId: 'ironBar',
        itemName: 'ironBar',
        targetCount: 0,
        maxCraftable: true,
        sourceMode: 'craft',
      },
    ]);
  });

  it('keeps valid source modes and discards invalid values', async () => {
    const { __test } = await loadBackground();

    expect(__test.normalizeGoals([
      { id: 'any', itemId: 'arrows', targetCount: 70, sourceMode: 'any' },
      { id: 'drops', itemId: 'arrows', targetCount: 70, sourceMode: 'drops' },
      { id: 'invalid', itemId: 'arrows', targetCount: 70, sourceMode: 'market' },
    ])).toEqual([
      { id: 'any', itemId: 'arrows', itemName: 'arrows', targetCount: 70, sourceMode: 'any' },
      { id: 'drops', itemId: 'arrows', itemName: 'arrows', targetCount: 70, sourceMode: 'drops' },
      { id: 'invalid', itemId: 'arrows', itemName: 'arrows', targetCount: 70 },
    ]);
  });

  it('preserves Manual mode for input-limited Max goals', async () => {
    const { __test } = await loadBackground();

    expect(__test.normalizeGoals([{
      id: 'sardines',
      itemId: 'rawSardine',
      targetCount: 0,
      maxCraftable: true,
      sourceMode: 'manual',
    }])).toEqual([{
      id: 'sardines',
      itemId: 'rawSardine',
      itemName: 'rawSardine',
      targetCount: 0,
      maxCraftable: true,
      sourceMode: 'manual',
    }]);
  });

  it('does not expose or plan live mining sigils as hard Manual inputs', async () => {
    const { __test } = await loadBackground();
    const xpTable = computeMicroscapeXpTable();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mining-iron-sigil-di': {
          level: null,
          xpPerCycle: null,
          inventoryChanges: { sigilDi: -1, ironOre: 1 },
        },
      },
      bundledActivityDefs: {
        'mine-iron': {
          level: 15,
          xpPerCycle: 35,
          inventoryChanges: { ironOre: 1 },
        },
      },
      xpTable,
      state: {
        me: {
          exp: { mining: xpTable[15] },
          inventory: { sigilDi: 351, ironOre: 351 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{
        id: 'ore',
        itemId: 'ironOre',
        itemName: 'Iron Ore',
        targetCount: 3000,
        sourceMode: 'manual',
      }],
    });

    const status = __test.buildStatus();
    expect(status.goalStatuses[0].planning).toMatchObject({
      feasible: true,
      achievableTarget: 3000,
      limitingItemIds: [],
      skill: 'mining',
      projectedLevelBefore: 15,
      xpGained: (3000 - 351) * 35,
      xpKnown: true,
      activityId: 'mine-iron',
    });
    expect(status.goalItems.find(({ id }) => id === 'ironOre')).toMatchObject({
      manualActivity: true,
      manualHasInputs: false,
    });
  });

  it('projects Manual XP from persisted activity observations when parsed XP is missing', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': { inventoryChanges: { ironOre: 1 } },
      },
      bundledActivityDefs: {
        'mine-iron': { inventoryChanges: { ironOre: 1 } },
      },
      xpRateSamples: {
        'mine-iron:mining': {
          samples: [
            { value: 466000, at: 1, workMs: 0 },
            { value: 466035, at: 2, workMs: 32000 },
            { value: 466070, at: 3, workMs: 64000 },
            { value: 466140, at: 4, workMs: 128000 },
            { value: 466175, at: 5, workMs: 160000 },
          ],
        },
      },
      state: {
        me: {
          exp: { mining: 466175 },
          inventory: { ironOre: 515 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{
        id: 'ore',
        itemId: 'ironOre',
        itemName: 'Iron Ore',
        targetCount: 3000,
        sourceMode: 'manual',
      }],
    });

    expect(__test.buildStatus().goalStatuses[0].planning).toMatchObject({
      activityId: 'mine-iron',
      skill: 'mining',
      xpKnown: true,
      xpGained: 86975,
    });
  });

  it('recalculates ordered Max goals and returns planning details immediately', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': { inventoryChanges: { ironOre: 1 } },
        'smelt-iron': { inventoryChanges: { ironOre: -2, ironBar: 1 } },
        'forge-iron-armor': { inventoryChanges: { ironBar: -5, ironArmor: 1 } },
      },
      state: { me: { inventory: {}, lootBag: {} } },
    });

    const response = sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [
        { id: 'ore', itemId: 'ironOre', itemName: 'Iron Ore', targetCount: 1000 },
        { id: 'bar', itemId: 'ironBar', itemName: 'Iron Bar', targetCount: 0, maxCraftable: true },
        { id: 'armor', itemId: 'ironArmor', itemName: 'Iron Armor', targetCount: 0, maxCraftable: true },
      ],
    });

    expect(response).toHaveBeenCalledWith(expect.objectContaining({
      goals: [
        expect.objectContaining({ id: 'ore', targetCount: 1000 }),
        expect.objectContaining({ id: 'bar', targetCount: 500, maxCraftable: true }),
        expect.objectContaining({ id: 'armor', targetCount: 100, maxCraftable: true }),
      ],
      goalStatuses: expect.arrayContaining([
        expect.objectContaining({
          goal: expect.objectContaining({ id: 'armor' }),
          planning: expect.objectContaining({ recipeId: 'forge-iron-armor', feasible: true }),
        }),
      ]),
    }));
  });

  it('continuously persists changed Max targets after inventory updates', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'smelt-iron': { inventoryChanges: { ironOre: -2, ironBar: 1 } },
      },
      state: { me: { activity: null, inventory: { ironOre: 10 }, lootBag: {} } },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{
        id: 'bar', itemId: 'ironBar', itemName: 'Iron Bar', targetCount: 0, maxCraftable: true,
      }],
    });
    expect(__test.buildStatus().goalStatuses[0].goal.targetCount).toBe(5);

    chrome.storage.local.set.mockClear();
    sendServerUpdate({ me: { inventory: { ironOre: [10, 14] } } });

    expect(__test.buildStatus().goalStatuses[0].goal.targetCount).toBe(7);
    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      goals: [expect.objectContaining({ id: 'bar', targetCount: 7, maxCraftable: true })],
    });
  });

  it('does not notify for an impossible zero-target Max goal', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'smelt-iron': { inventoryChanges: { ironOre: -2, ironBar: 1 } },
      },
      state: { me: { activity: null, inventory: {}, lootBag: {} } },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{
        id: 'bar', itemId: 'ironBar', itemName: 'Iron Bar', targetCount: 0, maxCraftable: true,
      }],
    });

    sendServerUpdate({ me: { inventory: { ironOre: [0] } } });

    expect(chrome.notifications.create).not.toHaveBeenCalled();
    expect(__test.buildStatus().goalStatuses[0]).toMatchObject({
      goal: { targetCount: 0, maxCraftable: true },
      planning: { feasible: false, limitingItemIds: ['ironOre'] },
    });
  });

  it('projects goal XP in order and reports level-locked activities after reorder', async () => {
    const { __test } = await loadBackground();
    const xpTable = computeMicroscapeXpTable();
    const coalCount = Math.ceil((xpTable[40] - xpTable[30]) / 56);
    const coalGoal = {
      id: 'coal', itemId: 'coalOre', itemName: 'Coal Ore', targetCount: coalCount,
    };
    const goldGoal = {
      id: 'gold', itemId: 'goldOre', itemName: 'Gold Ore', targetCount: 1,
    };
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-coal': { level: 30, xpPerCycle: 56, inventoryChanges: { coalOre: 1 } },
        'mine-gold': { level: 40, xpPerCycle: 66, inventoryChanges: { goldOre: 1 } },
      },
      xpTable,
      state: { me: { inventory: {}, lootBag: {}, exp: { mining: xpTable[30] } } },
    });

    sendRuntimeMessage({ type: 'SET_GOALS', goals: [coalGoal, goldGoal] });
    let statuses = __test.buildStatus().goalStatuses;
    expect(statuses[0].planning).toMatchObject({
      projectedLevelBefore: 30,
      expectedLevel: 40,
      levelFeasible: true,
      xpKnown: true,
    });
    expect(statuses[1].planning).toMatchObject({
      projectedLevelBefore: 40,
      requiredLevel: 40,
      levelFeasible: true,
    });

    sendRuntimeMessage({ type: 'SET_GOALS', goals: [goldGoal, coalGoal] });
    statuses = __test.buildStatus().goalStatuses;
    expect(statuses[0].planning).toMatchObject({
      feasible: false,
      projectedLevelBefore: 30,
      requiredLevel: 40,
      levelFeasible: false,
      achievableTarget: 0,
    });
  });

  it('does not advertise Max or XP projections for chance-based combat drops', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'fight-wolf': {
          level: 20,
          xpPerCycle: 999,
          inventoryChanges: {},
          dropItems: { wolfFang: 1 },
        },
      },
      state: { me: { inventory: {}, lootBag: {}, exp: { attack: 100_000 } } },
    });

    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'fangs', itemId: 'wolfFang', itemName: 'Wolf Fang', targetCount: 10 }],
    });

    const status = __test.buildStatus();
    expect(status.goalItems.find(({ id }) => id === 'wolfFang')).toMatchObject({
      craftable: false,
      chanceDrop: true,
      acquisitionSources: ['drops'],
    });
    expect(status.goalStatuses[0].planning).toMatchObject({
      chanceBased: true,
      sourceType: 'chanceDrop',
      xpKnown: false,
      xpGained: 0,
      expectedLevel: null,
    });
  });

  it('uses the selected source when relating an ambiguous goal to the current activity', async () => {
    const { __test } = await loadBackground();
    const activityDefs = {
      'fletch-arrows': {
        level: 1,
        xpPerCycle: 10,
        inventoryChanges: { headlessArrow: -15, bronzeArrowtips: -15, arrows: 15 },
      },
      'fight-goblin': {
        level: 1,
        inventoryChanges: {},
        dropItems: { arrows: 5 },
      },
    };
    const goalFor = (sourceMode) => ({
      id: 'arrows', itemId: 'arrows', itemName: 'Arrows', targetCount: 70, sourceMode,
    });
    __test.resetTestState();
    __test.setTestState({
      activityDefs,
      state: {
        me: {
          activity: { combatSkill: 'attack', activity: 'fight-goblin', mob: 'goblin' },
          inventory: { arrows: 65 },
          lootBag: {},
        },
      },
    });

    for (const [sourceMode, related] of [['any', true], ['craft', false], ['drops', true]]) {
      sendRuntimeMessage({ type: 'SET_GOALS', goals: [goalFor(sourceMode)] });
      expect(__test.buildStatus().goalStatuses[0].relatedToActivity).toBe(related);
    }

    __test.setTestState({
      state: {
        me: {
          activity: { skill: 'fletching', activity: 'fletch-arrows', remaining: 1 },
          inventory: { arrows: 65, headlessArrow: 15, bronzeArrowtips: 15 },
          lootBag: {},
        },
      },
    });
    for (const [sourceMode, related] of [['any', true], ['craft', true], ['drops', false]]) {
      sendRuntimeMessage({ type: 'SET_GOALS', goals: [goalFor(sourceMode)] });
      expect(__test.buildStatus().goalStatuses[0].relatedToActivity).toBe(related);
    }
  });

  it('writes merged seed activities back when cached definitions are stale', async () => {
    const storageSet = vi.fn();
    const cachedDefs = {
      'cook-bread': {
        durationMs: 28000,
        inventoryChanges: { dough: -1, bread: 1 },
      },
    };

    await loadBackground({
      cachedDefs,
      seed: { 'bury-bones': pietyDef },
      storageSet,
    });

    expect(storageSet).toHaveBeenCalledWith({
      activityDefs: {
        ...cachedDefs,
        'bury-bones': pietyDef,
      },
    });
  });

  it('reports piety material runout and skill XP data from seeded bone definitions', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: { 'bury-bones': pietyDef },
      state: {
        me: {
          activity: {
            skill: 'piety',
            activity: 'bury-bones',
            remaining: 1,
          },
          exp: { piety: 0 },
          inventory: { bones: 100 },
          lootBag: {},
        },
      },
    });

    const status = __test.buildStatus();

    expect(status.runoutStatus).toMatchObject({
      itemId: 'bones',
      costPerCycle: 1,
      totalMaterial: 100,
      cyclesLeft: 100,
      bankTrips: 4,
      etaMs: 1800000,
    });
    expect(status.skillLevelStatus).toMatchObject({
      skill: 'piety',
      currentLevel: 1,
      xpPerCycle: 4,
    });
    expect(status.skillLevelStatus.etas[0]).toMatchObject({
      targetLevel: 2,
      xpNeeded: 830,
      etaMs: 3728000,
      bankTrips: 8,
      bankOverheadMs: 400000,
    });
  });

  it('tracks multiple goals and floats current-activity items in the full catalog', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': {
          durationMs: 32_000,
          inventoryChanges: { coal: -1, ironOre: 1 },
          dropItems: { sapphire: 1 },
        },
        'bake-bread': {
          durationMs: 20_000,
          inventoryChanges: { dough: -1, bread: 1 },
        },
      },
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          inventory: { coal: 10, ironOre: 5, bread: 2, mysteryItem: 7 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [
        { id: 'ore', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 20 },
        { id: 'bread', itemName: 'Bread', itemId: 'bread', targetCount: 10 },
      ],
    });

    const status = __test.buildStatus();
    expect(status.goalStatuses).toMatchObject([
      { goal: { id: 'ore' }, count: 5, relatedToActivity: true },
      { goal: { id: 'bread' }, count: 2, relatedToActivity: false, eta: null },
    ]);
    expect(status.goalStatuses[0].eta.totalMs).toBeGreaterThan(0);
    expect(status.goalItems.map(({ id }) => id)).toEqual(expect.arrayContaining([
      'bread', 'coal', 'dough', 'ironOre', 'mysteryItem', 'sapphire',
    ]));
    const firstUnrelated = status.goalItems.findIndex(({ relatedToActivity }) => !relatedToActivity);
    expect(firstUnrelated).toBeGreaterThan(0);
    expect(status.goalItems.slice(0, firstUnrelated).every(({ relatedToActivity }) => relatedToActivity)).toBe(true);
    expect(status.goalItems.slice(firstUnrelated).every(({ relatedToActivity }) => !relatedToActivity)).toBe(true);
  });

  it('reports bazaar eligibility separately from manual and drop routes', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'catch-salmon': {
          inventoryChanges: { feather: -1, rawSalmon: 1 },
        },
        'fight-bear': {
          inventoryChanges: {},
          dropItems: { rawSalmon: 1 },
        },
        'exchange-pet-map-bog': {
          inventoryChanges: { audienceFavor: -10, petMapBog: 1 },
        },
      },
      itemTradeability: {
        rawSalmon: true,
        petMapBog: false,
      },
      state: { me: { inventory: {}, lootBag: {} } },
    });

    const items = new Map(__test.buildStatus().goalItems.map((item) => [item.id, item]));
    expect(items.get('rawSalmon')).toMatchObject({
      bazaarTradeable: true,
      manualActivity: true,
      chanceDrop: true,
      acquisitionSources: ['activity', 'drops', 'manual'],
    });
    expect(items.get('petMapBog')).toMatchObject({
      bazaarTradeable: false,
      manualActivity: true,
      chanceDrop: false,
      acquisitionSources: ['activity', 'manual'],
    });
  });

  it('notifies independently when multiple goals are reached', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          inventory: { ironOre: 0, coal: 0 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [
        { id: 'ore', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 1 },
        { id: 'coal', itemName: 'Coal', itemId: 'coal', targetCount: 1 },
      ],
    });

    sendServerUpdate({ me: { inventory: { ironOre: [0, 1], coal: [0, 1] } } });
    expect(chrome.notifications.create).toHaveBeenCalledTimes(2);
    expect(chrome.notifications.create.mock.calls.map(([, options]) => options.message)).toEqual([
      'Iron Ore: 1 / 1',
      'Coal: 1 / 1',
    ]);

    sendServerUpdate({ me: { inventory: { ironOre: [1, 2] } } });
    expect(chrome.notifications.create).toHaveBeenCalledTimes(2);
  });

  describe('sequential goal completion for duplicate items', () => {
    it('defers a later same-item goal when an earlier one completes in the same cycle', async () => {
      const { __test } = await loadBackground();
      __test.resetTestState();
      __test.setTestState({
        state: {
          me: {
            inventory: { waterBucket: 0, dough: 0 },
            lootBag: {},
          },
        },
      });
      sendRuntimeMessage({
        type: 'SET_GOALS',
        goals: [
          { id: 'bucket1', itemName: 'Water Bucket', itemId: 'waterBucket', targetCount: 500 },
          { id: 'dough1', itemName: 'Dough', itemId: 'dough', targetCount: 500 },
          { id: 'bucket2', itemName: 'Water Bucket', itemId: 'waterBucket', targetCount: 500 },
        ],
      });

      // Batch 1 lands — only the first Water Bucket goal should complete.
      sendServerUpdate({ me: { inventory: { waterBucket: [0, 500] } } });
      expect(chrome.notifications.create).toHaveBeenCalledTimes(1);
      expect(chrome.notifications.create.mock.calls[0][1].message).toBe('Water Bucket: 500 / 500');
    });

    it('completes the second same-item goal after inventory is consumed and refilled', async () => {
      const { __test } = await loadBackground();
      __test.resetTestState();
      __test.setTestState({
        state: {
          me: {
            inventory: { waterBucket: 0, dough: 0 },
            lootBag: {},
          },
        },
      });
      sendRuntimeMessage({
        type: 'SET_GOALS',
        goals: [
          { id: 'bucket1', itemName: 'Water Bucket', itemId: 'waterBucket', targetCount: 500 },
          { id: 'dough1', itemName: 'Dough', itemId: 'dough', targetCount: 500 },
          { id: 'bucket2', itemName: 'Water Bucket', itemId: 'waterBucket', targetCount: 500 },
        ],
      });

      // Batch 1 completes.
      sendServerUpdate({ me: { inventory: { waterBucket: [0, 500] } } });
      expect(chrome.notifications.create).toHaveBeenCalledTimes(1);

      // Game consumes buckets for Dough — inventory drops.
      sendServerUpdate({ me: { inventory: { waterBucket: [500, 50] } } });
      expect(chrome.notifications.create).toHaveBeenCalledTimes(1); // bucket2 still not done

      // Batch 2 collected — bucket2 goal should now complete.
      sendServerUpdate({ me: { inventory: { waterBucket: [50, 500] } } });
      expect(chrome.notifications.create).toHaveBeenCalledTimes(2);
      expect(chrome.notifications.create.mock.calls[1][1].message).toBe('Water Bucket: 500 / 500');
    });

    it('does not block goals with distinct item IDs from completing in the same cycle', async () => {
      const { __test } = await loadBackground();
      __test.resetTestState();
      __test.setTestState({
        state: {
          me: {
            inventory: { waterBucket: 0, dough: 0 },
            lootBag: {},
          },
        },
      });
      sendRuntimeMessage({
        type: 'SET_GOALS',
        goals: [
          { id: 'bucket1', itemName: 'Water Bucket', itemId: 'waterBucket', targetCount: 500 },
          { id: 'dough1', itemName: 'Dough', itemId: 'dough', targetCount: 500 },
        ],
      });

      sendServerUpdate({ me: { inventory: { waterBucket: [0, 500], dough: [0, 500] } } });
      expect(chrome.notifications.create).toHaveBeenCalledTimes(2);
    });
  });

  it('reminds every five minutes while a completed goal activity continues', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': { inventoryChanges: { ironOre: 1 } },
      },
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'ore', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 1 }],
    });

    sendServerUpdate({ me: { inventory: { ironOre: [0, 1] } } });

    expect(chrome.alarms.create).toHaveBeenCalledWith('goal-nag:ore', { when: 301_000 });

    chrome.notifications.create.mockClear();
    chrome.alarms.create.mockClear();
    vi.setSystemTime(301_000);
    await fireAlarm('goal-nag:ore');

    expect(chrome.notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^mm-goal-nag-/),
      expect.objectContaining({
        title: 'Microscape: Goal already reached!',
        message: 'Iron Ore is complete — switch activities or remove this goal.',
      })
    );
    expect(chrome.alarms.create).toHaveBeenCalledWith('goal-nag:ore', { when: 601_000 });

    const statusResponse = sendRuntimeMessage({ type: 'GET_STATUS' });
    const debug = statusResponse.mock.calls[0][0].goalNagDebug;
    expect(debug).toMatchObject({
      intervalMs: 300_000,
      completedGoals: [{
        id: 'ore',
        effectiveActivityId: 'mine-iron',
        related: true,
      }],
      scheduledFor: { ore: 601_000 },
    });
    expect(debug.events.map(({ type }) => type)).toEqual(expect.arrayContaining([
      'goal-completed',
      'alarm-scheduled',
      'alarm-fired',
      'notification-attempted',
    ]));

    const checkResponse = sendRuntimeMessage({ type: 'DEBUG_CHECK_GOAL_NAGS' });
    await vi.waitFor(() => expect(checkResponse).toHaveBeenCalledWith({ ok: true, checked: 1 }));
    const checkedStatus = sendRuntimeMessage({ type: 'GET_STATUS' }).mock.calls[0][0];
    expect(checkedStatus.goalNagDebug.events).toContainEqual(
      expect.objectContaining({ type: 'alarm-fired', trigger: 'manual-debug' })
    );
  });

  it('reminds for the activity that completed a goal even when its preferred source is drops', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': { inventoryChanges: { ironOre: 1 } },
        'fight-golem': { inventoryChanges: {}, dropItems: { ironOre: 1 } },
      },
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{
        id: 'ore',
        itemName: 'Iron Ore',
        itemId: 'ironOre',
        targetCount: 1,
        sourceMode: 'drops',
      }],
    });
    sendServerUpdate({ me: { inventory: { ironOre: [0, 1] } } });
    chrome.notifications.create.mockClear();

    await fireAlarm('goal-nag:ore');

    expect(chrome.notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^mm-goal-nag-/),
      expect.objectContaining({ message: 'Iron Ore is complete — switch activities or remove this goal.' })
    );
    const status = sendRuntimeMessage({ type: 'GET_STATUS' }).mock.calls[0][0];
    expect(status.goalNagDebug.completedGoals[0]).toMatchObject({
      sourceMode: 'drops',
      producedByActivity: true,
      droppedByActivity: false,
      related: true,
    });
    expect(status.goalItems.find(({ id }) => id === 'ironOre').acquisitionSources)
      .toEqual(expect.arrayContaining(['activity', 'drops']));
  });

  it('waits for startup data when an alarm wakes the background worker', async () => {
    vi.resetModules();
    const miningAct = { skill: 'mining', activity: 'mine-iron', remaining: 1 };
    installChromeMock({
      localData: {
        goals: [{
          id: 'ore',
          itemName: 'Iron Ore',
          itemId: 'ironOre',
          targetCount: 1,
          completed: true,
        }],
      },
      sessionData: { lastWorkActivity: miningAct },
    });
    let resolveSeed;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      resolveSeed = () => resolve({
        json: () => Promise.resolve({
          'mine-iron': { inventoryChanges: { ironOre: 1 } },
        }),
      });
    })));
    await import('../src/background.js');
    chrome.notifications.create.mockClear();

    const alarmResult = fireAlarm('goal-nag:ore');
    expect(chrome.notifications.create).not.toHaveBeenCalled();
    resolveSeed();
    await alarmResult;

    expect(chrome.notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^mm-goal-nag-/),
      expect.objectContaining({ message: 'Iron Ore is complete — switch activities or remove this goal.' })
    );
    const statusResponse = sendRuntimeMessage({ type: 'GET_STATUS' });
    expect(statusResponse.mock.calls[0][0].goalNagDebug.events).toContainEqual(
      expect.objectContaining({ type: 'alarm-fired', waitedForStartup: true })
    );
  });

  it('stops reminding after the completed goal is removed', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': { inventoryChanges: { ironOre: 1 } },
      },
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'ore', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 1 }],
    });
    sendServerUpdate({ me: { inventory: { ironOre: [0, 1] } } });

    chrome.alarms.clear.mockClear();
    sendRuntimeMessage({ type: 'SET_GOALS', goals: [] });

    expect(chrome.alarms.clear).toHaveBeenCalledWith('goal-nag:ore');
    chrome.notifications.create.mockClear();
    await fireAlarm('goal-nag:ore');
    expect(chrome.notifications.create).not.toHaveBeenCalled();
  });

  it('stops reminding after the user changes to an unrelated activity', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': { inventoryChanges: { ironOre: 1 } },
        'mine-coal': { inventoryChanges: { coal: 1 } },
      },
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          inventory: { ironOre: 0, coal: 0 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'ore', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 1 }],
    });
    sendServerUpdate({ me: { inventory: { ironOre: [0, 1] } } });
    sendServerUpdate({
      me: {
        activity: [
          { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          { skill: 'mining', activity: 'mine-coal', remaining: 1 },
        ],
      },
    });

    expect(chrome.alarms.clear).toHaveBeenCalledWith('goal-nag:ore');
    chrome.notifications.create.mockClear();
    chrome.alarms.create.mockClear();
    await fireAlarm('goal-nag:ore');

    expect(chrome.notifications.create).not.toHaveBeenCalled();
    expect(chrome.alarms.create).not.toHaveBeenCalled();
  });

  it('sends a test notification through the message router', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();

    const respond = sendRuntimeMessage({ type: 'TEST_NOTIFICATION' });

    expect(chrome.notifications.create).toHaveBeenCalledWith(
      expect.stringMatching(/^mm-test-/),
      expect.objectContaining({
        title: 'Microscape Minion',
        message: 'Test notification received!',
      })
    );
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({
      ok: true,
      notificationId: expect.stringMatching(/^mm-test-/),
    }));
  });

  it('does not send a test notification while notifications are muted', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    sendRuntimeMessage({ type: 'SET_NOTIFICATIONS_ENABLED', enabled: false });
    chrome.notifications.create.mockClear();

    const respond = sendRuntimeMessage({ type: 'TEST_NOTIFICATION' });

    expect(chrome.notifications.create).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith({ ok: false, reason: 'disabled' });
  });

  it('uses warmed observed accumulation rate for material goal ETA', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': {
          durationMs: 32000,
          xpPerCycle: 10,
          inventoryChanges: { ironOre: 1 },
        },
      },
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          exp: { mining: 0 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'iron-goal', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 200 }],
    });

    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { inventory: { ironOre: [0, 1] } } });

    vi.setSystemTime(61_000);
    const warmingStatus = __test.buildStatus();
    expect(warmingStatus.goalStatuses[0].eta.rateBased).toBeFalsy();
    expect(warmingStatus.goalStatuses[0].warmupRemainingMs).toBe(240_000);

    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { inventory: { ironOre: [1, 5] } } });

    const status = __test.buildStatus();

    expect(status.etaDebugLogVersion).toBe(1);
    expect(status.goalStatuses[0].count).toBe(5);
    expect(status.goalStatuses[0].eta).toMatchObject({
      rateBased: true,
      sampleCount: 2,
      bankTrips: 7,
      bankOverheadMs: 350_000,
      totalMs: 14_975_000,
    });
    expect(status.goalStatuses[0].warmupRemainingMs).toBe(0);
    expect(status.etaDebugLog[0]).toMatchObject({
      phase: 'active',
      goal: {
        itemId: 'ironOre',
        currentCount: 5,
        model: 'rate',
        etaMs: 14_975_000,
        samples: {
          source: 'inventoryChanges',
          count: 2,
          wallSpanMs: 300_000,
          workSpanMs: 300_000,
        },
      },
      bank: {
        lootBagItems: 0,
        triggerItemCount: 25,
      },
    });
  });

  it('preserves warmed goal rate samples when updating the same goal item', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'mine-iron': {
          durationMs: 32000,
          xpPerCycle: 10,
          inventoryChanges: { ironOre: 1 },
        },
      },
      state: {
        me: {
          activity: { skill: 'mining', activity: 'mine-iron', remaining: 1 },
          exp: { mining: 0 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'iron-goal', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 200 }],
    });

    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { inventory: { ironOre: [0, 1] } } });
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { inventory: { ironOre: [1, 5] } } });

    expect(__test.buildStatus().goalStatuses[0]).toMatchObject({
      warmupRemainingMs: 0,
      eta: {
        rateBased: true,
        sampleCount: 2,
      },
    });

    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'iron-goal', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 250 }],
    });

    expect(__test.buildStatus().goalStatuses[0]).toMatchObject({
      goal: { targetCount: 250 },
      warmupRemainingMs: 0,
      eta: {
        rateBased: true,
        sampleCount: 2,
      },
    });
  });

  it('does not double-count mirrored inventory and loot bag goal progress', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    const miningAct = { skill: 'mining', activity: 'mine-iron', remaining: 1 };
    __test.setTestState({
      activityDefs: {
        'mine-iron': {
          durationMs: 32000,
          xpPerCycle: 10,
          inventoryChanges: { ironOre: 1 },
        },
      },
      state: {
        me: {
          activity: miningAct,
          exp: { mining: 0 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
      lastWorkAct: miningAct,
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'iron-goal', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 20 }],
    });

    vi.setSystemTime(1_000);
    sendServerUpdate({
      me: {
        inventory: { ironOre: [0, 1] },
        lootBag: { ironOre: [1] },
      },
    });

    let status = __test.buildStatus();
    expect(status.goalStatuses[0].count).toBe(1);

    vi.setSystemTime(301_000);
    sendServerUpdate({
      me: {
        inventory: { ironOre: [1, 5] },
        lootBag: { ironOre: [1, 5] },
      },
    });

    status = __test.buildStatus();
    expect(status.goalStatuses[0].count).toBe(5);
    expect(status.goalStatuses[0].eta.sampleCount).toBe(2);

    vi.setSystemTime(335_000);
    sendServerUpdate({
      me: {
        activity: [miningAct, { type: 'banking' }],
        lootBag: { ironOre: [5, 0] },
      },
    });

    status = __test.buildStatus();
    expect(status.goalStatuses[0].count).toBe(5);

    vi.setSystemTime(360_000);
    sendServerUpdate({
      me: {
        activity: [{ type: 'banking' }, miningAct],
        inventory: { ironOre: [5, 6] },
        lootBag: { ironOre: [0, 1] },
      },
    });

    status = __test.buildStatus();
    expect(status.goalStatuses[0].count).toBe(6);
  });

  it('holds remaining stable across a bank trip (high-water mark)', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    const miningAct = { skill: 'mining', activity: 'mine-iron', remaining: 1 };
    __test.setTestState({
      activityDefs: {
        'mine-iron': {
          durationMs: 32000,
          xpPerCycle: 10,
          inventoryChanges: { ironOre: 1 },
        },
      },
      state: {
        me: {
          activity: miningAct,
          exp: { mining: 0 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
      lastWorkAct: miningAct,
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'iron-goal', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 200 }],
    });

    // Mine 10 ores over 5 minutes (past warmup) — activity stays mining
    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { lootBag: { ironOre: [5] } } });
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { lootBag: { ironOre: [5, 10] } } }); // hwm = 10

    // Bank trip simulation: count drops while in banking (non-work) activity
    vi.setSystemTime(335_000);
    sendServerUpdate({ me: { activity: [miningAct, { type: 'banking' }], lootBag: { ironOre: [10, 0] } } });
    vi.setSystemTime(345_000);
    // Return to mining with 2 new ores — activity back to work
    sendServerUpdate({ me: { activity: [{ type: 'banking' }, miningAct], lootBag: { ironOre: [2] } } });

    // Remaining should use high-water mark (10), not live count (2).
    // ETA = (200 - 10) = 190 remaining, not inflated (200 - 2) = 198.
    const status = __test.buildStatus();
    expect(status.goalStatuses[0].count).toBe(2);  // live inventory+lootBag shown to user
    // hwm-based ETA: 190 cycles × 32000ms + 7 bank trips × 50000ms = 6,430,000ms
    // live-count ETA: 198 cycles × 32000ms + 7 bank trips × 50000ms = 6,686,000ms
    // Verify we're using hwm (190 remaining), not the inflated live count (198 remaining)
    expect(status.goalStatuses[0].eta.totalMs).toBeLessThan(198 * 32_000 + 7 * 50_000); // < live-count ETA
    expect(status.goalStatuses[0].eta.totalMs).toBeGreaterThan(185 * 32_000);            // clearly non-zero
  });

  it('lowers high-water mark when goal item is consumed as crafting material', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    const makeGlassAct = { skill: 'crafting', activity: 'make-molten-glass', remaining: 1 };
    const craftVialAct = { skill: 'crafting', activity: 'craft-vial', remaining: 1 };
    __test.setTestState({
      activityDefs: {
        'make-molten-glass': {
          durationMs: 18_000,
          xpPerCycle: 20,
          inventoryChanges: { sand: -1, sodaAsh: -1, moltenGlass: 1 },
        },
        'craft-vial': {
          durationMs: 14_000,
          xpPerCycle: 18,
          inventoryChanges: { moltenGlass: -1, vial: 1 },
        },
      },
      state: {
        me: {
          activity: makeGlassAct,
          exp: { crafting: 0 },
          inventory: { moltenGlass: 0 },
          lootBag: {},
        },
      },
      lastWorkAct: makeGlassAct,
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'glass-goal', itemName: 'Molten Glass', itemId: 'moltenGlass', targetCount: 100 }],
    });

    // Craft 100 molten glass — HWM reaches target
    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { lootBag: { moltenGlass: [50] } } }); // hwm = 50
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { lootBag: { moltenGlass: [50, 100] } } }); // hwm = 100

    // Goal should appear done from ETA perspective (remaining = 0)
    let status = __test.buildStatus();
    expect(status.goalStatuses[0].eta).toBe(0);

    // Switch to crafting vials, which consumes molten glass (work → work)
    vi.setSystemTime(310_000);
    sendServerUpdate({
      me: {
        activity: [makeGlassAct, craftVialAct],
        lootBag: { moltenGlass: [100, 94] },
      },
    });

    // HWM should now be lowered to 94 (consumption, not banking)
    // Return to making glass — ETA should reflect remaining = 100 - 94 = 6, not 0
    vi.setSystemTime(320_000);
    sendServerUpdate({
      me: {
        activity: [craftVialAct, makeGlassAct],
        lootBag: { moltenGlass: [94] },
      },
    });
    status = __test.buildStatus();
    expect(status.goalStatuses[0].count).toBe(94);
    // ETA must be non-zero (goal not falsely complete)
    expect(status.goalStatuses[0].eta).not.toBe(0);
    expect(status.goalStatuses[0].eta).not.toBeNull();
    expect(status.goalStatuses[0].eta.totalMs).toBeGreaterThan(0);
  });

  it('does not charge an extra bank trip when travel/banking is already in progress', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    const smeltAct = { skill: 'smithing', activity: 'smelt-iron', remaining: 1 };
    __test.setTestState({
      activityDefs: {
        'smelt-iron': {
          durationMs: 30_000,
          xpPerCycle: 12,
          inventoryChanges: { ironBar: 1 },
        },
      },
      state: {
        me: {
          activity: smeltAct,
          exp: { smithing: 0 },
          inventory: { ironBar: 34 },
          lootBag: {},
        },
      },
      lastWorkAct: smeltAct,
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'bar-goal', itemName: 'Iron Bar', itemId: 'ironBar', targetCount: 55 }],
    });

    // Before banking: lootBag empty, 21 bars remaining.
    // generatedItems=21, freeSlotsBeforeFirstTrip=25 → 21≤25 → bankTrips=0
    const etaBefore = __test.buildStatus().goalStatuses[0].eta;
    expect(etaBefore.bankTrips).toBe(0);
    const totalMsBefore = etaBefore.totalMs;

    // Loot bag fills with other items (not ironBar) and banking starts.
    // The current trip is in progress — must NOT add an extra bankTripMs.
    sendServerUpdate({
      me: {
        activity: [smeltAct, { type: 'banking' }],
        lootBag: { ironOre: [0, 25] },
      },
    });
    const etaDuring = __test.buildStatus().goalStatuses[0].eta;
    expect(etaDuring.bankTrips).toBe(0);
    expect(etaDuring.totalMs).toBe(totalMsBefore);

    // Banking completes: loot bag cleared, back to smelting.
    sendServerUpdate({
      me: {
        activity: [{ type: 'banking' }, smeltAct],
        lootBag: { ironOre: [25, 0] },
      },
    });
    const etaAfter = __test.buildStatus().goalStatuses[0].eta;
    expect(etaAfter.bankTrips).toBe(0);
    expect(etaAfter.totalMs).toBe(totalMsBefore);
  });

  it('keeps goals across activity changes and only estimates related goals', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    const miningAct = { skill: 'mining', activity: 'mine-iron', remaining: 1 };
    const smeltAct = { skill: 'smithing', activity: 'smelt-iron', remaining: 1 };
    __test.setTestState({
      activityDefs: {
        'mine-iron': {
          durationMs: 32_000,
          xpPerCycle: 10,
          inventoryChanges: { ironOre: 1 },
        },
        'smelt-iron': {
          durationMs: 30_000,
          xpPerCycle: 12,
          inventoryChanges: { ironBar: 1 },
        },
      },
      state: {
        me: {
          activity: miningAct,
          exp: { mining: 0 },
          inventory: { ironOre: 5, ironBar: 0 },
          lootBag: {},
        },
      },
      lastWorkAct: miningAct,
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'iron-goal', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 20 }],
    });

    sendServerUpdate({
      me: {
        activity: [miningAct, { type: 'banking' }],
      },
    });
    expect(__test.buildStatus().goalStatuses[0]).toMatchObject({
      goal: { itemId: 'ironOre' },
      relatedToActivity: true,
    });

    sendServerUpdate({
      me: {
        activity: [{ type: 'banking' }, smeltAct],
      },
    });
    expect(__test.buildStatus().goalStatuses[0]).toMatchObject({
      goal: { itemId: 'ironOre' },
      relatedToActivity: false,
      eta: null,
    });
  });

  it('clears goal rate samples when banked count slips below last sample (missed banking transition)', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    const miningAct = { skill: 'mining', activity: 'mine-iron', remaining: 1 };
    __test.setTestState({
      activityDefs: {
        'mine-iron': {
          durationMs: 32000,
          xpPerCycle: 10,
          inventoryChanges: { ironOre: 1 },
        },
      },
      state: {
        me: {
          activity: miningAct,
          exp: { mining: 0 },
          inventory: { ironOre: 0 },
          lootBag: {},
        },
      },
      lastWorkAct: miningAct,
    });
    sendRuntimeMessage({
      type: 'SET_GOALS',
      goals: [{ id: 'iron-goal', itemName: 'Iron Ore', itemId: 'ironOre', targetCount: 200 }],
    });

    // Mine 10 ores past warmup → 2 samples pushed with values 5 and 10
    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { lootBag: { ironOre: [5] } } });
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { lootBag: { ironOre: [5, 10] } } });

    // Bank trip: count drops to 0 during non-work (banking) activity —
    // the existing newCount<prevCount clear branch is skipped because both
    // prevAct and newAct resolve to non-work IDs on the banking→travel tick.
    vi.setSystemTime(335_000);
    sendServerUpdate({ me: { activity: [miningAct, { type: 'banking' }], lootBag: { ironOre: [10, 0] } } });
    vi.setSystemTime(345_000);
    sendServerUpdate({ me: { activity: [{ type: 'banking' }, { type: 'travel' }] } });
    vi.setSystemTime(355_000);
    // Return to mining — activity becomes work again; lootBag still 0
    sendServerUpdate({ me: { activity: [{ type: 'travel' }, miningAct] } });

    // First ore after bank trip: count = 1, which is below last sample value (10).
    // The monotonic check should clear stale samples so a bad rate isn't used.
    vi.setSystemTime(360_000);
    sendServerUpdate({ me: { lootBag: { ironOre: [1] } } });

    const status = __test.buildStatus();
    // Only 1 post-reset sample → rate warmup not met → cycle-fallback, not rate model
    expect(status.goalStatuses[0].eta.rateBased).toBeFalsy();
  });

  it('uses warmed observed consumption rate for material runout ETA', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'make-soft-clay': {
          durationMs: 16000,
          inventoryChanges: { clay: -1, softClay: 1 },
        },
      },
      state: {
        me: {
          activity: { skill: 'crafting', activity: 'make-soft-clay', remaining: 1 },
          inventory: { clay: 100 },
          lootBag: {},
        },
      },
    });

    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { inventory: { clay: [100, 99] } } });
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { inventory: { clay: [99, 89] } } });

    expect(__test.buildStatus().runoutStatus).toMatchObject({
      itemId: 'clay',
      totalMaterial: 89,
      rateBased: true,
      runoutSampleCount: 2,
      bankTrips: 3,
      bankOverheadMs: 150_000,
      etaMs: 2_820_000,
    });
  });

  it('uses warmed observed XP rate for skill ETA', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: { 'bury-bones': pietyDef },
      state: {
        me: {
          activity: { skill: 'piety', activity: 'bury-bones', remaining: 1 },
          exp: { piety: 0 },
          inventory: { bones: 100 },
          lootBag: {},
        },
      },
    });

    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { exp: { piety: [0, 10] } } });
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { exp: { piety: [10, 50] } } });

    expect(__test.buildStatus().skillLevelStatus).toMatchObject({
      skill: 'piety',
      currentXp: 50,
      observedXpPerMs: 40 / 300_000,
    });
    expect(__test.buildStatus().skillLevelStatus.etas[0]).toMatchObject({
      targetLevel: 2,
      xpNeeded: 780,
      bankTrips: 14,
      bankOverheadMs: 700_000,
      etaMs: 6_550_000,
    });
  });

  it('uses warmed observed burn rate for combat consumables and resets on refill', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'fight-rat': {
          durationMs: 12000,
          inventoryChanges: {},
          dropItems: { ratTail: 1 },
        },
      },
      state: {
        me: {
          activity: { combatSkill: 'attack', activity: 'fight-rat', mob: 'rat' },
          inventory: { potion: 10 },
          lootBag: {},
        },
      },
    });

    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { inventory: { potion: [10, 9] } } });
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { inventory: { potion: [9, 7] } } });

    expect(__test.buildStatus().combatConsumables).toEqual([
      { itemId: 'potion', currentCount: 7, etaMs: 1_050_000, sampleCount: 2 },
    ]);

    vi.setSystemTime(302_000);
    sendServerUpdate({ me: { inventory: { potion: [7, 20] } } });

    expect(__test.buildStatus().combatConsumables).toBeNull();
  });

  it('does not track inventory drops on the combat-to-banking transition as consumables', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    const combatAct = { combatSkill: 'attack', activity: 'fight-rat', mob: 'rat' };
    __test.setTestState({
      activityDefs: {
        'fight-rat': {
          durationMs: 12000,
          inventoryChanges: {},
          dropItems: {},
        },
      },
      state: {
        me: {
          activity: combatAct,
          inventory: { armor: 1 },
          lootBag: {},
        },
      },
    });

    // Transition to banking — armor is deposited (inventory drops). This should
    // NOT be recorded as consumable use because the drop is a bank deposit.
    vi.setSystemTime(1_000);
    sendServerUpdate({
      me: {
        activity: [combatAct, { type: 'banking' }],
        inventory: { armor: [1, 0] },
      },
    });

    expect(__test.buildStatus().combatConsumables).toBeNull();
  });

  it('fires a runout notification when a watched consumable hits 0', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'fight-rat': {
          durationMs: 12000,
          inventoryChanges: {},
          dropItems: { ratTail: 1 },
        },
      },
      state: {
        me: {
          activity: { combatSkill: 'attack', activity: 'fight-rat', mob: 'rat' },
          inventory: { potion: 2 },
          lootBag: {},
        },
      },
    });
    sendRuntimeMessage({ type: 'SET_CONSUMABLE_NOTIFY', itemId: 'potion' });

    const spy = vi.spyOn(chrome.notifications, 'create');
    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { inventory: { potion: [2, 0] } } });

    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0][1]).toMatchObject({
      title: 'Microscape: Out of supplies!',
      message: 'Potion ran out.',
    });

    // Should not fire again on subsequent ticks at 0
    spy.mockClear();
    vi.setSystemTime(3_000);
    sendServerUpdate({ me: { inventory: { potion: [0] } } });
    expect(spy).not.toHaveBeenCalled();
  });

  it('hides combat consumables that are depleted (currentCount === 0)', async () => {
    const { __test } = await loadBackground();
    vi.useFakeTimers();
    __test.resetTestState();
    __test.setTestState({
      activityDefs: {
        'fight-rat': {
          durationMs: 12000,
          inventoryChanges: {},
          dropItems: { ratTail: 1 },
        },
      },
      state: {
        me: {
          activity: { combatSkill: 'attack', activity: 'fight-rat', mob: 'rat' },
          inventory: { potion: 2 },
          lootBag: {},
        },
      },
    });

    vi.setSystemTime(1_000);
    sendServerUpdate({ me: { inventory: { potion: [2, 1] } } });
    vi.setSystemTime(301_000);
    sendServerUpdate({ me: { inventory: { potion: [1, 0] } } });

    // Item is at 0 — should not appear even though samples exist
    expect(__test.buildStatus().combatConsumables).toBeNull();
  });
});

describe('SET_GAME_QUEUE', () => {
  let __test;
  let storageSet;

  beforeEach(async () => {
    storageSet = vi.fn();
    ({ __test } = await loadBackground({ storageSet }));
    __test.resetTestState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Sets up a member state directly (bypassing applyPatch, which can't represent
  // array values cleanly in delta format) and sends a dummy __mm frame to set
  // the tab ID so SET_GAME_QUEUE doesn't reject with not-connected.
  function setMemberStateDirectly({ activityQueue = [], activityQueueRunning = false } = {}) {
    __test.setTestState({
      state: {
        meta: { isMember: true },
        me: { inventory: {}, lootBag: {}, activityQueue, activityQueueRunning, fallbackStep: null },
      },
    });
    sendRuntimeMessage({ __mm: true, direction: 'server', frame: { event: 'update', args: [{}] } });
  }

  it('refuses when not connected (no tab)', () => {
    __test.setTestState({ state: { meta: { isMember: true }, me: { activityQueue: [] } } });
    const respond = sendRuntimeMessage({ type: 'SET_GAME_QUEUE', steps: [{ type: 'skill' }] });
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ ok: false, reason: 'not-connected' }));
  });

  it('refuses when not a member', () => {
    __test.setTestState({ state: { meta: { isMember: false }, me: { activityQueue: [] } } });
    sendRuntimeMessage({ __mm: true, direction: 'server', frame: { event: 'update', args: [{}] } });
    const respond = sendRuntimeMessage({ type: 'SET_GAME_QUEUE', steps: [{ type: 'skill' }] });
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ ok: false, reason: 'not-member' }));
  });

  it('refuses when steps array is empty', () => {
    setMemberStateDirectly();
    const respond = sendRuntimeMessage({ type: 'SET_GAME_QUEUE', steps: [] });
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ ok: false, reason: 'no-steps' }));
  });

  it('emits stop → removes → adds → start in order', async () => {
    vi.useFakeTimers();
    setMemberStateDirectly({
      activityQueue: [{ type: 'skill' }],
      activityQueueRunning: true,
    });
    const steps = [
      { type: 'skill', zone: 'z1', skill: 'cooking', activity: 'cook-shrimp', stop: { kind: 'items', itemId: 'shrimpMeat', goal: 10, op: 'gte' } },
    ];
    sendRuntimeMessage({ type: 'SET_GAME_QUEUE', steps, autoStart: true });
    // Advance past all inter-emit delays
    await vi.runAllTimersAsync();

    const sentMessages = chrome.tabs.sendMessage.mock.calls.map(c => c[1].payload?.type);
    expect(sentMessages).toEqual([
      'stop-activity',
      'activity-queue-remove',
      'activity-queue-add',
      'activity-queue-start',
    ]);
  });

  it('does not emit stop-activity when queue is not running', async () => {
    vi.useFakeTimers();
    setMemberStateDirectly({ activityQueue: [], activityQueueRunning: false });
    sendRuntimeMessage({ type: 'SET_GAME_QUEUE', steps: [{ type: 'skill', zone: 'z1' }], autoStart: false });
    await vi.runAllTimersAsync();

    const sentTypes = chrome.tabs.sendMessage.mock.calls.map(c => c[1].payload?.type);
    expect(sentTypes).not.toContain('stop-activity');
    expect(sentTypes).toContain('activity-queue-add');
  });

  it('does not emit activity-queue-start when autoStart is false', async () => {
    vi.useFakeTimers();
    setMemberStateDirectly();
    sendRuntimeMessage({ type: 'SET_GAME_QUEUE', steps: [{ type: 'skill', zone: 'z1' }], autoStart: false });
    await vi.runAllTimersAsync();

    const sentTypes = chrome.tabs.sendMessage.mock.calls.map(c => c[1].payload?.type);
    expect(sentTypes).not.toContain('activity-queue-start');
  });
});

describe('zone preference recording', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('records zone preferences from observed work activities but not travel', async () => {
    const storageSet = vi.fn();
    const { __test } = await loadBackground({ storageSet });
    __test.resetTestState();
    __test.setTestState({
      activityDefs: { 'cook-shrimp': { entity: 'fire', inventoryChanges: {}, level: 1, xpPerCycle: 30, durationMs: 18000 } },
      state: { meta: {}, me: { inventory: {}, lootBag: {} } },
    });

    // Observe a cooking activity in Kitchen zone
    sendServerUpdate({ me: { activity: { skill: 'cooking', activity: 'cook-shrimp', zone: 'kitchen', remaining: 1 } } });

    const prefs = __test.buildStatus().learnedZonePreferences;
    expect(prefs.byActivityId['cook-shrimp']).toBe('kitchen');
    expect(prefs.byEntityId['fire']).toBe('kitchen');
  });

  it('does not record zone preferences for travel', async () => {
    const { __test } = await loadBackground();
    __test.resetTestState();
    __test.setTestState({
      state: { meta: {}, me: { inventory: {}, lootBag: {} } },
    });

    sendServerUpdate({ me: { activity: { type: 'travel', destination: { map: 'town' } } } });

    const prefs = __test.buildStatus().learnedZonePreferences;
    expect(Object.keys(prefs.byActivityId)).toHaveLength(0);
    expect(Object.keys(prefs.byEntityId)).toHaveLength(0);
  });
});

describe('CANCEL_GAME_QUEUE mid-operation', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('cancels an in-flight SET_GAME_QUEUE and responds with cancelled', async () => {
    vi.useFakeTimers();
    const storageSet = vi.fn();
    const { __test } = await loadBackground({ storageSet });
    __test.resetTestState();
    __test.setTestState({
      state: {
        meta: { isMember: true },
        me: { inventory: {}, lootBag: {}, activityQueue: [{ type: 'skill' }], activityQueueRunning: true, fallbackStep: null },
      },
    });
    // Set tab ID by sending a dummy __mm frame
    sendRuntimeMessage({ __mm: true, direction: 'server', frame: { event: 'update', args: [{}] } });

    const steps = [{ type: 'skill', zone: 'z1', skill: 'cooking', activity: 'cook-shrimp', stop: { kind: 'items', itemId: 'shrimpMeat', goal: 10, op: 'gte' } }];
    const queueRespond = sendRuntimeMessage({ type: 'SET_GAME_QUEUE', steps, autoStart: true });

    // Cancel before the operation completes
    sendRuntimeMessage({ type: 'CANCEL_GAME_QUEUE' });

    await vi.runAllTimersAsync();

    expect(queueRespond).toHaveBeenCalledWith(expect.objectContaining({ ok: false, reason: 'cancelled' }));
  });
});

describe('SET_ZONE_PREFERENCE', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('updates learnedZonePreferences and responds ok', async () => {
    const storageSet = vi.fn();
    const { __test } = await loadBackground({ storageSet });
    __test.resetTestState();

    const respond = sendRuntimeMessage({ type: 'SET_ZONE_PREFERENCE', activityId: 'cook-shrimp', entityId: 'fire', zoneId: 'kitchen' });

    expect(respond).toHaveBeenCalledWith({ ok: true });
    const prefs = __test.buildStatus().learnedZonePreferences;
    expect(prefs.byActivityId['cook-shrimp']).toBe('kitchen');
    expect(prefs.byEntityId['fire']).toBe('kitchen');
  });

  it('does not call storage.local.set when the preference is unchanged', async () => {
    const storageSet = vi.fn();
    const { __test } = await loadBackground({ storageSet });
    __test.resetTestState();
    __test.setTestState({
      learnedZonePreferences: { byActivityId: { 'cook-shrimp': 'kitchen' }, byEntityId: { fire: 'kitchen' } },
    });

    storageSet.mockClear();
    sendRuntimeMessage({ type: 'SET_ZONE_PREFERENCE', activityId: 'cook-shrimp', entityId: 'fire', zoneId: 'kitchen' });

    // mergeZonePreference returns the same reference when nothing changed — saveZonePreferences should not be called
    const prefsCalls = storageSet.mock.calls.filter(c => 'learnedZonePreferences' in (c[0] ?? {}));
    expect(prefsCalls).toHaveLength(0);
  });
});
