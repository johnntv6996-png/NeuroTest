import { Store } from './store.js';

const GH_API = 'https://' + 'https://github.com';

async function ghFetch(endpoint, options = {}) {
  const token = Store.state.github.token;
  if (!token) throw new Error('Не указан GitHub Token.');

  const res = await fetch(`${GH_API}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {})
    }
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(`GitHub API (${res.status}): ${err.message || res.statusText}`);
  }
  return res.json();
}

export const GitHubService = {
  // 1. Проверка токена и получение списка всех репозиториев пользователя
  async fetchRepos() {
    const repos = await ghFetch('/user/repos?per_page=100&sort=updated');
    return repos.map((r) => r.full_name);
  },

  // 2. Получение списка веток выбранного репозитория
  async fetchBranches(repo) {
    if (!repo) return [];
    const branches = await ghFetch(`/repos/${repo}/branches?per_page=100`);
    return branches.map((b) => b.name);
  },

  // 3. Получение истории последних 15 коммитов ветки
  async fetchCommits() {
    const { repo, branch } = Store.state.github;
    if (!repo) throw new Error('Выберите репозиторий.');
    const list = await ghFetch(`/repos/${repo}/commits?sha=${branch || 'main'}&per_page=15`);
    return list.map((c) => ({
      sha: c.sha,
      shortSha: c.sha.slice(0, 7),
      message: c.commit.message,
      author: c.commit.author?.name || 'Unknown',
      date: new Date(c.commit.author?.date).toLocaleString('ru-RU')
    }));
  },

  // 4. Загрузка файлов из указанного коммита (или текущей ветки) в projects/<проект>/
  async pullTreeToProject(commitSha = null) {
    const { repo, branch, rootPath } = Store.state.github;
    if (!repo) throw new Error('Выберите репозиторий.');
    const ref = commitSha || branch || 'main';
    const prefix = rootPath ? rootPath.replace(/^\/+|\/+$/g, '') + '/' : '';

    const commitData = await ghFetch(`/repos/${repo}/git/commits/${ref}`).catch(async () => {
      const refData = await ghFetch(`/repos/${repo}/git/ref/heads/${ref}`);
      return ghFetch(`/repos/${repo}/git/commits/${refData.object.sha}`);
    });

    const treeData = await ghFetch(`/repos/${repo}/git/trees/${commitData.tree.sha}?recursive=1`);
    const textExts = new Set(['.html', '.css', '.js', '.json', '.md', '.txt', '.py', '.svg', '.bat']);

    let count = 0;
    for (const item of treeData.tree) {
      if (item.type !== 'blob') continue;
      if (prefix && !item.path.startsWith(prefix)) continue;

      const relPath = prefix ? item.path.slice(prefix.length) : item.path;
      const ext = relPath.slice(relPath.lastIndexOf('.')).toLowerCase();
      if (!textExts.has(ext)) continue;

      const blobData = await ghFetch(`/repos/${repo}/git/blobs/${item.sha}`);
      const decoded = decodeURIComponent(escape(atob(blobData.content.replace(/\n/g, ''))));
      Store.saveToProject(relPath, decoded, true);
      count++;
    }
    return count;
  },

  // 5. Атомарный Push всех утвержденных файлов из workspace/<проект>/ одним коммитом
  async pushWorkspaceSingleCommit(commitMessage = 'Update from AI Aggregator') {
    const { repo, branch, rootPath } = Store.state.github;
    if (!repo) throw new Error('Выберите репозиторий.');
    const targetBranch = branch || 'main';
    const prefix = rootPath ? rootPath.replace(/^\/+|\/+$/g, '') + '/' : '';

    const pName = Store.state.activeProject;
    const files = Object.entries(Store.state.workspace[pName] || {});
    if (!files.length) throw new Error('В рабочей папке (workspace) нет утвержденных файлов.');

    // Получаем текущий HEAD ветки
    const refData = await ghFetch(`/repos/${repo}/git/ref/heads/${targetBranch}`);
    const latestCommitSha = refData.object.sha;
    const latestCommit = await ghFetch(`/repos/${repo}/git/commits/${latestCommitSha}`);
    const baseTreeSha = latestCommit.tree.sha;

    // Создаем дерево изменений
    const treeItems = files.map(([path, content]) => ({
      path: `${prefix}${path}`,
      mode: '100644',
      type: 'blob',
      content
    }));

    const newTree = await ghFetch(`/repos/${repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems })
    });

    const newCommit = await ghFetch(`/repos/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message: commitMessage,
        tree: newTree.sha,
        parents: [latestCommitSha]
      })
    });

    await ghFetch(`/repos/${repo}/git/refs/heads/${targetBranch}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: newCommit.sha })
    });

    return newCommit.sha.slice(0, 7);
  },

  // 6. Time Machine: Безопасный откат всей ветки к состоянию выбранного старого коммита
  async rollbackBranchToCommit(targetCommitSha) {
    const { repo, branch } = Store.state.github;
    if (!repo) throw new Error('Выберите репозиторий.');
    const targetBranch = branch || 'main';

    const refData = await ghFetch(`/repos/${repo}/git/ref/heads/${targetBranch}`);
    const currentHeadSha = refData.object.sha;
    const targetCommit = await ghFetch(`/repos/${repo}/git/commits/${targetCommitSha}`);

    const rollbackCommit = await ghFetch(`/repos/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({
        message: `Rollback to ${targetCommitSha.slice(0, 7)} via AI Aggregator`,
        tree: targetCommit.tree.sha,
        parents: [currentHeadSha]
      })
    });

    await ghFetch(`/repos/${repo}/git/refs/heads/${targetBranch}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: rollbackCommit.sha })
    });

    return rollbackCommit.sha.slice(0, 7);
  }
};
