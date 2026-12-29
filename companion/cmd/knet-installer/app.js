const el = (id) => document.getElementById(id);
let scenario;
let reviewVersion = 0;
let matched = false;
let finished = false;

function showStep(step) {
  document.querySelectorAll('[data-step]').forEach((section, index) => {
    section.hidden = index !== step;
  });
  document.querySelectorAll('nav span').forEach((item, index) => {
    if (index === step) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  document.querySelector('[data-step="' + step + '"] h2').setAttribute('tabindex', '-1');
  document.querySelector('[data-step="' + step + '"] h2').focus();
}

function status(message) {
  el('status').textContent = message;
}

el('connect').onclick = () => {
  scenario = el('scenario').value;
  if (scenario === 'model') {
    status('模拟设备机型不受支持，已停止。路由器配置无变化。请选择受支持的机型。');
    return;
  }
  showStep(1);
  status('模拟检查通过。可以开始备份。');
};

el('backup').onclick = () => {
  if (scenario === 'backup') {
    status('模拟备份校验失败，安装已锁定。路由器配置无变化。请检查保存空间后重试备份。');
    return;
  }
  showStep(2);
  status('模拟备份校验通过。请选择本地安装包。');
};

function updateInstall() {
  el('install').disabled = !matched || !el('confirm').checked || finished;
}

for (const id of ['base', 'baseHash', 'console', 'consoleHash']) {
  el(id).oninput = () => {
    reviewVersion++;
    matched = false;
    el('baseResult').textContent = '';
    el('consoleResult').textContent = '';
    el('confirm').checked = false;
    updateInstall();
  };
}
el('confirm').onchange = updateInstall;

async function check(id, namePattern) {
  const file = el(id).files[0];
  const expected = el(id + 'Hash').value.trim().toLowerCase();
  if (!file || !namePattern.test(file.name) || file.size === 0 || file.size > 32 * 1024 * 1024) {
    return {ok: false, message: '请选择文件名正确且不超过 32 MiB 的安装包。'};
  }
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    return {ok: false, message: '请输入 64 位十六进制 SHA-256。'};
  }
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return {ok: actual === expected, message: (actual === expected ? '匹配' : '不匹配') + ' · ' + actual};
}

el('review').onclick = async () => {
  const version = ++reviewVersion;
  matched = false;
  el('confirm').checked = false;
  updateInstall();
  el('review').disabled = true;
  try {
    const results = await Promise.all([
      check('base', /^zteplus.xz$/),
      check('console', /^knet-console-.+.kpkg$/)
    ]);
    if (version !== reviewVersion) return;
    el('baseResult').textContent = results[0].message;
    el('consoleResult').textContent = results[1].message;
    matched = results.every(result => result.ok);
    status(matched ? '两个文件的摘要均匹配。请确认是否执行演示。' : '文件核对失败。请检查文件和预期摘要。');
  } catch {
    status('无法读取文件。请重新选择安装包后重试。');
  } finally {
    el('review').disabled = false;
    updateInstall();
  }
};

el('install').onclick = () => {
  if (finished || !matched || !el('confirm').checked) return;
  finished = true;
  updateInstall();
  status(scenario === 'install'
    ? '模拟安装中断，基座状态未知。应查看设备状态并保留已校验的备份，再决定如何恢复。当前演示未写入设备。'
    : '模拟基座启动完成。真实基座启动后，机主可打开路由器的 9099 端口下的 /ui/rescue，在救援页设置密码并导入控制台包。');
};
