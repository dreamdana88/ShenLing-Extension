import assert from 'node:assert/strict';
import test from 'node:test';

import { CHAT_STATE_KEY, MODULE_NAME } from '../src/constants.js';
import { markChatScopeChanged, resetChatScopeEpochForTests } from '../src/core/chat-scope.js';
import { getAssistantMessageContentFingerprint } from '../src/core/message-fingerprint.js';
import {
  getChatState,
  getConfirmedSummaryTasks,
  getCurrentChatIdentity,
  saveChatState,
} from '../src/core/settings.js';
import { assertGrandMemoryContent, forceGrandMemoryRange } from '../src/core/summary.js';
import { configureCaptureWorkflow } from '../src/features/memoir/runtime.js';
import { runCaptureGeneration } from '../src/features/memoir/capture-generation.js';
import {
  bindPlotOutlinePanelEvents,
  configurePlotOutlinePanel,
} from '../src/features/plot-outline/panel.js';
import {
  calculateSafeArchiveTo,
  createTotalGrandMemoryPlan,
  processAutoGrandMemory,
} from '../src/features/summary/archive.js';
import { clearSummaryWriteIgnored } from '../src/features/summary/state.js';
import { createConfirmedEffectsCoordinator } from '../src/features/summary/confirmed-effects.js';
import {
  bindSummaryPanelEvents,
  configureSummaryPanel,
} from '../src/features/summary/panel.js';
import { configureSummaryWorkflow } from '../src/features/summary/runtime.js';

function createTask(overrides = {}) {
  return {
    taskKey: 'task-1',
    chatIdentity: 'chat-a',
    originalMessageId: 2,
    assistantFingerprint: '7:1',
    selectedSwipeId: 0,
    confirmingUserMessageId: 3,
    confirmingUserFingerprint: '1:2',
    status: 'SUMMARIZED',
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ...overrides,
  };
}

function createRealContext({ characterId = 'char-a', chatId = 'chat-a', chat = [], summary = {}, extraChatState = {} } = {}) {
  return {
    characterId,
    chatId,
    name1: '用户',
    name2: '角色',
    chat,
    extensionSettings: {
      [MODULE_NAME]: {
        enabled: true,
        generation: { backgroundStreamingEnabled: false },
        api: { mode: 'main_api', activeProfileId: 'default', profiles: [] },
        modules: {
          summary: {
            enabled: true,
            includeUserInput: false,
            autoGrandMemoryEnabled: true,
            grandMemoryInterval: 1,
            autoTotalGrandMemoryEnabled: false,
          },
          memoir: { enabled: false, apiMode: 'main_api' },
        },
      },
    },
    chatMetadata: {
      [CHAT_STATE_KEY]: {
        summary: {
          runningTask: 'none',
          memoryCountSinceArchive: 0,
          memoryCountedMessageIds: [],
          processedMessageFingerprints: {},
          archiveRecords: [],
          confirmedTasks: [],
          lastError: '',
          ...summary,
        },
        ...extraChatState,
      },
    },
    saveMetadataDebounced: () => {},
    saveSettingsDebounced: () => {},
    saveChat: async () => {},
  };
}

async function withMockGlobals(overrides, run) {
  const keys = Object.keys(overrides);
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  const previousConsoleLog = console.log;
  const previousConsoleWarn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
  try {
    return await run();
  } finally {
    console.log = previousConsoleLog;
    console.warn = previousConsoleWarn;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
}

function createMiniElement(initial = {}) {
  const listeners = new Map();
  return {
    value: '',
    disabled: false,
    dataset: {},
    ...initial,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      const event = { currentTarget: this, target: this };
      for (const fn of listeners.get('click') || []) fn(event);
    },
  };
}

function createPanelRootStub(elements = {}, allElements = {}) {
  return {
    classList: { contains: () => false },
    querySelector: selector => elements[selector] || null,
    querySelectorAll: selector => allElements[selector] || (elements[selector] ? [elements[selector]] : []),
  };
}

// ── 1.1 Production getChatState / saveChatState confirmed-effects persistence ──

test('1.1 production getChatState persists SUCCEEDED, SKIPPED, FAILED, metadata replacement, and archive pruning', async () => {
  let current = createRealContext({
    summary: { confirmedTasks: [createTask()] },
  });
  let saveCalls = 0;
  current.saveMetadataDebounced = () => { saveCalls += 1; };

  await withMockGlobals({
    SillyTavern: { getContext: () => current },
    window: globalThis,
  }, async () => {
    const calls = [];
    const coordinator = createConfirmedEffectsCoordinator({
      getChatState,
      saveChatState,
      getChatIdentity: getCurrentChatIdentity,
      getGlobalSettings: () => current.extensionSettings[MODULE_NAME],
      formatTimestamp: () => '2026-12-14T00:01:00.000Z',
      defer: () => {},
      getTaskMemory: () => '<memory>已确认</memory>',
      isEffectEnabled: () => true,
      runEffect: async name => {
        calls.push(name);
        if (name === 'affection') {
          // Simulate host replacing chatMetadata during async work.
          current.chatMetadata = structuredClone(current.chatMetadata);
        }
      },
      runAutoGrandMemory: async () => {},
      logEffectFailure: () => {},
    });

    coordinator.scheduleConfirmedEffects('task-1');
    await coordinator.drainConfirmedEffects();
    await coordinator.drainConfirmedEffects();

    assert.deepEqual(calls, ['emotion', 'affection', 'plot']);
    assert.ok(saveCalls > 0);
    const persisted = getConfirmedSummaryTasks(getChatState())[0];
    assert.deepEqual(persisted.effects, {
      emotion: 'SUCCEEDED',
      affection: 'SUCCEEDED',
      plot: 'SUCCEEDED',
    });

    // After archiving past originalMessageId=2, terminal task is pruned cleanly.
    const state = getChatState();
    const queueRef = state.summary.confirmedTasks;
    state.summary.archiveRecords.push({ summaryMessageId: 4, archiveFrom: 0, archiveTo: 2 });
    assert.equal(getConfirmedSummaryTasks(getChatState()).length, 0);
    assert.strictEqual(getChatState().summary.confirmedTasks, queueRef);

    // Disabled effects persist SKIPPED and do not revive when re-enabled.
    current = createRealContext({ summary: { confirmedTasks: [createTask({ taskKey: 'task-skip' })] } });
    let enabled = false;
    const skipCalls = [];
    const skipCoordinator = createConfirmedEffectsCoordinator({
      getChatState,
      saveChatState,
      getChatIdentity: getCurrentChatIdentity,
      getGlobalSettings: () => current.extensionSettings[MODULE_NAME],
      formatTimestamp: () => '2026-12-14T00:02:00.000Z',
      defer: () => {},
      getTaskMemory: () => '<memory>已确认</memory>',
      isEffectEnabled: () => enabled,
      runEffect: async name => { skipCalls.push(name); },
      runAutoGrandMemory: async () => {},
      logEffectFailure: () => {},
    });
    skipCoordinator.scheduleConfirmedEffects('task-skip');
    await skipCoordinator.drainConfirmedEffects();
    enabled = true;
    await skipCoordinator.drainConfirmedEffects();
    assert.deepEqual(skipCalls, []);
    assert.deepEqual(getConfirmedSummaryTasks(getChatState())[0].effects, {
      emotion: 'SKIPPED',
      affection: 'SKIPPED',
      plot: 'SKIPPED',
    });

    // Failed effect persists FAILED + safe reason code and is NOT pruned by archive boundary.
    current = createRealContext({ summary: { confirmedTasks: [createTask({ taskKey: 'task-fail' })] } });
    const failCoordinator = createConfirmedEffectsCoordinator({
      getChatState,
      saveChatState,
      getChatIdentity: getCurrentChatIdentity,
      getGlobalSettings: () => current.extensionSettings[MODULE_NAME],
      formatTimestamp: () => '2026-12-14T00:03:00.000Z',
      defer: () => {},
      getTaskMemory: () => '<memory>已确认</memory>',
      isEffectEnabled: () => true,
      runEffect: async name => {
        if (name === 'affection') throw new Error('boom');
      },
      runAutoGrandMemory: async () => {},
      logEffectFailure: () => {},
    });
    failCoordinator.scheduleConfirmedEffects('task-fail');
    await failCoordinator.drainConfirmedEffects();
    const failedState = getChatState();
    const failedTask = getConfirmedSummaryTasks(failedState)[0];
    assert.equal(failedTask.effects.emotion, 'SUCCEEDED');
    assert.equal(failedTask.effects.affection, 'FAILED');
    assert.equal(failedTask.effects.plot, 'SUCCEEDED');
    assert.equal(failedTask.effectReasonCodes.affection, 'CONFIRMED_EFFECT_FAILED');
    failedState.summary.archiveRecords.push({ summaryMessageId: 4, archiveFrom: 0, archiveTo: 2 });
    assert.equal(getConfirmedSummaryTasks(getChatState()).length, 1);
  });
});

// ── 1.2 Empty grand memory rejection ──

test('1.2 assertGrandMemoryContent and forceGrandMemoryRange reject empty shells and accept prose', () => {
  const invalidSamples = [
    '',
    '   \n\t  ',
    '<grand_memory></grand_memory>',
    '<grand_memory>\n[volume:1-5]\n</grand_memory>',
    '<grand_memory>\n[volume:1-5]\n[emotion_changed:true]\n[emotion:角色|信任]\n</grand_memory>',
    '<grand_memory>\n[volume:1-5]\n[plot:  | ]\n</grand_memory>',
  ];
  for (const sample of invalidSamples) {
    assert.throws(() => assertGrandMemoryContent(sample), /缺少有效正文/);
    assert.throws(() => forceGrandMemoryRange(sample, 1, 5), /缺少有效正文/);
  }
  const valid = forceGrandMemoryRange('<grand_memory>\n二人在雨夜立下约定。\n</grand_memory>', 1, 5);
  assert.match(valid, /\[volume:1-5\]/);
  assert.match(valid, /二人在雨夜立下约定/);
});

test('1.2 processAutoGrandMemory keeps original messages visible when model returns empty content', async () => {
  const msg0 = {
    message_id: 0,
    role: 'assistant',
    is_user: false,
    is_hidden: false,
    swipe_id: 0,
    message: '剧情正文\n<memory>\n[number:1]\n剧情\n</memory>',
  };
  const context = createRealContext({
    chat: [msg0],
    summary: {
      memoryCountSinceArchive: 1,
      memoryCountedMessageIds: [0],
      processedMessageFingerprints: { 0: getAssistantMessageContentFingerprint(msg0) },
    },
  });
  let created = 0;
  let hiddenCalls = 0;
  await withMockGlobals({
    SillyTavern: { getContext: () => context },
    TavernHelper: undefined,
    window: globalThis,
    toastr: { info: () => {}, success: () => {}, warning: () => {}, error: () => {} },
    generateRaw: async () => '<grand_memory>\n[volume:1-1]\n</grand_memory>',
    createChatMessages: async () => { created += 1; },
    setChatMessages: async () => { hiddenCalls += 1; },
  }, async () => {
    configureSummaryWorkflow({
      addCommunicationLog: () => {},
      getActiveApiProfile: () => null,
      getApiSettings: () => ({ mode: 'main_api' }),
      refreshSummaryPanel: () => {},
    });
    await processAutoGrandMemory();
    assert.equal(created, 0);
    assert.equal(hiddenCalls, 0);
    assert.equal(msg0.is_hidden, false);
    assert.equal(getChatState().summary.runningTask, 'none');
    assert.match(getChatState().summary.lastError, /缺少有效正文/);
  });
});

// ── 1.3 Cross-chat write guards (Capture, Plot Outline saved editor, Summary grand editor) ──

test('1.3 runCaptureGeneration blocks persist on A->B and A->B->A without polluting drafts or lastError', async () => {
  for (const pattern of ['A->B', 'A->B->A']) {
    resetChatScopeEpochForTests(0);
    const contextA = createRealContext({
      characterId: 'char-a',
      chatId: 'chat-a',
      chat: [{ message_id: 0, role: 'assistant', message: '山神庙夜雨。' }],
      extraChatState: { memoir: { capture: { request: '采集山神庙', requestedType: 'location', drafts: [], lastError: '' } } },
    });
    const contextB = createRealContext({
      characterId: 'char-b',
      chatId: 'chat-b',
      chat: [{ message_id: 0, role: 'assistant', message: '完全不同的聊天。' }],
      extraChatState: { memoir: { capture: { request: '', requestedType: 'location', drafts: [], lastError: '' } } },
    });
    let current = contextA;
    const warnings = [];

    await withMockGlobals({
      SillyTavern: { getContext: () => current },
      TavernHelper: undefined,
      window: globalThis,
      toastr: { warning: msg => warnings.push(msg), info: () => {}, success: () => {}, error: () => {} },
      generateRaw: async () => {
        current = contextB;
        markChatScopeChanged();
        if (pattern === 'A->B->A') {
          current = contextA;
          markChatScopeChanged();
        }
        return JSON.stringify({
          entries: [{ title: '山神庙', type: 'location', mainKeywords: ['山神庙'], content: '荒废古庙。' }],
        });
      },
    }, async () => {
      configureCaptureWorkflow({
        addCommunicationLog: () => {},
        getActiveApiProfile: () => null,
      });
      await assert.rejects(
        () => runCaptureGeneration({ apiMode: 'main_api', persist: true }),
        error => error.name === 'CaptureScopeError',
      );
      assert.equal(contextA.chatMetadata[CHAT_STATE_KEY].memoir.capture.drafts.length, 0);
      assert.equal(contextB.chatMetadata[CHAT_STATE_KEY].memoir.capture.drafts.length, 0);
      assert.equal(contextB.chatMetadata[CHAT_STATE_KEY].memoir.capture.lastError, '');
      assert.equal(warnings.length, 1);
    });
  }
});

test('1.3 plot-outline saved editor rejects cross-chat save on A->B and A->B->A', async () => {
  resetChatScopeEpochForTests(0);
  const outlineA = {
    enabled: true,
    storyCore: { logline: 'A主线', conflict: 'A冲突', tone: 'A基调' },
    chapters: [{ id: 'CH01', title: 'A第一章', stage: '', theme: '', synopsis: '', keyEvents: [], conditions: [] }],
    currentChapterId: 'CH01',
    progress: {},
    progressSources: {},
  };
  const outlineB = {
    enabled: true,
    storyCore: { logline: 'B主线', conflict: 'B冲突', tone: 'B基调' },
    chapters: [{ id: 'CH01', title: 'B第一章', stage: '', theme: '', synopsis: '', keyEvents: [], conditions: [] }],
    currentChapterId: 'CH01',
    progress: {},
    progressSources: {},
  };
  const contextA = createRealContext({ characterId: 'char-a', chatId: 'chat-a', extraChatState: { outline: outlineA } });
  const contextB = createRealContext({ characterId: 'char-b', chatId: 'chat-b', extraChatState: { outline: outlineB } });
  let current = contextA;
  const warnings = [];

  await withMockGlobals({
    SillyTavern: { getContext: () => current },
    window: globalThis,
    toastr: { warning: msg => warnings.push(msg), info: () => {}, success: () => {}, error: () => {} },
  }, async () => {
    configurePlotOutlinePanel({ refreshPanel: () => {} });
    const editSavedBtn = createMiniElement();
    const saveBtn = createMiniElement();
    const root = createPanelRootStub({
      '[data-slx-outline-edit-saved]': editSavedBtn,
      '[data-slx-outline-editor-save]': saveBtn,
      '[data-slx-outline-edit="logline"]': { value: '被篡改的主线' },
      '[data-slx-outline-edit="conflict"]': { value: '篡改冲突' },
      '[data-slx-outline-edit="tone"]': { value: '篡改基调' },
    }, {
      '[data-slx-outline-edit-chapter]': [],
    });
    bindPlotOutlinePanelEvents(root);

    editSavedBtn.click();
    current = contextB;
    markChatScopeChanged();
    saveBtn.click();

    assert.equal(contextB.chatMetadata[CHAT_STATE_KEY].outline.storyCore.logline, 'B主线');
    assert.equal(warnings.length, 1);

    // A->B->A also blocked by epoch bump.
    current = contextA;
    markChatScopeChanged();
    saveBtn.click();
    assert.equal(contextA.chatMetadata[CHAT_STATE_KEY].outline.storyCore.logline, 'A主线');
    assert.equal(warnings.length, 2);
  });
});

test('1.3 summary grand memory editor rejects cross-chat save without writing to target chat', async () => {
  resetChatScopeEpochForTests(0);
  const grandFloor = {
    message_id: 2,
    role: 'assistant',
    is_hidden: false,
    message: '<grand_memory>\n[volume:0-1]\n原大总结正文\n</grand_memory>',
  };
  const contextA = createRealContext({ characterId: 'char-a', chatId: 'chat-a', chat: [grandFloor, grandFloor, grandFloor] });
  const contextB = createRealContext({ characterId: 'char-b', chatId: 'chat-b', chat: [grandFloor, grandFloor, { ...grandFloor, message: 'B 聊天原有正文' }] });
  let current = contextA;
  let setCalls = 0;

  await withMockGlobals({
    SillyTavern: { getContext: () => current },
    TavernHelper: undefined,
    window: globalThis,
    toastr: { warning: () => {}, info: () => {}, success: () => {}, error: () => {} },
    setChatMessages: async () => { setCalls += 1; },
  }, async () => {
    const editBtn = createMiniElement({ dataset: { slxEditGrandMemory: '2' } });
    const saveBtn = createMiniElement();
    const textarea = { value: '<grand_memory>\n[volume:0-1]\n修改后正文\n</grand_memory>' };
    const root = createPanelRootStub({
      '[data-slx-save-grand-memory-edit]': saveBtn,
      '[data-slx-grand-memory-editor-content]': textarea,
    }, {
      '[data-slx-edit-grand-memory]': [editBtn],
    });
    configureSummaryPanel({
      getPanelRoot: () => root,
      rerenderSummaryPanel: () => {},
    });
    bindSummaryPanelEvents(root, contextA.extensionSettings[MODULE_NAME]);

    editBtn.click();
    current = contextB;
    markChatScopeChanged();
    saveBtn.click();
    await new Promise(resolve => setTimeout(resolve, 0));

    assert.equal(setCalls, 0);
    assert.equal(contextB.chat[2].message, 'B 聊天原有正文');
  });
});

// ── 1.4 Total grand archiveTo boundary, invalid record guard, and refresh: 'affected' ──

test('1.4 delayed grand summary keeps actual max archiveTo so newer unarchived floors stay eligible', () => {
  const grand11 = { message_id: 11, role: 'assistant', message: '<grand_memory>\n[volume:1-5]\n一\n</grand_memory>' };
  const grand23 = { message_id: 23, role: 'assistant', message: '<grand_memory>\n[volume:6-10]\n二\n</grand_memory>' };
  const msg22 = { message_id: 22, role: 'assistant', swipe_id: 0, message: '新剧情\n<memory>\n[number:11]\n新\n</memory>' };
  const byId = new Map([[11, grand11], [23, grand23]]);

  const plan = createTotalGrandMemoryPlan({
    summary: {
      archiveRecords: [
        { id: 'r1', summaryMessageId: 11, archiveFrom: 0, archiveTo: 10, memoryFrom: 1, memoryTo: 5 },
        { id: 'r2', summaryMessageId: 23, archiveFrom: 11, archiveTo: 20, memoryFrom: 6, memoryTo: 10 },
      ],
    },
  }, { getMessageById: id => byId.get(Number(id)) || null });

  assert.equal(plan.archiveTo, 20);

  const nextSafe = calculateSafeArchiveTo(
    [
      { message_id: 21, role: 'user', message: '新用户消息' },
      msg22,
      grand23,
    ],
    {
      summary: {
        lastArchivedMessageId: plan.archiveTo,
        archiveRecords: [{ id: 'total', summaryMessageId: 24, archiveFrom: 0, archiveTo: plan.archiveTo, rangeType: 'total_grand' }],
        processedMessageFingerprints: {},
        confirmedTasks: [createTask({
          taskKey: 'task-22',
          originalMessageId: 22,
          assistantFingerprint: getAssistantMessageContentFingerprint(msg22),
          confirmingUserMessageId: 23,
        })],
      },
    },
  );
  assert.equal(nextSafe, 22);
});

test('1.4 createTotalGrandMemoryPlan ignores invalid archiveTo values and returns null when none are valid', () => {
  const grand1 = { message_id: 5, role: 'assistant', message: '<grand_memory>\n[volume:1-2]\n一\n</grand_memory>' };
  const grand2 = { message_id: 9, role: 'assistant', message: '<grand_memory>\n[volume:3-4]\n二\n</grand_memory>' };
  const byId = new Map([[5, grand1], [9, grand2]]);

  const mixed = createTotalGrandMemoryPlan({
    summary: {
      archiveRecords: [
        { id: 'r1', summaryMessageId: 5, archiveFrom: 0, archiveTo: '12' },
        { id: 'r2', summaryMessageId: 9, archiveFrom: 13, archiveTo: undefined },
      ],
    },
  }, { getMessageById: id => byId.get(Number(id)) || null });
  assert.equal(mixed.archiveTo, 12);

  const allInvalid = createTotalGrandMemoryPlan({
    summary: {
      archiveRecords: [
        { id: 'r1', summaryMessageId: 5, archiveFrom: 0, archiveTo: '' },
        { id: 'r2', summaryMessageId: 9, archiveFrom: 1, archiveTo: 'bad' },
      ],
    },
  }, { getMessageById: id => byId.get(Number(id)) || null });
  assert.equal(allInvalid.archiveTo, null);
});

test('1.4 processAutoGrandMemory hides archived floors using refresh: affected instead of all', async () => {
  resetChatScopeEpochForTests(0);
  const msg0 = {
    message_id: 0,
    role: 'assistant',
    is_user: false,
    is_hidden: false,
    swipe_id: 0,
    message: '剧情正文\n<memory>\n[number:1]\n剧情\n</memory>',
  };
  const context = createRealContext({
    chat: [msg0],
    summary: {
      memoryCountSinceArchive: 1,
      memoryCountedMessageIds: [0],
      processedMessageFingerprints: { 0: getAssistantMessageContentFingerprint(msg0) },
    },
  });
  const refreshModes = [];
  await withMockGlobals({
    SillyTavern: { getContext: () => context },
    TavernHelper: undefined,
    window: globalThis,
    toastr: { info: () => {}, success: () => {}, warning: () => {}, error: () => {} },
    generateRaw: async () => '<grand_memory>\n[volume:1-1]\n完整大总结正文\n</grand_memory>',
    createChatMessages: async messages => {
      context.chat.push({ message_id: context.chat.length, role: 'assistant', is_hidden: false, message: messages[0].message });
    },
    setChatMessages: async (updates, options) => {
      refreshModes.push(options?.refresh);
      updates.forEach(update => Object.assign(context.chat[Number(update.message_id)], update));
    },
  }, async () => {
    configureSummaryWorkflow({
      addCommunicationLog: () => {},
      getActiveApiProfile: () => null,
      getApiSettings: () => ({ mode: 'main_api' }),
      refreshSummaryPanel: () => {},
    });
    await processAutoGrandMemory();
    clearSummaryWriteIgnored(1, 'chat-a');
    assert.deepEqual(refreshModes, ['affected']);
    assert.equal(context.chat[0].is_hidden, true);
  });
});
