import { Store, PROVIDER_PRESETS } from './store.js';
import { fetchProviderModels, testProviderKeys, KeyHealth } from './api.js';
import { GitHubService } from './github.js';

const cachedModels = {}; // { providerId: ['model-1', 'model-2'] }
const manualModelMode = {}; // { providerId: boolean }
let ghRepos = [];
let ghBranches = [];
let ghCommits = [];

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderSettingsAccordion(container, onSettingsChanged) {
  const activeProf = Store.getActiveProject().ruleProfile;
  const rules = Store.state.ruleProfiles[activeProf] || [];

  container.innerHTML = `
    <!-- АККОРДЕОН 1: ПРОВАЙДЕРЫ И ПУЛЫ КЛЮЧЕЙ -->
    <details class="acc-block" open>
      <summary class="acc-head">1. Провайдеры и пулы ключей (${Store.state.providers.length})</summary>
      <div class="acc-body">
        <div class="row-group">
          <button class="small primary" id="btnAddEmptyProv">+ Пустой шаблон</button>
          <select id="presetProvSelect" style="width:auto;">
            <option value="">⚡ Добавить из пресета...</option>
            <option value="zai">Z.ai (GLM)</option>
            <option value="gemini">Google Gemini (VPN)</option>
            <option value="openrouter">OpenRouter</option>
            <option value="groq">Groq Cloud</option>
          </select>
        </div>
        <div id="providersList" style="display:flex; flex-direction:column; gap:10px; margin-top:8px;"></div>
      </div>
    </details>

    <!-- АККОРДЕОН 2: ПРОФИЛЬ ПРАВИЛ ПРОЕКТА -->
    <details class="acc-block">
      <summary class="acc-head">2. Профиль правил проекта (${escapeHtml(activeProf)})</summary>
      <div class="acc-body">
        <div class="row-group">
          <select id="selRuleProfile" style="flex:1;">
            ${Object.keys(Store.state.ruleProfiles).map((p) => `<option value="${escapeHtml(p)}" ${p === activeProf ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('')}
          </select>
          <button class="small" id="btnNewProfile">+ Профиль</button>
          <button class="small danger" id="btnDelProfile">Удалить</button>
        </div>

        <div id="rulesList" style="display:flex; flex-direction:column; gap:6px; margin-top:8px;">
          ${rules.map((r, i) => `
            <div class="row-group" style="align-items:center;">
              <input type="checkbox" class="chk-rule" data-idx="${i}" ${r.enabled ? 'checked' : ''} style="width:auto;" />
              <input type="text" class="inp-rule" data-idx="${i}" value="${escapeHtml(r.text)}" style="flex:1;" />
              <button class="small danger btn-del-rule" data-idx="${i}">✕</button>
            </div>
          `).join('')}
        </div>
        <button class="small" id="btnAddRule" style="margin-top:6px;">+ Добавить правило</button>

        <details style="margin-top:10px; border-top:1px solid var(--border); padding-top:8px;">
          <summary style="cursor:pointer; color:var(--text-muted); font-size:12px;">Системные роли (Архитектор / Разработчик / Solo)</summary>
          <div style="display:flex; flex-direction:column; gap:6px; margin-top:6px;">
            <label style="font-size:12px;">Роль Архитектора:</label>
            <textarea id="roleArch" rows="2">${escapeHtml(Store.state.roles.architect)}</textarea>
            <label style="font-size:12px;">Роль Разработчика:</label>
            <textarea id="roleDev" rows="2">${escapeHtml(Store.state.roles.developer)}</textarea>
            <label style="font-size:12px;">Роль Solo:</label>
            <textarea id="roleSolo" rows="2">${escapeHtml(Store.state.roles.universal)}</textarea>
          </div>
        </details>
      </div>
    </details>

    <!-- АККОРДЕОН 3: GITHUB + TIME MACHINE -->
    <details class="acc-block">
      <summary class="acc-head">3. GitHub и история версий (Time Machine)</summary>
      <div class="acc-body">
        <div class="row-group">
          <input type="password" id="ghToken" value="${escapeHtml(Store.state.github.token)}" placeholder="GitHub Personal Access Token" style="flex:1;" />
          <button class="small primary" id="btnGhConnect">🔗 Подключить</button>
        </div>

        <div class="row-group" style="margin-top:6px;">
          <select id="ghRepoSelect" style="flex:1;">
            <option value="${escapeHtml(Store.state.github.repo)}">${Store.state.github.repo || '-- Выберите репозиторий --'}</option>
            ${ghRepos.filter((r) => r !== Store.state.github.repo).map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('')}
          </select>
          <select id="ghBranchSelect" style="width:130px;">
            <option value="${escapeHtml(Store.state.github.branch || 'main')}">${Store.state.github.branch || 'main'}</option>
            ${ghBranches.filter((b) => b !== Store.state.github.branch).map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('')}
          </select>
        </div>

        <div class="row-group" style="margin-top:6px;">
          <input type="text" id="ghRootPath" value="${escapeHtml(Store.state.github.rootPath)}" placeholder="Папка в репо (пусто = корень)" style="flex:1;" />
          <label class="row-group" style="font-size:12px;">
            <input type="checkbox" id="ghAutoPush" ${Store.state.github.autoPush ? 'checked' : ''} style="width:auto;" />
            Авто-пуш при утверждении
          </label>
        </div>

        <div class="row-group" style="margin-top:8px;">
          <button class="small" id="btnGhPull">📥 Pull в projects/</button>
          <button class="small success" id="btnGhPush">☁️ Push из workspace/</button>
          <button class="small" id="btnGhHistory">🕒 История коммитов</button>
        </div>

        <div id="ghCommitsBox" style="display:flex; flex-direction:column; gap:6px; margin-top:8px;">
          ${ghCommits.map((c) => `
            <div style="background:var(--bg-main); padding:8px; border-radius:8px; font-size:12px;">
              <div class="row-group" style="justify-content:space-between;">
                <b>[${c.shortSha}] ${escapeHtml(c.message)}</b>
                <span style="color:var(--text-muted)">${c.date}</span>
              </div>
              <div class="row-group" style="margin-top:6px;">
                <button class="small btn-gh-checkout" data-sha="${c.sha}">📥 Взять в projects/</button>
                <button class="small danger btn-gh-rollback" data-sha="${c.sha}">⏪ Откатить ветку сюда</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    </details>

    <!-- АККОРДЕОН 4: ДАННЫЕ И РЕЗЕРВНОЕ КОПИРОВАНИЕ -->
    <details class="acc-block">
      <summary class="acc-head">4. Данные, экспорт и сброс</summary>
      <div class="acc-body">
        <label class="row-group" style="font-size:12px;">
          <input type="checkbox" id="chkExportKeys" checked style="width:auto;" />
          Включать API-ключи и GitHub-токен при экспорте JSON
        </label>
        <div class="row-group" style="margin-top:6px;">
          <button class="small" id="btnCfgExport">⬇️ Экспорт JSON</button>
          <button class="small" id="btnCfgImport">⬆️ Импорт JSON</button>
          <input type="file" id="hiddenCfgFile" accept=".json" hidden />
          <button class="small success" id="btnBundleZip">📦 Скачать ZIP проекта</button>
        </div>
        <button class="small danger" id="btnFactoryReset" style="margin-top:8px;">⚠️ Сбросить все настройки по умолчанию</button>
      </div>
    </details>
  `;

  renderProvidersCards(container, onSettingsChanged);
  bindAccordionEvents(container, onSettingsChanged);
}
function renderProvidersCards(container, onSettingsChanged) {
  const listEl = container.querySelector('#providersList');
  listEl.innerHTML = Store.state.providers.map((p, idx) => {
    const models = cachedModels[p.id] || (p.model ? [p.model] : []);
    const isManual = !!manualModelMode[p.id];
    const dots = p.apiKeys.map((_, k) => `<span class="dot ${KeyHealth[`${p.id}_${k}`] || 'ok'}"></span>`).join(' ');

    const modelSelectorHtml = isManual
      ? `<input type="text" class="p-model-val" data-idx="${idx}" value="${escapeHtml(p.model)}" placeholder="Введите Model ID вручную" style="flex:1;" />`
      : `<select class="p-model-val" data-idx="${idx}" style="flex:1;">
           ${models.length ? models.map((m) => `<option value="${escapeHtml(m)}" ${m === p.model ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('') : '<option value="">-- Нажмите «Загрузить модели» --</option>'}
         </select>`;

    return `
      <div style="background:var(--bg-main); border:1px solid var(--border); border-radius:10px; padding:10px; display:flex; flex-direction:column; gap:6px;">
        <div class="row-group" style="justify-content:space-between;">
          <label class="row-group">
            <input type="checkbox" class="p-enabled" data-idx="${idx}" ${p.enabled !== false ? 'checked' : ''} style="width:auto;" />
            <b>${escapeHtml(p.title)}</b>
          </label>
          <div class="row-group">
            ${dots}
            <button class="small btn-p-dup" data-idx="${idx}" title="Дублировать">Копия</button>
            <button class="small danger btn-p-del" data-idx="${idx}" title="Удалить">✕</button>
          </div>
        </div>

        <input type="text" class="p-title" data-idx="${idx}" value="${escapeHtml(p.title)}" placeholder="Имя шаблона" />
        <input type="text" class="p-url" data-idx="${idx}" value="${escapeHtml(p.baseUrl)}" placeholder="Base URL (например, https://z.ai)" />

        <div class="row-group">
          ${modelSelectorHtml}
          <button class="small btn-fetch-models" data-idx="${idx}" title="Загрузить список моделей с сервера">🔄 Модели</button>
          <button class="small btn-toggle-manual" data-idx="${idx}" title="Переключить ручной ввод">✏️</button>
        </div>

        <textarea class="p-keys" data-idx="${idx}" rows="2" placeholder="API-ключи (через запятую или с новой строки)">${escapeHtml(p.apiKeys.join('\n'))}</textarea>
        <div class="row-group" style="justify-content:space-between;">
          <button class="small btn-test-pool" data-idx="${idx}">🩺 Тест пула ключей</button>
          <details style="font-size:12px;">
            <summary style="cursor:pointer; color:var(--text-muted);">Дополнительно</summary>
            <div style="display:flex; flex-direction:column; gap:6px; margin-top:6px;">
              <div class="row-group">
                <span>Temp:</span><input type="number" step="0.05" min="0" max="2" class="p-temp" data-idx="${idx}" value="${p.temperature ?? 0.3}" style="width:70px;" />
                <span>MaxTokens:</span><input type="number" class="p-tokens" data-idx="${idx}" value="${p.maxTokens ?? 8192}" style="width:90px;" />
              </div>
              <label class="row-group">
                <input type="checkbox" class="p-autocont" data-idx="${idx}" ${p.autoContinue !== false ? 'checked' : ''} style="width:auto;" />
                Авто-докачка при обрыве ответа
              </label>
              <input type="text" class="p-headers" data-idx="${idx}" value="${escapeHtml(p.customHeaders)}" placeholder='Custom Headers JSON (опционально)' />
            </div>
          </details>
        </div>
      </div>
    `;
  }).join('');
}

function saveProvidersFromDOM(container) {
  container.querySelectorAll('.p-title').forEach((el) => {
    const i = el.dataset.idx;
    const p = Store.state.providers[i];
    if (!p) return;
    p.title = el.value.trim() || 'Провайдер';
    p.enabled = container.querySelector(`.p-enabled[data-idx="${i}"]`).checked;
    p.baseUrl = container.querySelector(`.p-url[data-idx="${i}"]`).value.trim();
    p.model = container.querySelector(`.p-model-val[data-idx="${i}"]`).value.trim();
    const rawKeys = container.querySelector(`.p-keys[data-idx="${i}"]`).value;
    p.apiKeys = rawKeys.split(/[\n,]+/).map((k) => k.trim()).filter(Boolean);
    p.temperature = parseFloat(container.querySelector(`.p-temp[data-idx="${i}"]`).value) || 0.3;
    p.maxTokens = parseInt(container.querySelector(`.p-tokens[data-idx="${i}"]`).value, 10) || 8192;
    p.autoContinue = container.querySelector(`.p-autocont[data-idx="${i}"]`).checked;
    p.customHeaders = container.querySelector(`.p-headers[data-idx="${i}"]`).value.trim();
  });
  Store.save();
}

function bindAccordionEvents(container, onSettingsChanged) {
  const rerender = () => {
    renderSettingsAccordion(container, onSettingsChanged);
    if (onSettingsChanged) onSettingsChanged();
  };

  // Блок 1: Провайдеры
  container.querySelector('#btnAddEmptyProv').onclick = () => {
    saveProvidersFromDOM(container);
    Store.state.providers.push({ id: 'prov_' + Date.now(), ...structuredClone(PROVIDER_PRESETS.empty) });
    Store.save();
    rerender();
  };

  container.querySelector('#presetProvSelect').onchange = (e) => {
    const key = e.target.value;
    if (!key) return;
    saveProvidersFromDOM(container);
    Store.state.providers.push({ id: 'prov_' + Date.now(), ...structuredClone(PROVIDER_PRESETS[key]) });
    Store.save();
    rerender();
  };

  container.querySelectorAll('.btn-p-dup').forEach((btn) => {
    btn.onclick = () => {
      saveProvidersFromDOM(container);
      const copy = structuredClone(Store.state.providers[btn.dataset.idx]);
      copy.id = 'prov_' + Date.now();
      copy.title += ' (копия)';
      Store.state.providers.push(copy);
      Store.save();
      rerender();
    };
  });

  container.querySelectorAll('.btn-p-del').forEach((btn) => {
    btn.onclick = () => {
      saveProvidersFromDOM(container);
      Store.state.providers.splice(btn.dataset.idx, 1);
      Store.save();
      rerender();
    };
  });

  container.querySelectorAll('.btn-toggle-manual').forEach((btn) => {
    btn.onclick = () => {
      saveProvidersFromDOM(container);
      const p = Store.state.providers[btn.dataset.idx];
      manualModelMode[p.id] = !manualModelMode[p.id];
      rerender();
    };
  });

  container.querySelectorAll('.btn-fetch-models').forEach((btn) => {
    btn.onclick = async () => {
      saveProvidersFromDOM(container);
      const p = Store.state.providers[btn.dataset.idx];
      btn.textContent = '⏳...';
      try {
        const models = await fetchProviderModels(p.id);
        cachedModels[p.id] = models;
        manualModelMode[p.id] = false;
        if (models.length && !models.includes(p.model)) p.model = models[0];
        Store.save();
        rerender();
      } catch (e) {
        alert(e.message);
        btn.textContent = '🔄 Модели';
      }
    };
  });

  container.querySelectorAll('.btn-test-pool').forEach((btn) => {
    btn.onclick = async () => {
      saveProvidersFromDOM(container);
      const p = Store.state.providers[btn.dataset.idx];
      btn.textContent = '⏳ Тест...';
      await testProviderKeys(p.id, rerender);
    };
  });

  // Блок 2: Правила и роли
  const saveRulesAndRoles = () => {
    const prof = Store.getActiveProject().ruleProfile;
    const updated = [];
    container.querySelectorAll('.inp-rule').forEach((inp) => {
      const i = inp.dataset.idx;
      const chk = container.querySelector(`.chk-rule[data-idx="${i}"]`);
      if (inp.value.trim()) updated.push({ text: inp.value.trim(), enabled: chk.checked });
    });
    Store.state.ruleProfiles[prof] = updated;
    Store.state.roles.architect = container.querySelector('#roleArch').value;
    Store.state.roles.developer = container.querySelector('#roleDev').value;
    Store.state.roles.universal = container.querySelector('#roleSolo').value;
    Store.save();
  };

  container.querySelector('#selRuleProfile').onchange = (e) => {
    saveRulesAndRoles();
    Store.getActiveProject().ruleProfile = e.target.value;
    Store.save();
    rerender();
  };

  container.querySelector('#btnNewProfile').onclick = () => {
    const name = prompt('Название нового профиля правил:');
    if (name && name.trim()) {
      saveRulesAndRoles();
      Store.state.ruleProfiles[name.trim()] = [{ text: 'Выполняй задачу строго по ТЗ.', enabled: true }];
      Store.getActiveProject().ruleProfile = name.trim();
      Store.save();
      rerender();
    }
  };

  container.querySelector('#btnDelProfile').onclick = () => {
    const prof = Store.getActiveProject().ruleProfile;
    if (Object.keys(Store.state.ruleProfiles).length <= 1) return alert('Нельзя удалить последний профиль.');
    delete Store.state.ruleProfiles[prof];
    Store.getActiveProject().ruleProfile = Object.keys(Store.state.ruleProfiles)[0];
    Store.save();
    rerender();
  };

  container.querySelector('#btnAddRule').onclick = () => {
    saveRulesAndRoles();
    const prof = Store.getActiveProject().ruleProfile;
    Store.state.ruleProfiles[prof].push({ text: 'Новое правило...', enabled: true });
    Store.save();
    rerender();
  };

  container.querySelectorAll('.btn-del-rule').forEach((btn) => {
    btn.onclick = () => {
      saveRulesAndRoles();
      const prof = Store.getActiveProject().ruleProfile;
      Store.state.ruleProfiles[prof].splice(btn.dataset.idx, 1);
      Store.save();
      rerender();
    };
  });

  // Блок 3: GitHub + Time Machine
  const saveGhFields = () => {
    Store.state.github.token = container.querySelector('#ghToken').value.trim();
    Store.state.github.repo = container.querySelector('#ghRepoSelect').value.trim();
    Store.state.github.branch = container.querySelector('#ghBranchSelect').value.trim() || 'main';
    Store.state.github.rootPath = container.querySelector('#ghRootPath').value.trim();
    Store.state.github.autoPush = container.querySelector('#ghAutoPush').checked;
    Store.save();
  };

  container.querySelector('#btnGhConnect').onclick = async () => {
    saveGhFields();
    try {
      ghRepos = await GitHubService.fetchRepos();
      if (!Store.state.github.repo && ghRepos.length) Store.state.github.repo = ghRepos[0];
      if (Store.state.github.repo) ghBranches = await GitHubService.fetchBranches(Store.state.github.repo);
      Store.save();
      rerender();
    } catch (e) {
      alert(e.message);
    }
  };

  container.querySelector('#ghRepoSelect').onchange = async (e) => {
    Store.state.github.repo = e.target.value;
    Store.save();
    try {
      ghBranches = await GitHubService.fetchBranches(e.target.value);
      rerender();
    } catch {}
  };

  container.querySelector('#btnGhPull').onclick = async () => {
    saveGhFields();
    try {
      const cnt = await GitHubService.pullTreeToProject();
      if (onSettingsChanged) onSettingsChanged();
      alert(`Загружено файлов из GitHub в projects/${Store.state.activeProject}/: ${cnt}`);
    } catch (e) {
      alert(e.message);
    }
  };

  container.querySelector('#btnGhPush').onclick = async () => {
    saveGhFields();
    const msg = prompt('Текст коммита:', `Update ${Store.state.activeProject}`);
    if (!msg) return;
    try {
      const sha = await GitHubService.pushWorkspaceSingleCommit(msg);
      alert(`Успешно отправлено одним коммитом [${sha}]!`);
    } catch (e) {
      alert(e.message);
    }
  };

  container.querySelector('#btnGhHistory').onclick = async () => {
    saveGhFields();
    try {
      ghCommits = await GitHubService.fetchCommits();
      rerender();
    } catch (e) {
      alert(e.message);
    }
  };

  container.querySelectorAll('.btn-gh-checkout').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const cnt = await GitHubService.pullTreeToProject(btn.dataset.sha);
        if (onSettingsChanged) onSettingsChanged();
        alert(`Файлы из коммита ${btn.dataset.sha.slice(0, 7)} загружены в projects/ (${cnt} шт.)`);
      } catch (e) {
        alert(e.message);
      }
    };
  });

  container.querySelectorAll('.btn-gh-rollback').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm(`Откатить всю ветку ${Store.state.github.branch} к коммиту ${btn.dataset.sha.slice(0, 7)}?`)) return;
      try {
        const newSha = await GitHubService.rollbackBranchToCommit(btn.dataset.sha);
        alert(`Ветка успешно откачена (создан коммит [${newSha}])!`);
      } catch (e) {
        alert(e.message);
      }
    };
  });

  // Блок 4: Данные
  container.querySelector('#btnCfgExport').onclick = () => {
    saveProvidersFromDOM(container);
    saveRulesAndRoles();
    saveGhFields();
    Store.exportConfig(container.querySelector('#chkExportKeys').checked);
  };
  container.querySelector('#btnCfgImport').onclick = () => container.querySelector('#hiddenCfgFile').click();
  container.querySelector('#hiddenCfgFile').onchange = async (e) => {
    if (e.target.files[0]) {
      await Store.importConfig(e.target.files[0]);
      rerender();
      alert('Настройки импортированы!');
    }
  };
  container.querySelector('#btnBundleZip').onclick = () => Store.downloadZip().catch((e) => alert(e.message));
  container.querySelector('#btnFactoryReset').onclick = () => {
    if (confirm('Точно сбросить все настройки, ключи и проекты до заводских?')) {
      Store.resetDefaults();
      rerender();
    }
  };

  // Автосохранение при закрытии модалки настроек
  container.closest('.modal').querySelector('.close-modal').onclick = () => {
    saveProvidersFromDOM(container);
    saveRulesAndRoles();
    saveGhFields();
    if (onSettingsChanged) onSettingsChanged();
    container.closest('.modal').classList.remove('open');
  };
}
