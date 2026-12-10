// store.js — состояние, localStorage, ZIP, CRUD, GitHub REST API.
// Архитектура оригинала сохранена (экспорт Store). Расширено под ТЗ раздела «Настройки»:
// 4 аккордеона, профили правил с активностью, расширенные провайдеры, полный модуль GitHub.

const STORAGE_KEY = 'ai_aggregator_state_v2';

// Быстрые пресеты провайдеров для кнопки «⚡ Быстрый пресет» (Блок 1).
const PROVIDER_PRESETS = {
  zai:       { title: 'Z.ai (GLM)',        baseUrl: 'https://api.z.ai/api/paas/v4',                     model: 'glm-4-flash',             maxTokens: 4092 },
  gemini:    { title: 'Google Gemini',     baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.0-flash',        maxTokens: 8192 },
  openrouter:{ title: 'OpenRouter (Free)', baseUrl: 'https://openrouter.ai/api/v1',                     model: 'deepseek/deepseek-r1:free', maxTokens: 4092 },
  groq:      { title: 'Groq',              baseUrl: 'https://api.groq.com/openai/v1',                   model: 'llama-3.3-70b-versatile', maxTokens: 8192 },
  ollama:    { title: 'Ollama (локально)', baseUrl: 'http://localhost:11434/v1',                        model: 'llama3.1',                maxTokens: 4092 }
};

function makeProvider(over = {}) {
  return {
    id: 'p_' + Math.random().toString(36).slice(2, 9),
    title: 'Новый провайдер',
    baseUrl: '',
    model: '',
    manualModel: true,          // true = ручной ввод; false = выбор из /models
    modelsList: [],             // кэш моделей после «🔄 Загрузить модели»
    temperature: 0.3,
    maxTokens: 4092,
    autoContinue: true,         // авто-докачка при обрыве длинного ответа
    enabled: true,              // участие в общем списке чата
    customHeaders: {},          // JSON-объект доп. заголовков
    apiKeys: [],
    ...over
  };
}

const DEFAULT_STATE = {
  activeProject: 'default_app',
  github: {
    token: '', repo: '', branch: 'main', path: '',
    autoPush: false, commitMessage: 'chore(${project}): update ${files}',
    repos: [], branches: []   // кэш для выпадающих списков
  },
  providers: [
    makeProvider({ id: 'zai',        title: 'Z.ai (GLM)',        ...PROVIDER_PRESETS.zai }),
    makeProvider({ id: 'gemini',     title: 'Google Gemini',     ...PROVIDER_PRESETS.gemini }),
    makeProvider({ id: 'openrouter', title: 'OpenRouter (Free)', ...PROVIDER_PRESETS.openrouter })
  ],
  roles: {
    architect: 'Ты — ведущий архитектор ПО. Проектируй решение строго под запрос, ставь чёткие ТЗ с точными путями файлов. Сам код не пиши — только ТЗ.',
    developer: 'Ты — опытный разработчик. Пиши полный рабочий код без заглушек. ОБЯЗАТЕЛЬНО оформляй каждый файл строго так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```',
    universal: 'Ты — универсальный ИИ-разработчик. Отвечай по делу. Если создаёшь или правишь файлы, оформляй каждый так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```'
  },
  // Профили: { name: [{ text, active }] } (раньше был массив строк — миграция ниже).
  ruleProfiles: {
    'Универсальный': [
      { text: 'Строго выполняй текущую задачу. Не создавай лишние файлы, о которых не просили.', active: true },
      { text: 'Если файл кода превышает 300 строк, разбивай его на логические модули.', active: true }
    ],
    'Веб PWA (GitHub + Offline)': [
      { text: 'Приложение должно работать онлайн и офлайн: при наличии сети грузить обновления с GitHub, без сети — брать локальные файлы.', active: true },
      { text: 'Каждый файл кода не длиннее 300 строк.', active: true }
    ]
  },
  presets: [
    { label: '🔍 Найти баги', text: 'Проверь отмеченные файлы проекта на ошибки, утечки и логические баги.' },
    { label: '✂️ Разбить <300 строк', text: 'Разбей длинный код на логические модули, чтобы каждый файл был не длиннее 300 строк.' },
    { label: '📶 Проверка Offline', text: 'Проверь корректность работы при отсутствии интернета и переключения на локальные файлы.' }
  ],
  projects: { default_app: { ruleProfile: 'Универсальный', files: {} } },
  workspace: { default_app: {} },
  backups: {}
};

// Миграция старого состояния (правила-строки → объекты, провайдеры без новых полей).
function migrate(state) {
  if (state.ruleProfiles) {
    for (const [name, rules] of Object.entries(state.ruleProfiles)) {
      if (Array.isArray(rules) && rules.length && typeof rules[0] === 'string') {
        state.ruleProfiles[name] = rules.map((text) => ({ text, active: true }));
      }
    }
  }
  if (Array.isArray(state.providers)) {
    state.providers = state.providers.map((p) => {
      if (p.manualModel === undefined) p.manualModel = true;
      if (p.modelsList === undefined) p.modelsList = [];
      if (p.autoContinue === undefined) p.autoContinue = true;
      if (p.enabled === undefined) p.enabled = true;
      if (p.customHeaders === undefined) p.customHeaders = {};
      if (p.maxTokens === undefined) p.maxTokens = 4092;
      return p;
    });
  }
  if (state.github) {
    if (state.github.path === undefined) state.github.path = '';
    if (state.github.autoPush === undefined) state.github.autoPush = false;
    if (state.github.commitMessage === undefined) state.github.commitMessage = DEFAULT_STATE.github.commitMessage;
    if (!Array.isArray(state.github.repos)) state.github.repos = [];
    if (!Array.isArray(state.github.branches)) state.github.branches = [];
  }
  return state;
}

/* ---------- Встроенный ZIP-писатель (формат STORE + CRC32, UTF-8) ---------- */
const ZIP = (() => {
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  const crc32 = (bytes) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  const u16 = (n) => [n & 0xFF, (n >>> 8) & 0xFF];
  const u32 = (n) => [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF];
  const enc = (s) => new TextEncoder().encode(s);
  function build(files) {
    const parts = []; const entries = []; let offset = 0;
    for (const f of files) {
      const name = enc(f.name); const data = f.data; const crc = crc32(data); const size = data.length;
      const lfh = new Uint8Array([
        ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0x21),
        ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...name
      ]);
      parts.push(lfh, data);
      entries.push({ name, crc, size, offset });
      offset += lfh.length + size;
    }
    const cdStart = offset; let cdSize = 0;
    for (const e of entries) {
      const cdh = new Uint8Array([
        ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0),
        ...u16(0), ...u16(0x21),
        ...u32(e.crc), ...u32(e.size), ...u32(e.size), ...u16(e.name.length),
        ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(e.offset), ...e.name
      ]);
      parts.push(cdh); cdSize += cdh.length;
    }
    const eocd = new Uint8Array([
      ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length),
      ...u32(cdSize), ...u32(cdStart), ...u16(0)
    ]);
    parts.push(eocd);
    const total = parts.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(total); let p = 0;
    for (const c of parts) { out.set(c, p); p += c.length; }
    return out;
  }
  return { build, enc };
})();

function encodeBase64(text) {
  const bytes = ZIP.enc(text);
  let bin = ''; const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
  return btoa(bin);
}
function decodeBase64(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export const Store = {
  state: null,
  PROVIDER_PRESETS,

  init() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try { this.state = migrate({ ...structuredClone(DEFAULT_STATE), ...JSON.parse(raw) }); }
      catch { this.state = structuredClone(DEFAULT_STATE); }
    } else {
      this.state = structuredClone(DEFAULT_STATE);
    }
    this.ensureProject(this.state.activeProject);
    this.save();
  },
  save() { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state)); },
  reset() { localStorage.removeItem(STORAGE_KEY); this.state = structuredClone(DEFAULT_STATE); this.ensureProject(this.state.activeProject); this.save(); },

  ensureProject(name) {
    if (!this.state.projects[name]) this.state.projects[name] = { ruleProfile: 'Универсальный', files: {} };
    if (!this.state.workspace[name]) this.state.workspace[name] = {};
  },
  getActiveProject() { this.ensureProject(this.state.activeProject); return this.state.projects[this.state.activeProject]; },

  saveToProject(path, content, selected = true) {
    const proj = this.getActiveProject();
    proj.files[path] = { content, selected };
    this.save();
  },
  approveToWorkspace(path, content, modelTitle = 'Manual') {
    const pName = this.state.activeProject;
    this.ensureProject(pName);
    const oldContent = this.state.workspace[pName][path] || this.getActiveProject().files[path]?.content;
    if (oldContent !== undefined && oldContent !== content) this.addBackup(modelTitle, path, oldContent);
    this.state.workspace[pName][path] = content;
    this.saveToProject(path, content, true);
    // Авто-пуш при утверждении (Блок 3).
    if (this.state.github.autoPush && this.state.github.token && this.state.github.repo) {
      return this.pushSingleCommit();
    }
    return Promise.resolve();
  },
  addBackup(modelTitle, path, content) {
    const safeModel = modelTitle.replace(/[^a-zA-Z0-9а-яА-Я_.-]/g, '_');
    if (!this.state.backups[safeModel]) this.state.backups[safeModel] = [];
    this.state.backups[safeModel].unshift({ project: this.state.activeProject, path, content, time: new Date().toLocaleString('ru-RU') });
    if (this.state.backups[safeModel].length > 50) this.state.backups[safeModel].pop();
    this.save();
  },
  getSelectedContext() {
    const proj = this.getActiveProject();
    const parts = [];
    for (const [path, info] of Object.entries(proj.files)) {
      if (info.selected) parts.push(`--- ФАЙЛ ПРОЕКТА (${this.state.activeProject}/${path}) ---\n${info.content}`);
    }
    return parts.length ? parts.join('\n\n') : 'В активном проекте нет отмеченных файлов.';
  },

  /* ===== CRUD: Провайдеры (Блок 1) ===== */
  addProvider() { const p = makeProvider(); this.state.providers.push(p); this.save(); return p; },
  addProviderFromPreset(presetKey) {
    const over = PROVIDER_PRESETS[presetKey]; if (!over) return null;
    const p = makeProvider({ title: over.title, ...over });
    this.state.providers.push(p); this.save(); return p;
  },
  duplicateProvider(id) {
    const i = this.state.providers.findIndex((p) => p.id === id); if (i < 0) return null;
    const copy = makeProvider({ ...structuredClone(this.state.providers[i]), id: 'p_' + Math.random().toString(36).slice(2, 9), title: this.state.providers[i].title + ' (копия)' });
    this.state.providers.splice(i + 1, 0, copy); this.save(); return copy;
  },
  deleteProvider(id) {
    this.state.providers = this.state.providers.filter((p) => p.id !== id); this.save();
  },
  getEnabledProviders() { return this.state.providers.filter((p) => p.enabled && p.apiKeys.length); },
  // Загрузка моделей через GET {baseUrl}/models
  async fetchProviderModels(providerId) {
    const prov = this.state.providers.find((p) => p.id === providerId); if (!prov) return [];
    const baseUrl = prov.baseUrl.replace(/\/+$/, '');
    const headers = { 'Content-Type': 'application/json', ...(prov.customHeaders || {}) };
    if (prov.apiKeys[0]) headers.Authorization = `Bearer ${prov.apiKeys[0]}`;
    const res = await fetch(`${baseUrl}/models`, { headers });
    if (!res.ok) throw new Error(`GET /models → ${res.status}`);
    const data = await res.json();
    const list = (data.data || data.models || []).map((m) => (typeof m === 'string' ? m : m.id)).filter(Boolean);
    prov.modelsList = list; this.save();
    return list;
  },

  /* ===== CRUD: Профили правил (Блок 2) ===== */
  newProfile(name) {
    if (!name?.trim() || this.state.ruleProfiles[name]) return false;
    this.state.ruleProfiles[name] = []; this.save(); return true;
  },
  renameProfile(oldName, newName) {
    if (!newName?.trim() || oldName === newName || this.state.ruleProfiles[newName]) return false;
    this.state.ruleProfiles[newName] = this.state.ruleProfiles[oldName];
    delete this.state.ruleProfiles[oldName];
    for (const proj of Object.values(this.state.projects)) if (proj.ruleProfile === oldName) proj.ruleProfile = newName;
    this.save(); return true;
  },
  deleteProfile(name) {
    if (name === 'Универсальный') return false; // системный — нельзя удалять
    delete this.state.ruleProfiles[name];
    for (const proj of Object.values(this.state.projects)) if (proj.ruleProfile === name) proj.ruleProfile = 'Универсальный';
    this.save(); return true;
  },
  addRule(profile, text = 'Новое правило') {
    if (!this.state.ruleProfiles[profile]) this.state.ruleProfiles[profile] = [];
    this.state.ruleProfiles[profile].push({ text, active: true }); this.save();
  },
  editRule(profile, idx, text) {
    const r = this.state.ruleProfiles[profile]?.[idx]; if (r) { r.text = text; this.save(); }
  },
  toggleRule(profile, idx) {
    const r = this.state.ruleProfiles[profile]?.[idx]; if (r) { r.active = !r.active; this.save(); }
  },
  deleteRule(profile, idx) {
    this.state.ruleProfiles[profile]?.splice(idx, 1); this.save();
  },
  getActiveRules(profile) {
    return (this.state.ruleProfiles[profile] || []).filter((r) => r.active).map((r) => r.text);
  },

  /* ===== CRUD: Пресеты (Блок 2) ===== */
  addPreset(label = 'Новый', text = '') { this.state.presets.push({ label, text }); this.save(); return this.state.presets.length - 1; },
  editPreset(idx, label, text) { if (this.state.presets[idx]) { this.state.presets[idx] = { label, text }; this.save(); } },
  deletePreset(idx) { this.state.presets.splice(idx, 1); this.save(); },

  /* ===== Данные и резервное копирование (Блок 4) ===== */
  exportConfig(includeSecrets = false) {
    const clone = structuredClone(this.state);
    if (!includeSecrets) { clone.providers.forEach((p) => (p.apiKeys = [])); clone.github.token = ''; }
    const blob = new Blob([JSON.stringify(clone, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = includeSecrets ? 'ai_aggregator_config_WITH_SECRETS.json' : 'ai_aggregator_config.json';
    a.click(); URL.revokeObjectURL(a.href);
  },
  async importConfig(file) {
    const text = await file.text();
    this.state = migrate({ ...structuredClone(DEFAULT_STATE), ...JSON.parse(text) });
    this.save();
  },
  downloadZip() {
    const pName = this.state.activeProject; const files = [];
    for (const [path, info] of Object.entries(this.getActiveProject().files)) files.push({ name: `projects/${pName}/${path}`, data: ZIP.enc(info.content) });
    for (const [path, content] of Object.entries(this.state.workspace[pName] || {})) files.push({ name: `workspace/${pName}/${path}`, data: ZIP.enc(content) });
    for (const [model, list] of Object.entries(this.state.backups)) {
      list.forEach((b, idx) => {
        const cleanTime = b.time.replace(/[:.,\s]/g, '-');
        files.push({ name: `backups/${model}/${cleanTime}_${idx}_${b.path.replace(/\//g, '_')}`, data: ZIP.enc(b.content) });
      });
    }
    if (!files.length) throw new Error('Нет файлов для архивирования.');
    const blob = new Blob([ZIP.build(files)], { type: 'application/zip' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${pName}_full_bundle.zip`; a.click(); URL.revokeObjectURL(a.href);
  },

  /* ===== GITHUB — обёртка над REST API (Блок 3) ===== */
  _ghHeaders() {
    const t = this.state.github.token;
    if (!t) throw new Error('Введите Personal Access Token и нажмите «Подключить».');
    return { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  },
  _ghApi(path, opts = {}) {
    return fetch(`https://api.github.com${path}`, { ...opts, headers: { ...this._ghHeaders(), ...(opts.headers || {}) } });
  },
  _ghRepo() { const r = this.state.github.repo; if (!r) throw new Error('Выберите репозиторий.'); return r; },

  // Подключение: проверка токена + список репозиториев.
  async connect() {
    const userRes = await this._ghApi('/user');
    if (userRes.status === 401) throw new Error('Неверный или просроченный токен.');
    if (!userRes.ok) throw new Error(`Проверка токена: ${userRes.status}`);
    const user = await userRes.json();
    const reposRes = await this._ghApi('/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator');
    let repos = [];
    if (reposRes.ok) repos = (await reposRes.json()).map((r) => r.full_name);
    this.state.github.repos = repos; this.save();
    return { login: user.login, repos };
  },

  // Список веток выбранного репозитория.
  async listBranches() {
    const repo = this._ghRepo();
    const res = await this._ghApi(`/repos/${repo}/branches?per_page=100`);
    if (!res.ok) throw new Error(`Список веток: ${res.status}`);
    const branches = (await res.json()).map((b) => b.name);
    this.state.github.branches = branches; this.save();
    return branches;
  },

  // Рекурсивное дерево коммита → { path: content } (только блобы под github.path).
  async _readTree(commitSha) {
    const repo = this._ghRepo(); const prefix = this.state.github.path;
    const commitRes = await this._ghApi(`/repos/${repo}/git/commits/${commitSha}`);
    if (!commitRes.ok) throw new Error(`Коммит ${commitSha}: ${commitRes.status}`);
    const treeSha = (await commitRes.json()).tree.sha;
    const treeRes = await this._ghApi(`/repos/${repo}/git/trees/${treeSha}?recursive=1`);
    if (!treeRes.ok) throw new Error(`Дерево: ${treeRes.status}`);
    const tree = (await treeRes.json()).tree;
    const blobs = tree.filter((t) => t.type === 'blob');
    const files = {};
    for (const b of blobs) {
      let rel = b.path;
      if (prefix) { if (!rel.startsWith(prefix + '/')) continue; rel = rel.slice(prefix.length + 1); }
      const blobRes = await this._ghApi(`/repos/${repo}/git/blobs/${b.sha}`);
      if (!blobRes.ok) continue;
      const blob = await blobRes.json();
      files[rel] = decodeBase64(blob.content);
    }
    return files;
  },

  // Pull: текущий HEAD ветки → projects/<активный>/.
  async pullToProjects() {
    const repo = this._ghRepo(); const branch = this.state.github.branch || 'main';
    const refRes = await this._ghApi(`/repos/${repo}/git/ref/heads/${branch}`);
    if (!refRes.ok) throw new Error(`Ветка ${branch}: ${refRes.status}`);
    const commitSha = (await refRes.json()).object.sha;
    const files = await this._readTree(commitSha);
    const proj = this.getActiveProject();
    for (const [path, content] of Object.entries(files)) proj.files[path] = { content, selected: true };
    this.save();
    return Object.keys(files).length;
  },

  // Push одним атомарным коммитом через Git Trees API (workspace → репозиторий).
  async pushSingleCommit(customMessage) {
    const repo = this._ghRepo(); const branch = this.state.github.branch || 'main'; const prefix = this.state.github.path;
    const pName = this.state.activeProject;
    const ws = this.state.workspace[pName] || {};
    const entries = Object.entries(ws);
    if (!entries.length) throw new Error('В workspace нет утверждённых файлов.');

    const refRes = await this._ghApi(`/repos/${repo}/git/ref/heads/${branch}`);
    if (!refRes.ok) throw new Error(`Ветка ${branch}: ${refRes.status}`);
    const parentSha = (await refRes.json()).object.sha;
    const parentCommit = await (await this._ghApi(`/repos/${repo}/git/commits/${parentSha}`)).json();
    const baseTree = parentCommit.tree.sha;

    const tree = entries.map(([path, content]) => ({
      path: prefix ? `${prefix}/${path}` : path,
      mode: '100644', type: 'blob', content
    }));
    const treeRes = await this._ghApi(`/repos/${repo}/git/trees`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base_tree: baseTree, tree })
    });
    if (!treeRes.ok) throw new Error(`Создание дерева: ${treeRes.status}`);
    const newTreeSha = (await treeRes.json()).sha;

    const msg = (customMessage || this.state.github.commitMessage || 'update')
      .replace('${project}', pName)
      .replace('${files}', entries.map((e) => e[0]).join(', '));
    const commitRes = await this._ghApi(`/repos/${repo}/git/commits`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg, tree: newTreeSha, parents: [parentSha] })
    });
    if (!commitRes.ok) throw new Error(`Создание коммита: ${commitRes.status}`);
    const newCommitSha = (await commitRes.json()).sha;

    const patchRes = await this._ghApi(`/repos/${repo}/git/refs/heads/${branch}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha: newCommitSha })
    });
    if (!patchRes.ok) throw new Error(`Обновление ветки: ${patchRes.status} (возможно, кто-то уже пушил — сделайте Pull).`);
    return newCommitSha;
  },

  // История коммитов (последние 15) выбранной ветки.
  async listCommits() {
    const repo = this._ghRepo(); const branch = this.state.github.branch || 'main';
    const res = await this._ghApi(`/repos/${repo}/commits?sha=${branch}&per_page=15`);
    if (!res.ok) throw new Error(`История коммитов: ${res.status}`);
    return (await res.json()).map((c) => ({
      sha: c.sha, short: c.sha.slice(0, 7),
      message: (c.commit.message || '').split('\n')[0],
      author: c.commit.author?.name || c.author?.login || '?',
      date: new Date(c.commit.author?.date).toLocaleString('ru-RU')
    }));
  },

  // Безопасный откат: новый коммит с деревом старого, поверх текущего (история не ломается).
  async rollbackToCommit(commitSha) {
    const repo = this._ghRepo(); const branch = this.state.github.branch || 'main';
    const oldCommit = await (await this._ghApi(`/repos/${repo}/git/commits/${commitSha}`)).json();
    const oldTreeSha = oldCommit.tree.sha;
    const refRes = await this._ghApi(`/repos/${repo}/git/ref/heads/${branch}`);
    if (!refRes.ok) throw new Error(`Ветка: ${refRes.status}`);
    const currentSha = (await refRes.json()).object.sha;
    const commitRes = await this._ghApi(`/repos/${repo}/git/commits`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: `revert: восстановление дерева из ${commitSha.slice(0, 7)}`, tree: oldTreeSha, parents: [currentSha] })
    });
    if (!commitRes.ok) throw new Error(`Создание коммита отката: ${commitRes.status}`);
    const newSha = (await commitRes.json()).sha;
    const patchRes = await this._ghApi(`/repos/${repo}/git/refs/heads/${branch}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha: newSha })
    });
    if (!patchRes.ok) throw new Error(`Обновление ветки: ${patchRes.status}`);
    return newSha;
  },

  // Взять файлы старого коммита в projects/<проект>/ для анализа нейросетью.
  async takeCommitToProjects(commitSha) {
    const files = await this._readTree(commitSha);
    const proj = this.getActiveProject();
    for (const [path, content] of Object.entries(files)) proj.files[path] = { content, selected: true };
    this.save();
    return Object.keys(files).length;
  }
};
