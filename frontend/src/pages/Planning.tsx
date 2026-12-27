import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, RefreshCw } from "lucide-react";
import { AccountField, GoalField } from "../components/Profiles";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  Modal,
  Notice,
  QueryState,
} from "../components/ui";
import { useDesk, useAction, change, dateField } from "../lib/studio";
import { formatDate, dayKey, goalLabels, parseTimestamp } from "../lib/utils";

const phases: Record<string, string> = {
  analyze: "选题分析",
  decision: "角度确认",
  structure: "结构拆解",
  generate: "正文创作",
  deai: "语言审校",
  validate: "稿件检查",
  cover: "封面制作",
  review: "提交前核验",
  wechat: "微信草稿",
  done: "完成",
};
const status: Record<string, string> = {
  scheduled: "已排期",
  queued: "排队中",
  running: "执行中",
  waiting: "待处理",
  failed: "失败",
  completed: "已完成",
  cancelled: "已取消",
};
const events: Record<string, string> = {
  created: "微信草稿",
  sending: "提交中",
  unknown: "待核对",
  failed: "提交失败",
  published: "正式发布",
};
export function PlanStart({ topic, when, close }: { topic?: any; when?: Date; close: () => void }) {
  const topics = useDesk(topic ? "" : "/hotspots");
  const [id, setId] = useState<number>(topic?.id || 0);
  const [account, setAccount] = useState(0);
  const [goal, setGoal] = useState("brand");
  const [manual, setManual] = useState(true);
  const [submit, setSubmit] = useState(false);
  const [cover, setCover] = useState(false);
  const [reference, setRef] = useState("");
  const [date, setDate] = useState(
    when ? dateField(+when > Date.now() ? when : new Date(Date.now() + 15 * 60000)) : "",
  );
  const go = useNavigate();
  const create = useAction(
    () =>
      change("/hotspots/" + id + "/analyze", {
        account_id: account || null,
        content_goal: goal,
        manual,
        submit_wechat: submit,
        generate_cover: cover || submit,
        reference,
        scheduled_at: date ? new Date(date).toISOString() : null,
      }),
    (r) => {
      close();
      go("/plans?task=" + r.run_id);
    },
  );
  return (
    <Modal title="新建创作任务" onClose={close}>
      <form
        className="flow-stack"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        {topic ? (
          <h3 className="font-semibold">{topic.title}</h3>
        ) : (
          <Field label="选题">
            <select
              className="control"
              required
              value={id || ""}
              onChange={(e) => setId(+e.target.value)}
            >
              <option value="">选择已有热点</option>
              {topics.data?.map((t: any) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
            {!topics.data?.length && (
              <Link className="text-link" to="/hotspots">
                前往添加选题
              </Link>
            )}
          </Field>
        )}
        <div className="form-grid">
          <AccountField value={account} onChange={setAccount} required={submit} />
          <GoalField value={goal} onChange={setGoal} />
          <Field label="策划方式">
            <select
              className="control"
              value={manual ? "manual" : "auto"}
              onChange={(e) => setManual(e.target.value === "manual")}
            >
              <option value="manual">比较角度后再起稿</option>
              <option value="auto">自动选角并成稿</option>
            </select>
          </Field>
          <Field label="稿件去向">
            <select
              className="control"
              value={submit ? "wechat" : "local"}
              onChange={(e) => setSubmit(e.target.value === "wechat")}
            >
              <option value="local">工作台草稿</option>
              <option value="wechat">微信草稿箱</option>
            </select>
          </Field>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={cover || submit}
            disabled={submit}
            onChange={(e) => setCover(e.target.checked)}
          />
          自动生成封面
        </label>
        <details className="fold">
          <summary>参考文章 · 可选</summary>
          <Field label="只借鉴结构。留空时沿用账号范文">
            <textarea
              className="control"
              rows={5}
              value={reference}
              maxLength={16000}
              onChange={(e) => setRef(e.target.value)}
            />
          </Field>
        </details>
        <Field label="开始时间（本地时间，留空立即开始）">
          <Input
            type="datetime-local"
            min={dateField(new Date())}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <p className="hint">
          {date ? "按计划执行需启动调度服务。" : ""}
          {manual ? "分析后等待你确认标题和大纲。" : "材料冲突或证据不足时，任务会暂停等待核对。"}
          {submit ? "仅创建微信草稿，不会群发。" : ""}
        </p>
        <Notice error={create.error || topics.error} />
        {create.error && (
          <div className="tool-row">
            <Link className="text-link" to="/settings">
              模型配置
            </Link>
            <Link className="text-link" to="/accounts">
              账号授权
            </Link>
          </div>
        )}
        <div className="form-actions">
          <Button tone="secondary" onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={!id} pending={create.isPending}>
            {date ? "加入排期" : manual ? "开始策划" : "开始创作"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function Sources({ items }: { items: any[] }) {
  return (
    <div>
      {items?.map((i, index) => (
        <div key={index} className="source-quote">
          <div className="tool-row">
            <Badge tone={i.type === "comment" ? "blue" : "neutral"}>
              {index + 1} · {i.type === "comment" ? "读者反馈" : "原文"}
            </Badge>
            {/^https?:\/\//i.test(i.url) ? (
              <a className="text-link" href={i.url} target="_blank" rel="noreferrer">
                {i.source || "查看来源"}
              </a>
            ) : (
              i.source
            )}
            {i.collected_at && <span className="hint">{formatDate(i.collected_at)} 收录</span>}
          </div>
          <p>{i.quote || i.title}</p>
        </div>
      ))}
    </div>
  );
}
export function Evidence({ topic }: { topic: any }) {
  const [text, setText] = useState(""),
    [url, setURL] = useState("");
  const [related, set] = useState(0);
  const pool = useDesk("/hotspots?domain_id=" + topic.domain_id);
  const path = "/hotspots/" + topic.id;
  const save = useAction(
    () => change(path + "/comments", { text, url }),
    () => {
      setText("");
      setURL("");
    },
  );
  const merge = useAction(
    () => change(path + "/merge/" + related),
    () => set(0),
  );
  return (
    <div className="flow-stack mt-4">
      <details className="fold">
        <summary>报道与读者反馈 · {topic.evidence?.length || 0}</summary>
        <Sources items={topic.evidence} />
        <Field label="补充读者问题">
          <textarea
            className="control"
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        <Input
          type="url"
          placeholder="评论来源链接（可选）"
          value={url}
          onChange={(e) => setURL(e.target.value)}
        />
        <Button
          tone="secondary"
          disabled={!text.trim()}
          pending={save.isPending}
          onClick={() => save.mutate()}
        >
          添加反馈
        </Button>
        <Notice error={save.error}>
          {save.isSuccess && !text && "已添加，反馈仅用于了解读者关注点"}
        </Notice>
        <Field label="将同领域的其他报道并入这个选题">
          <select className="control" value={related} onChange={(e) => set(+e.target.value)}>
            <option value="0">选择未策划的同事件报道</option>
            {pool.data
              ?.filter((x: any) => x.id !== topic.id && x.status === "new")
              .map((x: any) => (
                <option key={x.id} value={x.id}>
                  {x.title}
                </option>
              ))}
          </select>
        </Field>
        <Button
          tone="secondary"
          pending={merge.isPending}
          disabled={!related}
          onClick={() => merge.mutate()}
        >
          确认归并
        </Button>
        <Notice error={merge.error}>{merge.isSuccess && !related && "已并入当前选题"}</Notice>
      </details>
    </div>
  );
}
type Section = { section: string; purpose: string };
function TaskBody({ task: t }: { task: any }) {
  const path = "/tasks/" + t.id,
    s = t.state,
    a = s.analysis,
    w = s.warnings || [];
  const choose = t.status === "waiting" && t.step === "decision",
    review = t.status === "waiting" && t.step === "review";
  const [angle, setAngle] = useState<string>(
    a?.angles.find((x: any) => x.name === a.recommended_angle)?.name || a?.angles[0]?.name || "",
  );
  const [title, setTitle] = useState<string>(
    a?.chosen_title || a?.angles.find((x: any) => x.name === angle)?.headline || "",
  );
  const [outline, setOutline] = useState<Section[]>(a?.outline || []);
  const [choices, cacheChoices] = useState<Record<string, { title: string; outline: Section[] }>>({});
  const [note, setNote] = useState("");
  const [confirmed, confirm] = useState(false),
    [account, setAccount] = useState(0);
  const [date, setDate] = useState(t.scheduled_at ? dateField(parseTimestamp(t.scheduled_at)) : "");
  const [cancelling, setCancelling] = useState(false);
  const proceed = useAction(() =>
    change(
      path + "/continue",
      choose ? { angle, title, outline, note, confirmed } : { confirmed, account_id: account || null },
    ),
  );
  const move = useAction<boolean>((cancel) =>
    change(path, cancel ? { cancel } : { scheduled_at: new Date(date).toISOString() }, "PATCH"),
  );
  const canContinue = ["waiting", "failed", "scheduled"].includes(t.status) || t.stale;
  const blocked =
    (choose &&
      (!angle ||
        !title.trim() ||
        !outline.length ||
        outline.some((v) => !v.section.trim()) ||
        (!!w.length && (!confirmed || !note.trim())))) ||
    (review && !confirmed);
  return (
    <div className="work-wide flow-stack">
      <div>
        <h3 className="text-base font-semibold">{t.title}</h3>
        <div className="tool-row mt-2">
          <Badge tone={t.error ? "orange" : "blue"}>
            {status[t.status]}
            {t.step !== "done" && " · " + phases[t.step]}
          </Badge>
          <span className="hint">
            {t.account} · {goalLabels[t.goal]} · {t.version ? "偏好 V" + t.version : "默认文风"} ·{" "}
            {s.options.submit_wechat ? "提交微信草稿" : "本地草稿"}
          </span>
        </div>
      </div>
      {(t.error || t.note) && <Notice error={t.error ? new Error(t.error) : null}>{t.note}</Notice>}
      {t.error && (
        <div className="tool-row">
          <Link to="/settings" className="text-link">
            检查模型
          </Link>
          <Link to="/accounts" className="text-link">
            检查账号
          </Link>
        </div>
      )}
      {t.status === "scheduled" && (
        <div className="line-item">
          <Field label="计划开始时间">
            <Input
              type="datetime-local"
              min={dateField(new Date())}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Button
            tone="secondary"
            pending={move.isPending}
            disabled={!date}
            onClick={() => move.mutate(false)}
          >
            保存改期
          </Button>
        </div>
      )}
      {a && (
        <>
          <div>
            <h3 className="font-semibold">
              选题推荐度 {a.recommendation_score} 分 · {a.verdict}
            </h3>
            <p className="hint">
              {a.why_now} {a.audience}
            </p>
          </div>
          <div className="angles">
            {a.angles.map((v: any, i: number) => (
              <button
                key={i}
                disabled={!choose}
                aria-pressed={v.name === angle}
                onClick={() => {
                  if (angle === v.name) return;
                  const next = { ...choices, [angle]: { title, outline } };
                  cacheChoices(next);
                  setAngle(v.name);
                  setOutline(next[v.name]?.outline ?? (v.outline?.length ? v.outline : a.outline));
                  setTitle(next[v.name]?.title ?? v.headline);
                }}
              >
                <span className="hint">
                  0{i + 1} · {v.name}
                  {v.name === a.recommended_angle && (s.approved ? " · 已选" : " · 推荐")}
                </span>
                <strong>{v.headline}</strong>
                {v.reader_question && <span>{v.reader_question}</span>}
                <span>{v.reason}</span>
                <span className="text-amber-800">核验项 · {v.risk}</span>
              </button>
            ))}
          </div>
          {!!w.length && (
            <div className="warning-list">
              {w.map((v: string, i: number) => (
                <p key={i}>{v}</p>
              ))}
            </div>
          )}
          <details className="fold" open={choose && !!w.length}>
            <summary>事实依据、推论与待核验项</summary>
            {a.facts.map((f: string, i: number) => (
              <div key={i}>
                <strong>事实 · </strong>
                {f}
                {a.citations
                  ?.filter((c: any) => c.fact === f)
                  .map((c: any, j: number) => (
                    <p key={j} className="hint">
                      来源 {c.source} · {c.quote}
                    </p>
                  ))}
              </div>
            ))}
            {a.inferences?.map((f: string, i: number) => <p key={i}>推论 · {f}</p>)}
            {[...a.unknowns, ...a.evidence_gaps, ...a.safety_notes].map((f: string, i: number) => (
              <p key={i}>待核验 · {f}</p>
            ))}
            <Sources items={s.hotspot.evidence} />
          </details>
          {choose ? (
            <>
              <Field label="文章标题">
                <Input value={title} maxLength={64} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <div className="flow-stack">
                <div className="line-item">
                  <strong>文章大纲</strong>
                  <Button
                    tone="link"
                    disabled={outline.length >= 30}
                    onClick={() => setOutline([...outline, { section: "", purpose: "" }])}
                  >
                    添加一节
                  </Button>
                </div>
                {outline.map((v, i) => (
                  <div key={i} className="outline-row">
                    <Input
                      aria-label="小标题"
                      placeholder="小标题"
                      value={v.section}
                      onChange={(e) =>
                        setOutline(
                          outline.map((x, j) => (i === j ? { ...x, section: e.target.value } : x)),
                        )
                      }
                    />
                    <Input
                      aria-label="本节意图"
                      placeholder="本节意图"
                      value={v.purpose}
                      onChange={(e) =>
                        setOutline(
                          outline.map((x, j) => (i === j ? { ...x, purpose: e.target.value } : x)),
                        )
                      }
                    />
                    <Button tone="ghost" onClick={() => setOutline(outline.filter((_, j) => i !== j))}>
                      移除
                    </Button>
                  </div>
                ))}
              </div>
              <Field label={"编辑与核验说明" + (w.length ? "（必填）" : "")}>
                <textarea
                  className="control"
                  rows={3}
                  maxLength={1800}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
            </>
          ) : (
            <details className="fold">
              <summary>写作大纲</summary>
              {a.chosen_title && <strong>{a.chosen_title}</strong>}
              {a.outline.map((x: Section, i: number) => (
                <p key={i}>
                  {x.section} · {x.purpose}
                </p>
              ))}
              {a.editor_note && <p>{a.editor_note}</p>}
            </details>
          )}
        </>
      )}
      {t.step === "analyze" && canContinue && !t.account_id && s.options.submit_wechat && (
        <AccountField value={account} onChange={setAccount} required />
      )}
      {t.draft_id && (
        <Link className="text-link" to={"/drafts?id=" + t.draft_id}>
          打开稿件，检查正文、封面与微信回执 →
        </Link>
      )}
      {((choose && w.length > 0) || review) && (
        <label className="check-row">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          {choose ? "我已核对材料，按以上说明继续" : "我已核对最新稿件及风险项，确认存入微信草稿箱"}
        </label>
      )}
      <details className="fold" open={!a}>
        <summary>执行记录 · {t.events.length} 条</summary>
        {t.events.map((v: any, i: number) => (
          <p key={i}>
            <span className="hint">{formatDate(v.at)}　</span>
            {v.message}
          </p>
        ))}
        {s.usage?.map((x: any, i: number) => (
          <p key={i} className="hint">
            {phases[x.step]} · {x.model} · {x.tokens || "未知"} tokens
          </p>
        ))}
      </details>
      <Notice error={move.error || proceed.error}>{move.isSuccess && "排期已更新"}</Notice>
      {canContinue && (
        <div className="form-actions">
          {!t.stale && (
            <Button
              tone="ghost"
              disabled={move.isPending || proceed.isPending}
              onClick={() => (cancelling ? move.mutate(true) : setCancelling(true))}
            >
              {cancelling ? "确认取消任务" : "取消任务"}
            </Button>
          )}
          <Button
            pending={proceed.isPending}
            disabled={blocked || move.isPending}
            onClick={() => proceed.mutate()}
          >
            {choose
              ? "确认角度并起稿"
              : review
                ? "提交微信草稿"
                : t.status === "scheduled"
                  ? "立即开始"
                  : t.step === "cover" && t.status === "waiting"
                    ? "查询封面并继续"
                    : "从「" + phases[t.step] + "」继续"}
          </Button>
        </div>
      )}
    </div>
  );
}
function TaskDetail({ id, close }: { id: number; close: () => void }) {
  const detail = useDesk("/tasks/" + id, 4000);
  return (
    <Modal title={"创作任务 #" + id} onClose={close}>
      <QueryState query={detail}>
        {detail.data && (
          <TaskBody key={id + detail.data.status + detail.data.step} task={detail.data} />
        )}
      </QueryState>
    </Modal>
  );
}
function Calendar({ tasks, items, plan }: { tasks: any[]; items: any[]; plan: (d: Date) => void }) {
  const [date, setDate] = useState(new Date());
  const [week, setWeek] = useState(false);
  const year = date.getFullYear(),
    month = date.getMonth();
  const first = week ? date : new Date(year, month, 1);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = first.getDate() - ((first.getDay() + 6) % 7);
  const days = Array.from(
    { length: week ? 7 : Math.ceil((new Date(year, month + 1, 0).getDate() - start + 1) / 7) * 7 },
    (_, i) => new Date(year, month, start + i, 9),
  );
  const shift = (by: number) =>
    setDate(week ? new Date(year, month, date.getDate() + by * 7) : new Date(year, month + by, 1));
  const entries = [
    ...tasks
      .filter((t) => t.status !== "cancelled")
      .map((t) => ({
        time: t.scheduled_at || t.created_at,
        label: status[t.status],
        kind: t.status,
        title: t.title,
        path: "/plans?task=" + t.id,
      })),
    ...items.map((i) => ({
      ...i,
      label: events[i.kind],
      path: i.release_id ? "/reviews?post=" + i.release_id : "/drafts?id=" + i.draft_id,
    })),
  ].sort((a, b) => +parseTimestamp(a.time) - +parseTimestamp(b.time));
  const grouped = new Map<string, typeof entries>();
  for (const item of entries) {
    const key = dayKey(parseTimestamp(item.time));
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(item);
  }
  const agenda = days.flatMap((d) => grouped.get(dayKey(d)) || []);
  const weekLabel = (d: Date) => d.toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
  return (
    <Card className="plan-calendar">
      <CardHeader
        title={
          <>
            <CalendarDays size={17} />
            {week
              ? weekLabel(days[0]) + " – " + weekLabel(days[6])
              : year + " 年 " + (month + 1) + " 月"}
          </>
        }
        action={
          <div className="tool-row">
            <Button tone="ghost" aria-label="上一页" onClick={() => shift(-1)}>
              <ChevronLeft size={16} />
            </Button>
            <Button tone="ghost" onClick={() => setDate(new Date())}>
              今天
            </Button>
            <Button tone="ghost" aria-label="下一页" onClick={() => shift(1)}>
              <ChevronRight size={16} />
            </Button>
            <Button tone={week ? "secondary" : "primary"} onClick={() => setWeek(false)}>
              月
            </Button>
            <Button tone={week ? "primary" : "secondary"} onClick={() => setWeek(true)}>
              周
            </Button>
          </div>
        }
      />
      <div className="planning-scroll">
        <div className="planning-grid">
          {Array.from("一二三四五六日").map((day) => (
            <b key={day}>周{day}</b>
          ))}
          {days.map((d) => (
            <div
              key={+d}
              className={
                dayKey(d) === dayKey(new Date())
                  ? "today"
                  : !week && d.getMonth() !== month
                    ? "outside"
                    : ""
              }
            >
              <button
                aria-label={weekLabel(d) + "，" + (grouped.get(dayKey(d))?.length || 0) + " 条记录"}
                title={d < today ? "已过日期" : "安排创作"}
                disabled={d < today}
                onClick={() => plan(d)}
              >
                <span>
                  {week && <span className="month-prefix">{d.getMonth() + 1}/</span>}
                  {d.getDate()}
                </span>{" "}
                {d >= today && <Plus size={12} />}
                {grouped.has(dayKey(d)) && <i className="event-dot" />}
              </button>
              {(grouped.get(dayKey(d)) || []).map((e, i) => (
                <Link key={i} data-kind={e.kind} to={e.path} title={e.title}>
                  <span>
                    {formatDate(e.time).slice(-5)} {e.label}
                  </span>
                  {e.title}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </div>
      {!!agenda.length && (
        <div className="small-agenda">
          {agenda.map((e, i) => (
            <Link key={i} to={e.path}>
              <time>{formatDate(e.time)}</time>
              <Badge tone={["waiting", "failed", "unknown"].includes(e.kind) ? "orange" : "blue"}>
                {e.label}
              </Badge>
              <strong>{e.title}</strong>
            </Link>
          ))}
        </div>
      )}
      <p className="panel-foot">
        时间按本地时区显示。选择日期添加排期，选择记录查看任务、微信草稿或发布复盘。
      </p>
    </Card>
  );
}
export default function Plans() {
  const tasks = useDesk<any[]>("/tasks", 6000),
    calendar = useDesk<any[]>("/calendar", 15000);
  const [params, set] = useSearchParams();
  const [filter, setFilter] = useState("all");
  const [plan, open] = useState<Date | null | false>(false);
  const [showCalendar, display] = useState(true);
  const visible = tasks.data?.filter(
    (x) =>
      filter === "all" ||
      x.status === filter ||
      (filter === "attention" && (["waiting", "failed"].includes(x.status) || x.stale)),
  );
  return (
    <div className="stack">
      <Card>
        <CardHeader
          title="创作任务"
          note="查看每一步的结果，核对材料或继续未完成的任务。"
          action={
            <div className="tool-row">
              <Button tone="ghost" onClick={() => tasks.refetch()} aria-label="刷新任务">
                <RefreshCw size={15} />
              </Button>
              <Button tone="secondary" onClick={() => display(!showCalendar)}>
                {showCalendar ? "收起日历" : "展开日历"}
              </Button>
              <Button onClick={() => open(null)}>
                <Plus size={15} />
                新建任务
              </Button>
            </div>
          }
        />
        <QueryState query={tasks}>
          {!!tasks.data?.length && (
            <div className="filters">
              {Object.entries({
                all: "全部",
                attention: "待处理",
                scheduled: "已排期",
                running: "执行中",
                completed: "已完成",
                cancelled: "已取消",
              }).map(([k, v]) => (
                <Button
                  key={k}
                  tone={filter === k ? "secondary" : "ghost"}
                  onClick={() => setFilter(k)}
                >
                  {v}
                </Button>
              ))}
            </div>
          )}
          {!visible?.length && (
            <p className="panel-foot">
              {tasks.data?.length
                ? "没有符合条件的任务"
                : "还没有创作任务。选择热点或日历中的日期安排创作。"}
            </p>
          )}
          {visible?.map((t) => (
            <div key={t.id} className="list-row">
              <Badge
                tone={
                  t.stale || ["failed", "waiting"].includes(t.status)
                    ? "orange"
                    : t.status === "completed"
                      ? "neutral"
                      : "blue"
                }
              >
                {t.stale ? "已中断" : status[t.status]}
              </Badge>
              <div className="min-w-0 flex-1">
                <h3>{t.title}</h3>
                <p>
                  {t.account} · {goalLabels[t.goal]} · {t.step !== "done" && phases[t.step] + " · "}
                  {formatDate(t.scheduled_at || t.created_at)}
                </p>
                {t.error && <p className="text-amber-800">{t.error}</p>}
              </div>
              <Button tone="secondary" onClick={() => set({ task: String(t.id) })}>
                {t.status === "waiting" ? "去处理" : t.status === "failed" ? "查看并重试" : "任务详情"}
              </Button>
            </div>
          ))}
        </QueryState>
      </Card>
      {showCalendar && (
        <QueryState query={calendar}>
          <Calendar tasks={tasks.data || []} items={calendar.data || []} plan={open} />
        </QueryState>
      )}
      {plan !== false && <PlanStart when={plan || undefined} close={() => open(false)} />}
      {params.get("task") && <TaskDetail id={Number(params.get("task"))} close={() => set({})} />}
    </div>
  );
}
