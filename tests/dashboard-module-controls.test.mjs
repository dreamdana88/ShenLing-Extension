import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DASHBOARD_MODULE_GROUPS,
  buildDashboardRuntimeSummary,
  getModuleControlTarget,
  resolveModuleControlState,
} from '../src/core/module-controls.js';
import { MODULES } from '../src/constants.js';
import { defaultGlobalSettings } from '../src/core/settings.js';
import { renderDashboardPanel } from '../src/features/dashboard/panel.js';
import { getLatestSummaryCommunicationLog } from '../src/features/summary/panel.js';

const toggles = ['summary', 'profile', 'pursuit', 'memoir', 'outline', 'replace', 'chatBeautify'];
const entries = ['schedule', 'diary', 'theater', 'settings'];

function snapshot() {
  const settings = structuredClone(defaultGlobalSettings);
  settings.modules.summary.enabled = true;
  settings.modules.emotionProfile.enabled = true;
  settings.modules.affection.enabled = true;
  settings.modules.memoir.enabled = true;
  settings.modules.replace.enabled = true;
  return {
    settings,
    hasChatMetadata: true,
    chatState: { identity: { chatId: 'fixture-a' }, outline: { enabled: true }, summary: {}, memoir: {} },
  };
}

test('dashboard precedes Summary and defaults to the new tab for first use', () => {
  assert.equal(defaultGlobalSettings.activeModule, 'dashboard');
  assert.deepEqual(MODULES.slice(0, 2).map(item => item.id), ['dashboard', 'summary']);
  assert.equal(new Set(DASHBOARD_MODULE_GROUPS.flatMap(group => group.ids)).size, 11);
});

test('master off pauses every child toggle and restores the saved choices when reopened', () => {
  const data = snapshot();
  data.settings.modules.affection.enabled = false;
  data.settings.enabled = false;
  const before = structuredClone(data);

  for (const id of toggles) {
    const control = resolveModuleControlState(id, data);
    assert.equal(control.status, 'paused', id);
    assert.equal(control.disabled, true, id);
    assert.equal(control.effective, false, id);
    assert.equal(control.reason, '插件总开关已关闭', id);
    assert.equal(control.desiredEnabled, getModuleControlTarget(id, data).enabled, id);
  }
  assert.equal(resolveModuleControlState('plugin', data).disabled, false);
  assert.equal(buildDashboardRuntimeSummary(data).runningCount, 0);
  assert.equal(buildDashboardRuntimeSummary(data).pausedCount, 7);
  assert.deepEqual(data, before);

  data.settings.enabled = true;
  assert.equal(resolveModuleControlState('profile', data).status, 'running');
  assert.equal(resolveModuleControlState('pursuit', data).status, 'off');
});

test('automatic Summary pauses only Emotion, Affection and Memoir without changing their choices', () => {
  const data = snapshot();
  data.settings.modules.summary.enabled = false;
  for (const id of ['profile', 'pursuit', 'memoir']) {
    const control = resolveModuleControlState(id, data);
    assert.equal(control.reason, '需先开启自动总结', id);
    assert.equal(control.disabled, true, id);
    assert.equal(control.desiredEnabled, true, id);
  }
  for (const id of ['outline', 'replace', 'chatBeautify']) {
    assert.equal(resolveModuleControlState(id, data).status, 'running', id);
  }
  assert.equal(resolveModuleControlState('summary', data).status, 'off');
  assert.equal(buildDashboardRuntimeSummary(data).pausedCount, 3);
});

test('no chat disables Outline and hides chat counters without removing entry controls', () => {
  const data = snapshot();
  data.hasChatMetadata = false;
  data.settings.modules.summary.intervalMessages = 3;
  data.settings.modules.summary.autoGrandMemoryEnabled = true;
  const outline = resolveModuleControlState('outline', data);
  assert.equal(outline.scope, 'chat');
  assert.equal(outline.desiredEnabled, true);
  assert.equal(outline.reason, '需先打开聊天');
  assert.equal(outline.disabled, true);
  assert.equal(outline.hasDetailPage, true);
  assert.equal(buildDashboardRuntimeSummary(data).mergeProgress, null);
  assert.match(renderDashboardPanel(data), /未打开聊天/);
  assert.doesNotMatch(renderDashboardPanel(data), /归档 0\/6/);
});

test('on-demand and system routes have no pseudo-switch or effect on totals', () => {
  const data = snapshot();
  for (const id of entries) {
    const control = resolveModuleControlState(id, data);
    assert.equal(control.controlKind, 'entry');
    assert.equal(control.status, id === 'settings' ? 'system' : 'on_demand');
    assert.equal(control.desiredEnabled, null);
    assert.equal(control.hasDetailPage, true);
    assert.match(renderDashboardPanel(data), new RegExp(`data-slx-dashboard-enter="${id}"`));
    assert.doesNotMatch(renderDashboardPanel(data), new RegExp(`data-slx-dashboard-toggle="${id}"`));
  }
  assert.equal(buildDashboardRuntimeSummary(data).runningCount, 7);
  assert.equal(buildDashboardRuntimeSummary(data).pausedCount, 0);
  assert.equal(resolveModuleControlState('chatBeautify', data).hasDetailPage, false);
});

test('runtime summary counts current chat pending, archive, failed tasks and separate review quantities', () => {
  const data = snapshot();
  Object.assign(data.settings.modules.summary, {
    intervalMessages: 3, autoGrandMemoryEnabled: true, grandMemoryInterval: 6,
  });
  data.chatState.summary = {
    runningTask: 'total_grand_memory',
    memoryCountSinceArchive: 4,
    confirmedQueueActivatedAt: '2026-12-14T00:01:00Z',
    confirmedTasks: [
      { chatIdentity: 'fixture-a', status: 'PENDING', createdAt: '2026-12-14T00:02:00Z' },
      { chatIdentity: 'fixture-a', status: 'PENDING', createdAt: '2026-12-14T00:01:00Z' },
      { chatIdentity: 'fixture-a', status: 'PENDING', createdAt: '2026-12-14T00:00:00Z' },
      { chatIdentity: 'fixture-b', status: 'PENDING', createdAt: '2026-12-14T00:02:00Z' },
      { chatIdentity: 'fixture-a', status: 'SUMMARIZED', effects: { emotion: 'FAILED', plot: 'FAILED' } },
      { chatIdentity: 'fixture-a', status: 'SUMMARIZED', effects: { plot: 'FAILED', affection: 'SUCCEEDED' } },
      { chatIdentity: 'fixture-b', status: 'SUMMARIZED', effects: { affection: 'FAILED' } },
    ],
  };
  data.chatState.memoir = { pending: { candidates: [{}, {}] }, capture: { drafts: [{}] } };
  const summary = buildDashboardRuntimeSummary(data);
  assert.equal(summary.summaryTaskLabel, '总档案合并中');
  assert.deepEqual(summary.mergeProgress, { current: 2, target: 3 });
  assert.deepEqual(summary.archiveProgress, { current: 4, target: 6, enabled: true });
  assert.deepEqual(summary.failedEffects, { count: 2, modules: ['emotion', 'plot'] });
  assert.equal(summary.memoirPendingCount, 2);
  assert.equal(summary.captureDraftCount, 1);
  assert.equal(summary.pendingReviewCount, 3);
  assert.match(renderDashboardPanel(data), /合并 2\/3/);
  assert.match(renderDashboardPanel(data), /归档 4\/6/);
  assert.match(renderDashboardPanel(data), /下游失败 2/);
  assert.match(renderDashboardPanel(data), /回忆录待审 2 · 采集草稿 1/);

  data.settings.modules.summary.intervalMessages = 1;
  data.chatState.summary.runningTask = 'none';
  data.chatState.summary.confirmedTasks[0].status = 'RUNNING';
  assert.equal(buildDashboardRuntimeSummary(data).mergeProgress, null);
  assert.equal(buildDashboardRuntimeSummary(data).summaryTaskLabel, '小总结中');
});

test('latest Summary log skips Theater, Diary and Schedule and does not fall back to them', () => {
  const summaryLog = { moduleName: '自动总结 / 副 API', status: 'failure', startedAt: '2026-12-14 10:03' };
  const entries = [
    { moduleName: '小剧场 / 主 API' },
    { moduleName: '日程日记 / 主 API' },
    { moduleName: '七日日程 / 副 API' },
    summaryLog,
    { moduleName: '自动总结 / 主 API', startedAt: '2026-12-14 09:30' },
  ];
  assert.equal(getLatestSummaryCommunicationLog({ communicationLog: { entries } }), summaryLog);
  assert.equal(getLatestSummaryCommunicationLog({ communicationLog: { entries: entries.slice(0, 3) } }), undefined);
  assert.equal(getLatestSummaryCommunicationLog({}), undefined);
});
