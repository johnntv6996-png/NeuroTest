import { Store } from './store.js';

export const KeyHealth = {};
const keyPointers = {};

function buildSystemPrompt(roleKey) {
  const proj = Store.getActiveProject();
  const profileName = proj.ruleProfile || 'Универсальный';
  const rulesList = (Store.state.ruleProfiles[profileName] || []).filter((r) => r.enabled);
  const baseRole = Store.state.roles[roleKey] || Store.state.roles.universal;

  if (!rulesList.length) return baseRole;
  const formatted = rulesList.map((r, i) => `${i + 1}. ${r.text}`).join('\n');
  return `${baseRole}\n\nСТРОГИЕ ПРАВИЛА ПРОЕКТА (${profileName}):\n${formatted}`;
}

function parseHeaders(prov) {
  const headers = { 'Content-Type': 'application/json' };
  if (prov.customHeaders && prov.customHeaders.trim()) {
    try {
      Object.assign(headers, JSON.parse(prov.customHeaders));
    } catch {}
  }
  return headers;
}

// Автоматическая подгрузка списка моделей с сервера провайдера (GET /models)
export async function fetchProviderModels(providerId) {
  const prov = Store.state.providers.find((p) => p.id === providerId);
  if (!prov || !prov.baseUrl) throw new Error('Укажите Base URL провайдера.');
  const apiKey = prov.apiKeys?.[0];
  if (!apiKey) throw new Error('Добавьте хотя бы один API-ключ для загрузки моделей.');

  const baseUrl = prov.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${baseUrl}/models`, {
    headers: {
      ...parseHeaders(prov),
      Authorization: `Bearer ${apiKey}`
    }
  });

  if (!res.ok) throw new Error(`Сервер вернул ошибку ${res.status} при запросе /models`);
  const data = await res.json();
  const list = Array.isArray(data.data) ? data.data : Array.isArray(data) ? data : [];
  return list.map((m) => m.id || m.name).filter(Boolean).sort();
}

export async function callProvider(providerId, roleKey, history, onStatus) {
  const prov = Store.state.providers.find((p) => p.id === providerId);
  if (!prov) throw new Error('Провайдер не найден.');
  if (!prov.apiKeys || !prov.apiKeys.length) {
    throw new Error(`У "${prov.title}" не добавлены API-ключи в настройках.`);
  }
  if (!prov.model) throw new Error(`У "${prov.title}" не выбрана модель.`);

  keyPointers[providerId] = keyPointers[providerId] || 0;
  const sysPrompt = buildSystemPrompt(roleKey);
  const projectContext = Store.getSelectedContext();
  const fullUserPrompt = `АКТИВНЫЙ ПРОЕКТ: ${Store.state.activeProject}\n${projectContext}\n\n=== ИСТОРИЯ ДИАЛОГА ===\n${history.join('\n\n')}`;

  const messages = [
    { role: 'system', content: sysPrompt },
    { role: 'user', content: fullUserPrompt }
  ];

  const baseUrl = prov.baseUrl.replace(/\/+$/, '');
  const baseHeaders = parseHeaders(prov);
  const maxChunks = prov.autoContinue !== false ? 4 : 1;
  let fullReply = '';

  for (let chunk = 0; chunk < maxChunks; chunk++) {
    let chunkData = null;
    const maxAttempts = Math.max(prov.apiKeys.length * 2, 3);

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const idx = keyPointers[providerId] % prov.apiKeys.length;
      keyPointers[providerId] = (idx + 1) % prov.apiKeys.length;
      const apiKey = prov.apiKeys[idx];
      const healthId = `${providerId}_${idx}`;

      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { ...baseHeaders, Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: prov.model,
            messages,
            temperature: Number(prov.temperature) || 0.3,
            max_tokens: Number(prov.maxTokens) || 8192
          })
        });

        if (!res.ok) {
          KeyHealth[healthId] = res.status === 429 ? 'warn' : 'err';
          if (onStatus) onStatus(`Ключ #${idx + 1} (${prov.title}) ошибка ${res.status}, переключаю...`);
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
      throw new Error(`Все ключи для "${prov.title}" исчерпали лимит или недоступны.`);
    }

    const choice = chunkData.choices[0];
    const part = choice.message?.content || '';
    fullReply += part;

    if (prov.autoContinue !== false && choice.finish_reason === 'length') {
      if (onStatus) onStatus(`Докачиваю длинный ответ (часть ${chunk + 2})...`);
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
  const baseHeaders = parseHeaders(prov);

  for (let i = 0; i < prov.apiKeys.length; i++) {
    const healthId = `${providerId}_${i}`;
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { ...baseHeaders, Authorization: `Bearer ${prov.apiKeys[i]}` },
        body: JSON.stringify({
          model: prov.model || 'gpt-3.5-turbo',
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
