import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  FileCheck2,
  FileText,
  FilePenLine,
  MessagesSquare,
  Radar,
  UsersRound,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useToday } from "../lib/useToday";
import { cn, dayKey, formatDate, goalLabels, parseTimestamp, platformNames } from "../lib/utils";
import { Badge, Button, Card, CardHeader, Empty, More, QueryState } from "../components/ui";
import { Topics } from "./Topics";

const metrics = [
  { label: "收录热点", key: "hotspots", icon: Radar, to: "/hotspots" },
  { label: "待审核稿件", key: "pending_review", icon: FilePenLine, to: "/drafts?status=review" },
  {
    label: "公众号草稿",
    key: "published_drafts",
    icon: FileCheck2,
    to: "/drafts?status=wechat_draft_created",
  },
  { label: "已接入账号", key: "accounts", icon: UsersRound, to: "/accounts" },
];

function OverviewStats() {
  const stats = useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard });
  return (
    <Card className="metric-bar">
      {metrics.map(({ key, label, icon: Icon, to }) => (
        <Link to={to} key={key} className="metric" data-metric={key}>
          <span className="metric-symbol">
            <Icon size={21} />
          </span>
          <span className="metric-label">{label}</span>
          <strong className="numeric">{stats.data?.[key]?.toLocaleString() ?? "—"}</strong>
        </Link>
      ))}
      {stats.error && (
        <div className="col-span-full text-center">
          <Button tone="link" onClick={() => stats.refetch()}>
            重新加载统计数据
          </Button>
        </div>
      )}
    </Card>
  );
}

function Calendar({
  selected,
  select,
  dates,
}: {
  selected?: Date;
  select: (date?: Date) => void;
  dates: Map<string, number>;
}) {
  const now = useToday();
  const [monthView, setCursor] = useState<Date>();
  const cursor = monthView ?? new Date(now.getFullYear(), now.getMonth(), 1);
  const year = cursor.getFullYear(),
    month = cursor.getMonth();
  const offset = (cursor.getDay() + 6) % 7;
  const count = Math.ceil((offset + new Date(year, month + 1, 0).getDate()) / 7) * 7;
  const offsetMonth = (delta: number) => {
    setCursor(new Date(year, month + delta, 1));
    select(undefined);
  };
  const total = selected
    ? (dates.get(dayKey(selected)) ?? 0)
    : Array.from(dates).reduce(
        (sum, [date, amount]) => sum + (date.startsWith(year + "-" + (month + 1) + "-") ? amount : 0),
        0,
      );
  return (
    <Card className="calendar">
      <CardHeader
        title="稿件日历"
        action={
          <button
            className="today-btn"
            onClick={() => {
              setCursor(undefined);
              select(now);
            }}
          >
            今天
          </button>
        }
      />
      <div className="month">
        <button className="icon-btn" aria-label="上个月" onClick={() => offsetMonth(-1)}>
          <ChevronLeft size={16} />
        </button>
        <span aria-live="polite" className="numeric">
          {year} 年 {month + 1} 月
        </span>
        <button className="icon-btn" aria-label="下个月" onClick={() => offsetMonth(1)}>
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="calendar-grid">
        {"一二三四五六日".split("").map((d) => (
          <span key={d}>{d}</span>
        ))}
        {Array.from({ length: count }, (_, i) => {
          const date = new Date(year, month, i - offset + 1);
          const key = dayKey(date);
          const amount = dates.get(key) || 0;
          const active = selected && dayKey(selected) === key;
          const today = dayKey(now) === key;
          const label =
            date.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric" }) +
            "，" +
            amount +
            " 篇稿件";
          return (
            <button
              key={key}
              className={cn(
                "numeric",
                date.getMonth() !== month && "other-month",
                amount > 0 && "has-draft",
                today && "today",
                active && "selected",
              )}
              aria-current={today ? "date" : undefined}
              aria-pressed={!!active}
              aria-label={label}
              title={label}
              onClick={() => {
                select(active ? undefined : date);
                if (date.getMonth() !== month)
                  setCursor(new Date(date.getFullYear(), date.getMonth(), 1));
              }}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>
      <div className="calendar-note">
        {selected && total > 0 ? (
          <a className="text-link" href="#recent-drafts">
            查看当日稿件（{total}）<ChevronRight size={13} />
          </a>
        ) : (
          <span role="status">
            {selected
              ? selected.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })
              : month + 1 + " 月"}
            {" 更新 "}
            <b className="numeric">{total}</b> 篇
          </span>
        )}
        {selected ? (
          <button className="text-link" onClick={() => select(undefined)}>
            清除筛选
          </button>
        ) : (
          <span>按日期查看稿件</span>
        )}
      </div>
    </Card>
  );
}

function AccountOverview() {
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: api.accounts });
  const [index, setIndex] = useState(0);
  const account = accounts.data?.[index] ?? accounts.data?.[0];
  const measures = [
    ["粉丝数", "followers"],
    ["近 30 天发文", "published_30d"],
    ["平均阅读", "avg_read"],
  ];
  return (
    <Card className="account-overview">
      <CardHeader title="账号概览" action={<More to="/accounts">管理账号</More>} />
      <QueryState query={accounts}>
        {!account ? (
          <Empty title="暂未接入账号" icon={UsersRound} action={<More to="/accounts">接入账号</More>} />
        ) : (
          <div className="panel-body pt-0">
            <div className="mb-5 flex items-center gap-3">
              <span className="account-icon">
                <MessagesSquare size={19} />
              </span>
              <div className="min-w-0 flex-1">
                {accounts.data!.length > 1 ? (
                  <select
                    className="control"
                    aria-label="切换账号"
                    value={index}
                    onChange={(e) => setIndex(Number(e.target.value))}
                  >
                    {accounts.data?.map((a, i) => (
                      <option key={a.id} value={i}>
                        {a.handle || a.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <h3 className="truncate font-semibold">{account.handle || account.name}</h3>
                )}
                <p className="mt-0.5 truncate text-xs text-muted">
                  {platformNames[account.platform] || account.platform}
                  {account.status !== "connected" && " · 待验证授权"}
                </p>
              </div>
            </div>
            <div className="account-stats">
              {measures.map(([title, key]) => (
                <div key={key}>
                  <span>{title}</span>
                  <strong className="numeric">{account.metrics?.[key]?.toLocaleString() ?? "—"}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </QueryState>
    </Card>
  );
}

export function DraftStatus({ status }: { status: string }) {
  return status === "wechat_draft_created" ? (
    <Badge tone="success">已存公众号</Badge>
  ) : (
    <Badge tone="orange">待审核</Badge>
  );
}

export default function Overview() {
  const drafts = useQuery({ queryKey: ["drafts"], queryFn: api.drafts });
  const [selected, setSelected] = useState<Date>();
  const dates = new Map<string, number>();
  const visible = (drafts.data ?? []).filter((d) => {
    const key = dayKey(parseTimestamp(d.updated_at));
    dates.set(key, (dates.get(key) ?? 0) + 1);
    return !selected || dayKey(selected) === key;
  });
  return (
    <div className="overview">
      <OverviewStats />
      <Topics compact />
      <Calendar selected={selected} select={setSelected} dates={dates} />
      <Card className="recent" id="recent-drafts">
        <CardHeader
          title={
            selected ? (
              <button
                className="inline-flex items-center gap-2"
                aria-label={
                  selected.toLocaleDateString("zh-CN", { month: "long", day: "numeric" }) +
                  "更新，清除日期筛选"
                }
                onClick={() => setSelected(undefined)}
              >
                {selected.getMonth() + 1} 月 {selected.getDate()} 日更新 <X size={15} />
              </button>
            ) : (
              "最近稿件"
            )
          }
          action={<More to="/drafts" />}
        />
        <QueryState query={drafts}>
          {visible.length ? (
            <div className="divide-y divide-line">
              {(selected ? visible : visible.slice(0, 4)).map((draft) => (
                <Link
                  className="list-row hover:bg-surface"
                  to={"/drafts?id=" + draft.id}
                  key={draft.id}
                >
                  <FileText size={18} className="text-muted" />
                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 font-medium">{draft.title}</h3>
                    <p className="mt-1 text-xs text-muted">
                      {goalLabels[draft.content_goal]} · {formatDate(draft.updated_at)}
                    </p>
                  </div>
                  <DraftStatus status={draft.status} />
                </Link>
              ))}
            </div>
          ) : (
            <div className="empty-drafts">
              <svg className="paper-stack" viewBox="0 0 72 60" fill="none" aria-hidden="true">
                <path d="m5 13 39-8 9 44-39 8z" fill="#e6edf9" stroke="#afc2dc" />
                <path d="M21 5h35v47H21z" fill="white" stroke="#819fcd" />
                <path d="M28 15h20m-20 7h20m-20 7h12" stroke="#819fcd" strokeLinecap="round" />
                <path
                  d="m37 39 21-21 6 6-21 21-9 3z"
                  fill="#3563bc"
                  stroke="white"
                  strokeLinejoin="round"
                />
                <path d="m57 24 3 3" stroke="white" strokeLinecap="round" />
              </svg>
              <div>
                <h3 className="font-medium text-ink">{selected ? "当天没有更新的稿件" : "暂无稿件"}</h3>
                <p>
                  {selected ? "可以切换日期，或查看全部稿件。" : "分析选题后，文章初稿会出现在这里。"}
                </p>
              </div>
              {selected ? (
                <Button tone="secondary" onClick={() => setSelected(undefined)}>
                  全部日期
                </Button>
              ) : (
                <Link to="/hotspots" className="btn btn-secondary">
                  选择热点
                </Link>
              )}
            </div>
          )}
        </QueryState>
      </Card>
      <AccountOverview />
    </div>
  );
}
