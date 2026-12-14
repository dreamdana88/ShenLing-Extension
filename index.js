import {
  CHAT_STATE_KEY,
  MODULES,
  PLUGIN_VERSION,
} from './src/constants.js';
import { slxIcon } from './src/icons.js';
import {
  cloneData,
  escapeHtml,
  formatTimestamp,
  isPlainObject,
  mergeDefaults,
} from './src/utils/text.js';
import {
  buildModelListUrl,
  normalizeApiBaseUrl,
  parseModelListResponse,
} from './src/core/api.js';
import {
  registerWorldInfoContextEvents,
} from './src/core/context-resolver.js';
import { createViewportSyncController } from './src/core/viewport-sync.js';
import { getContextSafe } from './src/core/chat.js';
import {
  buildChatBackupFilename,
  createChatBackupPayload,
  parseAndValidateChatBackup,
  prepareImportedChatState,
  summarizeChatBackup,
} from './src/core/chat-backup.js';
import { captureChatScope, evaluateChatScope, isChatScopeAvailable } from './src/core/chat-scope.js';
import { getTavernEventsSafe, registerTavernEvent } from './src/core/tavern-events.js';
import { getModuleControlTarget, resolveModuleControlState } from './src/core/module-controls.js';
import {
  bindDashboardPanelEvents,
  refreshDashboardPanel,
  renderDashboardPanel,
} from './src/features/dashboard/panel.js';
import { registerPendingCommitEvents } from './src/core/pending-commit.js';
import { registerConfirmedLifecycleEvents } from './src/features/summary/confirmed-lifecycle.js';
import { registerPromptStateLineSanitizerEvents } from './src/core/prompt-state-lines.js';
import {
  copyText,
  createCommunicationLog,
  formatCommunicationLogForCopy,
  sanitizeCommunicationLog,
  stringifyLogField,
} from './src/core/logs.js';
import {
  defaultGlobalSettings,
  getAffectionSettings,
  getChatBeautifySettings,
  getChatState,
  getContextInfo,
  getEmotionProfileSettings,
  getGlobalSettings,
  getMemoirSettings,
  getStorageDiagnostics,
  restoreChatStateFromBackup,
  saveChatState,
  saveGlobalSettings,
  setChatStateSavedHandler,
} from './src/core/settings.js';
import { configureSummaryWorkflow, notifySummary } from './src/features/summary/runtime.js';
import {
  clearStaleSummaryRunningTask,
  scanExistingSummaryState,
} from './src/features/summary/state.js';
import {
  registerImmediateWordReplaceEvents,
  generateConfirmedSummaryForTask,
  generateConfirmedSummaryForGroup,
  shouldRunAutoSummary,
  writeConfirmedSummaryForTask,
  writeConfirmedSummaryForGroup,
} from './src/features/summary/workflow.js';
import {
  handleAutoSummaryEnabledChanged,
  registerConfirmedSummaryConsumer,
} from './src/features/summary/confirmed-consumer.js';
import { registerConfirmedEffects } from './src/features/summary/confirmed-effects.js';
import {
  bindSummaryPanelEvents,
  configureSummaryPanel,
  refreshSummaryPanelAfterAction,
  renderSummarySettingsPanel,
} from './src/features/summary/panel.js';
import {
  bindWordReplacePanelEvents,
  configureWordReplacePanel,
  renderWordReplacePanel,
} from './src/features/word-replace/panel.js';
import {
  bindEmotionProfilePanelEvents,
  configureEmotionProfilePanel,
  isEmotionProfileEditorOpen,
  renderEmotionProfilePanel,
} from './src/features/emotion-profile/panel.js';
import {
  bindDiaryPanelEvents,
  configureDiaryPanel,
  isDiaryNotebookOpen,
  renderDiaryPanel,
} from './src/features/diary/panel.js';
import {
  configureEmotionProfileWorkflow,
  registerEmotionProfileEvents,
  syncEmotionProfileInjection,
} from './src/features/emotion-profile/workflow.js';
import {
  registerChatBeautifyRenderer,
  scheduleBeautifyRefresh,
} from './src/features/chat-beautify/renderer.js';
import {
  bindContextDiagnosticsPanelEvents,
  configureContextDiagnosticsPanel,
  renderContextDiagnostics,
} from './src/features/context-diagnostics/panel.js';
import {
  bindMemoirPanelEvents,
  configureMemoirPanel,
  isCaptureWorldbookModalOpen,
  renderMemoirPanel,
} from './src/features/memoir/panel.js';
import {
  bindMiniTheaterPanelEvents,
  closeMiniTheaterPreview,
  configureMiniTheaterPanel,
  isMiniTheaterOverlayOpen,
  renderMiniTheaterPanel,
} from './src/features/mini-theater/panel.js';
import {
  bindPlotOutlinePanelEvents,
  configurePlotOutlinePanel,
  isPlotOutlineEditorOpen,
  renderPlotOutlinePanel,
} from './src/features/plot-outline/panel.js';
import {
  bindSchedulePanelEvents,
  configureSchedulePanel,
  renderSchedulePanel,
} from './src/features/schedule/panel.js';
import {
  configureScheduleWorkflow,
} from './src/features/schedule/workflow.js';
import {
  configureCaptureWorkflow,
} from './src/features/memoir/runtime.js';
import {
  configurePlotOutlineWorkflow,
  registerPlotOutlineEvents,
  syncPlotOutlineInjection,
} from './src/features/plot-outline/workflow.js';
import {
  bindAffectionPanelEvents,
  configureAffectionPanel,
  isAffectionEditorOpen,
  renderAffectionPanel,
} from './src/features/affection/panel.js';
import { configureAffectionWorkflow } from './src/features/affection/runtime.js';
import { syncAffectionInjection } from './src/features/affection/injection.js';
import { registerAffectionWorkflowEvents } from './src/features/affection/workflow.js';
import {
  bindPromptEditorPanelEvents,
  closePromptEditorOverlays,
  isPromptEditorOverlayOpen,
  renderPromptEditorPanel,
} from './src/features/prompt-editor/panel.js';

let panelRoot = null;
let communicationLogOpen = false;
let floatingButtonIgnoreClick = false;
let settingsModuleTab = 'basic';
let dashboardRefreshQueued = false;
const FLOATING_BUTTON_DRAG_THRESHOLD = 6;

function getViewportBox() {
  const visualViewport = globalThis.visualViewport;
  return {
    width: Math.max(1, visualViewport?.width || globalThis.innerWidth || document.documentElement.clientWidth || 1),
    height: Math.max(1, visualViewport?.height || globalThis.innerHeight || document.documentElement.clientHeight || 1),
  };
}

const viewportSyncController = createViewportSyncController({
  getBox: getViewportBox,
  apply: ({ height }) => {
    if (height) {
      document.documentElement.style.setProperty('--slx-viewport-height', `${height}px`);
    }
    syncFloatingButtonState({ allowGeometry: true });
  },
});

function requestViewportSync() {
  viewportSyncController.requestSync();
}

/** Backward-compatible name used by open path; routes through rAF coalescing. */
function syncViewportSize() {
  requestViewportSync();
}

function getFloatingButtonMode() {
  return globalThis.matchMedia?.('(max-width: 768px)').matches ? 'mobile' : 'desktop';
}

function clampNumber(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getFloatingButtonPositionStore(settings = getGlobalSettings()) {
  if (!isPlainObject(settings.ui.floatingButtonPosition)) {
    settings.ui.floatingButtonPosition = { desktop: null, mobile: null };
  }
  if (!isPlainObject(settings.ui.floatingButtonPosition.desktop)) {
    settings.ui.floatingButtonPosition.desktop = null;
  }
  if (!isPlainObject(settings.ui.floatingButtonPosition.mobile)) {
    settings.ui.floatingButtonPosition.mobile = null;
  }
  return settings.ui.floatingButtonPosition;
}

function getFloatingButtonCustomPosition(settings = getGlobalSettings()) {
  const positionStore = getFloatingButtonPositionStore(settings);
  const position = positionStore[getFloatingButtonMode()];
  if (!isPlainObject(position)) return null;
  const xRatio = Number(position.xRatio);
  const yRatio = Number(position.yRatio);
  if (!Number.isFinite(xRatio) || !Number.isFinite(yRatio)) return null;
  return {
    xRatio: clampNumber(xRatio, 0, 1),
    yRatio: clampNumber(yRatio, 0, 1),
  };
}

function clampFloatingButtonPoint(left, top, button, measured = null) {
  const viewport = getViewportBox();
  const width = measured?.width
    ?? button.getBoundingClientRect?.().width
    ?? button.offsetWidth
    ?? 46;
  const height = measured?.height
    ?? button.getBoundingClientRect?.().height
    ?? button.offsetHeight
    ?? 46;
  const margin = getFloatingButtonMode() === 'mobile' ? 10 : 12;

  return {
    left: clampNumber(left, margin, Math.max(margin, viewport.width - width - margin)),
    top: clampNumber(top, margin, Math.max(margin, viewport.height - height - margin)),
    width,
    height,
    viewport,
  };
}

function applyFloatingButtonCustomPosition(button, settings = getGlobalSettings()) {
  const position = getFloatingButtonCustomPosition(settings);
  if (!position) {
    button.dataset.position = 'default';
    button.style.left = '';
    button.style.top = '';
    button.style.right = '';
    button.style.bottom = '';
    return false;
  }

  const viewport = getViewportBox();
  const rect = button.getBoundingClientRect();
  const width = rect.width || button.offsetWidth || 46;
  const height = rect.height || button.offsetHeight || 46;
  const point = clampFloatingButtonPoint(
    viewport.width * position.xRatio - width / 2,
    viewport.height * position.yRatio - height / 2,
    button,
    { width, height },
  );

  button.dataset.position = 'custom';
  button.style.left = `${point.left}px`;
  button.style.top = `${point.top}px`;
  button.style.right = 'auto';
  button.style.bottom = 'auto';
  return true;
}

function getCommunicationLogStore(settings = getGlobalSettings()) {
  if (!isPlainObject(settings.communicationLog)) {
    settings.communicationLog = cloneData(defaultGlobalSettings.communicationLog);
  }
  if (!Array.isArray(settings.communicationLog.entries)) {
    settings.communicationLog.entries = [];
  }
  if (!Number.isFinite(settings.communicationLog.maxEntries) || settings.communicationLog.maxEntries < 1) {
    settings.communicationLog.maxEntries = defaultGlobalSettings.communicationLog.maxEntries;
  }
  return settings.communicationLog;
}

function getCommunicationLogs(settings = getGlobalSettings()) {
  return getCommunicationLogStore(settings).entries;
}

function hasFailedCommunicationLog(settings = getGlobalSettings()) {
  return getCommunicationLogs(settings).some(log => log.status === 'failure');
}

function addCommunicationLog(input) {
  const settings = getGlobalSettings();
  const store = getCommunicationLogStore(settings);
  const log = sanitizeCommunicationLog(createCommunicationLog(input), settings);
  store.entries.unshift(log);
  store.entries = store.entries.slice(0, store.maxEntries);
  saveGlobalSettings();
  return log;
}

function clearCommunicationLogs() {
  const settings = getGlobalSettings();
  getCommunicationLogStore(settings).entries = [];
  saveGlobalSettings();
}

function getApiSettings(settings = getGlobalSettings()) {
  if (!isPlainObject(settings.api)) {
    settings.api = cloneData(defaultGlobalSettings.api);
  }
  settings.api = mergeDefaults(settings.api, cloneData(defaultGlobalSettings.api));
  if (!['secondary_api', 'main_api'].includes(settings.api.mode)) {
    settings.api.mode = 'secondary_api';
  }
  if (!Array.isArray(settings.api.profiles) || settings.api.profiles.length === 0) {
    settings.api.profiles = cloneData(defaultGlobalSettings.api.profiles);
  }
  if (!settings.api.activeProfileId) {
    settings.api.activeProfileId = settings.api.profiles[0].id;
  }

  settings.api.profiles = settings.api.profiles.map((profile, index) => mergeDefaults(profile, {
    id: index === 0 ? 'default' : `profile-${index + 1}`,
    name: index === 0 ? '默认副 API' : `副 API ${index + 1}`,
    baseUrl: '',
    apiKey: '',
    model: '',
    endpointPath: '/v1/chat/completions',
    availableModels: [],
  }));

  return settings.api;
}

function getActiveApiProfile(settings = getGlobalSettings()) {
  const api = getApiSettings(settings);
  let profile = api.profiles.find(item => item.id === api.activeProfileId);
  if (!profile) {
    profile = api.profiles[0];
    api.activeProfileId = profile.id;
  }
  return profile;
}

function createApiProfile(settings = getGlobalSettings()) {
  const api = getApiSettings(settings);
  const profile = {
    id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `副 API ${api.profiles.length + 1}`,
    baseUrl: '',
    apiKey: '',
    model: '',
    endpointPath: '/v1/chat/completions',
    availableModels: [],
  };
  api.profiles.push(profile);
  api.activeProfileId = profile.id;
  return profile;
}

function deleteActiveApiProfile(settings = getGlobalSettings()) {
  const api = getApiSettings(settings);
  if (api.profiles.length <= 1) {
    api.lastTestStatus = '至少保留一个 Profile';
    return false;
  }

  const deleteIndex = api.profiles.findIndex(profile => profile.id === api.activeProfileId);
  if (deleteIndex < 0) {
    return false;
  }

  api.profiles.splice(deleteIndex, 1);
  api.activeProfileId = api.profiles[Math.max(0, deleteIndex - 1)]?.id || api.profiles[0].id;
  api.lastTestStatus = '已删除当前 Profile';
  return true;
}

function renderApiProfileOptions(api) {
  return api.profiles.map(profile => (
    `<option value="${escapeHtml(profile.id)}" ${profile.id === api.activeProfileId ? 'selected' : ''}>${escapeHtml(profile.name || '未命名 Profile')}</option>`
  )).join('');
}

function renderModelOptions(profile) {
  const currentModel = String(profile.model || '').trim();
  const models = Array.isArray(profile.availableModels) ? profile.availableModels.filter(Boolean) : [];
  const options = [...new Set([...models, ...(currentModel ? [currentModel] : [])])];

  if (options.length === 0) {
    return '<option value="">先拉取模型列表</option>';
  }

  return [
    '<option value="">请选择模型</option>',
    ...options.map(model => `<option value="${escapeHtml(model)}" ${model === currentModel ? 'selected' : ''}>${escapeHtml(model)}</option>`),
  ].join('');
}

async function fetchSecondaryApiModels() {
  const settings = getGlobalSettings();
  const api = getApiSettings(settings);
  const profile = getActiveApiProfile(settings);
  const startedAt = performance.now();
  let url = '';
  let responseText = '';
  let parsedResult = '';

  try {
    url = buildModelListUrl(profile);
    const headers = {};
    if (String(profile.apiKey || '').trim()) {
      headers.Authorization = `Bearer ${String(profile.apiKey).trim()}`;
    }

    const response = await fetch(url, { headers });
    responseText = await response.text();
    try {
      parsedResult = JSON.parse(responseText);
    } catch {
      parsedResult = '';
    }

    const durationMs = Math.round(performance.now() - startedAt);
    api.lastTestAt = formatTimestamp();

    if (!response.ok) {
      api.lastTestStatus = `拉取失败 HTTP ${response.status}`;
      addCommunicationLog({
        moduleName: '副 API',
        taskType: '拉取模型',
        status: 'failure',
        startedAt: api.lastTestAt,
        durationMs,
        profileName: profile.name,
        model: profile.model,
        url,
        httpStatus: response.status,
        requestBody: null,
        responseText,
        parsedResult,
        errorStack: `HTTP ${response.status} ${response.statusText}`,
      });
      return [];
    }

    const models = parseModelListResponse(parsedResult);
    profile.availableModels = models;
    if (models.length > 0 && (!profile.model || !models.includes(profile.model))) {
      profile.model = models[0];
    }
    api.lastTestStatus = models.length ? `已拉取 ${models.length} 个模型` : '未拉取到模型';

    addCommunicationLog({
      moduleName: '副 API',
      taskType: '拉取模型',
      status: models.length ? 'success' : 'failure',
      startedAt: api.lastTestAt,
      durationMs,
      profileName: profile.name,
      model: profile.model,
      url,
      httpStatus: response.status,
      requestBody: null,
      responseText,
      parsedResult: models,
      errorStack: models.length ? '' : '响应中没有可用模型。',
    });

    return models;
  } catch (error) {
    const durationMs = Math.round(performance.now() - startedAt);
    api.lastTestAt = formatTimestamp();
    api.lastTestStatus = `拉取失败：${error.message || error}`;

    addCommunicationLog({
      moduleName: '副 API',
      taskType: '拉取模型',
      status: 'failure',
      startedAt: api.lastTestAt,
      durationMs,
      profileName: profile.name,
      model: profile.model,
      url,
      requestBody: null,
      responseText,
      parsedResult,
      errorStack: error.stack || error.message || error,
    });

    return [];
  }
}
function getActiveModule(settings = getGlobalSettings()) {
  return MODULES.find(item => item.id === settings.activeModule) ?? MODULES[0];
}

function renderModuleHeaderAction(activeModule, settings) {
  if (activeModule.id === 'summary') {
    const api = getApiSettings(settings);
    return `
      <div class="slx-schedule-api-toggle slx-summary-api-toggle" role="group" aria-label="自动总结 API 模式">
        <button class="${api.mode === 'main_api' ? 'is-active' : ''}" type="button" data-slx-summary-api-mode="main_api" aria-pressed="${api.mode === 'main_api'}">主 API</button>
        <button class="${api.mode === 'secondary_api' ? 'is-active' : ''}" type="button" data-slx-summary-api-mode="secondary_api" aria-pressed="${api.mode === 'secondary_api'}">副 API</button>
      </div>
    `;
  }
  if (activeModule.id === 'profile') {
    const emotionSettings = getEmotionProfileSettings(settings);
    return `
      <label class="slx-setting-toggle-row slx-module-head-toggle" for="slx-emotion-enabled" title="情感档案">
        <input id="slx-emotion-enabled" type="checkbox" data-slx-emotion-field="enabled" ${emotionSettings.enabled ? 'checked' : ''} />
      </label>
    `;
  }
  if (activeModule.id === 'outline') {
    const chatState = getChatState();
    const outline = chatState.outline || {};
    return `
      <label class="slx-setting-toggle-row slx-module-head-toggle" for="slx-outline-enabled" title="启用剧情大纲正文注入">
        <input id="slx-outline-enabled" type="checkbox" data-slx-outline-enabled ${outline.enabled ? 'checked' : ''} />
      </label>
    `;
  }
  if (activeModule.id === 'memoir') {
    const memoirSettings = getMemoirSettings(settings);
    return `
      <div class="slx-schedule-api-toggle slx-memoir-api-toggle" role="group" aria-label="回忆录 API 模式">
        <button class="${memoirSettings.apiMode === 'main_api' ? 'is-active' : ''}" type="button" data-slx-memoir-api-mode="main_api">主 API</button>
        <button class="${memoirSettings.apiMode === 'secondary_api' ? 'is-active' : ''}" type="button" data-slx-memoir-api-mode="secondary_api">副 API</button>
      </div>
    `;
  }
  if (activeModule.id === 'pursuit') {
    const affection = getAffectionSettings(settings);
    return `
      <label class="slx-setting-toggle-row slx-module-head-toggle" for="slx-affection-enabled" title="攻略追踪">
        <input id="slx-affection-enabled" type="checkbox" data-slx-affection-enabled ${affection.enabled ? 'checked' : ''} />
      </label>
    `;
  }
  return '';
}

function createModuleButton(module, settings) {
  const button = document.createElement('button');
  button.type = 'button';
  const active = getActiveModule(settings).id === module.id;
  button.className = `slx-module-btn${active ? ' slx-module-btn-active' : ''}`;
  if (active) button.setAttribute('aria-current', 'page');
  button.dataset.moduleId = module.id;
  button.title = module.title;
  button.setAttribute('aria-label', module.title);
  button.innerHTML = `
    <span class="slx-module-icon">${slxIcon(module.icon)}</span>
    <span class="slx-module-short">${escapeHtml(module.shortTitle || module.title)}</span>
    <span class="slx-module-text">
      <b>${escapeHtml(module.title)}</b>
    </span>
  `;
  return button;
}

function renderDiagnosticLine(label, value) {
  return `<div class="slx-info-line"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;
}

function renderLogDetailBlock(title, value) {
  const content = stringifyLogField(value);
  if (!content) {
    return '';
  }

  return `
    <details class="slx-log-details">
      <summary>${escapeHtml(title)}</summary>
      <pre>${escapeHtml(content)}</pre>
    </details>
  `;
}

function renderCommunicationLogPanel(settings) {
  if (!communicationLogOpen) {
    return '';
  }

  const logs = getCommunicationLogs(settings);
  const failedCount = logs.filter(log => log.status === 'failure').length;
  const emptyContent = `
    <div class="slx-log-empty">
      <div class="slx-log-empty-icon">${slxIcon('log')}</div>
      <b>暂无通讯记录</b>
      <p>后续插件自己调用 API 时，请求、响应和报错会统一写到这里。</p>
    </div>
  `;
  const logItems = logs.map(log => `
    <article class="slx-log-item slx-log-item-${log.status}" data-slx-log-id="${escapeHtml(log.id)}">
      <div class="slx-log-item-head">
        <span class="slx-log-status">${log.status === 'failure' ? '失败' : '成功'}</span>
        <div class="slx-log-summary">
          <b>${escapeHtml(log.moduleName)} / ${escapeHtml(log.taskType)}</b>
          <small>${escapeHtml(log.startedAt)}${log.durationMs === null ? '' : ` · ${escapeHtml(log.durationMs)}ms`}</small>
        </div>
        <button class="slx-soft-btn slx-log-copy-btn" type="button" data-slx-copy-log="${escapeHtml(log.id)}">复制</button>
      </div>
      <div class="slx-log-meta">
        <span>Profile：${escapeHtml(log.profileName || '未记录')}</span>
        <span>模型：${escapeHtml(log.model || '未记录')}</span>
        <span>HTTP：${escapeHtml(log.httpStatus || '未记录')}</span>
      </div>
      ${renderLogDetailBlock('messages', log.messages)}
      ${renderLogDetailBlock('请求体', log.requestBody)}
      ${renderLogDetailBlock('响应全文', log.responseText)}
      ${log.rawParsedResult ? renderLogDetailBlock('替换前解析', log.rawParsedResult) : ''}
      ${log.rawResultContent ? renderLogDetailBlock('替换前正文', log.rawResultContent) : ''}
      ${renderLogDetailBlock('解析结果', log.parsedResult)}
      ${log.wordReplacement ? renderLogDetailBlock('禁词替换', log.wordReplacement) : ''}
      ${renderLogDetailBlock('错误信息', log.errorStack)}
    </article>
  `).join('');

  return `
    <aside class="slx-log-panel" aria-label="通讯日志">
      <div class="slx-log-head">
        <div>
          <div class="slx-log-title">通讯日志</div>
          <div class="slx-log-subtitle">最近 ${escapeHtml(getCommunicationLogStore(settings).maxEntries)} 次插件 API 通讯${failedCount ? `，${escapeHtml(failedCount)} 条失败` : ''}</div>
        </div>
        <div class="slx-log-actions">
          <button class="slx-soft-btn" type="button" data-slx-clear-logs ${logs.length ? '' : 'disabled'}>清空</button>
          <button class="slx-icon-btn" type="button" data-slx-log-close title="关闭通讯日志">×</button>
        </div>
      </div>
      <div class="slx-log-list">
        ${logs.length ? logItems : emptyContent}
      </div>
    </aside>
  `;
}

function renderApiSettingsPanel(settings) {
  const api = getApiSettings(settings);
  const profile = getActiveApiProfile(settings);

  return `
    <div class="slx-detail-card">
      <div class="slx-detail-title">副 API 设置</div>
      <p>API Key 仅保存在本地。</p>
      <div class="slx-api-config">
        <div class="slx-profile-bar">
          <label class="slx-field">
            <span>当前 Profile</span>
            <select data-slx-api-profile-select>${renderApiProfileOptions(api)}</select>
          </label>
          <div class="slx-profile-actions">
            <button class="slx-soft-btn" type="button" data-slx-new-api-profile>新增</button>
            <button class="slx-soft-btn" type="button" data-slx-delete-api-profile ${api.profiles.length <= 1 ? 'disabled' : ''}>删除</button>
          </div>
        </div>
        <div class="slx-form-grid">
          <label class="slx-field">
            <span>Profile 名称</span>
            <input type="text" data-slx-api-field="name" value="${escapeHtml(profile.name)}" placeholder="默认副 API" />
          </label>
          <label class="slx-field">
            <span>请求地址</span>
            <input type="text" data-slx-api-field="baseUrl" value="${escapeHtml(profile.baseUrl)}" placeholder="https://api.example.com" />
          </label>
          <label class="slx-field">
            <span>API Key</span>
            <div class="slx-secret-field">
              <input type="password" data-slx-api-field="apiKey" value="${escapeHtml(profile.apiKey)}" placeholder="sk-..." autocomplete="off" />
              <button class="slx-secret-toggle" type="button" data-slx-toggle-api-key title="显示 API Key" aria-label="显示 API Key"><i class="fa-solid fa-eye"></i></button>
            </div>
          </label>
          <label class="slx-field">
            <span>模型名</span>
            <select data-slx-api-field="model">${renderModelOptions(profile)}</select>
          </label>
        </div>
      </div>
      <div class="slx-api-actions">
        <button class="slx-soft-btn" type="button" data-slx-save-api>保存配置</button>
        <button class="slx-soft-btn" type="button" data-slx-fetch-models>拉取模型</button>
      </div>
      <div class="slx-api-status">
        <span>最近操作：${escapeHtml(api.lastTestAt || '尚未操作')}</span>
        <b>${escapeHtml(api.lastTestStatus || '未记录')}</b>
      </div>
    </div>
    <div class="slx-detail-card">
      <div class="slx-detail-title">生成传输</div>
      <label class="slx-setting-toggle-row" for="slx-background-streaming-enabled">
        <span>
          <b>后台流式传输（推荐）</b>
          <small>主、副 API 在后台持续接收流式数据，完整生成后仍一次性显示。关闭后使用兼容非流模式。</small>
        </span>
        <input
          id="slx-background-streaming-enabled"
          type="checkbox"
          data-slx-background-streaming
          ${settings.generation?.backgroundStreamingEnabled !== false ? 'checked' : ''}
        />
      </label>
    </div>
  `;
}
function getDashboardSnapshot(settings = getGlobalSettings()) {
  // 复用原有的迁移规则，避免旧设置在第一次切换后又被渲染器迁移覆盖。
  getAffectionSettings(settings);
  getChatBeautifySettings(settings);
  return {
    settings,
    chatState: getChatState(),
    hasChatMetadata: Boolean(getContextSafe()?.chatMetadata),
  };
}

function syncControlInjection(sync) {
  void sync().catch(error => {
    console.warn('[蜃灵助手] 更新模块注入失败。', error);
    notifySummary('warning', '开关已保存，提示词注入未同步。', '蜃灵助手');
  });
}

function syncSummaryControl(enabled) {
  const settings = getGlobalSettings();
  handleAutoSummaryEnabledChanged(settings.enabled && enabled);
  syncSettingsPanelState();
  syncControlInjection(syncEmotionProfileInjection);
  syncControlInjection(() => syncAffectionInjection({ settings, chatState: getChatState() }));
}

function setPluginEnabled(enabled) {
  const settings = getGlobalSettings();
  settings.enabled = enabled;
  saveGlobalSettings();
  handleAutoSummaryEnabledChanged(enabled && settings.modules.summary.enabled);
  syncSettingsPanelState();
  scheduleBeautifyRefresh({ full: true });
  syncControlInjection(syncEmotionProfileInjection);
  syncControlInjection(() => syncAffectionInjection({ settings, chatState: getChatState() }));
  syncControlInjection(syncPlotOutlineInjection);
  queueDashboardRefresh();
}

function openModule(moduleId) {
  const module = MODULES.find(item => item.id === moduleId);
  if (!module) return;
  const settings = getGlobalSettings();
  settings.activeModule = module.id;
  saveGlobalSettings();
  renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
  if (module.id === 'dashboard') panelRoot.querySelector('[data-slx-dashboard-heading]')?.focus({ preventScroll: true });
  else panelRoot.querySelector('.slx-detail-name')?.focus({ preventScroll: true });
}

function bindDashboardActions(panel) {
  if (!panel) return;
  const renderedChatId = getContextInfo().chatId;
  bindDashboardPanelEvents(panel, {
    onEnter: openModule,
    onToggle(moduleId, enabled) {
      const snapshot = getDashboardSnapshot();
      const control = resolveModuleControlState(moduleId, snapshot);
      const target = getModuleControlTarget(moduleId, snapshot);
      if (control?.controlKind !== 'toggle' || control.disabled || !target) return false;
      if (moduleId === 'outline' && renderedChatId !== snapshot.chatState.identity?.chatId) return false;

      const { settings, chatState } = snapshot;
      if (moduleId === 'plugin') {
        setPluginEnabled(enabled);
      } else {
        target.enabled = enabled;
        if (control.scope === 'chat') saveChatState();
        else saveGlobalSettings();

        if (moduleId === 'summary') syncSummaryControl(enabled);
        if (moduleId === 'profile') syncControlInjection(syncEmotionProfileInjection);
        if (moduleId === 'pursuit') syncControlInjection(() => syncAffectionInjection({ settings, chatState }));
        if (moduleId === 'outline') syncControlInjection(syncPlotOutlineInjection);
        if (moduleId === 'chatBeautify') scheduleBeautifyRefresh({ full: true });
      }
      refreshDashboardPanel(panel, getDashboardSnapshot(), bindDashboardActions, { focusKey: `toggle-${moduleId}` });
      return true;
    },
  });
}

function refreshOpenDashboard({ force = false } = {}) {
  if (!isFloatingPanelOpen() || communicationLogOpen) return;
  const panel = panelRoot.querySelector('[data-slx-dashboard]');
  if (panel) refreshDashboardPanel(panel, getDashboardSnapshot(), bindDashboardActions, { force });
}

function queueDashboardRefresh() {
  if (dashboardRefreshQueued || !isFloatingPanelOpen() || communicationLogOpen
    || !panelRoot.querySelector('[data-slx-dashboard]')) return;
  dashboardRefreshQueued = true;
  queueMicrotask(() => {
    dashboardRefreshQueued = false;
    refreshOpenDashboard();
  });
}

function getChatBackupIdentity() {
  const info = getContextInfo();
  const groupId = getContextSafe()?.groupId;
  return groupId ? { ...info, characterId: `group:${groupId}` } : info;
}

function getChatBackupAvailability(info = getChatBackupIdentity(), hasMetadata = Boolean(getContextSafe()?.chatMetadata)) {
  const canExport = hasMetadata && Boolean(String(info.chatId ?? '').trim());
  const canRestore = canExport && isChatScopeAvailable(captureChatScope(info));
  return {
    canExport, canRestore,
    message: !canExport ? '请先打开聊天。' : !canRestore ? '当前聊天身份无法核对，暂不能导入。' : '',
  };
}

function renderChatBackupCard(info, hasMetadata) {
  const { canExport, canRestore, message } = getChatBackupAvailability(info, hasMetadata);
  return `
    <section class="slx-detail-card slx-chat-backup-card" aria-labelledby="slx-chat-backup-heading">
      <h3 class="slx-detail-title" id="slx-chat-backup-heading">当前聊天数据备份</h3>
      <p>仅备份和恢复当前聊天的蜃灵数据，不影响聊天正文、全局设置与外部世界书。</p>
      <div class="slx-chat-backup-actions">
        <button class="slx-soft-btn" type="button" data-slx-backup-export ${canExport ? '' : 'disabled'}>导出当前聊天数据</button>
        <button class="slx-soft-btn" type="button" data-slx-backup-import ${canRestore ? '' : 'disabled'}>导入恢复备份</button>
        <input type="file" accept=".json,application/json" data-slx-backup-file hidden>
      </div>
      <small class="slx-chat-backup-note">备份文件未加密，请妥善保管。</small>
      <small class="slx-chat-backup-note" data-slx-backup-availability ${message ? '' : 'hidden'}>${message}</small>
    </section>`;
}

function syncChatBackupAvailability(root) {
  const hint = root?.querySelector('[data-slx-backup-availability]');
  if (!hint) return;
  const { canExport, canRestore, message } = getChatBackupAvailability();
  root.querySelector('[data-slx-backup-export]').disabled = !canExport;
  root.querySelector('[data-slx-backup-import]').disabled = !canRestore;
  hint.textContent = message;
  hint.hidden = !message;
}

function downloadChatBackup() {
  const context = getContextSafe();
  const identity = getChatBackupIdentity();
  if (!getChatBackupAvailability(identity, Boolean(context?.chatMetadata)).canExport) {
    notifySummary('warning', '请先打开要备份的聊天。', '聊天数据备份');
    return;
  }
  const now = new Date();
  const payload = createChatBackupPayload({ chatState: context.chatMetadata[CHAT_STATE_KEY], identity, exportedAt: now });
  const file = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  try {
    anchor.href = url;
    anchor.download = buildChatBackupFilename(identity, now);
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function renderChatBackupPreview(summary) {
  const { sourceIdentity, targetIdentity, counts } = summary;
  const metrics = [
    ['情感档案', counts.emotionProfiles], ['好感度角色', counts.affectionProfiles], ['剧情大纲章节', counts.outlineChapters],
    ['回忆录条目', counts.memoirEntries], ['回忆录待审', counts.memoirPending], ['采集草稿', counts.captureDrafts],
    ['日记本', counts.diaryBooks], ['日记条目', counts.diaryEntries], ['小剧场收藏', counts.theaterResults],
    ['大总结归档', counts.archiveRecords], ['七日日程', counts.hasSchedule ? '有' : '无'],
  ];
  const exportedAt = Date.parse(summary.exportedAt);
  const formatIdentity = info => `
    <strong>${escapeHtml(info.characterName || '未知角色')}</strong>
    <span>${escapeHtml(info.chatName || info.chatId || '未知聊天')}</span>
  `;
  return `
    <header class="slx-chat-backup-dialog-head">
      <h3 id="slx-chat-backup-preview-heading">确认恢复聊天备份</h3>
      <p class="slx-chat-backup-note">导出于 ${Number.isFinite(exportedAt) ? escapeHtml(new Date(exportedAt).toLocaleString('zh-CN')) : '未知时间'} · 插件 ${escapeHtml(summary.pluginVersion || '未知版本')}</p>
    </header>
    <div class="slx-chat-backup-dialog-body">
      <div class="slx-chat-backup-identities">
        <div><b>备份来源</b>${formatIdentity(sourceIdentity)}</div>
        <div><b>覆盖目标</b>${formatIdentity(targetIdentity)}</div>
      </div>
      <p id="slx-chat-backup-overwrite" class="slx-chat-backup-warning">
        ${summary.isCrossChat ? '<strong>跨聊天导入：</strong>' : ''}将用该备份覆盖当前聊天的全部蜃灵数据，不会合并。建议先另存目标聊天的备份。
      </p>
      <dl class="slx-chat-backup-metrics">
        ${metrics.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}
      </dl>
      <p class="slx-chat-backup-note">不会写入聊天正文或外部世界书。跨聊天时不会沿用原世界书绑定决定。</p>
      <p class="slx-chat-backup-warning" role="alert" data-slx-backup-error hidden></p>
    </div>
    <footer class="slx-chat-backup-actions slx-chat-backup-dialog-actions">
      <button class="slx-soft-btn" type="button" data-slx-backup-cancel autofocus>取消</button>
      <button class="slx-soft-btn slx-chat-backup-confirm" type="button" data-slx-backup-confirm>确认覆盖当前聊天</button>
    </footer>`;
}

function showChatBackupPreview(root, trigger, payload) {
  const identity = getChatBackupIdentity();
  const scope = captureChatScope(identity);
  const dialog = document.createElement('dialog');
  dialog.className = 'slx-chat-backup-dialog';
  dialog.setAttribute('aria-labelledby', 'slx-chat-backup-preview-heading');
  dialog.setAttribute('aria-describedby', 'slx-chat-backup-overwrite');
  dialog.innerHTML = renderChatBackupPreview(summarizeChatBackup(payload, identity));
  const confirmButton = dialog.querySelector('[data-slx-backup-confirm]');
  const cancelButton = dialog.querySelector('[data-slx-backup-cancel]');
  const error = dialog.querySelector('[data-slx-backup-error]');
  const showError = message => {
    error.textContent = message;
    error.hidden = false;
    error.scrollIntoView({ block: 'nearest' });
  };

  cancelButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (cancelButton.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  });
  confirmButton.addEventListener('click', async () => {
    if (!dialog.open || !dialog.isConnected || confirmButton.disabled) return;
    const context = getContextSafe();
    if (!context?.chatMetadata || !evaluateChatScope(scope, getChatBackupIdentity()).valid) {
      showError('聊天已切换，未覆盖任何数据。请取消后在目标聊天重新选择备份。');
      confirmButton.disabled = true;
      cancelButton.focus();
      return;
    }
    const summary = context.chatMetadata[CHAT_STATE_KEY]?.summary;
    if ((summary?.runningTask && summary.runningTask !== 'none')
      || (Array.isArray(summary?.confirmedTasks) && summary.confirmedTasks.some(task => task?.status === 'RUNNING' && task.chatIdentity === scope.chatId))) {
      showError('当前聊天有总结任务正在运行。请等它结束，再确认覆盖。');
      return;
    }

    confirmButton.disabled = true;
    cancelButton.disabled = true;
    confirmButton.textContent = '正在恢复…';
    try {
      await restoreChatStateFromBackup(prepareImportedChatState(payload, identity));
    } catch (failure) {
      showError(failure.message || '恢复失败，请保留原备份。');
      confirmButton.disabled = false;
      cancelButton.disabled = false;
      confirmButton.textContent = '确认覆盖当前聊天';
      cancelButton.focus();
      return;
    }

    const stillCurrent = evaluateChatScope(scope, getChatBackupIdentity()).valid;
    const syncResults = stillCurrent ? await Promise.allSettled([
      syncEmotionProfileInjection(),
      Promise.resolve().then(() => {
        if (evaluateChatScope(scope, getChatBackupIdentity()).valid) {
          return syncAffectionInjection({ settings: getGlobalSettings(), chatState: getChatState() });
        }
      }),
      syncPlotOutlineInjection(),
    ]) : [];
    const detailScrollTop = root.querySelector('.slx-detail')?.scrollTop;
    if (dialog.open) dialog.close();
    if (isFloatingPanelOpen()) {
      renderFloatingPanel({ detailScrollTop, moduleScrollTop: root.querySelector('.slx-module-grid')?.scrollTop });
      root.querySelector('[data-slx-backup-import]:not(:disabled)')?.focus({ preventScroll: true });
    }
    if (syncResults.some(result => result.status === 'rejected')) {
      notifySummary('warning', '备份已恢复并请求保存，但部分提示词注入未同步。', '聊天数据备份');
    } else {
      notifySummary('success', evaluateChatScope(scope, getChatBackupIdentity()).valid ? '已恢复当前聊天数据，并请求酒馆保存。' : '已恢复确认时的目标聊天数据，并请求酒馆保存。', '聊天数据备份');
    }
  });

  root.querySelector('.slx-panel').appendChild(dialog);
  try {
    dialog.showModal();
  } catch (failure) {
    dialog.remove();
    throw failure;
  }
}

function bindChatBackupEvents(root) {
  const importButton = root.querySelector('[data-slx-backup-import]');
  const input = root.querySelector('[data-slx-backup-file]');
  if (!importButton || !input) return;
  let fileScope = null;
  root.querySelector('[data-slx-backup-export]')?.addEventListener('click', () => {
    try {
      downloadChatBackup();
    } catch {
      notifySummary('error', '未能生成备份下载。当前聊天未被修改。', '聊天数据备份');
    }
  });
  importButton.addEventListener('click', () => {
    if (!getChatBackupAvailability().canRestore) {
      notifySummary('warning', '无法核对目标聊天，请先打开聊天。', '聊天数据备份');
      return;
    }
    fileScope = captureChatScope(getChatBackupIdentity());
    input.click();
  });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !fileScope) return;
    const scope = fileScope;
    importButton.disabled = true;
    try {
      const result = parseAndValidateChatBackup(await file.text());
      if (!input.isConnected || !isFloatingPanelOpen()) return;
      if (!getChatBackupAvailability().canRestore || !evaluateChatScope(scope, getChatBackupIdentity()).valid) {
        notifySummary('warning', '读取文件时聊天已切换，未修改聊天。请重新选择备份。', '聊天数据备份');
      } else if (!result.ok) {
        notifySummary('error', result.error, '聊天数据备份');
      } else {
        showChatBackupPreview(root, importButton, result.payload);
      }
    } catch {
      if (input.isConnected && isFloatingPanelOpen()) {
        notifySummary('error', '无法读取或预览此备份文件，当前聊天未被修改。', '聊天数据备份');
      }
    } finally {
      if (input.isConnected) syncChatBackupAvailability(root);
    }
  });
}

function renderModuleDetail(module, settings) {
  if (module.id === 'dashboard') return renderDashboardPanel(getDashboardSnapshot(settings));

  const chatState = getChatState();

  if (module.id === 'summary') {
    return renderSummarySettingsPanel(settings, chatState);
  }

  if (module.id === 'replace') {
    return renderWordReplacePanel(settings);
  }

  if (module.id === 'profile') {
    return renderEmotionProfilePanel(settings, chatState);
  }

  if (module.id === 'diary') {
    return renderDiaryPanel(settings, chatState);
  }

  if (module.id === 'outline') {
    return renderPlotOutlinePanel(settings, chatState);
  }

  if (module.id === 'schedule') {
    return renderSchedulePanel(settings, chatState);
  }

  if (module.id === 'memoir') {
    return renderMemoirPanel(settings, chatState);
  }

  if (module.id === 'theater') {
    return renderMiniTheaterPanel();
  }

  if (module.id === 'pursuit') {
    return renderAffectionPanel();
  }

  if (module.id === 'settings') {
    const info = getContextInfo();
    const diagnostics = getStorageDiagnostics();
    return `
      <div class="slx-settings-module-root">
        <div class="slx-settings-tabs" role="tablist" aria-label="设置页面">
          <button id="slx-settings-tab-basic" type="button" role="tab" aria-controls="slx-settings-tab-panel" aria-selected="${settingsModuleTab === 'basic'}" tabindex="${settingsModuleTab === 'basic' ? '0' : '-1'}" class="${settingsModuleTab === 'basic' ? 'is-active' : ''}" data-slx-settings-tab="basic">基础设置</button>
          <button id="slx-settings-tab-prompts" type="button" role="tab" aria-controls="slx-settings-tab-panel" aria-selected="${settingsModuleTab === 'prompts'}" tabindex="${settingsModuleTab === 'prompts' ? '0' : '-1'}" class="${settingsModuleTab === 'prompts' ? 'is-active' : ''}" data-slx-settings-tab="prompts">提示词</button>
        </div>
        <div id="slx-settings-tab-panel" class="slx-settings-tab-panel" role="tabpanel" aria-labelledby="slx-settings-tab-${settingsModuleTab}">
          ${settingsModuleTab === 'prompts' ? renderPromptEditorPanel(settings) : `
            ${renderApiSettingsPanel(settings)}
            <div class="slx-detail-card slx-muted-card">
              <div class="slx-detail-title">当前环境</div>
              ${renderDiagnosticLine('角色', info.characterName)}
              ${renderDiagnosticLine('角色 ID', info.characterId || '未读取')}
              ${renderDiagnosticLine('聊天', info.chatName)}
              ${renderDiagnosticLine('聊天 ID', info.chatId || '未读取')}
              ${renderDiagnosticLine('版本', PLUGIN_VERSION)}
            </div>
            ${renderChatBackupCard(getChatBackupIdentity(), diagnostics.hasChatMetadata)}
            <div class="slx-detail-card slx-muted-card">
              <div class="slx-detail-title">状态诊断</div>
              ${renderDiagnosticLine('全局设置键', diagnostics.globalKey)}
              ${renderDiagnosticLine('聊天状态键', diagnostics.chatKey)}
              ${renderDiagnosticLine('扩展设置可用', diagnostics.hasExtensionSettings ? '是' : '否')}
              ${renderDiagnosticLine('聊天 metadata 可用', diagnostics.hasChatMetadata ? '是' : '否')}
              ${renderDiagnosticLine('全局保存函数', diagnostics.canSaveGlobal ? '可用' : '未发现')}
              ${renderDiagnosticLine('聊天保存函数', diagnostics.canSaveChat ? '可用' : '未发现，暂用设置保存兜底')}
              ${renderDiagnosticLine('通讯日志数', getCommunicationLogs(settings).length)}
              ${renderContextDiagnostics()}
              ${renderDiagnosticLine('全局最近保存', diagnostics.globalLastSavedAt)}
              ${renderDiagnosticLine('聊天最近保存', diagnostics.chatLastSavedAt)}
            </div>
          `}
        </div>
      </div>
    `;
  }

  return `
    <div class="slx-detail-card">
      <div class="slx-detail-kicker">${slxIcon(module.icon)} ${escapeHtml(module.title)}</div>
      <div class="slx-detail-title">待接入</div>
      <p>${escapeHtml(module.desc)}</p>
    </div>
    <div class="slx-detail-card slx-muted-card">
      <div class="slx-detail-title">当前聊天快照</div>
      ${renderDiagnosticLine('小总结计数', chatState.summary.smallSummaryCount)}
      ${renderDiagnosticLine('回忆录条目数', (chatState.memoir.entries || []).length)}
    </div>
  `;
}

function renderFloatingPanel(options = {}) {
  const settings = getGlobalSettings();
  const activeModule = getActiveModule(settings);

  if (!panelRoot) {
    panelRoot = document.createElement('div');
    panelRoot.id = 'shenling-assistant-panel-root';
    document.body.appendChild(panelRoot);
  }

  const panelClasses = [
    'slx-panel',
    communicationLogOpen ? 'slx-panel-log-only' : '',
    activeModule.id === 'profile' && isEmotionProfileEditorOpen() ? 'slx-panel-emotion-editor-only' : '',
    activeModule.id === 'pursuit' && isAffectionEditorOpen() ? 'slx-panel-affection-editor-only' : '',
    activeModule.id === 'diary' && isDiaryNotebookOpen() ? 'slx-panel-diary-book-only' : '',
    activeModule.id === 'theater' && isMiniTheaterOverlayOpen() ? 'slx-panel-theater-preview-only' : '',
    activeModule.id === 'outline' && isPlotOutlineEditorOpen() ? 'slx-panel-outline-editor-only' : '',
    activeModule.id === 'memoir' && isCaptureWorldbookModalOpen() ? 'slx-panel-capture-wb-only' : '',
    activeModule.id === 'settings' && isPromptEditorOverlayOpen() ? 'slx-panel-prompt-editor-only' : '',
  ].filter(Boolean).join(' ');

  panelRoot.innerHTML = `
    <div class="slx-backdrop" data-slx-close="true"></div>
    <section class="${panelClasses}" data-theme="${escapeHtml(settings.theme)}">
      <div class="slx-bubbles"><span></span><span></span><span></span><span></span></div>
      <header class="slx-header">
        <div class="slx-brand">
          <span class="slx-brand-mark">${slxIcon('brand')}</span>
          <span>
            <b>蜃灵助手</b>
            <small>ShenLing Extension</small>
          </span>
        </div>
        <div class="slx-header-actions">
          <button class="slx-icon-btn slx-log-toggle${hasFailedCommunicationLog(settings) ? ' slx-log-toggle-alert' : ''}" type="button" data-slx-log-toggle title="通讯日志" aria-label="通讯日志">${slxIcon('log')}</button>
          <button class="slx-icon-btn" type="button" data-slx-theme title="切换主题" aria-label="切换主题">${slxIcon(settings.theme === 'dark' ? 'sun' : 'moon')}</button>
          <button class="slx-icon-btn" type="button" data-slx-close="true" title="关闭" aria-label="关闭面板">${slxIcon('close')}</button>
        </div>
      </header>
      <main class="slx-body">
        <nav class="slx-module-grid">
          ${MODULES.map(module => createModuleButton(module, settings).outerHTML).join('')}
        </nav>
        <section class="slx-detail">
          ${activeModule.id === 'dashboard' ? '' : `<div class="slx-detail-head">
            <div class="slx-detail-main">
              <span class="slx-detail-icon">${slxIcon(activeModule.icon)}</span>
              <div>
                <div class="slx-detail-name" tabindex="-1">${escapeHtml(activeModule.title)}</div>
                <div class="slx-detail-desc">${escapeHtml(activeModule.desc)}</div>
              </div>
            </div>
            <div class="slx-detail-actions">${renderModuleHeaderAction(activeModule, settings)}</div>
          </div>`}
          ${renderModuleDetail(activeModule, settings)}
        </section>
      </main>
      ${renderCommunicationLogPanel(settings)}
    </section>
  `;

  panelRoot.querySelectorAll('[data-slx-close]').forEach(node => {
    node.addEventListener('click', closeFloatingPanel);
  });

  panelRoot.querySelector('[data-slx-theme]')?.addEventListener('click', () => {
    settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
    saveGlobalSettings();
    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
    syncSettingsPanelState();
  });

  panelRoot.querySelector('[data-slx-log-toggle]')?.addEventListener('click', () => {
    communicationLogOpen = !communicationLogOpen;
    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
  });

  panelRoot.querySelector('[data-slx-log-close]')?.addEventListener('click', () => {
    communicationLogOpen = false;
    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
  });

  panelRoot.querySelector('[data-slx-clear-logs]')?.addEventListener('click', () => {
    clearCommunicationLogs();
    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
    syncSettingsPanelState();
  });

  panelRoot.querySelectorAll('[data-slx-copy-log]').forEach(button => {
    button.addEventListener('click', async () => {
      const logId = button.dataset.slxCopyLog;
      const log = getCommunicationLogs().find(item => item.id === logId);
      if (!log) return;

      try {
        await copyText(formatCommunicationLogForCopy(log));
        button.textContent = '已复制';
        setTimeout(() => {
          button.textContent = '复制';
        }, 1200);
      } catch (error) {
        console.warn('[蜃灵助手] 复制通讯日志失败。', error);
        button.textContent = '失败';
      }
    });
  });

  const syncApiFormToSettings = () => {
    const profile = getActiveApiProfile(settings);
    panelRoot.querySelectorAll('[data-slx-api-field]').forEach(input => {
      const field = input.dataset.slxApiField;
      if (field && Object.hasOwn(profile, field)) {
        profile[field] = input.value;
      }
    });
    profile.endpointPath = '/v1/chat/completions';
  };

  panelRoot.querySelectorAll('[data-slx-summary-api-mode]').forEach(button => {
    button.addEventListener('click', () => {
      const api = getApiSettings(settings);
      api.mode = button.dataset.slxSummaryApiMode === 'main_api' ? 'main_api' : 'secondary_api';
      saveGlobalSettings();
      renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
      syncSettingsPanelState();
    });
  });

  panelRoot.querySelector('[data-slx-api-profile-select]')?.addEventListener('change', event => {
    syncApiFormToSettings();
    getApiSettings(settings).activeProfileId = event.currentTarget.value;
    saveGlobalSettings();
    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
    syncSettingsPanelState();
  });

  panelRoot.querySelector('[data-slx-new-api-profile]')?.addEventListener('click', () => {
    syncApiFormToSettings();
    createApiProfile(settings);
    saveGlobalSettings();
    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
    syncSettingsPanelState();
  });

  panelRoot.querySelector('[data-slx-delete-api-profile]')?.addEventListener('click', () => {
    if (!confirm('删除当前 API Profile？')) {
      return;
    }
    deleteActiveApiProfile(settings);
    saveGlobalSettings();
    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
    syncSettingsPanelState();
  });

  panelRoot.querySelector('[data-slx-toggle-api-key]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    const input = panelRoot.querySelector('[data-slx-api-field="apiKey"]');
    if (!input) return;

    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    button.innerHTML = `<i class="fa-solid ${isHidden ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
    button.title = isHidden ? '隐藏 API Key' : '显示 API Key';
    button.setAttribute('aria-label', button.title);
  });

  panelRoot.querySelector('[data-slx-background-streaming]')?.addEventListener('change', event => {
    const settings = getGlobalSettings();
    settings.generation = settings.generation || {};
    settings.generation.backgroundStreamingEnabled = event.target.checked === true;
    saveGlobalSettings();
    // Preference only affects the next new generation; do not restart running tasks.
  });

  panelRoot.querySelector('[data-slx-save-api]')?.addEventListener('click', event => {
    syncApiFormToSettings();
    saveGlobalSettings();
    event.currentTarget.textContent = '已保存';
    setTimeout(() => {
      event.currentTarget.textContent = '保存配置';
    }, 1200);
    syncSettingsPanelState();
  });

  panelRoot.querySelector('[data-slx-fetch-models]')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    syncApiFormToSettings();
    saveGlobalSettings();
    button.disabled = true;
    button.textContent = '拉取中...';

    await fetchSecondaryApiModels();
    saveGlobalSettings();

    renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
    syncSettingsPanelState();
  });


  bindDashboardActions(panelRoot.querySelector('[data-slx-dashboard]'));
  bindChatBackupEvents(panelRoot);
  bindSummaryPanelEvents(panelRoot, settings);
  bindWordReplacePanelEvents(panelRoot, settings);
  bindEmotionProfilePanelEvents(panelRoot, settings);
  bindDiaryPanelEvents(panelRoot);
  bindContextDiagnosticsPanelEvents(panelRoot);
  bindMemoirPanelEvents(panelRoot, settings);
  bindMiniTheaterPanelEvents(panelRoot);
  bindPlotOutlinePanelEvents(panelRoot);
  bindSchedulePanelEvents(panelRoot);
  bindAffectionPanelEvents(panelRoot);
  bindPromptEditorPanelEvents(panelRoot, settings, {
    refresh: () => renderFloatingPanel({
      moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0,
      detailScrollTop: panelRoot.querySelector('.slx-detail')?.scrollTop ?? 0,
    }),
  });

  panelRoot.querySelectorAll('[data-slx-settings-tab]').forEach(button => {
    button.addEventListener('click', () => {
      settingsModuleTab = button.dataset.slxSettingsTab === 'prompts' ? 'prompts' : 'basic';
      closePromptEditorOverlays();
      renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
    });
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      settingsModuleTab = event.key === 'ArrowLeft' || event.key === 'Home' ? 'basic' : 'prompts';
      closePromptEditorOverlays();
      renderFloatingPanel({ moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0 });
      panelRoot.querySelector(`[data-slx-settings-tab="${settingsModuleTab}"]`)?.focus();
    });
  });

  panelRoot.querySelectorAll('.slx-module-btn').forEach(button => {
    button.addEventListener('click', () => openModule(button.dataset.moduleId));
  });

  const moduleGrid = panelRoot.querySelector('.slx-module-grid');
  if (moduleGrid && Number.isFinite(options.moduleScrollTop)) {
    moduleGrid.scrollTop = options.moduleScrollTop;
  } else {
    panelRoot.querySelector('.slx-module-btn-active')?.scrollIntoView({ block: 'nearest' });
  }

  const detailPanel = panelRoot.querySelector('.slx-detail');
  if (detailPanel && Number.isFinite(options.detailScrollTop)) {
    detailPanel.scrollTop = options.detailScrollTop;
  }


}

function isFloatingPanelOpen() {
  return Boolean(panelRoot?.classList?.contains('slx-panel-open'));
}

/**
 * Background / event-driven panel refresh.
 * Closed panel → no-op (must not build a hidden full panel).
 * Open panel → full renderFloatingPanel.
 * Explicit openFloatingPanel always calls renderFloatingPanel directly.
 */
function refreshFloatingPanelIfOpen(options = {}) {
  if (!isFloatingPanelOpen()) return false;
  renderFloatingPanel(options);
  return true;
}

function openFloatingPanel() {
  const settings = getGlobalSettings();
  settings.ui.lastOpenedAt = formatTimestamp();
  saveGlobalSettings();
  requestViewportSync();
  scanExistingSummaryState();
  registerImmediateWordReplaceEvents();
  registerConfirmedLifecycleEvents();
  registerEmotionProfileEvents();
  registerAffectionWorkflowEvents();
  registerPendingCommitEvents();
  registerPromptStateLineSanitizerEvents();
  renderFloatingPanel();
  document.body.classList.add('slx-panel-open-lock');
  panelRoot?.classList.add('slx-panel-open');
}

function closeFloatingPanel() {
  closeMiniTheaterPreview({ refresh: false });
  closePromptEditorOverlays();
  panelRoot?.classList.remove('slx-panel-open');
  document.body.classList.remove('slx-panel-open-lock');
  communicationLogOpen = false;
}

function saveFloatingButtonPosition(button) {
  const settings = getGlobalSettings();
  const positionStore = getFloatingButtonPositionStore(settings);
  const rect = button.getBoundingClientRect();
  const viewport = getViewportBox();
  positionStore[getFloatingButtonMode()] = {
    xRatio: clampNumber((rect.left + rect.width / 2) / viewport.width, 0, 1),
    yRatio: clampNumber((rect.top + rect.height / 2) / viewport.height, 0, 1),
  };
  saveGlobalSettings();
}

function bindFloatingButtonDrag(button) {
  let dragState = null;

  button.addEventListener('pointerdown', event => {
    if (event.button !== undefined && event.button !== 0) return;
    const rect = button.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startLeft: rect.left,
      startTop: rect.top,
      moved: false,
    };
    button.setPointerCapture?.(event.pointerId);
  });

  button.addEventListener('pointermove', event => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) < FLOATING_BUTTON_DRAG_THRESHOLD) return;

    dragState.moved = true;
    event.preventDefault();
    button.classList.add('shenling-assistant-fab-dragging');
    const point = clampFloatingButtonPoint(dragState.startLeft + dx, dragState.startTop + dy, button);
    button.dataset.position = 'custom';
    button.style.left = `${point.left}px`;
    button.style.top = `${point.top}px`;
    button.style.right = 'auto';
    button.style.bottom = 'auto';
  });

  const finishDrag = event => {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    button.releasePointerCapture?.(event.pointerId);
    button.classList.remove('shenling-assistant-fab-dragging');
    if (dragState.moved) {
      floatingButtonIgnoreClick = true;
      saveFloatingButtonPosition(button);
    }
    dragState = null;
  };

  button.addEventListener('pointerup', finishDrag);
  button.addEventListener('pointercancel', finishDrag);
}

function syncFloatingButtonState(options = {}) {
  const settings = getGlobalSettings();
  const button = document.querySelector('#shenling-assistant-fab');
  if (!button) return;

  const shouldShow = Boolean(settings.enabled && settings.ui.showFloatingButton);
  button.hidden = !shouldShow;
  button.dataset.theme = settings.theme === 'dark' ? 'dark' : 'light';

  // 插件禁用或 FAB 隐藏后不再做 geometry 读写。
  if (!shouldShow || button.hidden) {
    return;
  }
  if (options.allowGeometry === false) {
    return;
  }

  // 无自定义位置时不做 getBoundingClientRect / clamp。
  if (!getFloatingButtonCustomPosition(settings)) {
    button.dataset.position = 'default';
    button.style.left = '';
    button.style.top = '';
    button.style.right = '';
    button.style.bottom = '';
    return;
  }

  applyFloatingButtonCustomPosition(button, settings);
}

function shouldShowWandMenuEntry(settings = getGlobalSettings()) {
  return Boolean(settings.enabled && settings.ui.showWandMenuEntry);
}

/**
 * Idempotent mount of the SillyTavern magic-wand menu entry.
 * Safe no-op when #extensionsMenu is missing.
 */
function ensureWandMenuEntry() {
  const menu = document.querySelector('#extensionsMenu');
  if (!menu) return false;

  let container = document.querySelector('#shenling-assistant-wand-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'shenling-assistant-wand-container';
    container.className = 'extension_container';
    menu.appendChild(container);
  }

  // Hot-reload safety: keep exactly one container / entry in the document.
  document.querySelectorAll('#shenling-assistant-wand-container').forEach((node, index) => {
    if (index > 0) node.remove();
  });
  container = document.querySelector('#shenling-assistant-wand-container');
  if (!container) return false;

  let entry = container.querySelector('#shenling-assistant-wand-entry');
  if (!entry) {
    document.querySelectorAll('#shenling-assistant-wand-entry').forEach(node => node.remove());
    entry = document.createElement('div');
    entry.id = 'shenling-assistant-wand-entry';
    entry.className = 'list-group-item flex-container flexGap5';
    entry.setAttribute('role', 'button');
    entry.setAttribute('tabindex', '0');
    entry.title = '打开蜃灵助手';
    entry.innerHTML = `
      <div class="fa-solid fa-moon extensionsMenuExtensionButton"></div>
      蜃灵助手
    `;
    entry.addEventListener('click', () => {
      openFloatingPanel();
    });
    entry.dataset.slxWandBound = '1';
    container.appendChild(entry);
  } else {
    container.querySelectorAll('#shenling-assistant-wand-entry').forEach((node, index) => {
      if (index > 0) node.remove();
    });
  }

  syncWandMenuEntryState();
  return true;
}

function syncWandMenuEntryState() {
  const settings = getGlobalSettings();
  const container = document.querySelector('#shenling-assistant-wand-container');
  if (!container) return;

  const shouldShow = shouldShowWandMenuEntry(settings);
  container.hidden = !shouldShow;
  const entry = container.querySelector('#shenling-assistant-wand-entry');
  if (entry) entry.hidden = !shouldShow;
}

function syncSettingsPanelState() {
  const settings = getGlobalSettings();
  const enabledInput = document.querySelector('#shenling-assistant-enabled');
  if (enabledInput) enabledInput.checked = Boolean(settings.enabled);

  const floatingInput = document.querySelector('#shenling-assistant-floating-enabled');
  if (floatingInput) floatingInput.checked = Boolean(settings.ui.showFloatingButton);

  const wandInput = document.querySelector('#shenling-assistant-wand-enabled');
  if (wandInput) wandInput.checked = Boolean(settings.ui.showWandMenuEntry);

  syncFloatingButtonState();
  ensureWandMenuEntry();
  syncWandMenuEntryState();
}

function renderFloatingButton() {
  if (document.querySelector('#shenling-assistant-fab')) {
    syncFloatingButtonState();
    return;
  }

  const button = document.createElement('button');
  button.id = 'shenling-assistant-fab';
  button.className = 'shenling-assistant-fab';
  button.type = 'button';
  button.title = '打开蜃灵助手';
  button.setAttribute('aria-label', '打开蜃灵助手');
  button.innerHTML = `
    <span class="shenling-assistant-fab-mark" aria-hidden="true">
      <span></span>
      <span></span>
      <span></span>
    </span>
  `;
  bindFloatingButtonDrag(button);
  button.addEventListener('click', event => {
    if (floatingButtonIgnoreClick) {
      event.preventDefault();
      floatingButtonIgnoreClick = false;
      return;
    }
    openFloatingPanel();
  });
  document.body.appendChild(button);
  syncFloatingButtonState();
}

function renderSettingsPanel() {
  if (document.querySelector('#shenling-assistant-settings')) return;

  const settings = getGlobalSettings();
  const container = document.createElement('div');
  container.id = 'shenling-assistant-settings';
  container.className = 'shenling-assistant-settings';
  container.innerHTML = `
    <div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>蜃灵助手</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <div class="shenling-assistant-card">
          <div class="shenling-assistant-title-row">
            <div class="shenling-assistant-title">蜃灵助手</div>
            <span class="shenling-assistant-badge">${PLUGIN_VERSION}</span>
          </div>
          <button id="shenling-assistant-open" class="shenling-assistant-open-btn" type="button">
            <span>进入面板</span>
            <i class="fa-solid fa-chevron-right"></i>
          </button>
          <div class="shenling-assistant-toggle-row">
            <label class="checkbox_label shenling-assistant-row" for="shenling-assistant-enabled">
              <input id="shenling-assistant-enabled" type="checkbox" ${settings.enabled ? 'checked' : ''} />
              <span>启用插件</span>
            </label>
          </div>
          <div class="shenling-assistant-shortcut-group">
            <div class="shenling-assistant-shortcut-label">快捷入口</div>
            <div class="shenling-assistant-toggle-row">
              <label class="checkbox_label shenling-assistant-row" for="shenling-assistant-floating-enabled">
                <input id="shenling-assistant-floating-enabled" type="checkbox" ${settings.ui.showFloatingButton ? 'checked' : ''} />
                <span>启用悬浮球</span>
              </label>
              <label class="checkbox_label shenling-assistant-row" for="shenling-assistant-wand-enabled">
                <input id="shenling-assistant-wand-enabled" type="checkbox" ${settings.ui.showWandMenuEntry ? 'checked' : ''} />
                <span>显示在魔法棒菜单</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const host = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
  if (!host) {
    console.warn('[蜃灵助手] 未找到扩展设置面板容器。');
    return;
  }

  host.appendChild(container);

  container.querySelector('#shenling-assistant-open')?.addEventListener('click', openFloatingPanel);
  container.querySelector('#shenling-assistant-enabled')?.addEventListener('change', event => {
    setPluginEnabled(Boolean(event.currentTarget.checked));
  });
  container.querySelector('#shenling-assistant-floating-enabled')?.addEventListener('change', event => {
    settings.ui.showFloatingButton = Boolean(event.currentTarget.checked);
    saveGlobalSettings();
    syncSettingsPanelState();
  });
  container.querySelector('#shenling-assistant-wand-enabled')?.addEventListener('change', event => {
    settings.ui.showWandMenuEntry = Boolean(event.currentTarget.checked);
    saveGlobalSettings();
    syncSettingsPanelState();
  });

  console.info('[蜃灵助手] 设置入口已挂载。');
}

function init() {
  console.info('[蜃灵助手] 插件已加载。');
  requestViewportSync();
  globalThis.addEventListener?.('resize', requestViewportSync, { passive: true });
  globalThis.visualViewport?.addEventListener?.('resize', requestViewportSync, { passive: true });
  globalThis.visualViewport?.addEventListener?.('scroll', requestViewportSync, { passive: true });
  configureSummaryPanel({
    getActiveApiProfile,
    getApiSettings,
    getPanelRoot: () => panelRoot,
    refreshPanel: renderFloatingPanel,
    syncSettingsPanelState,
    onAutoSummaryEnabledChanged: syncSummaryControl,
  });
  configureWordReplacePanel({
    getPanelRoot: () => panelRoot,
    refreshPanel: renderFloatingPanel,
  });
  configureEmotionProfilePanel({
    refreshPanel: renderFloatingPanel,
  });
  configureDiaryPanel({
    addCommunicationLog,
    getActiveApiProfile,
    refreshPanel: renderFloatingPanel,
  });
  configureContextDiagnosticsPanel({
    refreshPanel: renderFloatingPanel,
  });
  configureMemoirPanel({
    refreshPanel: () => renderFloatingPanel({
      moduleScrollTop: panelRoot?.querySelector('.slx-module-grid')?.scrollTop,
      detailScrollTop: panelRoot?.querySelector('.slx-detail')?.scrollTop,
    }),
  });
  configureMiniTheaterPanel({
    addCommunicationLog,
    closePanel: closeFloatingPanel,
    getActiveApiProfile,
    refreshPanel: renderFloatingPanel,
  });
  configurePlotOutlinePanel({
    refreshPanel: () => renderFloatingPanel({
      moduleScrollTop: panelRoot?.querySelector('.slx-module-grid')?.scrollTop,
      detailScrollTop: panelRoot?.querySelector('.slx-detail')?.scrollTop,
    }),
  });
  configureSchedulePanel({
    refreshPanel: () => renderFloatingPanel({
      moduleScrollTop: panelRoot?.querySelector('.slx-module-grid')?.scrollTop,
      detailScrollTop: panelRoot?.querySelector('.slx-detail')?.scrollTop,
    }),
  });
  configureAffectionPanel({
    refreshPanel: () => renderFloatingPanel({
      moduleScrollTop: panelRoot?.querySelector('.slx-module-grid')?.scrollTop,
      detailScrollTop: panelRoot?.querySelector('.slx-detail')?.scrollTop,
    }),
  });
  configureAffectionWorkflow({
    addCommunicationLog,
    getActiveApiProfile,
    // Background effect-driven refresh must not rebuild a closed panel.
    refreshPanel: refreshFloatingPanelIfOpen,
  });
  configureScheduleWorkflow({
    addCommunicationLog,
    getActiveApiProfile,
  });
  configureCaptureWorkflow({
    addCommunicationLog,
    getActiveApiProfile,
  });
  configurePlotOutlineWorkflow({
    addCommunicationLog,
    getActiveApiProfile,
  });
  configureSummaryWorkflow({
    addCommunicationLog,
    getActiveApiProfile,
    getApiSettings,
    refreshSummaryPanel: refreshSummaryPanelAfterAction,
  });
  configureEmotionProfileWorkflow({
    notify: notifySummary,
    // MESSAGE_UPDATED / SWIPED and other workflow-driven refreshes stay silent while closed.
    refreshPanel: refreshFloatingPanelIfOpen,
  });
  getGlobalSettings();
  getChatState();
  clearStaleSummaryRunningTask('插件重新加载');
  scanExistingSummaryState();
  registerImmediateWordReplaceEvents();
  const confirmedEffects = registerConfirmedEffects();
  const confirmedConsumer = registerConfirmedSummaryConsumer({
    generate: generateConfirmedSummaryForTask,
    write: writeConfirmedSummaryForTask,
    generateGroup: generateConfirmedSummaryForGroup,
    writeGroup: writeConfirmedSummaryForGroup,
    onSummaryCommitted: (task, result) => confirmedEffects.scheduleConfirmedEffects(
      task.taskKey,
      result?.effectMemory || result?.memory,
    ),
  });
  registerConfirmedLifecycleEvents({
    shouldCreateTask: shouldRunAutoSummary,
    onTaskCreated: task => confirmedConsumer.holdConfirmedTaskUntilGenerationTerminal(task),
  });
  registerEmotionProfileEvents();
  registerAffectionWorkflowEvents();
  registerPendingCommitEvents();
  registerPromptStateLineSanitizerEvents();
  registerPlotOutlineEvents();
  registerWorldInfoContextEvents();
  registerChatBeautifyRenderer();
  setChatStateSavedHandler(queueDashboardRefresh);
  registerTavernEvent(getTavernEventsSafe().CHAT_CHANGED, () => {
    refreshOpenDashboard({ force: true });
    if (isFloatingPanelOpen()) syncChatBackupAvailability(panelRoot);
  });
  renderSettingsPanel();
  renderFloatingButton();
  ensureWandMenuEntry();
  syncSettingsPanelState();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
