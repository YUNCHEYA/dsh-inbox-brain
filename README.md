# 收件箱 · 倒一下脑子

把散落的碎片——组会、改稿、投稿、读文献、生活琐事——收进**同一个收件箱**，排成一张按天排列的日历。

不做第二个待办系统，也不另起一个文献插件：论文任务只是普通任务多了三个字段（文献、阶段、截稿日）。

日历只做排列，不做评价：没有「建议删掉 / 必做几件 / 优先级 / 风险」这类栏目。

## 怎么用

| 入口 | 怎么倒 |
| --- | --- |
| 对话 | 「倒一下脑子：明天下午把引言第二段改完」——我拆成任务收进去 |
| 粘贴 / 截图 | 直接贴一段会议记录或截图，图片先转成文字再收 |
| `inbox.md` | 在工作目录的 `inbox.md` 里一行一件；说「收件箱」我会读没处理过的行，处理完记下行号，**不回写文件** |

说「**今天清空**」= 把收件箱里的事归到今日，再出日历。

右侧栏常驻「🗓 日历」：按天分组、待定时间、冲突，勾选即完成，2 秒轮询。

## 日历怎么排

- 有 `when`：放当天；一天内按时间排。
- 早于今天的：并入今天，标「原定 MM-DD」。
- 没有 `when`、有 `deadline`：放截止日，标「截止」。
- 两个都没有：进「待定时间」，追问具体日期/时段。
- 30 天以外：进「更远」，只计数与举例，任务不丢。
- 同一天同一时刻两条：在「冲突」里写「MM-DD HH:MM 两件事撞了：A / B」。

## 排期偏好

[`skills/personal-preferences.md`](skills/personal-preferences.md) 记录作息、精力峰值、周末、固定组会、易拖延类型和报告时间。排期前先读；用户改口（「我周末不干活」）时按文件里的「反馈写回」更新，后续排期立即按新版本。

## 处理规则（SOP）

[`skills/inbox-sop.md`](skills/inbox-sop.md)：模糊词（抽空 / 回头 / 有空 / 再说）先追问时间锚点、两分钟能做的当场做掉、一句话拆成「动作 + 可验证完成标准」、识别前置 / 冲突 / 可合并；顺延次数只记事实，不逼用户做决定。

## 论文工作流

[`skills/paper-workflow.md`](skills/paper-workflow.md)：五阶段（选题 / 实验 / 写作 / 投稿 / 返修）与典型任务、里程碑三段拆法、deadline 倒推与缓冲、文献四状态（待读 / 在读 / 已读 / 已引用）、7 天停滞判定。论文任务挂阶段、大块先拆提纲、有截稿就倒排。

## 输出模板

[`skills/report-template.md`](skills/report-template.md)：按天输出，每条写「时间锚点 → 动作」，事实行写截止 / 论文 / 阶段 / 顺延次数，缺字段写「缺：…」，每条带 id；没有评价性栏目。

## Subagent 分工

[`skills/subagents/`](skills/subagents/) 下是四个角色的提示词配置，由主代理用 `subagent` 工具按需派发（不是常驻进程）：

| 文件 | 角色 | 输入 | 输出 |
| --- | --- | --- | --- |
| `protocol.md` | 通用协议 | 信封 | 来源标注 / 禁止项 |
| `structurer.md` | 结构化员 | 原话、inbox.md 行 | 原子任务 + 追问 |
| `scheduler.md` | 排期员 | 任务 + 日历 + 偏好 | 时间槽 + 冲突 |
| `literature.md` | 文献关联员 | 模糊指代 | 条目 / 候选 / 未匹配 |
| `janitor.md` | 清理员 | state.json | 停滞天数 / 顺延次数 / 重复 / 过截稿（只报事实） |

服务不可用时各角色走本地兜底（文献：`scripts/zotero-lookup.py` 复制 DB 查询；日历：`~/.dsh/dsh-calendar-dock/state.json`），输出里逐条标 `actual / estimated / unavailable`。

## 任务长什么样

普通任务 = 动作 + 时间（`改引言第二段` / `2026-12-01 14:00`）。

论文任务 = 动作 + 时间 + 关联文献 + 论文阶段 + 截稿日；缺哪个就按上面的规则落位并标出缺项，只问一句，不臆造。

阶段建议用：读文献 / 选题 / 实验 / 分析 / 写作 / 改稿 / 投稿 / 返修 / 组会。

## 工具

宿主工具 `inbox`：

- `scan`：读 `inbox.md` 的新行（带行号）
- `capture`：把 `items[]` 记下（`source` = chat / paste / screenshot / inbox.md）
- `card`：出日历；`clear=true` 把收件箱归入今日
- `update`：改一条（`id` + `status` = done / dropped / today / inbox，或改 `when` / `deadline` / `paper` / `stage` / `title`）

## 数据

`$DSH_HOME/inbox-brain/state.json`（默认 `~/.dsh/inbox-brain/state.json`），原子写入。

## 已知限制

- 不弹提醒、不同步系统日历。
- 不改 `inbox.md`：处理状态记在插件里，文件归你。
- 日历默认铺 30 天；更远的只给条数与少量举例。
- 未完成的今日任务，第二天标「顺延 N 次」继续出现，不会自动挪日期。

## 开发

- 宿主：`lib/index.js`（工具、skill、路由 `/dsh-inbox-brain/calendar`）
- 分桶与渲染：`lib/card.js`（`buildCard` / `panelPayload` / `renderCard`）
- 客户端：`lib/client.js`（右侧栏 tab，纯 DOM）
- skill：`skills/inbox-brain/SKILL.md`
- 安装：`plugin_manager install_bundle` 指向本目录（本地目录以 link 方式加入 profile）
