import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ChartNoAxesCombined, Plus } from "lucide-react";
import { AccountField, Remember } from "../components/Profiles";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Empty,
  Field,
  Input,
  Modal,
  Notice,
  QueryState,
} from "../components/ui";
import { useDesk, useAction, change, dateField } from "../lib/studio";
import { formatDate, goalLabels } from "../lib/utils";

const labels: Record<string, string> = {
  impressions: "曝光量",
  opens: "标题与封面点击",
  reads: "阅读量",
  read_seconds: "平均阅读秒数",
  comments: "有效评论",
  visits: "链接访问",
  follows: "新增关注",
  conversions: "目标转化",
};
export function ConfirmRelease({
  draft,
  versions,
  close,
}: {
  draft: any;
  versions: any[];
  close: () => void;
}) {
  const [edition, setEdition] = useState(versions[0]?.id);
  const [account, setAccount] = useState<number>(draft.account_id || 0);
  const [id, setId] = useState(""),
    [topic, setTopic] = useState(""),
    [date, setDate] = useState(dateField(new Date()));
  const go = useNavigate();
  const save = useAction(
    () =>
      change("/drafts/" + draft.id + "/published", {
        account_id: account,
        edition_id: edition,
        external_id: id,
        topic,
        published_at: new Date(date).toISOString(),
        confirmed: true,
      }),
    (r) => go("/reviews?post=" + r.id),
  );
  return (
    <Modal title="登记已发布文章" onClose={close}>
      <form
        className="flow-stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <p className="hint">请按微信实际发布情况填写。登记只用于复盘，不会发送文章。</p>
        {!draft.account_id && <AccountField required value={account} onChange={setAccount} />}
        <Field label="对应稿件版本">
          <select value={edition} className="control" onChange={(e) => setEdition(+e.target.value)}>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                V{v.number} · {v.title} · {formatDate(v.created_at)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="正式文章链接或文章 ID">
          <Input required value={id} maxLength={500} onChange={(e) => setId(e.target.value)} />
        </Field>
        <Field label="主题分组（用于比较同类文章）">
          <Input required maxLength={120} value={topic} onChange={(e) => setTopic(e.target.value)} />
        </Field>
        <Field label="实际发布时间">
          <Input
            type="datetime-local"
            required
            max={dateField(new Date())}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <label className="check-row">
          <input required type="checkbox" />
          确认此版本已正式发布，读者可见
        </label>
        <Notice error={save.error} />
        <div className="form-actions">
          <Button pending={save.isPending} type="submit">
            登记并复盘
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function RecordMetrics({ post, obs, close }: { post: any; obs?: any; close: () => void }) {
  const [hours, setHours] = useState<number>(obs?.hours || 24),
    [feedback, setFeedback] = useState<string>(obs?.feedback || "");
  const [metrics, set] = useState<Record<string, string>>(obs?.metrics || {});
  const conflict = !obs && post.observations.some((v: any) => v.hours === hours);
  const save = useAction(
    () =>
      change(
        "/releases/" + post.id + "/metrics",
        {
          hours,
          feedback,
          ...Object.fromEntries(
            Object.keys(labels).map((k) => [
              k,
              metrics[k] == null || metrics[k] === "" ? null : Number(metrics[k]),
            ]),
          ),
        },
        "PUT",
      ),
    close,
  );
  return (
    <Modal title={obs ? "修订效果数据" : "记录效果数据"} onClose={close}>
      <form
        className="flow-stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <h3>{post.title}</h3>
        <Field label="发布后累计观察时长（小时）">
          <Input
            type="number"
            min={1}
            max={8760}
            disabled={!!obs}
            required
            value={hours || ""}
            onChange={(e) => setHours(+e.target.value)}
          />
        </Field>
        <p className="hint">填写平台后台数据。未知项留空，确认没有时填 0。</p>
        <div className="form-grid">
          {Object.entries(labels).map(([k, label]) => (
            <Field key={k} label={label}>
              <Input
                type="number"
                min={0}
                step={k === "read_seconds" ? "any" : 1}
                value={metrics[k] ?? ""}
                onChange={(e) => set({ ...metrics, [k]: e.target.value })}
              />
            </Field>
          ))}
        </div>
        <Field label="读者反馈与编辑观察">
          <textarea
            className="control"
            rows={3}
            value={feedback}
            maxLength={4000}
            onChange={(e) => setFeedback(e.target.value)}
          />
        </Field>
        <Notice error={save.error}>{conflict && "已有该时长的数据，请在原记录上修订。"}</Notice>
        <div className="form-actions">
          <Button disabled={conflict} pending={save.isPending} type="submit">
            保存并计算
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function Report({ post, account }: { post: any; account: string }) {
  const [hours, pick] = useState(0);
  const [edit, open] = useState<any>(false);
  const obs = post.observations.find((v: any) => v.hours === hours) || post.observations.at(-1);
  const report = obs?.report;
  return (
    <Card>
      <CardHeader
        title={
          <>
            <Link className="text-link" to={"/drafts?id=" + post.draft_id}>
              {post.title}
            </Link>
            <Badge>V{post.number}</Badge>
          </>
        }
        note={[account, formatDate(post.published_at), post.topic, goalLabels[post.goal]].join(" · ")}
        action={
          <Button tone="secondary" onClick={() => open(null)}>
            <Plus size={15} />
            记录数据
          </Button>
        }
      />
      <div className="panel-body pt-0 flow-stack">
        <p className="hint">
          正式文章 ·{" "}
          {/^https?:\/\//i.test(post.external_id) ? (
            <a href={post.external_id} className="text-link" target="_blank" rel="noreferrer">
              {post.external_id}
            </a>
          ) : (
            post.external_id
          )}
        </p>
        {obs ? (
          <>
            <div className="line-item">
              <div className="tool-row">
                {post.observations.map((v: any) => (
                  <Button
                    key={v.id}
                    tone={v.id === obs.id ? "secondary" : "ghost"}
                    onClick={() => pick(v.hours)}
                  >
                    {v.hours} 小时
                  </Button>
                ))}
              </div>
              <Button tone="link" onClick={() => open(obs)}>
                修订本次数据
              </Button>
            </div>
            <div className="metric-grid">
              {Object.entries(labels).map(([k, label]) => (
                <div key={k} data-main={k === report.key}>
                  <span>
                    {label}
                    {k === report.key ? " · 主指标" : ""}
                  </span>
                  <strong>{obs.metrics[k] ?? "—"}</strong>
                  <small>历史中位数 {report.baseline[k]?.median ?? "—"}</small>
                </div>
              ))}
            </div>
            <div>
              <strong>
                可比样本 {report.samples} 篇
                {report.delta != null &&
                  " · 主指标差值 " + (report.delta > 0 ? "+" : "") + Number(report.delta.toFixed(2))}
              </strong>
              <p className="mt-1">{report.suggestion}</p>
            </div>
            {obs.feedback && <p className="source-quote">{obs.feedback}</p>}
            <Remember
              key={obs.id}
              id={post.account_id}
              observation={obs.id}
              suggestion={report.delta != null ? report.suggestion : ""}
            />
          </>
        ) : (
          <p className="hint">尚未记录效果数据。</p>
        )}
      </div>
      {edit !== false && (
        <RecordMetrics
          post={post}
          obs={edit}
          close={() => {
            open(false);
            pick(edit?.hours || 0);
          }}
        />
      )}
    </Card>
  );
}
export default function Reviews() {
  const posts = useDesk<any[]>("/releases"),
    accounts = useDesk<any[]>("/accounts");
  const [params, set] = useSearchParams();
  const [filter, select] = useState(0),
    [q, search] = useState("");
  const list = posts.data?.filter(
    (p) =>
      (!params.get("post") || p.id === Number(params.get("post"))) &&
      (!filter || filter === p.account_id) &&
      (p.topic + p.title).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div className="stack">
      <Card>
        <CardHeader
          title="发布与复盘"
          note="按账号、主题、写作目标和观察时长匹配此前最多 20 篇文章。仅统计已确认发布的版本。"
          action={
            <Link to="/drafts" className="text-link">
              从稿件登记发布
            </Link>
          }
        />
        <div className="panel-body pt-0 tool-row">
          {params.get("post") ? (
            <Button tone="secondary" onClick={() => set({})}>
              显示全部文章
            </Button>
          ) : (
            <>
              <select
                className="control"
                aria-label="账号筛选"
                value={filter}
                onChange={(e) => select(+e.target.value)}
              >
                <option value="0">全部账号</option>
                {accounts.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <Input placeholder="查找标题或主题" value={q} onChange={(e) => search(e.target.value)} />
            </>
          )}
        </div>
        <QueryState query={posts}>
          {!list?.length && (
            <Empty
              icon={ChartNoAxesCombined}
              title={posts.data?.length ? "没有匹配的文章" : "还没有已确认发布的文章"}
              note="在文章编辑器中选择「登记发布」，填写正式文章链接、主题和发布时间。微信草稿不会计入。"
            />
          )}
        </QueryState>
      </Card>
      {list?.map((p) => (
        <Report
          key={p.id}
          post={p}
          account={accounts.data?.find((a) => a.id === p.account_id)?.name || ""}
        />
      ))}
    </div>
  );
}
