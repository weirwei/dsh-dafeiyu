#!/bin/sh
# 给本地调试 dsh 装插件：meow-smooth、dshmarket、dsh-bili-watch（与服务器保持一致）+ 本仓库的总包 dsh-dafeiyu 和独立插件 dsh-logseq-memory（记忆用的 Logseq 运行时需从服务器拷到 data/dsh-home/logseq/runtime）。
# 总包会顺带装上 dsh-meme、dsh-notify-me。
# /plugins 是只读挂载，file: 方式装的是一份拷贝：改完插件代码后重跑本脚本（会重新拷贝并重启）。
set -eu
docker exec dsh-dafeiyu-dev sh -c '
  corepack enable pnpm >/dev/null 2>&1
  dsh plugin --profile web add meow-smooth@0.8.1 dshmarket@1.88.3 dsh-bili-watch@0.4.24 file:/plugins/dafeiyu file:/plugins/logseq-memory
'
docker restart dsh-dafeiyu-dev >/dev/null
echo "装好了，等十几秒后打开 http://127.0.0.1:3090"
