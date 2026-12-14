import { CONFIRMED_SUMMARY_EFFECT_NAMES } from './settings.js';

export const DASHBOARD_MODULE_GROUPS = Object.freeze([
  { title: '核心链路', ids: ['summary', 'profile', 'pursuit', 'memoir'] },
  { title: '创作工具', ids: ['outline', 'schedule', 'diary', 'theater'] },
  { title: '工具与设置', ids: ['replace', 'chatBeautify', 'settings'] },
]);

const GLOBAL_KEYS = Object.freeze({
  summary: 'summary',
  profile: 'emotionProfile',
  pursuit: 'affection',
  memoir: 'memoir',
  replace: 'replace',
  chatBeautify: 'chatBeautify',
});
const NEEDS_SUMMARY = new Set(['profile', 'pursuit', 'memoir']);
const ON_DEMAND = new Set(['schedule', 'diary', 'theater']);
const STATUS_LABELS = Object.freeze({
  running: '运行中', off: '已关闭', paused: '已暂停', on_demand: '按需', system: '系统',
});
const SUMMARY_TASK_LABELS = Object.freeze({
  none: '空闲',
  opening_memory: '0楼总结中',
  memory: '小总结中',
  manual_memory: '手动小总结中',
  grand_memory: '大总结中',
  total_grand_memory: '总档案合并中',
  legacy_grand_memory: '旧聊天归档中',
});

// 返回持有现有 enabled 字段的对象，不读写第二套开关。
export function getModuleControlTarget(moduleId, { settings, chatState }) {
  if (moduleId === 'plugin') return settings;
  if (moduleId === 'outline') return chatState?.outline;
  return Object.hasOwn(GLOBAL_KEYS, moduleId) ? settings?.modules?.[GLOBAL_KEYS[moduleId]] : undefined;
}

export function resolveModuleControlState(moduleId, snapshot) {
  const { settings, hasChatMetadata } = snapshot;
  const isPlugin = moduleId === 'plugin';
  const isOutline = moduleId === 'outline';
  const isToggle = isPlugin || isOutline || Object.hasOwn(GLOBAL_KEYS, moduleId);
  const isSystem = moduleId === 'settings';
  if (!isToggle && !isSystem && !ON_DEMAND.has(moduleId)) return null;

  const needsSummary = NEEDS_SUMMARY.has(moduleId);
  const dependencyIds = !isToggle || isPlugin ? [] : ['plugin'];
  if (needsSummary) dependencyIds.push('summary');
  if (isOutline) dependencyIds.push('chatMetadata');
  const desiredEnabled = isToggle ? Boolean(getModuleControlTarget(moduleId, snapshot)?.enabled) : null;
  const reason = !isToggle || isPlugin ? ''
    : !settings?.enabled ? '插件总开关已关闭'
    : needsSummary && !settings?.modules?.summary?.enabled ? '需先开启自动总结'
    : isOutline && !hasChatMetadata ? '需先打开聊天' : '';
  const disabled = Boolean(reason);
  const effective = Boolean(desiredEnabled && !disabled);
  const status = !isToggle ? (isSystem ? 'system' : 'on_demand')
    : disabled ? 'paused' : effective ? 'running' : 'off';

  return {
    moduleId,
    controlKind: isToggle ? 'toggle' : 'entry',
    scope: !isToggle ? 'none' : isOutline ? 'chat' : 'global',
    desiredEnabled,
    effective,
    disabled,
    status,
    statusLabel: STATUS_LABELS[status],
    reason,
    dependencyIds,
    hasDetailPage: !isPlugin && moduleId !== 'chatBeautify',
  };
}

export function getSummaryTaskLabel(task) {
  return Object.hasOwn(SUMMARY_TASK_LABELS, task) ? SUMMARY_TASK_LABELS[task] : '空闲';
}

export function buildDashboardRuntimeSummary(snapshot) {
  const { settings, chatState, hasChatMetadata } = snapshot;
  const summarySettings = settings?.modules?.summary || {};
  const summary = hasChatMetadata ? chatState?.summary : null;
  const memoir = hasChatMetadata ? chatState?.memoir : null;
  const tasks = Array.isArray(summary?.confirmedTasks) ? summary.confirmedTasks : [];
  const chatId = String(chatState?.identity?.chatId ?? '').trim();
  const interval = Number.parseInt(String(summarySettings.intervalMessages ?? ''), 10);
  const archiveCount = Number(summary?.memoryCountSinceArchive ?? 0);
  const failedModuleNames = new Set();
  let runningCount = 0;
  let pausedCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let confirmedRunning = false;

  for (const { ids } of DASHBOARD_MODULE_GROUPS) {
    for (const id of ids) {
      const state = resolveModuleControlState(id, snapshot);
      if (state.status === 'running') runningCount++;
      if (state.status === 'paused') pausedCount++;
    }
  }
  for (const task of tasks) {
    if (!chatId || task?.chatIdentity !== chatId) continue;
    if (task.status === 'PENDING' && (!summary.confirmedQueueActivatedAt || task.createdAt >= summary.confirmedQueueActivatedAt)) {
      pendingCount++;
    }
    if (task.status === 'RUNNING') confirmedRunning = true;
    const failed = CONFIRMED_SUMMARY_EFFECT_NAMES.filter(name => task.effects?.[name] === 'FAILED');
    if (failed.length) {
      failedCount++;
      failed.forEach(name => failedModuleNames.add(name));
    }
  }

  const memoirPendingCount = Array.isArray(memoir?.pending?.candidates) ? memoir.pending.candidates.length : 0;
  const captureDraftCount = Array.isArray(memoir?.capture?.drafts) ? memoir.capture.drafts.length : 0;
  const task = summary?.runningTask && summary.runningTask !== 'none' ? summary.runningTask : confirmedRunning ? 'memory' : 'none';
  return {
    runningCount,
    pausedCount,
    summaryTaskLabel: getSummaryTaskLabel(task),
    mergeProgress: hasChatMetadata && interval > 1 && interval <= 10 ? { current: pendingCount, target: interval } : null,
    archiveProgress: {
      current: Number.isFinite(archiveCount) ? Math.max(0, archiveCount) : 0,
      target: Math.max(1, Number(summarySettings.grandMemoryInterval) || 6),
      enabled: Boolean(summarySettings.autoGrandMemoryEnabled),
    },
    failedEffects: { count: failedCount, modules: CONFIRMED_SUMMARY_EFFECT_NAMES.filter(name => failedModuleNames.has(name)) },
    pendingReviewCount: memoirPendingCount + captureDraftCount,
    memoirPendingCount,
    captureDraftCount,
  };
}
