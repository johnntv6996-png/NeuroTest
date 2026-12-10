// api.js — вызовы провайдеров, пул ключей, ротация, health.
// Архитектура оригинала сохранена (экспорт callProvider, testProviderKeys, KeyHealth).
// Расширения: флаг enabled, customHeaders, авто-докачка по autoContinue, активные правила.

import { Store } from './store.js';

export const KeyHealth = {};
const keyPointers = {};

// Исправление: учитываем активность правил (active) и формат { text, active }.
function buildSystemPrompt(roleKey) {
  const proj = Store.getActiveProject();
  const profileName = proj.ruleProfile || 'Универсальный';
  const rules = Store.getActiveRules(profileName); // только активные
  const baseRole = Store.state.roles[roleKey] || Store.state.roles.universal;

  if (!rules.length) return baseRole;
  const formatted = rules.map((r, i) => `${i + 1}. ${r}`).join('\n');
  return `${baseRole}\n\nСТРОГИЕ ПРАВИЛА ПРОЕКТА (${profileName}):\n${formatted}`;
}

export async function callProvider(providerId, roleKey, history, onStatus) {
  const prov = Store.state.providers.find((p) => p.id === providerId);
  if (!prov) throw new Error('Провайдер не найден.');
  if (!prov.enabled) throw new Error(`Провайдер «${prov.title}» выключен.`);
  if (!prov.apiKeys || !prov.apiKeys.length) {
    throw new Error(`У «${prov.title}» не добавлены API-ключи в настройках.`);
  }

  keyPointers[providerId] = keyPointers[providerId] || 0;
  const sysPrompt = buildSystemPrompt(roleKey);
  const projectContext = Store.getSelectedContext();
  const fullUserPrompt = `АКТИВНЫЙ ПРОЕКТ: ${Store.state.activeProject}\n${projectContext}\n\n=== ИСТОРИЯ ДИАЛОГА ===\n${history.join('\n\n')}`;

  const messages = [
    { role: 'system', content: sysPrompt },
    { role: 'user', content: fullUserPrompt }
  ];

  const baseUrl = prov.baseUrl.replace(/\/+$/, '');
  let fullReply = '';
  const maxTokens = Number(prov.maxTokens) || 4092;
  // авто-докачка разрешена только если включён autoContinue (Блок 1).
  const maxChunks = prov.autoContinue ? 4 : 1;

  for (let chunk = 0; chunk < maxChunks; chunk++) {
    let chunkData = null;
    const maxAttempts = Math.max(prov.apiKeys.length * 2, 3);

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const idx = keyPointers[providerId] % prov.apiKeys.length;
      keyPointers[providerId] = (idx + 1) % prov.apiKeys.length;
      const apiKey = prov.apiKeys[idx];
      const healthId = `${providerId}_${idx}`;

      try {
        // Расширение: merge customHeaders (Блок 1). Authorization не перетирается.
        const headers = { 'Content-Type': 'application/json', ...(prov.customHeaders || {}) };
        headers.Authorization = `Bearer ${apiKey}`;

        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: prov.model,
            messages,
            temperature: Number(prov.temperature) || 0.3,
            max_tokens: maxTokens
          })
        });

        if (!res.ok) {
          KeyHealth[healthId] = res.status === 429 ? 'warn' : 'err';
          if (onStatus) onStatus(`Ключ #${idx + 1} (${prov.title}) → ${res.status}, переключаю…`);
          continue;
        }

        chunkData = await res.json();
        KeyHealth[healthId] = 'ok';
        break;
      } catch (err) {
        KeyHealth[healthId] = 'err';
        if (onStatus) onStatus(`Сбой сети на ключе #${idx + 1}: ${err.message}`);
      }
    }

    if (!chunkData || !chunkData.choices?.[0]) {
      throw new Error(`Все ключи для «${prov.title}» исчерпаны/недоступны (проверьте VPN/баланс).`);
    }

    const choice = chunkData.choices[0];
    const part = choice.message?.content || '';
    fullReply += part;

    if (choice.finish_reason === 'length' && prov.autoContinue) {
      if (onStatus) onStatus(`Докачиваю длинный ответ (часть ${chunk + 2})…`);
      messages.push({ role: 'assistant', content: part });
      messages.push({ role: 'user', content: 'Продолжи строго с места обрыва, без повторов.' });
    } else {
      break;
    }
  }

  return fullReply;
}

export async function testProviderKeys(providerId, onUpdate) {
  const prov = Store.state.providers.find((p) => p.id === providerId);
  if (!prov) return;
  const baseUrl = prov.baseUrl.replace(/\/+$/, '');

  for (let i = 0; i < prov.apiKeys.length; i++) {
    const healthId = `${providerId}_${i}`;
    try {
      const headers = { 'Content-Type': 'application/json', ...(prov.customHeaders || {}) };
      headers.Authorization = `Bearer ${prov.apiKeys[i]}`;
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: prov.model,
          messages: [{ role: 'user', content: 'Hi' }],
          max_tokens: 5
        })
      });
      KeyHealth[healthId] = res.ok ? 'ok' : (res.status === 429 ? 'warn' : 'err');
    } catch {
      KeyHealth[healthId] = 'err';
    }
    if (onUpdate) onUpdate();
  }
}
