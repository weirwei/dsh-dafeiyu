# dsh 私人助理待办

服务器：weirwei@124.223.22.136，dsh 0.2.2-rc.5，部署目录 /home/workspace/dsh（对应本地 ../dsh）。

## 约定
- 新工作区只建在持久化目录下：`/root/weirwei/` 或 `/workspace/`。其他路径在容器可写层里，重建（升级、改 compose）即整目录丢失。
- 现有持久化挂载：`/root/weirwei`（`SESSION_WORKDIR`）、`/root/matel magic`（compose 单独挂载）、`/workspace`。

## 进行中
- [ ] 人设「大肥鱼」验收：守则在本仓库 `persona/AGENTS.md`，部署到容器内 `/root/weirwei/AGENTS.md`，只对 weirwei 工作区的新会话生效。

- [ ] 总包 `dsh-dafeiyu` 0.1.0 验收（2026-12-09 已部署）：替换了单独装的 dsh-mobile-chat、dsh-phone-push、dsh-meme、dsh-notify-me；源码在 `plugins/dafeiyu/`，说明见其 README。表情包待确认：自定义表情的自动描述是否准确。

## 下一步
- [ ] 移动端聊天化验收（现在在总包 `dsh-dafeiyu` 里）：微信式输入栏、气泡 + 头像、过程信息收进轨迹、时间分隔、居中标题 + 对话/轨迹切换、会话列表全屏化。已知缺：列表没有最后一条消息预览（dsh 前端拿不到正文）。
- [ ] 移动端其他页面：现在靠 `meow-smooth`。补 PNG 图标与 iOS meta。

## 以后再做
- [ ] 长期记忆验收（2026-12-10 已部署 `dsh-logseq-memory` 0.2.0）：`/root/weirwei` → 图谱 `weirwei-memory`（E2EE，已上传并由 dsh-logseq-sync 同步）；定时任务「整理记忆 · weirwei-memory」每周六 23:00。待确认：手机上记笔记、新会话用上记忆、第一次周六整理的质量与 token 消耗。
- [ ] Hindsight 收尾：`../dsh` 已去掉 hindsight 服务（`31890dc`，服务器文件已同步，`DSH_PLUGINS` 已删掉它）。还剩：`hindsight-prod` 容器（已停，下次 `compose up` 会报孤儿容器，加 `--remove-orphans` 会删掉它）、`data/hindsight-data`、`data/hindsight-agent`、`.env.prod` 里不再使用的 `HINDSIGHT_*` 密钥，用几周没问题后清掉。
- [ ] 服务器装插件偶尔卡在下载 pnpm：部署命令固定加 `-e COREPACK_NPM_REGISTRY=https://registry.npmmirror.com`（这次加了后正常）。
- [ ] 待定是否卸载 `@winterhuan/oh-story-dsh`。
- [ ] 小版本升级：hindsight-coding-agents 0.9.1、dshmarket 1.86.0，随下次 `upgrade.sh` 一起刷。

## 已完成
- 2026-12-07 `/root/weirwei` 持久化（`SESSION_WORKDIR`）。重建时误删 `/root/matel magic`，已从会话日志重放还原 8 个文件并单独挂载，用户确认无误，还原备份已删。
- 2026-12-04 通知上线：`dsh-phone-push`（`push_notify`）+ `dsh-notify-me` 宿主兜底，定时提醒实测能推到锁屏。二期可做原生 Web Push。
- 2026-12-04 oh-story 设 `openEmptyWorkbench: false`，空工作区不再自动打开工作台。
- 2026-12-04 卸载 `dsh-dafeiyu-life`，数据目录 `~/.dsh/bili-duty/` 保留未删。
