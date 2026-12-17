# dsh-dafeiyu

大肥鱼私人助理的 dsh 总包：装这一个包，就带上手机端聊天界面、Bark 推送工具、表情包和回合结束推送。桌面端界面不变。

| 插件行 id | 来源 | 作用 |
|---|---|---|
| `mobile-chat` | 本包根（`client/client.js`） | 手机端（`max-width: 767px` 且触屏）改成聊天软件样式：气泡、头像、输入栏、😊 表情板（4 列、「+添加」、长按看信息）、全屏会话列表 |
| `phone-push` | 本包 `./phone-push` | `push_notify` 工具，经 Bark 推到 iPhone；定时提醒由 dsh 自带的 schedule 触发 |
| `qqmusic` | 本包 `./qqmusic` | `qqmusic_login`、`qqmusic_liked` 工具，读 QQ 音乐「我喜欢」；在 `<publicUrl>/qqmusic/login` 扫码登录（手机 QQ 或微信），凭证存在 `~/.dsh/qqmusic/`，最长约 30 天后要重扫。底层是非官方接口 `@yakult-green-tea/qq-music-api` |
| `dsh-expression` | 依赖 `dsh-meme` 0.1.86 | 表情包收发；本包设好 `allowedHosts: omd.weirwei.cn` |
| `notify-me` | 依赖 `dsh-notify-me` 1.28.13 | 回合结束、等待审批时推送；配置全部写在 profile 里（见下） |

人设不在本包里：放在工作区的 `AGENTS.md`（本仓库 `persona/AGENTS.md` → 容器内 `/root/weirwei/AGENTS.md`）。

## 安装

```sh
npm pack                                   # 在本目录，得到 dsh-dafeiyu-<版本>.tgz
# 拷到 dsh home 的 plugin-packages/ 后：
dsh plugin --profile web add file:/root/.dsh/plugin-packages/dsh-dafeiyu-<版本>.tgz
```

之前单独装过 `dsh-mobile-chat`、`dsh-phone-push`、`dsh-meme`、`dsh-notify-me` 的，先 `dsh plugin --profile web remove` 掉它们，否则同一行会被插入两次。

## profile 里要补的配置

profile 的 `cordis.patch.yml` 里写某个 id 的 `config` 会**整块替换**本包给的配置，不会合并。Bark 地址是密钥，只写在 profile 里（文件权限 600），不进本仓库：

```yaml
- id: phone-push
  config:
    barkUrl: https://api.day.app/<key>   # 或者给 dsh 进程设环境变量 BARK_URL，这块就不用写
    defaultTitle: 大肥鱼                  # 整块替换，所以要重复写
- id: notify-me
  config:                                 # 按 dsh-notify-me 自带 cordis.patch.yml 的字段写全
    allowedOrigins: [ 'https://<你的域名>' ]
    gateway: { target: https://api.day.app/<key>, credentialsFile: '', headers: {} }
    hostFallback: { enabled: true, events: [ 'turn/end', 'approval/asked' ], language: 'zh' }
```

## 装完手动设一次（运行时设置，补丁改不到）

- 点表情只发文字描述：`POST /dsh-memes-api`，body `{"op":"setPickerAttachImage","value":false}`。
- 隐藏侧边栏的「插件市场」按钮（装了 dshmarket 时）：`POST /dsh-market/sidebar-entry`，body `{"enabled":false}`。

两个接口都要登录态，在已登录的浏览器控制台里用 `fetch` 调最省事。

## 开发

`node --test test/` 跑单测。本地调试 dsh 见仓库 `dev/`：改完代码重跑 `dev/install-plugins.sh`。
