import {
  DEFAULT_SUMMARY_EXCLUDE_TAGS,
  DEFAULT_SUMMARY_INCLUDE_TAGS,
  GRAND_MEMORY_BLOCK_RE,
} from '../../constants.js';
import {
  escapeHtml,
  formatTagList,
  getSummarySourceTags,
  parseTagList,
} from '../../utils/text.js';
import {
  createMessageIdRange,
  formatMessageIdList,
  getChatMessageById,
  getChatMessagesSafe,
  setChatMessageContent,
} from '../../core/chat.js';
import { captureChatScope, evaluateChatScope } from '../../core/chat-scope.js';
import { getSummaryTaskLabel } from '../../core/module-controls.js';
import {
  assertGrandMemoryContent,
  extractMemoryBlocks,
  getLegacyArchiveBatchSize,
  normalizeGrandMemoryBlock,
  normalizeMemoryBlock,
} from '../../core/summary.js';
import {
  getChatState,
  getSummarySettings,
  saveChatState,
  saveGlobalSettings,
} from '../../core/settings.js';
import {
  createLegacyArchivePlan,
  createTotalGrandMemoryPlan,
  processLegacyGrandArchive,
  processTotalGrandMemory,
  recoverStaleLegacyArchive,
  updateLegacyArchiveStatus,
} from './archive.js';
import { SUMMARY_TRANSPORT_POLICY } from './generation.js';
import {
  getEditableSummaryMessage,
  parseManualSummaryFloor,
  regenerateLatestGrandMemory,
  regenerateMemoryForMessage,
  summarizeOpeningMessage,
  writeManualMemoryToMessage,
} from './manual.js';
import { evaluateManualChatGuards } from './manual-guard.js';
import { notifySummary } from './runtime.js';
import {
  clearStaleSummaryRunningTask,
  clearSummaryWriteIgnored,
  markSummaryWriteIgnored,
  scanExistingSummaryState,
} from './state.js';

let memoryEditorState = null;
let grandMemoryEditorState = null;
let summaryPanelOptions = {
  getActiveApiProfile: null,
  getApiSettings: null,
  getPanelRoot: null,
  refreshPanel: null,
  syncSettingsPanelState: null,
  onAutoSummaryEnabledChanged: null,
};

export function configureSummaryPanel(options = {}) {
  summaryPanelOptions = {
    ...summaryPanelOptions,
    ...options,
  };
}

function getPanelRoot() {
  return typeof summaryPanelOptions.getPanelRoot === 'function' ? summaryPanelOptions.getPanelRoot() : null;
}

function getActiveApiProfileForPanel(settings) {
  return typeof summaryPanelOptions.getActiveApiProfile === 'function'
    ? summaryPanelOptions.getActiveApiProfile(settings)
    : { model: '' };
}

function getApiSettingsForPanel(settings) {
  return typeof summaryPanelOptions.getApiSettings === 'function'
    ? summaryPanelOptions.getApiSettings(settings)
    : { mode: 'secondary_api' };
}

function rerenderSummaryPanelFromRoot(panelRoot = getPanelRoot()) {
  if (!panelRoot) return;
  if (typeof summaryPanelOptions.refreshPanel === 'function') {
    summaryPanelOptions.refreshPanel({
      moduleScrollTop: panelRoot.querySelector('.slx-module-grid')?.scrollTop ?? 0,
      detailScrollTop: panelRoot.querySelector('.slx-detail')?.scrollTop ?? 0,
    });
  }
  if (typeof summaryPanelOptions.syncSettingsPanelState === 'function') {
    summaryPanelOptions.syncSettingsPanelState();
  }
}

function renderDiagnosticLine(label, value) {
  return `<div class="slx-info-line"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`;
}

function createArchiveRecordView(record, messagesById = null) {
  const totalIds = createMessageIdRange(record.archiveFrom, record.archiveTo);
  const hiddenIds = [];
  const visibleIds = [];
  const missingIds = [];
  const getMessage = id => (messagesById ? messagesById.get(Number(id)) || null : getChatMessageById(id));

  totalIds.forEach(messageId => {
    const message = getMessage(messageId);
    if (!message) {
      missingIds.push(messageId);
    } else if (message.is_hidden) {
      hiddenIds.push(messageId);
    } else {
      visibleIds.push(messageId);
    }
  });

  const summaryMessage = getMessage(record.summaryMessageId);
  const summaryMissing = !summaryMessage;
  const summaryHidden = Boolean(summaryMessage?.is_hidden);
  const summaryStatus = summaryMissing ? '大总结缺失' : summaryHidden ? '大总结被隐藏' : '大总结显示中';

  return {
    record,
    totalIds,
    hiddenIds,
    visibleIds,
    missingIds,
    summaryHidden,
    summaryMissing,
    summaryStatus,
  };
}

function renderArchiveRecordView(view) {
  const warnClass = view.summaryHidden || view.summaryMissing ? ' slx-archive-pill-warn' : '';
  const rangePrefix = view.record.rangeType === 'floor'
    ? '旧聊 ' + escapeHtml(view.record.archiveFrom) + '-' + escapeHtml(view.record.archiveTo) + '｜'
    : view.record.memoryFrom !== null && view.record.memoryFrom !== undefined
      ? '记忆 ' + escapeHtml(view.record.memoryFrom) + '-' + escapeHtml(view.record.memoryTo) + '｜'
      : '';
  return `
    <div class="slx-archive-item">
      <div class="slx-archive-top">
        <div class="slx-archive-title">
          第 ${escapeHtml(view.record.summaryMessageId)} 楼大总结
          <span>${rangePrefix}归档范围 ${escapeHtml(view.record.archiveFrom)}-${escapeHtml(view.record.archiveTo)}</span>
        </div>
        <button class="slx-mini-action-btn" type="button" data-slx-edit-grand-memory="${escapeHtml(view.record.summaryMessageId)}" title="编辑大总结正文" ${view.summaryMissing ? 'disabled' : ''}><i class="fa-solid fa-pen-to-square"></i></button>
      </div>
      <div class="slx-archive-statline">
        <span class="slx-archive-pill">隐藏 ${view.hiddenIds.length}/${view.totalIds.length}</span>
        <span class="slx-archive-pill">显示 ${view.visibleIds.length}</span>
        ${view.missingIds.length ? `<span class="slx-archive-pill slx-archive-pill-warn">缺失 ${view.missingIds.length}</span>` : ''}
        <span class="slx-archive-pill${warnClass}">${escapeHtml(view.summaryStatus)}</span>
      </div>
      ${view.visibleIds.length ? `<div class="slx-archive-detail">当前显示楼层：${escapeHtml(formatMessageIdList(view.visibleIds))}</div>` : ''}
      ${view.missingIds.length ? `<div class="slx-archive-detail slx-archive-warn">未找到楼层：${escapeHtml(formatMessageIdList(view.missingIds))}</div>` : ''}
    </div>
  `;
}

export function refreshSummaryPanelAfterAction() {
  const panelRoot = getPanelRoot();
  if (!panelRoot?.classList.contains('slx-panel-open')) return;
  rerenderSummaryPanelFromRoot(panelRoot);
}

function openMemoryEditorForMessage(messageId) {
  const chatMessage = getEditableSummaryMessage(messageId);
  const memories = extractMemoryBlocks(chatMessage.message);
  if (memories.length === 0) throw new Error(`第 ${Number(messageId)} 楼没有 <memory> 小总结。`);
  memoryEditorState = {
    scope: captureChatScope(),
    messageId: Number(messageId),
    content: memories.at(-1) || '',
    saveLabel: '保存',
  };
  refreshSummaryPanelAfterAction();
}

function closeMemoryEditor() {
  memoryEditorState = null;
  refreshSummaryPanelAfterAction();
}

async function saveMemoryEditorContent() {
  const editor = memoryEditorState;
  if (!editor) return;
  const { messageId, scope } = editor;
  if (!evaluateChatScope(scope).valid) throw new Error('聊天已切换或不可用，请重新打开小总结编辑器。');
  const textarea = getPanelRoot()?.querySelector('[data-slx-memory-editor-content]');
  const rawContent = String(textarea?.value || '').trim();
  if (!rawContent) throw new Error('小总结内容不能为空。');

  editor.saveLabel = '保存中...';
  refreshSummaryPanelAfterAction();
  try {
    const result = await writeManualMemoryToMessage(messageId, rawContent, {
      chatIdentity: scope.chatId,
      validateAfterWrite: () => evaluateManualChatGuards(scope),
    });
    if (!result.ok) throw new Error('保存期间聊天已切换，请返回原聊天核对小总结。');
    editor.content = normalizeMemoryBlock(rawContent);
    editor.saveLabel = '已保存';
    notifySummary('success', `已保存第 ${messageId} 楼小总结。`, '小总结管理');
    refreshSummaryPanelAfterAction();
    window.setTimeout(() => {
      if (memoryEditorState === editor) {
        editor.saveLabel = '保存';
        refreshSummaryPanelAfterAction();
      }
    }, 1500);
  } catch (error) {
    clearSummaryWriteIgnored(messageId, scope.chatId);
    editor.saveLabel = '保存';
    notifySummary('error', error.message || String(error), '保存小总结失败');
    refreshSummaryPanelAfterAction();
  }
}

function openGrandMemoryEditor(summaryMessageId) {
  const messageId = Number(summaryMessageId);
  const chatMessage = getChatMessageById(messageId);
  if (!chatMessage) throw new Error(`未找到第 ${messageId} 楼大总结。`);
  if (!GRAND_MEMORY_BLOCK_RE.test(chatMessage.message)) throw new Error(`第 ${messageId} 楼没有 <grand_memory>。`);
  grandMemoryEditorState = {
    scope: captureChatScope(),
    messageId,
    content: chatMessage.message.trim(),
    saveLabel: '保存',
  };
  refreshSummaryPanelAfterAction();
}

function closeGrandMemoryEditor() {
  grandMemoryEditorState = null;
  refreshSummaryPanelAfterAction();
}

async function saveGrandMemoryEditorContent() {
  const editor = grandMemoryEditorState;
  if (!editor) return;
  const { messageId, scope } = editor;
  if (!evaluateChatScope(scope).valid) throw new Error('聊天已切换或不可用，请重新打开大总结编辑器。');
  const textarea = getPanelRoot()?.querySelector('[data-slx-grand-memory-editor-content]');
  const rawContent = String(textarea?.value || '').trim();
  if (!rawContent) throw new Error('大总结内容不能为空。');

  const grandMemory = normalizeGrandMemoryBlock(rawContent);
  assertGrandMemoryContent(grandMemory);
  editor.saveLabel = '保存中...';
  refreshSummaryPanelAfterAction();
  markSummaryWriteIgnored(messageId, 1500, scope.chatId);
  try {
    await setChatMessageContent(messageId, grandMemory);
    if (!evaluateChatScope(scope).valid) throw new Error('保存期间聊天已切换，请返回原聊天核对大总结。');
    editor.content = grandMemory;
    editor.saveLabel = '已保存';
    scanExistingSummaryState();
    notifySummary('success', `已保存第 ${messageId} 楼大总结。`, '归档管理器');
    refreshSummaryPanelAfterAction();
    window.setTimeout(() => {
      if (grandMemoryEditorState === editor) {
        editor.saveLabel = '保存';
        refreshSummaryPanelAfterAction();
      }
    }, 1500);
  } catch (error) {
    clearSummaryWriteIgnored(messageId, scope.chatId);
    editor.saveLabel = '保存';
    notifySummary('error', error.message || String(error), '保存大总结失败');
    refreshSummaryPanelAfterAction();
  }
}

export function getLatestSummaryCommunicationLog(settings) {
  const entries = settings.communicationLog?.entries;
  return Array.isArray(entries) ? entries.find(entry => String(entry?.moduleName || '').startsWith('自动总结')) : undefined;
}

export function renderSummarySettingsPanel(settings, chatState) {
  const summary = getSummarySettings(settings);
  const apiProfile = getActiveApiProfileForPanel(settings);
  const api = getApiSettingsForPanel(settings);
  const activeModel = api.mode === 'main_api' ? '酒馆主 API' : (apiProfile.model || '尚未选择模型');
  const grandInterval = Math.max(1, Number(summary.grandMemoryInterval) || 6);
  const totalGrandInterval = Math.max(2, Number(summary.totalGrandMemoryInterval) || 5);
  const memoryCount = Number(chatState.summary.memoryCountSinceArchive ?? chatState.summary.smallSummaryCount ?? 0);
  const archiveRecords = Array.isArray(chatState.summary.archiveRecords) ? chatState.summary.archiveRecords : [];
  const activeArchiveRecords = archiveRecords.filter(record => !record.compressedBy);
  const compressedArchiveCount = archiveRecords.length - activeArchiveRecords.length;
  const latestArchiveRecord = activeArchiveRecords.at(-1) || archiveRecords.at(-1) || null;
  const latestArchiveLabel = latestArchiveRecord
    ? `第 ${latestArchiveRecord.summaryMessageId ?? '?'} 楼 | 归档范围 ${latestArchiveRecord.archiveFrom ?? '?'}-${latestArchiveRecord.archiveTo ?? '?'}`
    : '无';
  const latestLog = getLatestSummaryCommunicationLog(settings);
  const latestLogLabel = latestLog ? `${latestLog.status === 'failure' ? '失败' : '成功'} · ${latestLog.startedAt}` : '无';
  const runningLabel = getSummaryTaskLabel(chatState.summary.runningTask);
  const sourceTags = getSummarySourceTags(summary);
  const sourceRulesCollapsed = settings.ui?.sourceRulesCollapsed !== false;
  const allMessages = activeArchiveRecords.length ? getChatMessagesSafe(undefined, { hide_state: 'all' }) : [];
  const messagesById = allMessages.length ? new Map(allMessages.map(message => [Number(message.message_id), message])) : null;
  const archiveRecordViews = [...activeArchiveRecords].reverse().map(record => createArchiveRecordView(record, messagesById));
  const totalGrandPlan = createTotalGrandMemoryPlan(chatState);
  const legacyBatchSize = summary.legacyArchiveBatchSize || '';
  const summarySourceModeLabel = summary.includeUserInput ? '续写模式：用户输入 + AI 正文' : '转述模式：仅 AI 正文';
  const legacyScopeLabel = summary.includeUserInput ? '用户楼 + AI 楼' : '仅 AI 楼';
  const legacyPlan = createLegacyArchivePlan(getLegacyArchiveBatchSize(summary));
  const legacyStatus = chatState.summary.legacyArchiveStatus || {};
  const legacyStatusLabel = legacyStatus.lastResult || (legacyPlan.totalMessages ? '待归档 ' + legacyPlan.totalMessages + ' 楼。' : '未扫描到可归档正文。');
  const memoryEditorHtml = memoryEditorState ? `
    <div class="slx-detail-card slx-memory-editor-card">
      <div class="slx-summary-card-head">
        <div>
          <div class="slx-detail-title">第 ${escapeHtml(memoryEditorState.messageId)} 楼小总结</div>
          <p>保存后只替换该楼 &lt;memory&gt;，不会改动正文。</p>
        </div>
      </div>
      <label class="slx-field slx-field-wide">
        <span>memory 内容</span>
        <textarea class="slx-memory-editor-textarea" data-slx-memory-editor-content>${escapeHtml(memoryEditorState.content)}</textarea>
      </label>
      <div class="slx-action-row slx-summary-action-row">
        <button class="slx-soft-btn" type="button" data-slx-cancel-memory-edit>取消</button>
        <button class="slx-soft-btn slx-primary-btn" type="button" data-slx-save-memory-edit>${escapeHtml(memoryEditorState.saveLabel || '保存')}</button>
      </div>
    </div>
  ` : '';
  const grandMemoryEditorHtml = grandMemoryEditorState ? `
    <div class="slx-detail-card slx-memory-editor-card">
      <div class="slx-summary-card-head">
        <div>
          <div class="slx-detail-title">第 ${escapeHtml(grandMemoryEditorState.messageId)} 楼大总结</div>
          <p>保存后只覆盖该楼 &lt;grand_memory&gt; 正文。</p>
        </div>
      </div>
      <label class="slx-field slx-field-wide">
        <span>grand_memory 内容</span>
        <textarea class="slx-memory-editor-textarea" data-slx-grand-memory-editor-content>${escapeHtml(grandMemoryEditorState.content)}</textarea>
      </label>
      <div class="slx-action-row slx-summary-action-row">
        <button class="slx-soft-btn" type="button" data-slx-cancel-grand-memory-edit>取消</button>
        <button class="slx-soft-btn slx-primary-btn" type="button" data-slx-save-grand-memory-edit>${escapeHtml(grandMemoryEditorState.saveLabel || '保存')}</button>
      </div>
    </div>
  ` : '';

  return `
    <div class="slx-detail-card slx-summary-settings-card">
      <label class="slx-setting-toggle-row" for="slx-summary-enabled">
        <span>
          <b>自动小总结</b>
        </span>
        <input id="slx-summary-enabled" type="checkbox" data-slx-summary-field="enabled" ${summary.enabled ? 'checked' : ''} />
      </label>
      <label class="slx-setting-toggle-row" for="slx-summary-include-user-input">
        <span>
          <b>纳入用户输入</b>
        </span>
        <input id="slx-summary-include-user-input" type="checkbox" data-slx-summary-field="includeUserInput" ${summary.includeUserInput ? 'checked' : ''} />
      </label>
      <label class="slx-setting-toggle-row" for="slx-summary-grand-enabled">
        <span>
          <b>自动大总结</b>
        </span>
        <input id="slx-summary-grand-enabled" type="checkbox" data-slx-summary-field="autoGrandMemoryEnabled" ${summary.autoGrandMemoryEnabled ? 'checked' : ''} />
      </label>
      <label class="slx-field slx-field-wide">
        <span>大总结间隔</span>
        <input type="number" min="1" step="1" data-slx-summary-field="grandMemoryInterval" value="${escapeHtml(grandInterval)}" />
        <small>每 N 次成功小总结触发一次。</small>
      </label>
      <label class="slx-field slx-field-wide">
        <span>合并小总结间隔</span>
        <input type="number" min="1" max="10" step="1" required data-slx-summary-field="intervalMessages" value="${escapeHtml(summary.intervalMessages ?? 1)}" />
        <small>每 N 次 AI 回复合并成一条小总结。</small>
      </label>
      <label class="slx-field slx-field-wide">
        <span>手动总结单次等待上限（秒）</span>
        <input type="number" min="1" max="3600" step="1" required data-slx-summary-field="manualGenerationTimeoutSeconds" value="${escapeHtml(summary.manualGenerationTimeoutSeconds)}" />
        <small>默认 300，最长 3600。</small>
      </label>
      <label class="slx-field">
        <span>大总结后保留最近楼层</span>
        <input type="number" min="0" step="1" required data-slx-summary-field="retainRecentMessageCount" value="${escapeHtml(summary.retainRecentMessageCount)}" />
        <small>0 表示不保留。</small>
      </label>
      <label class="slx-setting-toggle-row" for="slx-summary-total-grand-enabled">
        <span>
          <b>自动合并大总结</b>
        </span>
        <input id="slx-summary-total-grand-enabled" type="checkbox" data-slx-summary-field="autoTotalGrandMemoryEnabled" ${summary.autoTotalGrandMemoryEnabled ? 'checked' : ''} />
      </label>
      <label class="slx-field slx-field-wide">
        <span>合并阈值</span>
        <input type="number" min="2" step="1" data-slx-summary-field="totalGrandMemoryInterval" value="${escapeHtml(totalGrandInterval)}" />
        <small>累计 N 条未合并大总结后压缩。</small>
      </label>
    </div>

    <div class="slx-detail-card slx-source-rules-card${sourceRulesCollapsed ? ' slx-source-rules-card-collapsed' : ''}">
      <div class="slx-summary-card-head">
        <div>
          <div class="slx-detail-title">正文读取规则</div>
          ${sourceRulesCollapsed ? '' : '<p>只处理正文杂讯。不要排除 memory / grand_memory。</p>'}
        </div>
        <div class="slx-card-actions">
          ${sourceRulesCollapsed ? '' : '<button class="slx-mini-action-btn" type="button" data-slx-reset-source-tags title="恢复蜃灵默认标签"><i class="fa-solid fa-rotate-left"></i></button>'}
          <button class="slx-mini-action-btn slx-collapse-toggle" type="button" data-slx-toggle-source-rules title="${sourceRulesCollapsed ? '展开正文读取规则' : '收起正文读取规则'}"><i class="fa-solid ${sourceRulesCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'}"></i></button>
        </div>
      </div>
      ${sourceRulesCollapsed ? '' : `
        <div class="slx-form-grid">
          <label class="slx-field slx-field-wide">
            <span>纳入正文标签</span>
            <input type="text" data-slx-summary-tag-field="includeTags" value="${escapeHtml(formatTagList(sourceTags.includeTags))}" placeholder="content" />
          </label>
          <label class="slx-field slx-field-wide">
            <span>排除正文杂讯标签</span>
            <input type="text" data-slx-summary-tag-field="excludeTags" value="${escapeHtml(formatTagList(sourceTags.excludeTags))}" placeholder="thinking, wave" />
          </label>
        </div>
        <div class="slx-tag-preview">
          <span>当前纳入：${escapeHtml(sourceTags.includeTags.join('、') || '无，使用全文')}</span>
          <span>当前排除：${escapeHtml(sourceTags.excludeTags.join('、') || '无')}</span>
        </div>
      `}
    </div>
    <div class="slx-detail-card slx-muted-card">
      <div class="slx-summary-card-head">
        <div class="slx-detail-title">运行状态</div>
        <b>${escapeHtml(runningLabel)}</b>
      </div>
      ${renderDiagnosticLine('小总结取材', summarySourceModeLabel)}
      ${renderDiagnosticLine('小总结累计', `${memoryCount} / ${grandInterval}`)}
      ${renderDiagnosticLine('当前启用模型', activeModel)}
      ${renderDiagnosticLine('上次归档', chatState.summary.lastArchivedMessageId ?? '无')}
      ${renderDiagnosticLine('上次小总结楼', chatState.summary.lastSummaryMessageId ?? '无')}
      ${renderDiagnosticLine('上次大总结楼', chatState.summary.lastGrandSummaryMessageId ?? '无')}
      ${renderDiagnosticLine('归档记录', compressedArchiveCount ? `活动 ${activeArchiveRecords.length} 条｜已合并旧记录 ${compressedArchiveCount} 条` : `活动 ${activeArchiveRecords.length} 条`)}
      ${renderDiagnosticLine('大总结合并', `${totalGrandPlan.freshCount} / ${totalGrandInterval}`)}
      ${renderDiagnosticLine('最新归档', latestArchiveLabel)}
      ${renderDiagnosticLine('最近通讯日志', latestLogLabel)}
      ${renderDiagnosticLine('上次错误', chatState.summary.lastError || '无')}
      <div class="slx-action-row slx-summary-action-row">
        <button class="slx-soft-btn" type="button" data-slx-generate-opening-memory ${chatState.summary.runningTask !== 'none' ? 'disabled' : ''}>
          <span>为0楼生成小总结</span>
        </button>
        <button class="slx-soft-btn" type="button" data-slx-regenerate-grand-memory ${archiveRecords.length && chatState.summary.runningTask === 'none' ? '' : 'disabled'}>
          <span>重新生成上次大总结</span>
        </button>
        <button class="slx-soft-btn" type="button" data-slx-compress-grand-memories ${totalGrandPlan.count >= 2 && chatState.summary.runningTask === 'none' ? '' : 'disabled'}>
          <span>合并大总结</span>
        </button>
      </div>
    </div>

    <div class="slx-detail-card slx-muted-card">
      <div class="slx-summary-card-head">
        <div>
          <div class="slx-detail-title">归档管理器</div>
        </div>
        <button class="slx-mini-action-btn" type="button" data-slx-refresh-archive-scan title="刷新归档状态"><i class="fa-solid fa-rotate-right"></i></button>
      </div>
      ${activeArchiveRecords.length ? `<div class="slx-archive-detail">可合并材料：${escapeHtml(totalGrandPlan.count)} 条｜本轮新增大总结：${escapeHtml(totalGrandPlan.freshCount)} 条${compressedArchiveCount ? `｜已合并旧记录 ${escapeHtml(compressedArchiveCount)} 条` : ''}</div>` : ''}
      ${archiveRecordViews.length ? archiveRecordViews.map(renderArchiveRecordView).join('') : '<p>暂无归档记录。</p>'}
    </div>
    ${grandMemoryEditorHtml}

    <div class="slx-detail-card slx-muted-card">
      <div class="slx-detail-title">旧聊天归档</div>
      <p>当前范围：${escapeHtml(legacyScopeLabel)}。</p>
      <label class="slx-field slx-field-wide">
        <span>每批楼层数</span>
        <input type="number" min="1" step="1" data-slx-legacy-archive-batch-size value="${escapeHtml(legacyBatchSize)}" placeholder="留空默认 30" />
      </label>
      <div class="slx-diagnostics">
        ${renderDiagnosticLine('归档取材', legacyScopeLabel)}
        ${renderDiagnosticLine('可归档楼层', legacyPlan.totalMessages + ' 楼')}
        ${renderDiagnosticLine('预计批次', legacyPlan.batchTotal ? legacyPlan.batchTotal + ' 批' : '无')}
        ${renderDiagnosticLine('批次进度', legacyStatus.batchTotal ? (legacyStatus.batchIndex || 0) + ' / ' + legacyStatus.batchTotal : '未开始')}
        ${renderDiagnosticLine('归档状态', legacyStatusLabel)}
      </div>
      <div class="slx-action-row slx-summary-action-row">
        <button class="slx-soft-btn" type="button" data-slx-scan-legacy-archive>扫描旧聊天</button>
        <button class="slx-soft-btn slx-primary-btn" type="button" data-slx-start-legacy-archive ${legacyPlan.totalMessages && chatState.summary.runningTask === 'none' ? '' : 'disabled'}>开始归档</button>
      </div>
    </div>
    <div class="slx-detail-card slx-muted-card">
      <div class="slx-detail-title">小总结管理</div>
      <label class="slx-field slx-field-wide">
        <span>重写指定楼层小总结</span>
        <div class="slx-model-row">
          <input type="number" min="0" data-slx-rewrite-memory-floor placeholder="留空默认最新AI楼层" />
          <button class="slx-mini-action-btn" type="button" data-slx-rewrite-memory title="重新生成并覆盖该楼 memory" ${chatState.summary.runningTask !== 'none' ? 'disabled' : ''}><i class="fa-solid fa-rotate-right"></i></button>
        </div>
        <small>不会增加累计次数。</small>
      </label>
      <label class="slx-field slx-field-wide">
        <span>编辑指定楼层小总结</span>
        <div class="slx-model-row">
          <input type="number" min="0" data-slx-edit-memory-floor placeholder="输入楼层号" />
          <button class="slx-mini-action-btn" type="button" data-slx-edit-memory title="读取该楼 memory"><i class="fa-solid fa-pen-to-square"></i></button>
        </div>
      </label>
    </div>

    ${memoryEditorHtml}
  `;
}

export function bindSummaryPanelEvents(panelRoot, settings) {
  if (!panelRoot) return;
  const syncSummaryFieldToSettings = input => {
    const summary = getSummarySettings(settings);
    const field = input.dataset.slxSummaryField;
    if (!field || !Object.hasOwn(summary, field)) return false;

    if (field === 'manualGenerationTimeoutSeconds') {
      const value = Number(input.value);
      if (!input.value.trim() || !Number.isSafeInteger(value) || value < 1 || value > 3600) {
        input.setCustomValidity('请输入 1～3600 之间的整数秒数。');
        input.reportValidity();
        notifySummary('warning', '等待上限必须为 1～3600 之间的整数秒数，当前输入未保存。', '总结设置');
        return false;
      }
      input.setCustomValidity('');
      summary[field] = value;
    } else if (field === 'retainRecentMessageCount') {
      const value = Number(input.value);
      if (!input.value.trim() || !Number.isSafeInteger(value) || value < 0) {
        notifySummary('warning', '保留楼层数必须是非负整数，当前输入未保存。', '总结设置');
        input.setCustomValidity('请输入非负整数。');
        input.reportValidity();
        return false;
      }
      input.setCustomValidity('');
      summary[field] = value;
    } else if (field === 'intervalMessages') {
      const value = Number(input.value);
      if (!input.value.trim() || !Number.isSafeInteger(value) || value < 1 || value > 10) {
        input.setCustomValidity('请输入 1～10 之间的整数。');
        input.reportValidity();
        notifySummary('warning', '合并小总结间隔必须为 1～10 之间的整数，当前输入未保存。', '总结设置');
        return false;
      }
      input.setCustomValidity('');
      summary[field] = value;
    } else if (input.type === 'checkbox') {
      summary[field] = Boolean(input.checked);
    } else if (input.type === 'number') {
      const value = Number.parseInt(input.value, 10);
      summary[field] = Number.isFinite(value) ? Math.max(Number(input.min || 0), value) : summary[field];
      input.value = summary[field];
    } else {
      summary[field] = input.value;
    }

    saveGlobalSettings();
    if (field === 'enabled') {
      summaryPanelOptions.onAutoSummaryEnabledChanged?.(summary.enabled);
    }
    return true;
  };

  const rerenderSummaryPanel = () => rerenderSummaryPanelFromRoot(panelRoot);

  const syncSummaryTagFieldToSettings = input => {
    const summary = getSummarySettings(settings);
    const tags = getSummarySourceTags(summary);
    const field = input.dataset.slxSummaryTagField;
    if (!['includeTags', 'excludeTags'].includes(field)) return false;

    tags[field] = parseTagList(input.value);
    input.value = formatTagList(tags[field]);
    saveGlobalSettings();
    return true;
  };

  panelRoot.querySelectorAll('[data-slx-summary-tag-field]').forEach(input => {
    input.addEventListener('change', () => {
      if (syncSummaryTagFieldToSettings(input)) {
        rerenderSummaryPanel();
      }
    });

    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (syncSummaryTagFieldToSettings(input)) {
        input.blur();
        rerenderSummaryPanel();
      }
    });
  });

  panelRoot.querySelector('[data-slx-reset-source-tags]')?.addEventListener('click', () => {
    const summary = getSummarySettings(settings);
    summary.sourceTags = {
      includeTags: [...DEFAULT_SUMMARY_INCLUDE_TAGS],
      excludeTags: [...DEFAULT_SUMMARY_EXCLUDE_TAGS],
    };
    saveGlobalSettings();
    rerenderSummaryPanel();
  });

  panelRoot.querySelector('[data-slx-toggle-source-rules]')?.addEventListener('click', () => {
    settings.ui.sourceRulesCollapsed = settings.ui?.sourceRulesCollapsed === false;
    saveGlobalSettings();
    rerenderSummaryPanel();
  });
  panelRoot.querySelector('[data-slx-refresh-archive-scan]')?.addEventListener('click', () => {
    const reset = clearStaleSummaryRunningTask('手动刷新归档状态');
    scanExistingSummaryState();
    if (reset) notifySummary('info', '已重置未完成的总结任务状态。', '归档管理器');
    rerenderSummaryPanel();
  });
  const syncLegacyArchiveBatchSize = () => {
    const input = panelRoot.querySelector('[data-slx-legacy-archive-batch-size]');
    const summary = getSummarySettings(settings);
    summary.legacyArchiveBatchSize = String(input?.value || '').trim();
    saveGlobalSettings();
    return getLegacyArchiveBatchSize(summary);
  };

  panelRoot.querySelector('[data-slx-legacy-archive-batch-size]')?.addEventListener('change', () => {
    syncLegacyArchiveBatchSize();
    rerenderSummaryPanel();
  });

  panelRoot.querySelector('[data-slx-legacy-archive-batch-size]')?.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    syncLegacyArchiveBatchSize();
    event.currentTarget.blur();
    rerenderSummaryPanel();
  });

  panelRoot.querySelector('[data-slx-scan-legacy-archive]')?.addEventListener('click', () => {
    recoverStaleLegacyArchive();
    const chatState = getChatState();
    if (chatState.summary.runningTask !== 'none') {
      notifySummary('info', '当前总结任务仍在进行，请等待结束后重新扫描。', '旧聊天归档');
      return;
    }
    const batchSize = syncLegacyArchiveBatchSize();
    const plan = createLegacyArchivePlan(batchSize);
    chatState.summary.lastError = '';
    saveChatState();
    updateLegacyArchiveStatus({
      phase: 'scanned',
      totalMessages: plan.totalMessages,
      batchSize,
      batchTotal: plan.batchTotal,
      batchIndex: 0,
      lastResult: plan.totalMessages ? '已扫描 ' + plan.totalMessages + ' 楼，预计 ' + plan.batchTotal + ' 批。' : '没有读取到可归档正文。',
    });
    rerenderSummaryPanel();
  });

  const manualConfigured = {
    transportPolicy: SUMMARY_TRANSPORT_POLICY.CONFIGURED,
    guardChatScope: true,
  };

  panelRoot.querySelector('[data-slx-start-legacy-archive]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    syncLegacyArchiveBatchSize();
    button.disabled = true;
    void processLegacyGrandArchive(manualConfigured).catch(error => {
      notifySummary('warning', error.message || String(error), '旧聊天归档失败');
    }).finally(() => {
      button.disabled = false;
    });
  });
  panelRoot.querySelector('[data-slx-regenerate-grand-memory]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    button.disabled = true;
    void regenerateLatestGrandMemory(manualConfigured).catch(error => {
      notifySummary('warning', error.message || String(error), '重新生成大总结失败');
    }).finally(() => {
      button.disabled = false;
    });
  });
  panelRoot.querySelector('[data-slx-compress-grand-memories]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    button.disabled = true;
    void processTotalGrandMemory(manualConfigured).catch(error => {
      notifySummary('warning', error.message || String(error), '总档案压缩失败');
    }).finally(() => {
      button.disabled = false;
    });
  });
  panelRoot.querySelector('[data-slx-generate-opening-memory]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    button.disabled = true;
    void summarizeOpeningMessage(manualConfigured).catch(error => {
      notifySummary('warning', error.message || String(error), '0楼小总结失败');
    }).finally(() => {
      button.disabled = false;
    });
  });

  panelRoot.querySelector('[data-slx-rewrite-memory]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    const input = panelRoot.querySelector('[data-slx-rewrite-memory-floor]');
    const messageId = parseManualSummaryFloor(input?.value, { defaultToLatest: true });
    if (messageId === null) {
      notifySummary('warning', '请输入有效楼层号，或留空使用最新 AI 楼层。', '重写小总结');
      return;
    }
    button.disabled = true;
    void regenerateMemoryForMessage(messageId, manualConfigured).catch(error => {
      notifySummary('warning', error.message || String(error), '重写小总结失败');
    }).finally(() => {
      button.disabled = false;
    });
  });

  panelRoot.querySelector('[data-slx-edit-memory]')?.addEventListener('click', () => {
    const input = panelRoot.querySelector('[data-slx-edit-memory-floor]');
    const messageId = parseManualSummaryFloor(input?.value);
    if (messageId === null) {
      notifySummary('warning', '请输入有效楼层号。', '小总结管理');
      return;
    }
    try {
      openMemoryEditorForMessage(messageId);
    } catch (error) {
      notifySummary('warning', error.message || String(error), '小总结管理');
    }
  });

  panelRoot.querySelector('[data-slx-save-memory-edit]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    button.disabled = true;
    void saveMemoryEditorContent().catch(error => {
      notifySummary('warning', error.message || String(error), '保存小总结失败');
    }).finally(() => {
      button.disabled = false;
    });
  });

  panelRoot.querySelector('[data-slx-cancel-memory-edit]')?.addEventListener('click', () => {
    closeMemoryEditor();
  });

  panelRoot.querySelectorAll('[data-slx-edit-grand-memory]').forEach(button => {
    button.addEventListener('click', () => {
      try {
        openGrandMemoryEditor(button.dataset.slxEditGrandMemory);
      } catch (error) {
        notifySummary('warning', error.message || String(error), '归档管理器');
      }
    });
  });

  panelRoot.querySelector('[data-slx-save-grand-memory-edit]')?.addEventListener('click', event => {
    const button = event.currentTarget;
    button.disabled = true;
    void saveGrandMemoryEditorContent().catch(error => {
      notifySummary('warning', error.message || String(error), '保存大总结失败');
    }).finally(() => {
      button.disabled = false;
    });
  });

  panelRoot.querySelector('[data-slx-cancel-grand-memory-edit]')?.addEventListener('click', () => {
    closeGrandMemoryEditor();
  });

  panelRoot.querySelectorAll('[data-slx-summary-field]').forEach(input => {
    input.addEventListener('change', () => {
      if (syncSummaryFieldToSettings(input)) {
        rerenderSummaryPanel();
      }
    });

    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (syncSummaryFieldToSettings(input)) {
        input.blur();
        rerenderSummaryPanel();
      }
    });
  });
}
