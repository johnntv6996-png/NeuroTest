import { Store } from './store.js';

// Живой статус ключей в текущей сессии: { 'providerId_keyIndex': 'ok' | 'warn' | 'err' }
export const KeyHealth = {};
const keyPointers = {};

function buildSystemPrompt(roleKey) {
  const proj = Store.getActiveProject();
  const profileName = proj.ruleProfile || 'Универсальный';
  const rules = Store.state.ruleProfiles[profileName] || [];
  const baseRole = Store.state.roles[roleKey] || Store.state.roles.universal;

  if (!rules.length) return baseRole;
  const formatted = rules.map((r, i) => `${i + 1}. ${r}`).join('\n');
  return `${baseRole}\n\nСТРОГИЕ ПРАВИЛА ПРОЕКТА (${profileName}):\n${formatted}`;
}

export async function callProvider(providerId, roleKey, history, onStatus) {
  const prov = Store.state.providers.find((p) => p.id === providerId);
  if (!prov) throw new Error('Провайдер не найден.');
  if (!prov.apiKeys || !prov.apiKeys.length) {
    throw new Error(`У "${prov.title}" не добавлены API-ключи в настройках.`);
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

  // До 4 авто-докачек, если длинный файл уперся в max_tokens
  for (let chunk = 0; chunk < 4; chunk++) {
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
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model: prov.model,
            messages,
            temperature: Number(prov.temperature) || 0.3,
            max_tokens: 8192
          })
        });

        if (!res.ok) {
          KeyHealth[healthId] = res.status === 429 ? 'warn' : 'err';
          if (onStatus) onStatus(`Ключ #${idx + 1} (${prov.title}) вернул ${res.status}, переключаю...`);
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
      throw new Error(`Все ключи для "${prov.title}" исчерпали лимит или недоступны (проверьте VPN / баланс).`);
    }

    const choice = chunkData.choices[0];
    const part = choice.message?.content || '';
    fullReply += part;

    if (choice.finish_reason === 'length') {
      if (onStatus) onStatus(`Докачиваю длинный ответ (часть ${chunk + 2})...`);
      messages.push({ role: 'assistant', content: part });
      messages.push({ role: 'user', content: 'Продолжи строго с места обрыва, без повторов.' });
    } else {
      break;
    }
  }

  return fullReply;
}

// Диагностика всех ключей выбранного провайдера
export async function testProviderKeys(providerId, onUpdate) {
  const prov = Store.state.providers.find((p) => p.id === providerId);
  if (!prov) return;
  const baseUrl = prov.baseUrl.replace(/\/+$/, '');

  for (let i = 0; i < prov.apiKeys.length; i++) {
    const healthId = `${providerId}_${i}`;
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${prov.apiKeys[i]}`
        },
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
