// store.js — состояние, localStorage, ZIP, GitHub.
// Архитектура оригинала сохранена (экспорт Store с теми же методами),
// исправлены дефекты (база URL, GitHub API, base64, JSZip-зависимость, max_tokens).

const STORAGE_KEY = 'ai_aggregator_state_v2';
const BACKUP_LIMIT = 50;

// Исправление: реальные baseUrl провайдеров (подтверждены документацией).
// Исправление: maxTokens параметризован per-провайдер (оригинал жёстко 8192).
const DEFAULT_STATE = {
  activeProject: 'default_app',
  github: { token: '', repo: '', branch: 'main' },
  providers: [
    {
      id: 'zai',
      title: 'Z.ai (GLM-4 Flash)',
      baseUrl: 'https://api.z.ai/api/paas/v4',
      model: 'glm-4-flash',
      temperature: 0.25,
      maxTokens: 4092,
      apiKeys: []
    },
    {
      id: 'gemini',
      title: 'Google Gemini (OpenAI-режим)',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.0-flash',
      temperature: 0.3,
      maxTokens: 8192,
      apiKeys: []
    },
    {
      id: 'openrouter',
      title: 'OpenRouter (Free)',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'deepseek/deepseek-r1:free',
      temperature: 0.3,
      maxTokens: 4092,
      apiKeys: []
    }
  ],
  roles: {
    architect: 'Ты — ведущий архитектор ПО. Проектируй решение строго под запрос, ставь чёткие ТЗ с точными путями файлов. Сам код не пиши — только ТЗ.',
    developer: 'Ты — опытный разработчик. Пиши полный рабочий код без заглушек. ОБЯЗАТЕЛЬНО оформляй каждый файл строго так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```',
    universal: 'Ты — универсальный ИИ-разработчик. Отвечай по делу. Если создаёшь или правишь файлы, оформляй каждый так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```'
  },
  ruleProfiles: {
    'Универсальный': [
      'Строго выполняй текущую задачу. Не создавай лишние файлы, о которых не просили.',
      'Если файл кода превышает 300 строк, разбивай его на логические модули.'
    ],
    'Веб PWA (GitHub + Offline)': [
      'Приложение должно работать онлайн и офлайн: при наличии сети грузить обновления с GitHub, без сети — брать локальные файлы.',
      'Каждый файл кода не длиннее 300 строк.'
    ]
  },
  presets: [
    { label: '🔍 Найти баги', text: 'Проверь отмеченные файлы проекта на ошибки, утечки и логические баги.' },
    { label: '✂️ Разбить <300 строк', text: 'Разбей длинный код на логические модули, чтобы каждый файл был не длиннее 300 строк.' },
    { label: '📶 Проверка Offline', text: 'Проверь корректность работы при отсутствии интернета и переключения на локальные файлы.' }
  ],
  projects: {
    default_app: { ruleProfile: 'Универсальный', files: {} }
  },
  workspace: { default_app: {} },
  backups: {}
};

/* ---------- Встроенный ZIP-писатель (формат STORE + CRC32) ----------
   Оригинал зависел от внешней JSZip, которая не загружалась.
   Теперь ZIP собирается вручную, без внешних зависимостей. */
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
      // flag bit 11 (0x0800) = EFS: имя файла в UTF-8 (иначе кириллица ломается).
      // mod date 0x21 = 1980-01-01 — валидная DOS-дата.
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

// Современный base64 без устаревшего unescape() (оригинал: btoa(unescape(encodeURIComponent(content)))).
function encodeBase64(text) {
  const bytes = ZIP.enc(text);
  let bin = ''; const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
  }
  return btoa(bin);
}

export const Store = {
  state: null,

  init() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        this.state = { ...structuredClone(DEFAULT_STATE), ...JSON.parse(raw) };
      } catch {
        this.state = structuredClone(DEFAULT_STATE);
      }
    } else {
      this.state = structuredClone(DEFAULT_STATE);
    }
    this.ensureProject(this.state.activeProject);
    this.save();
  },

  save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  },

  ensureProject(name) {
    if (!this.state.projects[name]) {
      this.state.projects[name] = { ruleProfile: 'Универсальный', files: {} };
    }
    if (!this.state.workspace[name]) {
      this.state.workspace[name] = {};
    }
  },

  getActiveProject() {
    this.ensureProject(this.state.activeProject);
    return this.state.projects[this.state.activeProject];
  },

  saveToProject(path, content, selected = true) {
    const proj = this.getActiveProject();
    proj.files[path] = { content, selected };
    this.save();
  },

  approveToWorkspace(path, content, modelTitle = 'Manual') {
    const pName = this.state.activeProject;
    this.ensureProject(pName);
    const oldContent = this.state.workspace[pName][path] || this.getActiveProject().files[path]?.content;
    if (oldContent !== undefined && oldContent !== content) {
      this.addBackup(modelTitle, path, oldContent);
    }
    this.state.workspace[pName][path] = content;
    this.saveToProject(path, content, true);
  },

  addBackup(modelTitle, path, content) {
    const safeModel = modelTitle.replace(/[^a-zA-Z0-9а-яА-Я_.-]/g, '_');
    if (!this.state.backups[safeModel]) this.state.backups[safeModel] = [];
    this.state.backups[safeModel].unshift({
      project: this.state.activeProject,
      path,
      content,
      time: new Date().toLocaleString('ru-RU')
    });
    if (this.state.backups[safeModel].length > BACKUP_LIMIT) {
      this.state.backups[safeModel].pop();
    }
    this.save();
  },

  getSelectedContext() {
    const proj = this.getActiveProject();
    const parts = [];
    for (const [path, info] of Object.entries(proj.files)) {
      if (info.selected) {
        parts.push(`--- ФАЙЛ ПРОЕКТА (${this.state.activeProject}/${path}) ---\n${info.content}`);
      }
    }
    return parts.length ? parts.join('\n\n') : 'В активном проекте нет отмеченных файлов.';
  },

  // Исправление: экспорт по умолчанию БЕЗ секретов. Параметр includeSecrets.
  exportConfig(includeSecrets = false) {
    const clone = structuredClone(this.state);
    if (!includeSecrets) {
      clone.providers.forEach((p) => (p.apiKeys = []));
      clone.github.token = '';
    }
    const blob = new Blob([JSON.stringify(clone, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = includeSecrets ? 'ai_aggregator_config_WITH_SECRETS.json' : 'ai_aggregator_config.json';
    a.click();
    URL.revokeObjectURL(a.href);
  },

  async importConfig(file) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    this.state = { ...structuredClone(DEFAULT_STATE), ...parsed };
    this.save();
  },

  // Исправление: встроенный ZIP вместо JSZip. Структура оригинала сохранена
  // (projects/<проект>/, workspace/<проект>/, backups/<нейросеть>/).
  downloadZip() {
    const pName = this.state.activeProject;
    const files = [];

    for (const [path, info] of Object.entries(this.getActiveProject().files)) {
      files.push({ name: `projects/${pName}/${path}`, data: ZIP.enc(info.content) });
    }
    const workFiles = this.state.workspace[pName] || {};
    for (const [path, content] of Object.entries(workFiles)) {
      files.push({ name: `workspace/${pName}/${path}`, data: ZIP.enc(content) });
    }
    for (const [model, list] of Object.entries(this.state.backups)) {
      list.forEach((b, idx) => {
        const cleanTime = b.time.replace(/[:.,\s]/g, '-');
        files.push({
          name: `backups/${model}/${cleanTime}_${idx}_${b.path.replace(/\//g, '_')}`,
          data: ZIP.enc(b.content)
        });
      });
    }

    if (!files.length) throw new Error('Нет файлов для архивирования.');
    const bytes = ZIP.build(files);
    const blob = new Blob([bytes], { type: 'application/zip' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${pName}_full_bundle.zip`;
    a.click();
    URL.revokeObjectURL(a.href);
  },

  // Исправление: корректный URL GitHub Contents API (оригинал: `https://github.com{repo}/...` —
  // пропущен $ и неверный хост). Теперь https://api.github.com/repos/${repo}/contents/${path}.
  async pushWorkspaceToGithub() {
    const { token, repo, branch } = this.state.github;
    if (!token || !repo) throw new Error('Укажите GitHub Token и репозиторий (owner/repo) в настройках.');
    const pName = this.state.activeProject;
    const files = this.state.workspace[pName] || {};
    const entries = Object.entries(files);
    if (!entries.length) throw new Error('В рабочей папке (workspace) пока нет утвержденных файлов.');

    const br = branch || 'main';
    let ok = 0, failed = [];
    for (const [path, content] of entries) {
      const apiUrl = `https://api.github.com/repos/${repo}/contents/${path}`;
      let sha = undefined;
      try {
        const checkRes = await fetch(`${apiUrl}?ref=${br}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }
        });
        if (checkRes.ok) {
          const data = await checkRes.json();
          sha = data.sha;
        }
      } catch {}
      const putRes = await fetch(apiUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          message: `chore(${pName}): update ${path}`,
          content: encodeBase64(content),
          branch: br,
          ...(sha ? { sha } : {})
        })
      });
      if (putRes.ok) ok++;
      else failed.push(`${path} (${putRes.status})`);
    }
    if (failed.length) throw new Error(`Ошибки пуша: ${failed.join(', ')}`);
    return ok;
  }
};
