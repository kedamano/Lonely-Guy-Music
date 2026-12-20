// 可选插件：本地文件导入、状态展示与卸载。
// 插件宿主只暴露白名单能力，不是安全沙箱；界面默认关闭，且只加载用户主动选择的文件。
import { api } from './api.js';
import { store } from './store.js';
import { el, icon, confirmModal } from './ui.js';

const MAX_PLUGIN_BYTES = 256 * 1024;
const ID_RE = /^[a-z0-9_-]{1,32}$/;

function fallbackId(name) {
  let hash = 2166136261;
  for (const char of String(name || 'plugin')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `plugin-${(hash >>> 0).toString(36)}`;
}

export function pluginIdFromFile(name) {
  const base = String(name || '')
    .replace(/\.js$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const id = base || fallbackId(name);
  return ID_RE.test(id) ? id : fallbackId(name);
}

function loadReason(reason) {
  return {
    disabled: '插件总开关未开启',
    'invalid-meta': '插件信息无效',
    'invalid-id': '插件 ID 只能包含小写字母、数字、下划线或短横线',
    'invalid-name': '插件名称不能为空且最多 40 个字符',
    'invalid-code': '插件源码格式无效',
    'code-too-large': '插件源码超过 256 KB',
    'duplicate-id': '已存在同名插件，请先卸载旧版本',
    'compile-error': '插件语法错误',
    'runtime-error': '插件运行失败',
  }[reason] || reason || '未知错误';
}

export class PluginsSection {
  constructor({ section, toggleRow, itemRow, onToast }) {
    this.section = section;
    this.toggleRow = toggleRow;
    this.itemRow = itemRow;
    this.onToast = onToast || (() => {});
    this.items = [];
    this.root = null;
    this.list = null;
    this.note = null;
    this.errorNote = null;
    this.fileInput = null;
    this.refreshButton = null;
    this.toggle = null;
  }

  mount(parent) {
    const sec = this.section(
      '可选组件 · 插件',
      '加载你信任的本地 JavaScript 插件，读取曲目与歌词、保存变量或发送通知。插件默认关闭；宿主不是安全沙箱，不要导入来源不明的代码。',
    );
    this.root = sec;

    this.toggle = this.toggleRow(sec, {
      key: 'pluginsEnabled',
      label: '启用本地插件',
      desc: '关闭时会卸载全部已加载插件，并清理它们的定时器与命名空间变量',
    });
    const toggleInput = this.toggle.querySelector('input[type="checkbox"]');
    toggleInput?.addEventListener('change', () => {
      if (!toggleInput.checked) this.unloadAll();
    });

    this.fileInput = el('input', {
      type: 'file',
      accept: '.js,text/javascript',
      hidden: true,
      'aria-hidden': 'true',
      tabindex: '-1',
    });
    this.fileInput.addEventListener('change', () => this.onFilePicked());

    const pickButton = el('button', {
      type: 'button',
      class: 'btn btn--primary',
      onclick: () => this.pickFile(),
    }, [icon('upload'), '选择本地插件']);
    this.refreshButton = el('button', {
      type: 'button',
      class: 'btn btn--small',
      onclick: () => this.load(),
    }, [icon('refresh'), '刷新']);

    sec.appendChild(el('div', { class: 'settings__addrow' }, [pickButton, this.refreshButton, this.fileInput]));
    this.note = el('div', {
      class: 'settings__desc settings__proxystatus',
      text: '插件宿主已关闭',
    });
    sec.appendChild(this.note);
    this.errorNote = el('div', {
      class: 'settings__desc settings__proxystatus',
      role: 'status',
      'aria-live': 'polite',
    });
    this.errorNote.hidden = true;
    sec.appendChild(this.errorNote);
    this.list = el('div', { class: 'settings__list' });
    sec.appendChild(this.list);
    parent.appendChild(sec);
    return sec;
  }

  pickFile() {
    if (!store.get('pluginsEnabled')) {
      this.onToast('请先开启本地插件总开关');
      return;
    }
    this.fileInput?.click();
  }

  async onFilePicked() {
    const file = this.fileInput?.files?.[0];
    if (!file) return;
    try {
      if (!store.get('pluginsEnabled')) {
        this.onToast('请先开启本地插件总开关');
        return;
      }
      if (!/\.js$/i.test(file.name)) {
        this.onToast('请选择 .js 插件文件');
        return;
      }
      if (file.size > MAX_PLUGIN_BYTES) {
        this.onToast('插件源码超过 256 KB');
        return;
      }
      const code = await file.text();
      const meta = {
        id: pluginIdFromFile(file.name),
        name: file.name.slice(0, 40),
        description: '本地导入插件',
        author: '本地',
      };
      const result = await api.pluginLoad(meta, code, true);
      if (!result?.ok) {
        this.showError(loadReason(result?.reason));
        this.onToast(`插件加载失败：${loadReason(result?.reason)}`, 4200, 'error');
        return;
      }
      this.showError('');
      this.onToast(`插件已加载：${meta.name}`);
      await this.load();
    } catch (error) {
      this.showError(error?.message || '插件加载失败');
      this.onToast(`插件加载失败：${error?.message || '未知错误'}`, 4200, 'error');
    } finally {
      if (this.fileInput) this.fileInput.value = '';
    }
  }

  showError(message) {
    if (!this.errorNote) return;
    this.errorNote.textContent = message || '';
    this.errorNote.hidden = !message;
    this.errorNote.classList.toggle('is-error', !!message);
  }

  async load() {
    if (!this.list) return;
    try {
      const data = await api.pluginsList();
      this.items = Array.isArray(data?.plugins) ? data.plugins : [];
      this.render();
    } catch (error) {
      this.items = [];
      this.render();
      this.showError(`插件状态读取失败：${error?.message || '未知错误'}`);
    }
  }

  render() {
    if (!this.list) return;
    this.list.replaceChildren();
    const enabled = !!store.get('pluginsEnabled');
    if (this.refreshButton) this.refreshButton.disabled = false;
    if (this.note) {
      this.note.textContent = enabled
        ? (this.items.length ? `已加载 ${this.items.length} 个本地插件` : '插件宿主已开启，尚未加载插件')
        : '插件宿主已关闭';
      this.note.classList.toggle('is-ok', enabled && this.items.length > 0);
    }
    if (!this.items.length) {
      this.list.appendChild(el('div', {
        class: 'settings__empty',
        text: enabled ? '还没有加载插件。选择本地 .js 文件后会在这里显示。' : '开启总开关后可加载本地插件。',
      }));
      return;
    }

    const broken = this.items.find((item) => item.error);
    if (broken) this.showError(`${broken.name || broken.id}：${broken.error}`);
    else this.showError('');

    for (const item of this.items) {
      const unload = el('button', {
        type: 'button',
        class: 'btn btn--small btn--danger',
        onclick: () => this.unload(item),
      }, [icon('trash'), '卸载']);
      const loadedAt = item.loadedAt ? new Date(item.loadedAt).toLocaleString() : '';
      const meta = [item.id, item.author, loadedAt, item.error ? `错误：${item.error}` : '']
        .filter(Boolean)
        .join(' · ');
      this.list.appendChild(this.itemRow({
        name: item.name || item.id,
        meta,
        dot: item.error ? 'down' : (item.enabled ? 'ok' : 'warn'),
        actions: [unload],
      }));
    }
  }

  async unload(item) {
    const label = item?.name || item?.id || '该插件';
    const ok = await confirmModal({
      title: '卸载插件',
      desc: `确定卸载「${label}」吗？它的定时器与命名空间变量会被一起清理。`,
      okText: '卸载',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.pluginUnload(item.id);
      this.onToast(`已卸载：${label}`);
      await this.load();
    } catch (error) {
      this.showError(error?.message || '卸载失败');
      this.onToast(`卸载失败：${error?.message || '未知错误'}`, 4200, 'error');
    }
  }

  async unloadAll() {
    try {
      const data = await api.pluginsList();
      const list = Array.isArray(data?.plugins) ? data.plugins : [];
      for (const item of list) await api.pluginUnload(item.id);
      if (list.length) this.onToast(`已卸载 ${list.length} 个插件并清理定时器`);
      await this.load();
    } catch (error) {
      this.showError(`关闭插件失败：${error?.message || '未知错误'}`);
    }
  }
}
