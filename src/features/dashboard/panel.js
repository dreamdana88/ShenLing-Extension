import { MODULES } from '../../constants.js';
import {
  buildDashboardRuntimeSummary,
  DASHBOARD_MODULE_GROUPS,
  resolveModuleControlState,
} from '../../core/module-controls.js';
import { slxIcon } from '../../icons.js';
import { escapeHtml } from '../../utils/text.js';

const moduleById = new Map(MODULES.map(module => [module.id, module]));
const failedModuleLabels = { emotion: '情感档案', affection: '好感度', plot: '剧情大纲' };

function renderToggle(state, label, descriptionId = '') {
  const id = state.moduleId;
  return `
    <label class="slx-dashboard-toggle">
      <input type="checkbox" role="switch" data-slx-dashboard-toggle="${id}" data-slx-dashboard-focus="toggle-${id}"
        aria-label="${escapeHtml(label)}" ${descriptionId ? `aria-describedby="${descriptionId}"` : ''}
        ${state.desiredEnabled ? 'checked' : ''} ${state.disabled ? 'disabled' : ''}>
      <span class="slx-dashboard-track" aria-hidden="true"></span>
    </label>
  `;
}

function renderEntry(id, title, content, buttonClass, focusKey, description = '') {
  return `<button type="button" class="${buttonClass}" data-slx-dashboard-enter="${id}" data-slx-dashboard-focus="${focusKey}"
    aria-label="${escapeHtml(description ? `${description}，进入${title}` : `进入${title}`)}">${content}</button>`;
}

function renderModuleRow(id, snapshot) {
  const state = resolveModuleControlState(id, snapshot);
  const module = moduleById.get(id) || { title: '聊天美化', icon: 'sparkles' };
  const statusId = `slx-dashboard-status-${id}`;
  // 插件整体暂停的原因已在顶部说明，行内仅重复需要采取行动的依赖。
  const reason = state.reason === '插件总开关已关闭' ? '' : state.reason;
  return `
    <li class="slx-dashboard-row">
      <div class="slx-dashboard-module">
        <span class="slx-dashboard-icon">${slxIcon(module.icon)}</span>
        <div class="slx-dashboard-module-copy" id="${statusId}">
          <div class="slx-dashboard-module-heading">
            <b>${escapeHtml(module.title)}</b>
            <span class="slx-dashboard-state" data-state="${state.status}">${state.statusLabel}</span>
          </div>
          ${reason ? `<small class="slx-dashboard-reason">${escapeHtml(reason)}</small>` : ''}
        </div>
      </div>
      ${state.controlKind === 'toggle' ? renderToggle(state, `${module.title}开关`, statusId) : ''}
      ${state.hasDetailPage ? renderEntry(id, module.title, slxIcon('chevronRight'), 'slx-dashboard-enter', `enter-${id}`) : ''}
    </li>
  `;
}

export function renderDashboardPanel(snapshot) {
  const root = resolveModuleControlState('plugin', snapshot);
  const runtime = buildDashboardRuntimeSummary(snapshot);
  const { mergeProgress, archiveProgress, failedEffects } = runtime;
  const summaryControl = resolveModuleControlState('summary', snapshot);
  const taskLabel = !snapshot.hasChatMetadata ? '未打开聊天'
    : runtime.summaryTaskLabel !== '空闲' ? `总结 · ${runtime.summaryTaskLabel}`
    : !summaryControl.effective ? `自动总结${summaryControl.statusLabel}` : '总结 · 空闲';
  const reviewers = [
    runtime.memoirPendingCount ? `回忆录待审 ${runtime.memoirPendingCount}` : '',
    runtime.captureDraftCount ? `采集草稿 ${runtime.captureDraftCount}` : '',
  ].filter(Boolean).join(' · ');
  const failureText = `下游失败 ${failedEffects.count}`;
  return `
    <section class="slx-dashboard" data-slx-dashboard aria-label="控制台">
      <header class="slx-dashboard-header">
        <div>
          <h2 data-slx-dashboard-heading tabindex="-1">蜃灵助手</h2>
          <p>${root.effective ? `${runtime.runningCount} 运行 · ${runtime.pausedCount} 暂停` : '插件已暂停'}</p>
        </div>
        <div class="slx-dashboard-master"><span aria-hidden="true">总开关</span>${renderToggle(root, '蜃灵助手总开关')}</div>
      </header>
      <div class="slx-dashboard-runtime" role="group" aria-label="当前聊天运行摘要">
        <span class="slx-dashboard-runtime-task">${escapeHtml(taskLabel)}</span>
        ${summaryControl.effective && mergeProgress ? `<span class="slx-dashboard-metric">合并 ${mergeProgress.current}/${mergeProgress.target}</span>` : ''}
        ${snapshot.hasChatMetadata && summaryControl.effective && archiveProgress.enabled ? `<span class="slx-dashboard-metric">归档 ${archiveProgress.current}/${archiveProgress.target}</span>` : ''}
        ${failedEffects.count ? renderEntry('summary', '自动总结', `${slxIcon('alert')}<span>${failureText}</span>`,
          'slx-dashboard-notice slx-dashboard-notice-warning', 'failures',
          `${failureText}（${failedEffects.modules.map(name => failedModuleLabels[name]).join('、')}）`) : ''}
        ${runtime.pendingReviewCount ? renderEntry('memoir', '回忆录', `<span>${reviewers}</span>`,
          'slx-dashboard-notice', 'reviews', reviewers) : ''}
      </div>
      ${DASHBOARD_MODULE_GROUPS.map(({ title, ids }, index) => `
        <section class="slx-dashboard-group" aria-labelledby="slx-dashboard-group-${index}">
          <h3 id="slx-dashboard-group-${index}">${title}</h3>
          <ul role="list">${ids.map(id => renderModuleRow(id, snapshot)).join('')}</ul>
        </section>
      `).join('')}
    </section>
  `;
}

export function bindDashboardPanelEvents(panel, { onToggle, onEnter }) {
  panel?.addEventListener('change', event => {
    const input = event.target.closest('[data-slx-dashboard-toggle]');
    if (!input || input.disabled) return;
    if (!onToggle(input.dataset.slxDashboardToggle, input.checked)) input.checked = input.defaultChecked;
  });
  panel?.addEventListener('click', event => {
    const button = event.target.closest('[data-slx-dashboard-enter]');
    if (button) onEnter(button.dataset.slxDashboardEnter);
  });
}

export function refreshDashboardPanel(panel, snapshot, bindEvents, { focusKey, force = false } = {}) {
  const template = panel.ownerDocument.createElement('template');
  template.innerHTML = renderDashboardPanel(snapshot).trim();
  const next = template.content.firstElementChild;
  if (!force && panel.isEqualNode(next)) return;
  const active = panel.ownerDocument.activeElement;
  const key = focusKey || (panel.contains(active) ? active.dataset.slxDashboardFocus : '');
  panel.replaceWith(next);
  bindEvents(next);
  if (!key) return;
  const target = [...next.querySelectorAll('[data-slx-dashboard-focus]:not(:disabled)')]
    .find(node => node.dataset.slxDashboardFocus === key);
  (target || next.querySelector('[data-slx-dashboard-heading]'))?.focus({ preventScroll: true });
}
