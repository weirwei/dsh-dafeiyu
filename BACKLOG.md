# dsh 私人助理待办

服务器：weirwei@124.223.22.136，dsh 0.3.0-rc.2，部署目录 /home/workspace/dsh（对应本地 ../dsh，唯一一份本地副本）。

## 约定
- 新工作区只建在持久化目录下：`/root/weirwei/` 或 `/workspace/`。其他路径在容器可写层里，重建（升级、改 compose）即整目录丢失。
- 现有持久化挂载：`/root/weirwei`（`SESSION_WORKDIR`）、`/root/matel magic`（compose 单独挂载）、`/workspace`。
- 服务器内存只有 1.7 GB（dsh-prod 约 500–700 MB）：不装本地模型类功能（本地语音识别、whisper 转写、OCR）。
- 升级用 `../dsh/upgrade.sh <版本>`；`file:`/`link:` 本地插件脚本会跳过，要自己先确认兼容新版本。

## 进行中
- [ ] 人设「大肥鱼」验收：守则在本仓库 `persona/AGENTS.md`，部署到容器内 `/root/weirwei/AGENTS.md`，只对 weirwei 工作区的新会话生效。
- [ ] 总包 `dsh-dafeiyu` 验收（0.2.0 已部署 2026-12-17）：手机端聊天界面、Bark 推送、表情包、notify-me、qqmusic；源码在 `plugins/dafeiyu/`，说明见其 README。表情包待确认：自定义表情的自动描述是否准确。
- [ ] dsh 0.3.0-rc.2 验收（2026-12-16 升级）：手机上看聊天界面、回合结束推送（notify-me 1.28.13）是否正常。回滚：`./upgrade.sh smanx/deepseek-harness:0.2.2-rc.5`，升级前 profile 备份在服务器 `/home/workspace/dsh/profile-web.bak-*`。
- [ ] QQ 音乐「我喜欢」验收（`dsh-dafeiyu/qqmusic`，2026-12-17 部署）：在 https://omd.weirwei.cn/qqmusic/login 扫码（手机 QQ 或微信），再让大肥鱼读「我喜欢」。待确认：凭证每次约 3 天、最后 6 小时内才能续期，插件每小时检查一次自动续，首次续期在登录后约第 3 天，看能否续上；最长约 30 天后需重扫。dev 环境已用真实账号读通（534 首）。
- [ ] B 站字幕验收（`dsh-bili-watch` 0.4.24，2026-12-17 装到服务器）：插件页 → dsh-bili-watch 详情 → 去扫码登录（B 站 App），再发一个有字幕的视频链接给大肥鱼。面板里另外 5 个缺失依赖（ffmpeg、yt-dlp、ASR、OCR、转写模型）**不要装**，服务器内存不够；所以没字幕的视频只能看标题、简介、评论、弹幕。

## 下一步
- [ ] 移动端聊天化验收（现在在总包 `dsh-dafeiyu` 里）：微信式输入栏、气泡 + 头像、过程信息收进轨迹、时间分隔、居中标题 + 对话/轨迹切换、会话列表全屏化。已知缺：列表没有最后一条消息预览（dsh 前端拿不到正文）。
- [ ] 移动端其他页面：现在靠 `meow-smooth`。补 PNG 图标与 iOS meta。
- [ ] 语音输入（不用改 iOS 输入法）：dsh 自带的语音输入用本地 SenseVoice，要约 1 GB 内存，服务器跑不动。候选 `dsh-voice-scribe`：只开「云端 ASR」（如硅基流动 SenseVoice / 阿里云百炼）+ DeepSeek 润色，关掉本地识别；需先准备识别服务的 API key。手机端输入栏是总包改过的，装后要检查麦克风按钮位置。

## 以后再做
- [ ] 长期记忆验收（2026-12-10 已部署 `dsh-logseq-memory` 0.2.0）：`/root/weirwei` → 图谱 `weirwei-memory`（E2EE，已上传并由 dsh-logseq-sync 同步）；定时任务「整理记忆 · weirwei-memory」每周六 23:00。待确认：手机上记笔记、新会话用上记忆、第一次周六整理的质量与 token 消耗。
- [ ] Hindsight 收尾：`../dsh` 已去掉 hindsight 服务（`31890dc`）。还剩：`hindsight-prod` 容器（已停，`compose up` 会报孤儿容器，加 `--remove-orphans` 会删掉它）、`data/hindsight-data`、`data/hindsight-agent`、`.env.prod` 里不再使用的 `HINDSIGHT_*` 密钥，用几周没问题后清掉。
- [ ] 服务器装插件偶尔卡在下载 pnpm：部署命令固定加 `-e COREPACK_NPM_REGISTRY=https://registry.npmmirror.com`（这次加了后正常）。
- [ ] 服务器 `/home/workspace/dsh` 里的旧备份（`*.bak-*`、`memory_engine.py.bak-20261115`、`profile-web.bak-*`）确认没用后清掉。

## 已完成
- 2026-12-17 装 `dsh-bili-watch` 0.4.24（只用字幕、元数据、评论、弹幕，未装重依赖）。
- 2026-12-17 `dsh-dafeiyu` 0.2.0：新增 `qqmusic` 子插件（`qqmusic_login`、`qqmusic_liked`），底层非官方接口 `@yakult-green-tea/qq-music-api`，凭证在 `~/.dsh/qqmusic/`。
- 2026-12-16 oh-story 换成新包 `@oh-story/dsh` 0.1.33（旧包 `@winterhuan/oh-story-dsh` 不兼容 0.3，已卸载）。新版本没有 `openEmptyWorkbench`（只在有创作内容的工作区自动开工作台），profile 里已删掉，保留 `welcomeGuide: false`。
- 2026-12-16 dsh 0.2.2-rc.5 → 0.3.0-rc.2。`../dsh` 修了两处：`upgrade.sh` 查最新版本时 Docker Hub 都不通则问 docker 的 registry-mirrors（`25bc049`）；`dsh-init` 补挂工作区目录，否则 `link:` 本地插件（`@local/apify-mcp`）解析失败、插件重装整次失败（`23f2c33`）。`dsh-dafeiyu` 0.1.1 把 `dsh-notify-me` 升到 1.28.13 以兼容 0.3。
- 2026-12-16 `../dsh` 三处副本对齐到同一提交后，删掉了多余的 `~/workspace/github/dsh`。
- 2026-12-07 `/root/weirwei` 持久化（`SESSION_WORKDIR`）。重建时误删 `/root/matel magic`，已从会话日志重放还原 8 个文件并单独挂载，用户确认无误，还原备份已删。
- 2026-12-04 通知上线：`dsh-phone-push`（`push_notify`）+ `dsh-notify-me` 宿主兜底，定时提醒实测能推到锁屏。二期可做原生 Web Push。
- 2026-12-04 卸载 `dsh-dafeiyu-life`，数据目录 `~/.dsh/bili-duty/` 保留未删。
