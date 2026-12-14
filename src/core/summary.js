import {
  GRAND_MEMORY_BLOCK_RE,
  LIST_BLOCK_RE,
  MEMORY_BLOCK_RE,
} from '../constants.js';
import {
  PROMPT_IDS,
} from '../prompts.js';
import { getGlobalSettings } from './settings.js';
import {
  resolvePromptMessages,
  resolvePromptText,
} from './prompt-overrides.js';

const PROMPT_BUNDLE_MARKER = '__shenlingPromptBundle';

function createPromptBundle(systemContent, userContent) {
  const cleanSystem = String(systemContent || '').trim();
  const cleanUser = String(userContent || '').trim();
  return {
    [PROMPT_BUNDLE_MARKER]: true,
    systemContent: cleanSystem,
    userContent: cleanUser,
    flatContent: [cleanSystem, cleanUser].filter(Boolean).join('\n\n'),
  };
}

function isPromptBundle(prompt) {
  return Boolean(prompt && typeof prompt === 'object' && prompt[PROMPT_BUNDLE_MARKER]);
}

export function stripMemoryBlock(content) {
  return String(content || '').replace(MEMORY_BLOCK_RE, '').trim();
}

export function stripListBlocks(content) {
  return String(content || '').replace(LIST_BLOCK_RE, '').replace(/\n{3,}/g, '\n\n').trim();
}

export function stripMemoryEmotionControlLines(content) {
  return String(content || '')
    .replace(/^\s*\[emotion_changed\s*:[^\r\n]*\]\s*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripMemoryChangedControlLines(content) {
  return String(content || '')
    .replace(/^\s*\[(?:emotion_changed|affection_changed)\s*:[^\r\n]*\]\s*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripMemoryEmotionContextLines(content) {
  return stripMemoryEmotionControlLines(content)
    .replace(/^\s*\[emotion\s*:[^\r\n]*\]\s*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractMemoryBlocks(content) {
  return Array.from(String(content || '').matchAll(/<memory>[\s\S]*?<\/memory>/gi)).map(match => match[0].trim());
}

export function parseMemoryLines(memoryText) {
  const memory = normalizeMemoryBlock(memoryText);
  const body = memory
    .replace(/^<memory\b[^>]*>/i, '')
    .replace(/<\/memory>\s*$/i, '');
  return body
    .split(/\r?\n/)
    .map((line, index) => {
      const match = String(line || '').match(/^\s*\[([A-Za-z][\w-]*)\s*:\s*([\s\S]*?)\]\s*$/);
      if (!match) return null;
      return {
        key: match[1].trim().toLowerCase(),
        rawKey: match[1].trim(),
        value: match[2].trim(),
        line: String(line || '').trim(),
        index,
      };
    })
    .filter(Boolean);
}

export function getMemoryFields(memoryText, key) {
  const normalizedKey = String(key || '').trim().toLowerCase();
  if (!normalizedKey) return [];
  return parseMemoryLines(memoryText)
    .filter(item => item.key === normalizedKey)
    .map(item => item.value);
}

export function getMemoryField(memoryText, key) {
  return getMemoryFields(memoryText, key)[0] ?? '';
}

export function parsePipeFields(value, expectedParts = 0) {
  const parts = String(value || '').split('|').map(part => part.trim());
  const count = Number(expectedParts);
  if (!Number.isInteger(count) || count <= 0 || parts.length <= count) {
    return parts;
  }
  return [
    ...parts.slice(0, count - 1),
    parts.slice(count - 1).join('|').trim(),
  ];
}

export function parseMemoryNumber(content) {
  const numberText = getMemoryField(content, 'number');
  const number = Number.parseInt(String(numberText || '').trim(), 10);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

export function normalizeMemoryBlock(content) {
  const matched = String(content || '').match(/<memory>[\s\S]*?<\/memory>/i);
  if (matched) return matched[0].trim();
  return `<memory>\n${String(content || '').trim()}\n</memory>`;
}

export function normalizeGrandMemoryBlock(content) {
  const matched = String(content || '').match(GRAND_MEMORY_BLOCK_RE);
  if (matched) return matched[0].trim();
  return `<grand_memory>\n${String(content || '').trim()}\n</grand_memory>`;
}

// 只在写入路径校验，读取和扫描旧楼层仍可容忍空块。
export function assertGrandMemoryContent(content, label = '大总结') {
  const body = String(content || '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\[(?:volume|emotion_changed|emotion)\s*:[^\]\r\n]*\]/gi, '')
    .replace(/\[\w+\s*:[\s|]*\]/g, '')
    .trim();
  if (!body) throw new Error(`${label}缺少有效正文，已取消写入和隐藏。`);
}

export function forceGrandMemoryRange(content, memoryFrom, memoryTo) {
  const volumeLine = `[volume:${memoryFrom}-${memoryTo}]`;
  const grandMemory = normalizeGrandMemoryBlock(content);
  const volumePattern = /^\s*\[volume\s*:[^\]\r\n]*\]\s*$/im;
  const formatted = volumePattern.test(grandMemory)
    ? grandMemory.replace(volumePattern, volumeLine)
    : grandMemory.replace(/<grand_memory\b[^>]*>/i, match => `${match}\n${volumeLine}`);
  assertGrandMemoryContent(formatted);
  return formatted.trim();
}

export function isGrandMemoryOnly(content) {
  return normalizeGrandMemoryBlock(content) === String(content || '').trim();
}

export function getGrandMemoryPromptTemplate(summary = {}) {
  return resolvePromptText(PROMPT_IDS.SUMMARY_GRAND, getGlobalSettings());
}

export function fillGrandMemoryTemplate(template, archiveFrom, archiveTo) {
  return String(template || '')
    .replaceAll('${archiveFrom}', String(archiveFrom))
    .replaceAll('${archiveTo}', String(archiveTo));
}

export function buildGrandMemoryMaterialPrompt(memoryFrom, memoryTo, archiveMaterial, { regenerate = false, summary = {}, extraInstructions = '' } = {}) {
  const settings = getGlobalSettings();
  const grandMemoryTemplate = fillGrandMemoryTemplate(getGrandMemoryPromptTemplate(summary), memoryFrom, memoryTo);
  const verb = regenerate ? '重新生成' : '生成';
  const cleanExtraInstructions = String(extraInstructions || '').trim();
  const outputRule = cleanExtraInstructions
    ? '请不要输出 <content>，只输出完整的 <grand_memory>...</grand_memory>；<grand_memory> 内只能使用 [key:...] 行，并按附加要求输出其他独立块。'
    : '请不要输出 <content>，只输出完整的 <grand_memory>...</grand_memory>；<grand_memory> 内只能使用 [key:...] 行。';
  const systemContent = [
    '蜃灵处于梦境档案编制状态。',
    '现在是梦境大归档模块，只负责把给定小总结素材压缩为可追溯的大总结，不续写剧情。',
    grandMemoryTemplate,
    resolvePromptText(PROMPT_IDS.SUMMARY_GAZE, settings),
    resolvePromptText(PROMPT_IDS.SUMMARY_GRAND_CHECKLIST, settings),
    cleanExtraInstructions,
    `现在请根据用户提供的梦境记忆${verb}本轮归档大总结。`,
    '请只依据素材内容归纳，不要续写剧情。',
    outputRule,
  ].filter(Boolean).join('\n\n');
  const userContent = `【梦境记忆素材】\n${archiveMaterial}`;
  return createPromptBundle(systemContent, userContent);
}

export function buildTotalGrandMemoryMaterialPrompt(memoryFrom, memoryTo, archiveMaterial, { summary = {} } = {}) {
  const settings = getGlobalSettings();
  const grandMemoryTemplate = fillGrandMemoryTemplate(getGrandMemoryPromptTemplate(summary), memoryFrom, memoryTo);
  const systemContent = [
    '蜃灵处于梦境档案编制状态。',
    '你是蜃灵助手的总档案压缩模块，只负责把多个已有大总结合并为一个更高层梦境总档案，不续写剧情。',
    grandMemoryTemplate,
    resolvePromptText(PROMPT_IDS.SUMMARY_GAZE, settings),
    resolvePromptText(PROMPT_IDS.SUMMARY_GRAND_CHECKLIST, settings),
    '现在请根据用户提供的多个已有大总结，生成一份覆盖完整范围的全新完整大总结。',
    '请按剧情发展重新整合精炼，不要机械拼接旧大总结。',
    '请只依据素材内容归纳，不要续写剧情。',
    '请不要输出 <content>，只输出完整的 <grand_memory>...</grand_memory>；<grand_memory> 内只能使用 [key:...] 行。',
  ].filter(Boolean).join('\n\n');
  const userContent = `【已有大总结素材】\n${archiveMaterial}`;
  return createPromptBundle(systemContent, userContent);
}

export function buildMemorySummaryPrompt(content, priorMemories = [], summary = {}, options = {}) {
  const settings = getGlobalSettings();
  const priorSection = priorMemories.length > 0
    ? `【过往梦境档案】\n${priorMemories.join('\n\n')}`
    : '';
  const extraInstructions = String(options.extraInstructions || '').trim();
  const materialInstructions = String(options.materialInstructions || '').trim();
  const outputRule = extraInstructions
    ? '严格按照格式要求输出完整的 <memory>...</memory>，并在 <memory> 内遵循附加要求。'
    : '严格按照格式要求输出完整的 <memory>...</memory>。';
  const systemContent = [
    '蜃灵处于梦境档案编制状态。',
    '现在是梦境小总结模块，只需把用户提供的本轮素材压缩为剧情档案。',
    resolvePromptText(PROMPT_IDS.SUMMARY_MEMORY, settings),
    resolvePromptText(PROMPT_IDS.SUMMARY_GAZE, settings),
    resolvePromptText(PROMPT_IDS.SUMMARY_MEMORY_CHECKLIST, settings),
    materialInstructions,
    `请不要续写剧情，不要输出 <content>，${outputRule}`,
    extraInstructions,
  ].filter(Boolean).join('\n\n');
  const userContent = [
    priorSection,
    `【本轮素材】\n${content}`,
  ].filter(Boolean).join('\n\n');
  return createPromptBundle(systemContent, userContent);
}

export function buildOpeningSummaryPromptContent(openingContent, characterFoundation = '') {
  const cleanOpeningContent = String(openingContent || '').trim();
  const cleanCharacterFoundation = String(characterFoundation || '').trim();
  if (!cleanCharacterFoundation) {
    return `【0楼正文】\n${cleanOpeningContent}`;
  }

  return `【角色基础信息】\n${cleanCharacterFoundation}\n\n【0楼正文】\n${cleanOpeningContent}`;
}

export function buildMemorySummaryMessages(prompt) {
  const supportMessages = resolvePromptMessages(
    PROMPT_IDS.SUMMARY_SUPPORT_MESSAGES,
    getGlobalSettings(),
  );
  if (isPromptBundle(prompt)) {
    return [
      ...supportMessages,
      { role: 'system', content: prompt.systemContent },
      { role: 'user', content: prompt.userContent },
    ];
  }

  return [
    ...supportMessages,
    { role: 'user', content: String(prompt || '') },
  ];
}

export function buildSummaryPromptContent(aiContent, userContent = '') {
  const cleanAiContent = String(aiContent || '').trim();
  const cleanUserContent = String(userContent || '').trim();
  if (!cleanUserContent) return cleanAiContent;
  return `【最新用户输入】
${cleanUserContent}

【最新正文】
${cleanAiContent}`;
}

export function buildSummaryPromptContentForMessages(materials, { includeUserInput = false } = {}) {
  return materials
    .map(material => {
      const messageId = Number(material.messageId);
      const userContent = includeUserInput ? String(material.userContent || '').trim() : '';
      const sections = [];
      if (userContent) {
        sections.push(`【第 ${messageId} 楼·用户输入】\n${userContent}`);
      }
      sections.push(`【第 ${messageId} 楼·正文】\n${String(material.aiContent || '').trim()}`);
      return sections.join('\n\n');
    })
    .join('\n\n');
}

export function forceMemoryNumber(memory, number) {
  const normalized = normalizeMemoryBlock(memory)
    .replace(/<number>[\s\S]*?<\/number>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const numberLine = `[number:${number}]`;
  if (/\[number\s*:[^\]]*\]/i.test(normalized)) {
    return normalized.replace(/\[number\s*:[^\]]*\]/i, numberLine);
  }
  return normalized.replace(/<memory\b[^>]*>/i, match => `${match}\n${numberLine}`);
}

export function getLegacyArchiveBatchSize(summary = {}) {
  const value = Number.parseInt(String(summary.legacyArchiveBatchSize || '').trim(), 10);
  return Number.isInteger(value) && value > 0 ? value : 30;
}

export function createLegacyArchiveBatches(entries, batchSize) {
  const safeBatchSize = Math.max(1, Number(batchSize) || 30);
  const batches = [];
  for (let index = 0; index < entries.length; index += safeBatchSize) {
    batches.push(entries.slice(index, index + safeBatchSize));
  }
  return batches;
}

export function buildLegacyArchiveBatchMaterial(batch) {
  return batch.map(entry => (
    '### 第 ' + entry.messageId + ' 楼｜' + entry.role + '\n' + entry.content
  )).join('\n\n');
}

export function buildLegacyArchiveBatchPrompt(batch, batchIndex, batchTotal) {
  const settings = getGlobalSettings();
  const firstId = batch[0]?.messageId ?? '?';
  const lastId = batch.at(-1)?.messageId ?? '?';
  const systemContent = [
    '蜃灵处于梦境档案编制状态。',
    '',
    '请把以下旧聊天片段压缩为批次归档摘要。',
    '这是第 ' + (batchIndex + 1) + ' / ' + batchTotal + ' 批，楼层范围 ' + firstId + '-' + lastId + '。',
    '要求：',
    '1. 严格按时间顺序梳理剧情。',
    '2. 保留时间、地点、人物、关键互动、重要台词、世界设定和未解决伏笔。',
    '3. 不要续写剧情，不要输出 <content>、<memory> 或 <grand_memory>。',
    '4. 输出独立可读的纯文本批次摘要。',
    '',
    resolvePromptText(PROMPT_IDS.SUMMARY_LEGACY_CHECKLIST, settings),
  ].join('\n');
  const userContent = [
    '【旧聊天片段】',
    buildLegacyArchiveBatchMaterial(batch),
  ].join('\n');
  return createPromptBundle(systemContent, userContent);
}

export function buildLegacyArchiveFinalMaterial(batchSummaries) {
  return batchSummaries.map((item, index) => (
    '### 批次 ' + (index + 1) + '（楼层 ' + item.archiveFrom + '-' + item.archiveTo + '）\n' + item.summary
  )).join('\n\n');
}
