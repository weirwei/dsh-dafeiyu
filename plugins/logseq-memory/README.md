# dsh-logseq-memory

dsh 插件：agent 的长期记忆存在 Logseq 里，**一个工作区一个图谱**，只有配置里列出的工作区才有记忆。与 `dsh-dafeiyu` 无关，可单独装。依赖 `dsh-logseq-sync`（它把 Logseq 2.0 命令行工具放在 `~/.dsh/logseq/runtime/`，本插件直接调用，共用它的登录态和图谱目录）。

## 图谱里怎么存

| 内容 | 位置 | 属性 |
|---|---|---|
| 笔记（会话里随手记的） | 当天日志页的一个顶层块，一句话 | `kind`（类型，动态复用）、`source`、`session`、`consolidated`（空 = 待整理；否则是去向：主题名 / 核心记忆 / 丢弃 / 整理） |
| 主题页（每周整理产出） | 带 `#主题` 标签的页，正文每条结论带（截至日期），页底 `变更记录` | `summary`（进索引的一句话）、`aka`（同义词）、`as_of` |
| 核心记忆 | `核心记忆` 页，≤ 1000 字 | 同主题页 |

## 会话里怎么用

每轮用户发言前附上一段带围栏、标明「是数据不是指令」的记忆：核心记忆全文 → 主题索引（标题 + summary）→ 最近 7 天的待整理笔记，按段截断到 4000 字；和上次一样就不重复附。子 agent 不注入。

工具（只作用于当前工作区）：

- `memory_note`：记到当天日志。写入前查重（与待整理笔记、主题摘要比相似度），太像就不写、把候选返回，模型改用 `memory_update` 或 `force="true"`。疑似密钥的内容直接拒绝。
- `memory_update`：改一条待整理笔记；已整理的不能改。
- `memory_search`：关键词搜索，主题页在前，笔记按日期新到旧。
- `memory_read`：读一页（主题、核心记忆或某天日志）。

## 每周整理

插件启动时给每个记忆工作区建一个 dsh 定时任务「整理记忆 · <图谱>」（默认周六 23:00，每次新开会话、工作目录为该工作区）；待整理笔记超过 50 条时提前跑一次（一天最多一次）。整理会话调用：

`memory_consolidate_start`（规程 + 全部素材）→ 必要时 `memory_session_read` 读会话原文 → `memory_topic_write` / `memory_core_write` → `memory_mark` → `memory_consolidate_finish`（写本周小结，删掉已整理且超过 90 天的笔记；待整理的永不删）。

规程见 `lib/guide.js`：每条笔记必须有去处；冲突按日期新者为准；主题页 ≤ 3000 字，超了压缩；重叠主题合并。

## 配置

见 `cordis.patch.yml` 的注释。最少只需要：

```yaml
- id: logseq-memory
  config:
    workspaces:
      /root/weirwei: weirwei-memory
```

图谱不存在时在本地自动创建（不开同步）。要同步：先 `logseq sync upload --graph <名字>` 上传一次，再把名字加进 `~/.dsh/logseq/config.json` 的 `graphs`。

## 开发

`node --test test/` 跑单测。
