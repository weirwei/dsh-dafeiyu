/** The /qqmusic/login page: pick QQ or WeChat, scan the QR, the page polls until the login lands. */
export function loginPage(base) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>登录 QQ 音乐</title>
<style>
  body { font-family: -apple-system, system-ui, sans-serif; max-width: 420px; margin: 40px auto; padding: 0 20px; color: #222; text-align: center; }
  h1 { font-size: 20px; }
  .buttons { display: flex; gap: 12px; justify-content: center; margin: 20px 0; }
  button { font-size: 16px; padding: 10px 18px; border-radius: 10px; border: 1px solid #ccc; background: #fff; }
  button.primary { background: #31c27c; color: #fff; border-color: #31c27c; }
  img { width: 240px; height: 240px; image-rendering: pixelated; margin: 12px auto; display: none; }
  #msg { min-height: 24px; color: #555; }
  .hint { font-size: 13px; color: #888; line-height: 1.6; }
</style>
</head>
<body>
<h1>登录 QQ 音乐</h1>
<p id="state" class="hint">读取登录状态…</p>
<div class="buttons">
  <button class="primary" data-channel="qq">手机 QQ 扫码</button>
  <button data-channel="wechat">微信扫码</button>
</div>
<img id="qr" alt="登录二维码">
<p id="msg"></p>
<p class="hint">登录凭证只存在你的 dsh 服务器上，最长约 30 天，到期后回到这里重新扫码。</p>
<script>
const base = ${JSON.stringify(base)};
const $ = (id) => document.getElementById(id);
let timer;
async function api(path, init) {
  const res = await fetch(base + path, { credentials: 'same-origin', ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
  return body;
}
function fmt(ms) { return new Date(ms).toLocaleString('zh-CN', { hour12: false }); }
async function showStatus() {
  try {
    const s = await api('/api/status');
    $('state').textContent = s.loggedIn ? ('已登录' + (s.expiresAt ? '，凭证有效到 ' + fmt(s.expiresAt) : '') + '。重新扫码会替换当前账号。') : '还没有登录。';
  } catch (e) { $('state').textContent = '读取状态失败：' + e.message; }
}
async function start(channel) {
  clearTimeout(timer);
  $('msg').textContent = '生成二维码…';
  $('qr').style.display = 'none';
  try {
    const { id, qrimg } = await api('/api/qr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel }) });
    $('qr').src = qrimg;
    $('qr').style.display = 'block';
    $('msg').textContent = channel === 'qq' ? '用手机 QQ 扫码，并在手机上确认' : '用微信扫码，并在手机上确认';
    poll(id);
  } catch (e) { $('msg').textContent = '生成失败：' + e.message; }
}
async function poll(id) {
  try {
    const r = await api('/api/check?id=' + encodeURIComponent(id));
    if (r.code === 803) { $('qr').style.display = 'none'; $('msg').textContent = '✅ 登录成功，可以回到 dsh 了'; showStatus(); return; }
    if (r.done) { $('qr').style.display = 'none'; $('msg').textContent = (r.message || '二维码失效') + '，请重新生成'; return; }
    if (r.code === 802) $('msg').textContent = '已扫码，请在手机上确认';
  } catch (e) { $('msg').textContent = '查询失败：' + e.message; }
  timer = setTimeout(() => poll(id), 2000);
}
document.querySelectorAll('button[data-channel]').forEach((b) => b.addEventListener('click', () => start(b.dataset.channel)));
showStatus();
</script>
</body>
</html>`
}
