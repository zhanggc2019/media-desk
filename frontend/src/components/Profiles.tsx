import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { change, useAction, useDesk } from "../lib/studio";
import { formatDate, goalLabels } from "../lib/utils";
import { Button, Field, Input, Modal, Notice, QueryState } from "./ui";

type SelectProps<T> = { value: T; onChange: (value: T) => void };
export function AccountField({
  value,
  onChange,
  required = false,
}: SelectProps<number> & { required?: boolean }) {
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: api.accounts });
  return (
    <Field label="目标账号">
      <select
        className="control"
        value={value || ""}
        required={required}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        <option value="">{required ? "请选择公众号" : "本地稿件（不使用账号偏好）"}</option>
        {accounts.data?.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
            {a.status !== "connected" ? " · 待授权" : ""}
          </option>
        ))}
      </select>
      {!accounts.data?.length && (
        <Link className="text-link" to="/accounts">
          先创建账号档案
        </Link>
      )}
    </Field>
  );
}
export function GoalField({ value, onChange }: SelectProps<string>) {
  return (
    <Field label="写作目标">
      <select className="control" value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(goalLabels).map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}
export function Remember({
  id,
  draft,
  observation,
  suggestion = "",
}: {
  id: number;
  draft?: number;
  observation?: number;
  suggestion?: string;
}) {
  const path = "/accounts/" + id + "/profile";
  const profile = useDesk(path);
  const [text, set] = useState(suggestion);
  const save = useAction(
    () =>
      change(path, {
        version: profile.data.current.version,
        memory: text,
        draft_id: draft,
        observation_id: observation,
      }),
    () => set(""),
  );
  return (
    <details className="fold">
      <summary>加入账号偏好</summary>
      <Field label="仅在确认后用于这个账号的新任务">
        <textarea
          className="control"
          rows={3}
          maxLength={800}
          value={text}
          placeholder="填写今后希望沿用的写法"
          onChange={(e) => set(e.target.value)}
        />
      </Field>
      <Button
        tone="secondary"
        pending={save.isPending}
        disabled={!profile.data || !text.trim()}
        onClick={() => save.mutate()}
      >
        确认写入
      </Button>
      <Notice error={profile.error || save.error}>
        {save.isSuccess && !text && "已保存，可在账号偏好中撤回"}
      </Notice>
    </details>
  );
}

const fields: [string, string, number][] = [
  ["positioning", "内容定位", 500],
  ["audience", "核心读者", 500],
  ["tone", "语气与行文节奏", 1000],
  ["vocabulary", "常用词与禁用词", 600],
  ["boundaries", "内容边界与核验要求", 1000],
  ["cover", "封面规范", 600],
  ["cases", "可公开引用的真实案例", 2000],
  ["example", "认可的参考文章（只用于拆解结构）", 16000],
];
export function Profile({ account, close }: { account: any; close: () => void }) {
  const path = "/accounts/" + account.id + "/profile";
  const profile = useDesk(path);
  return (
    <Modal title={account.name + " · 写作偏好"} onClose={close}>
      <QueryState query={profile}>
        {profile.data && (
          <ProfileForm
            key={profile.data.current.version}
            data={profile.data}
            path={path}
            close={close}
          />
        )}
      </QueryState>
    </Modal>
  );
}
function ProfileForm({ path, data, close }: { path: string; data: any; close: () => void }) {
  const { current, history } = data;
  const [values, set] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map(([key]) => [key, current[key] || ""])),
  );
  const save = useAction<object>(
    (body) => change(path, { version: current.version, ...body }),
    (result) => {
      if (result.current.version > current.version && result.history[0].origin === "作者保存") close();
    },
  );
  return (
    <div className="work-wide flow-stack">
      <p className="hint">
        {current.version ? "版本 " + current.version + " · " : ""}
        修改后用于下一次策划。已创建的任务保留原有偏好。
      </p>
      <div className="form-grid">
        {fields.map(([key, label, max], i) => (
          <Field key={key} label={label} className={i > 5 ? "col-span-full" : ""}>
            <textarea
              rows={i > 5 ? 4 : 2}
              className="control"
              maxLength={max}
              value={values[key]}
              onChange={(e) => set({ ...values, [key]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      {current.memories?.map((m: any) => (
        <div className="line-item" key={m.id}>
          <div>
            {m.text}
            <p className="hint">{m.origin}</p>
          </div>
          <Button tone="ghost" disabled={save.isPending} onClick={() => save.mutate({ remove: m.id })}>
            撤回
          </Button>
        </div>
      ))}
      {!!history.length && (
        <details className="fold">
          <summary>历史版本 · {history.length}</summary>
          {history.map((v: any) => (
            <div className="line-item" key={v.version}>
              <p>
                V{v.version} · {v.origin} · {formatDate(v.created_at)}
              </p>
              {v.version !== current.version && (
                <Button
                  tone="link"
                  disabled={save.isPending}
                  onClick={() => save.mutate({ restore: v.version })}
                >
                  恢复为新版本
                </Button>
              )}
            </div>
          ))}
        </details>
      )}
      <Notice error={save.error} />
      <div className="form-actions">
        <Button tone="secondary" onClick={close}>
          关闭
        </Button>
        <Button pending={save.isPending} onClick={() => save.mutate({ fields: values })}>
          保存偏好
        </Button>
      </div>
    </div>
  );
}
export function LocalAccount({ close }: { close: () => void }) {
  const [name, set] = useState("");
  const save = useAction(() => change("/accounts/local", { name }), close);
  return (
    <Modal title="新建账号档案" onClose={close}>
      <form
        className="flow-stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="公众号名称">
          <Input value={name} required maxLength={120} onChange={(e) => set(e.target.value)} />
        </Field>
        <p className="hint">可先建立写作偏好并生成本地稿件。提交到微信草稿箱前，再连接公众号。</p>
        <Notice error={save.error} />
        <div className="form-actions">
          <Button type="submit" disabled={!name.trim()} pending={save.isPending}>
            创建档案
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const modes: Record<string, string> = {
  news: "资讯更新",
  benchmark: "对标账号",
  keyword: "关键词",
  comments: "读者评论",
};
export function WatchFields({ kind, value, onChange }: SelectProps<any> & { kind: string }) {
  const set = (key: string, v: any) => onChange({ ...value, [key]: v });
  return (
    <div className="form-grid">
      <Field label="监控内容">
        <select
          className="control"
          value={value.mode || "news"}
          onChange={(e) => set("mode", e.target.value)}
        >
          {Object.entries(modes).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <Field label="采集权限">
        <select
          className="control"
          value={value.permission || "public"}
          onChange={(e) => onChange({ ...value, permission: e.target.value, token: "" })}
        >
          <option value="public">公开来源</option>
          <option value="authorized">已有授权</option>
        </select>
      </Field>
      <Field label="包含任一关键词（逗号分隔）">
        <Input
          required={value.mode === "keyword"}
          value={value.terms ?? value.keywords?.join("，") ?? ""}
          onChange={(e) =>
            onChange({
              ...value,
              terms: e.target.value,
              keywords: e.target.value
                .split(/[,，]/)
                .map((x) => x.trim())
                .filter(Boolean),
            })
          }
        />
      </Field>
      <Field label="采集间隔（分钟，0 为手动）">
        <Input
          type="number"
          min={0}
          max={43200}
          value={value.interval ?? 0}
          onChange={(e) => set("interval", Number(e.target.value))}
        />
      </Field>
      {value.permission === "authorized" && (
        <Field className="col-span-full" label="HTTPS 授权令牌（Bearer，留空沿用原值）">
          <Input
            type="password"
            autoComplete="new-password"
            value={value.token || ""}
            onChange={(e) => set("token", e.target.value)}
          />
        </Field>
      )}
      {["web", "platform"].includes(kind) && (
        <Field className="col-span-full" label="列表条目的 CSS 选择器（留空读取单篇）">
          <Input value={value.selector || ""} onChange={(e) => set("selector", e.target.value)} />
        </Field>
      )}
      {value.mode === "comments" && (
        <Field className="col-span-full" label="关联报道原文网址（可由来源指定）">
          <Input
            type="url"
            value={value.parent_url || ""}
            onChange={(e) => set("parent_url", e.target.value)}
          />
        </Field>
      )}
      <p className="col-span-full hint">
        定时采集至少间隔 5 分钟，需运行调度服务。
        {kind === "json"
          ? "JSON 数组可提供 title、url、summary、published_at，评论用 text 与 parent_url。"
          : "平台页面需能读取正文或列表链接。"}
      </p>
    </div>
  );
}
export function WatchInfo({ source, data }: { source: any; data: any }) {
  const [settings, set] = useState<any>(null);
  const save = useAction(
    () => change("/sources/" + source.id + "/watch", settings, "PATCH"),
    () => set(null),
  );
  const opts = data?.settings,
    c = data?.counts;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3">
        <p>
          {modes[opts?.mode || "news"]} ·{" "}
          {opts?.permission === "authorized" ? "已授权来源" : "公开来源"} ·{" "}
          {opts?.interval ? "每 " + opts.interval + " 分钟" : "手动采集"}
        </p>
        <Button tone="link" onClick={() => set(opts || {})}>
          监控设置
        </Button>
      </div>
      {data?.last_error ? (
        <p className="text-amber-800">
          最近尝试 {formatDate(data.last_attempt)} · {data.last_error}
        </p>
      ) : (
        c?.created != null && (
          <p>
            新增 {c.created} · 归并 {c.merged} · 评论 {c.comments} · 重复 {c.duplicate} · 过滤{" "}
            {c.filtered}
          </p>
        )
      )}
      {settings && (
        <Modal title={source.name + " · 监控设置"} onClose={() => set(null)}>
          <WatchFields kind={source.kind} value={settings} onChange={set} />
          <Notice error={save.error} />
          <div className="form-actions">
            <Button pending={save.isPending} onClick={() => save.mutate()}>
              保存设置
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
