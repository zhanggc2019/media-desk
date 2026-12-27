import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  Activity,
  Check,
  ChevronDown,
  Clock3,
  MessagesSquare,
  Plus,
  RefreshCw,
  Rss,
  UsersRound,
  Workflow,
} from "lucide-react";
import {
  Profile,
  LocalAccount,
  AccountField,
  GoalField,
  WatchFields,
  WatchInfo,
} from "../components/Profiles";
import { useDesk, change, useAction } from "../lib/studio";
import { goalLabels } from "../lib/utils";
import { api } from "../lib/api";
import { formatDate, platformNames } from "../lib/utils";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Empty,
  Field,
  Input,
  Modal,
  More,
  Notice,
  QueryState,
} from "../components/ui";

const sourceTypes: Record<string, string> = {
  rss: "RSS",
  web: "公开网页",
  platform: "平台页面",
  json: "JSON 接口",
};

function DomainSelect({
  domains,
  id,
  onChange,
}: {
  domains?: any[];
  id: number;
  onChange: (id: number) => void;
}) {
  return (
    <Field label="所属领域">
      <select
        className="control"
        value={id || ""}
        onChange={(e) => onChange(Number(e.target.value))}
        required
      >
        {domains?.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Sources() {
  const client = useQueryClient();
  const domains = useQuery({ queryKey: ["domains"], queryFn: api.domains });
  const sources = useQuery({ queryKey: ["sources"], queryFn: () => api.sources() });
  const [domain, setDomain] = useState(0);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState("rss");
  const [watch, setWatch] = useState<any>({});
  const watches = useDesk("/watches", 30000);
  const domainId = domain || domains.data?.[0]?.id;
  const add = useMutation({
    mutationFn: () =>
      api.addSource({
        domain_id: domainId,
        name: name.trim(),
        url: url.trim(),
        kind,
        weight: 1,
        watch,
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["sources"] });
      setName("");
      setUrl("");
      setWatch({});
      watches.refetch();
    },
  });
  const fetch = useMutation({
    mutationFn: api.fetchSource,
    onSettled: () => watches.refetch(),
    onSuccess: () =>
      Promise.all(
        ["hotspots", "dashboard", "sources"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  });
  return (
    <div className="stack">
      <Card>
        <CardHeader
          title="添加来源"
          note="按领域整理 RSS 订阅和公开页面。添加后可在来源列表中抓取内容。"
        />
        <form
          className="panel-body form-grid source-fields pt-0"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <DomainSelect domains={domains.data} id={domainId} onChange={setDomain} />
          <Field label="来源名称">
            <Input
              required
              placeholder="例如 MIT Technology Review"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="来源类型">
            <select className="control" value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(sourceTypes).map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="来源网址">
            <Input
              type="url"
              pattern="https?://.+"
              required
              maxLength={500}
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </Field>
          <details className="col-span-full fold">
            <summary>监控与采集设置 · 对标账号、关键词、评论</summary>
            <WatchFields kind={kind} value={watch} onChange={setWatch} />
          </details>
          <div className="form-actions col-span-full">
            <Notice error={domains.error || add.error}>
              {add.isSuccess && !name && "已添加到来源列表"}
            </Notice>
            <Button
              pending={add.isPending}
              disabled={!domainId || !url.trim() || !name.trim()}
              type="submit"
            >
              <Plus size={15} />
              添加来源
            </Button>
          </div>
        </form>
      </Card>
      <Card>
        <CardHeader
          title={
            <>
              来源列表 <span className="list-count numeric">{sources.data?.length ?? "—"}</span>
            </>
          }
          action={<More to="/hotspots">查看选题</More>}
        />
        <QueryState query={sources}>
          {!sources.data?.length && (
            <Empty title="暂无信息来源" note="填写上方表单，添加第一个来源。" icon={Rss} />
          )}
          {sources.data?.map((s) => (
            <div className="list-row" key={s.id}>
              <Rss size={17} className="text-muted" />
              <div className="min-w-0 flex-1">
                <h3>
                  {s.name}
                  <Badge>{sourceTypes[s.kind]}</Badge>
                </h3>
                <p className="truncate" title={s.url}>
                  {s.url}
                </p>
                <p>
                  {domains.data?.find((d) => d.id === s.domain_id)?.name} · 权重 {s.weight} ·{" "}
                  {s.last_fetched_at ? "上次抓取 " + formatDate(s.last_fetched_at) : "尚未抓取"}
                </p>
                <WatchInfo source={s} data={watches.data?.[s.id]} />
                {fetch.variables === s.id && (
                  <Notice error={fetch.error}>
                    {fetch.isSuccess && "新增 " + fetch.data.created + " 条热点"}
                  </Notice>
                )}
              </div>
              <Button
                tone="secondary"
                disabled={fetch.isPending}
                pending={fetch.isPending && fetch.variables === s.id}
                onClick={() => fetch.mutate(s.id)}
              >
                {!fetch.isPending && <RefreshCw size={14} />}抓取
              </Button>
            </div>
          ))}
        </QueryState>
      </Card>
    </div>
  );
}

function AddAccount({ close, account }: { close: () => void; account?: any }) {
  const client = useQueryClient();
  const [name, setName] = useState<string>(account?.name || "");
  const [handle, setHandle] = useState<string>(account?.handle || "");
  const [appId, setAppId] = useState<string>(account?.config?.app_id || "");
  const [secret, setSecret] = useState("");
  const add = useMutation({
    mutationFn: () =>
      api.addAccount({
        account_id: account?.id,
        name: name.trim(),
        platform: "wechat",
        handle: handle.trim(),
        app_id: appId.trim(),
        app_secret: secret.trim(),
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["accounts"] });
      client.invalidateQueries({ queryKey: ["dashboard"] });
      close();
    },
  });
  return (
    <Modal title="接入微信公众号" onClose={close}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="账号名称">
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="账号 ID 或主页">
          <Input value={handle} onChange={(e) => setHandle(e.target.value)} />
        </Field>
        <Field label="AppID">
          <Input required autoComplete="off" value={appId} onChange={(e) => setAppId(e.target.value)} />
        </Field>
        <Field label="App Secret">
          <Input
            required
            type="password"
            autoComplete="new-password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </Field>
        <p className="text-[13px] leading-6 text-muted">
          凭据将保存在服务端。保存前会验证微信授权，请先将服务器出口 IP 添加到 API IP 白名单。
        </p>
        <Notice error={add.error} />
        <div className="form-actions">
          <Button tone="secondary" onClick={close}>
            取消
          </Button>
          <Button
            type="submit"
            pending={add.isPending}
            disabled={!name.trim() || !appId.trim() || !secret.trim()}
          >
            验证并保存
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function Accounts() {
  const client = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: api.accounts });
  const monitors = useQuery({ queryKey: ["monitors"], queryFn: api.monitors });
  const [show, setShow] = useState(false);
  const [selected, setSelected] = useState<any>();
  const [local, setLocal] = useState(false);
  const [bind, setBind] = useState<any>();
  const monitor = useMutation({
    mutationFn: (a: any) =>
      api.addMonitor({
        account_id: a.id,
        name: (a.handle || a.name) + "授权检查",
        interval_minutes: 60,
        enabled: true,
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["monitors"] }),
  });
  const check = useMutation({
    mutationFn: api.checkMonitor,
    onSuccess: () =>
      Promise.all(["accounts", "monitors"].map((key) => client.invalidateQueries({ queryKey: [key] }))),
  });
  return (
    <div className="stack">
      <Card>
        <CardHeader
          title="平台账号"
          note="管理自己的公众号和写作偏好。对标账号与读者评论在信息来源中设置。"
          action={
            <div className="tool-row">
              <Button tone="secondary" onClick={() => setLocal(true)}>
                新建档案
              </Button>
              <Button onClick={() => setShow(true)}>
                <Plus size={15} />
                接入账号
              </Button>
            </div>
          }
        />
        <QueryState query={accounts}>
          {accounts.data?.map((account) => {
            const watched = monitors.data?.some((m) => m.account_id === account.id && m.enabled);
            const stats = account.metrics;
            return (
              <div className="account-row" key={account.id}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="account-icon">
                    <MessagesSquare size={19} />
                  </span>
                  <div className="min-w-0">
                    <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                      <span className="truncate">{account.handle || account.name}</span>
                      {account.status === "connected" ? (
                        <Badge tone="success">已连接</Badge>
                      ) : (
                        <Badge tone="orange">
                          {account.config?.has_app_secret ? "授权异常" : "待配置密钥"}
                        </Badge>
                      )}
                    </h3>
                    <p className="mt-1 text-xs text-muted">
                      {platformNames[account.platform] ?? account.platform} ·{" "}
                      {account.last_synced_at
                        ? "同步于 " + formatDate(account.last_synced_at)
                        : "尚未同步"}
                    </p>
                  </div>
                </div>
                <div className="account-stats">
                  <div>
                    <span>粉丝数</span>
                    <strong>{stats?.followers?.toLocaleString() ?? "—"}</strong>
                  </div>
                  <div>
                    <span>近 30 天发文</span>
                    <strong>{stats?.published_30d ?? "—"}</strong>
                  </div>
                  <div>
                    <span>平均阅读</span>
                    <strong>{stats?.avg_read?.toLocaleString() ?? "—"}</strong>
                  </div>
                </div>
                <div className="tool-row">
                  <Button tone="link" onClick={() => setSelected(account)}>
                    写作偏好
                  </Button>
                  <Button tone="ghost" onClick={() => setBind(account)}>
                    {account.config?.has_app_secret ? "更新授权" : "连接微信"}
                  </Button>
                  {!account.config?.has_app_secret ? null : watched ? (
                    <span className="inline-flex items-center gap-1 text-[13px] text-brand">
                      <Check size={14} />
                      已开启监控
                    </span>
                  ) : (
                    <Button
                      disabled={monitor.isPending || !monitors.data}
                      tone="secondary"
                      onClick={() => monitor.mutate(account)}
                    >
                      <Activity size={15} />
                      开启监控
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
          {!accounts.data?.length && <Empty icon={UsersRound} title="暂无平台账号" />}
          <Notice error={monitor.error} />
        </QueryState>
      </Card>
      <Card>
        <CardHeader title="授权监控" note="检查公众号接口能否正常授权。" />
        <QueryState query={monitors}>
          {monitors.data?.map((m) => (
            <div className="list-row" key={m.id}>
              <Clock3 className="text-muted" size={17} />
              <div className="min-w-0 flex-1">
                <h3>
                  {m.name}
                  {!m.last_checked_at ? (
                    <Badge>未检查</Badge>
                  ) : m.last_status === "healthy" ? (
                    <Badge tone="success">正常</Badge>
                  ) : (
                    <Badge tone="orange">需检查</Badge>
                  )}
                </h3>
                <p>
                  每 {m.interval_minutes} 分钟
                  {m.last_checked_at && " · 上次检查 " + formatDate(m.last_checked_at)}
                  {m.last_error && <span className="block text-amber-800">{m.last_error}</span>}
                </p>
              </div>
              <Button
                tone="secondary"
                pending={check.isPending && check.variables === m.id}
                onClick={() => check.mutate(m.id)}
              >
                立即检查
              </Button>
            </div>
          ))}
          <Notice error={check.error} />
          {!monitors.data?.length && (
            <Empty title="暂无监控任务" note="在平台账号列表中选择“开启监控”。" icon={Activity} />
          )}
        </QueryState>
      </Card>
      {selected && <Profile account={selected} close={() => setSelected(null)} />}
      {local && <LocalAccount close={() => setLocal(false)} />}
      {(show || bind) && (
        <AddAccount
          account={bind}
          close={() => {
            setShow(false);
            setBind(null);
          }}
        />
      )}
    </div>
  );
}

function NewRule({ close }: { close: () => void }) {
  const client = useQueryClient();
  const domains = useQuery({ queryKey: ["domains"], queryFn: api.domains });
  const [domain, setDomain] = useState(0);
  const [name, setName] = useState("");
  const [time, setTime] = useState("08:00");
  const [frequency, setFrequency] = useState("1-5");
  const [score, setScore] = useState(70);
  const [max, setMax] = useState(1);
  const [account, setAccount] = useState(0);
  const [goal, setGoal] = useState("brand");
  const [review, setReview] = useState(false);
  const [cover, setCover] = useState(false);
  const [hours, minutes] = time.split(":").map(Number);
  const add = useMutation({
    mutationFn: () =>
      api.addAutomation({
        name: name.trim(),
        domain_id: domain || domains.data?.[0].id,
        cron: [minutes, hours, "*", "*", frequency].join(" "),
        min_score: score,
        max_daily: max,
        require_review: review,
        generate_cover: !review || cover,
        account_id: account || null,
        content_goal: goal,
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["automations"] });
      close();
    },
  });
  return (
    <Modal title="新建规则" onClose={close}>
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="规则名称" className="col-span-full">
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <DomainSelect
          domains={domains.data}
          id={domain || domains.data?.[0]?.id}
          onChange={setDomain}
        />
        <AccountField value={account} onChange={setAccount} required={!review} />
        <GoalField value={goal} onChange={setGoal} />
        <Field label="执行频率">
          <select className="control" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            <option value="1-5">周一至周五</option>
            <option value="*">每天</option>
            <option value="6,0">周末</option>
          </select>
        </Field>
        <Field label="执行时间（UTC）">
          <Input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
        <Field label="最低评分">
          <Input
            type="number"
            required
            min={0}
            max={100}
            value={score}
            onChange={(e) => setScore(Number(e.target.value))}
          />
        </Field>
        <Field label="每日上限">
          <Input
            type="number"
            required
            min={1}
            value={max}
            onChange={(e) => setMax(Number(e.target.value))}
          />
        </Field>
        <Field label="处理方式">
          <select
            className="control"
            value={review ? "review" : "auto"}
            onChange={(e) => setReview(e.target.value === "review")}
          >
            <option value="auto">存入公众号草稿</option>
            <option value="review">等待人工审核</option>
          </select>
        </Field>
        <label className="col-span-full flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={!review || cover}
            disabled={!review}
            onChange={(e) => setCover(e.target.checked)}
          />
          每篇文章自动生成公众号封面
        </label>
        <div className="col-span-full">
          <Notice error={domains.error || add.error} />
          <div className="form-actions">
            <Button tone="secondary" onClick={close}>
              取消
            </Button>
            <Button
              type="submit"
              pending={add.isPending}
              disabled={!name.trim() || !domains.data?.length}
            >
              创建并启用
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function Automations() {
  const toggle = useAction<number>((id) => change("/automations/" + id + "/toggle"));
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: api.accounts });
  const rules = useQuery({ queryKey: ["automations"], queryFn: api.automations });
  const runs = useQuery({ queryKey: ["runs"], queryFn: api.runs });
  const stats = useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard });
  const [show, setShow] = useState(false);
  return (
    <div className="stack">
      <Card>
        <CardHeader
          title="自动化规则"
          action={
            <Button onClick={() => setShow(true)}>
              <Plus size={15} />
              新建规则
            </Button>
          }
        />
        <QueryState query={rules}>
          {rules.data?.map((rule) => (
            <details className="rule" key={rule.id}>
              <summary className="list-row">
                <Workflow size={19} className="text-muted" />
                <div className="min-w-0 flex-1">
                  <h3>
                    {rule.name}
                    <Badge tone={rule.enabled ? "success" : "neutral"}>
                      {rule.enabled ? "已启用" : "已暂停"}
                    </Badge>
                  </h3>
                  <p>
                    最低 {rule.min_score} 分 · 每日最多 {rule.max_daily} 条 ·{" "}
                    {rule.require_review ? "等待人工审核" : "存入公众号草稿"}
                    {rule.generate_cover && " · 自动生成封面"}
                  </p>
                </div>
                <span className="text-link">
                  详情
                  <ChevronDown size={15} />
                </span>
              </summary>
              <p className="panel-foot">
                {accounts.data?.find((a) => a.id === rule.account_id)?.name || "本地稿件"} ·{" "}
                {goalLabels[rule.content_goal || "brand"]} · 执行计划（UTC） <code>{rule.cron}</code> ·
                上次执行 {formatDate(rule.last_run_at)}{" "}
                <Button tone="link" pending={toggle.isPending} onClick={() => toggle.mutate(rule.id)}>
                  {rule.enabled ? "暂停规则" : "启用规则"}
                </Button>
              </p>
            </details>
          ))}
          <Notice error={toggle.error} />
          {!rules.data?.length && <Empty title="暂无自动化规则" icon={Workflow} />}
          <p className="panel-foot">定时执行需要启动调度服务。规则的启用状态仅代表配置。</p>
        </QueryState>
      </Card>
      <Card>
        <CardHeader
          title={
            <>
              工作流记录 <span className="list-count numeric">{stats.data?.runs ?? "—"}</span>
            </>
          }
          action={
            <Button
              tone="ghost"
              onClick={() => {
                runs.refetch();
                stats.refetch();
              }}
              pending={runs.isFetching}
            >
              <RefreshCw size={14} />
              刷新
            </Button>
          }
        />
        <QueryState query={runs}>
          {runs.data?.map((run) => (
            <div className="list-row" key={run.id}>
              <Activity className="text-muted" size={17} />
              <div className="min-w-0 flex-1">
                <h3>
                  任务 #{run.id}{" "}
                  {run.status === "completed" ? (
                    <Badge tone="success">已完成</Badge>
                  ) : run.status === "failed" ? (
                    <Badge tone="orange">失败</Badge>
                  ) : (
                    <Badge tone="blue">
                      {(
                        { waiting: "待处理", cancelled: "已取消", scheduled: "已排期" } as Record<
                          string,
                          string
                        >
                      )[run.status] || "处理中"}
                    </Badge>
                  )}
                </h3>
                <p>
                  {formatDate(run.started_at)} ·{" "}
                  {run.error || run.events?.at(-1)?.message || "选题分析与成稿"}
                </p>
              </div>
              <Link to="/plans" className="text-link">
                任务中心
              </Link>
              {run.hotspot_id && (
                <Link className="text-link" to={"/hotspots?topic=" + run.hotspot_id}>
                  关联选题
                </Link>
              )}
            </div>
          ))}
          {!runs.data?.length && <Empty title="暂无运行记录" icon={Clock3} />}
        </QueryState>
      </Card>
      {show && <NewRule close={() => setShow(false)} />}
    </div>
  );
}
