import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight, ListFilter, Radar, Search } from "lucide-react";
import { Evidence, PlanStart } from "./Planning";
import { api } from "../lib/api";
import { cn, formatDate } from "../lib/utils";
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

type Topic = {
  id: number;
  domain_name: string;
  source_name: string;
  title: string;
  url: string;
  summary: string;
  score: number;
  status: string;
  published_at?: string;
  created_at: string;
};
function useTopics(domainId?: number) {
  const client = useQueryClient();
  const processing = useRef<number[]>([]);
  const topics = useQuery({
    queryKey: ["hotspots", domainId],
    queryFn: () => api.hotspots(domainId),
    refetchInterval: (query) =>
      query.state.data?.some((t) => t.status === "processing") ? 4000 : false,
  });
  useEffect(() => {
    if (!topics.data) return;
    if (topics.data.some((t) => t.status !== "processing" && processing.current.includes(t.id))) {
      for (const key of ["dashboard", "drafts", "runs", "analyses"])
        client.invalidateQueries({ queryKey: [key] });
    }
    processing.current = topics.data.filter((t) => t.status === "processing").map((t) => t.id);
  }, [client, topics.data]);
  return topics;
}

function useTopicRefresh() {
  const client = useQueryClient();
  return () =>
    Promise.all(
      ["hotspots", "dashboard", "drafts", "runs", "analyses"].map((key) =>
        client.invalidateQueries({ queryKey: [key] }),
      ),
    );
}

export function NewTopic({ onClose }: { onClose: () => void }) {
  const titleRef = useRef<HTMLInputElement>(null);
  const domains = useQuery({ queryKey: ["domains"], queryFn: api.domains });
  const [domain, setDomain] = useState("");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [summary, setSummary] = useState("");
  const navigate = useNavigate();
  const refresh = useTopicRefresh();
  const domainId = Number(domain || domains.data?.[0]?.id);
  const add = useMutation({
    mutationFn: () =>
      api.addHotspot({
        title: title.trim(),
        url: url.trim(),
        summary: summary.trim(),
        domain_id: domainId,
      }),
    onSuccess: async (data) => {
      await refresh();
      onClose();
      navigate("/hotspots?topic=" + data.id);
    },
  });
  return (
    <Modal title="新建选题" onClose={onClose} initialFocus={titleRef}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim() && domainId) add.mutate();
        }}
      >
        <Field label="选题标题">
          <input
            className="control"
            required
            ref={titleRef}
            value={title}
            maxLength={500}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="写下你想讨论的问题"
          />
        </Field>
        <Field label="所属领域">
          <select
            className="control"
            value={domainId || ""}
            onChange={(e) => setDomain(e.target.value)}
            required
          >
            {domains.data?.map((d) => (
              <option value={d.id} key={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="参考链接（选填）">
          <Input
            type="url"
            pattern="https?://.+"
            maxLength={1000}
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        <Field label="摘要（选填）">
          <textarea
            rows={4}
            className="control"
            placeholder="补充事实、背景或希望深入的角度"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </Field>
        <Notice error={domains.error || add.error} />
        <div className="form-actions">
          <Button tone="secondary" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={!title.trim() || !domainId} pending={add.isPending}>
            保存选题
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function TopicContent({ topic, rank, compact }: { topic: Topic; rank: number; compact: boolean }) {
  return (
    <>
      {compact && rank === 1 ? (
        <img width="400" height="260" alt="" src="/topics/edition.svg" />
      ) : (
        <span className="topic-rank numeric">{String(rank).padStart(2, "0")}</span>
      )}
      <span className="topic-copy">
        <strong className="topic-title">{topic.title}</strong>
        {topic.summary && <span className="topic-summary">{topic.summary}</span>}
        <span className="meta">
          <span className="topic-score">{Math.round(topic.score)} 分</span>
          <span>{topic.source_name}</span>
          <i />
          <time dateTime={topic.published_at || topic.created_at}>
            {topic.published_at
              ? formatDate(topic.published_at)
              : "收录于 " + formatDate(topic.created_at)}
          </time>
          {topic.status === "analyzed" && <Badge tone="success">已分析</Badge>}
          {topic.status === "planning" && <Badge tone="orange">待确认</Badge>}
          {topic.status === "processing" && <Badge tone="blue">分析中</Badge>}
          {topic.status === "failed" && <Badge tone="orange">任务失败</Badge>}
        </span>
      </span>
      {compact && <ChevronRight className="row-end" size={17} />}
    </>
  );
}

function AnalysisDetails({ topicId }: { topicId: number }) {
  const analyses = useQuery({ queryKey: ["analyses"], queryFn: api.analyses });
  const data = analyses.data?.find((a) => a.hotspot_id === topicId)?.result;
  if (!data) return null;
  return (
    <section className="mt-4 border-t border-line pt-4 text-sm leading-6">
      <h3 className="font-semibold">写作角度 · 推荐度 {data.recommendation_score} 分</h3>
      <p className="my-2 text-muted">{data.verdict}</p>
      {data.angles?.map((angle: { name: string; headline: string; reason: string; risk: string }) => (
        <details
          key={angle.name}
          className="border-t border-line py-2"
          open={angle.name === data.recommended_angle}
        >
          <summary className="cursor-pointer font-medium">
            {angle.name} {angle.name === data.recommended_angle && <Badge tone="blue">推荐</Badge>}
          </summary>
          <p className="my-1 font-medium">{angle.headline}</p>
          <p className="text-muted">{angle.reason}</p>
          <p className="text-amber-800">需核验 · {angle.risk}</p>
        </details>
      ))}
      <details className="border-t border-line py-2">
        <summary className="cursor-pointer font-medium">事实与待核验信息</summary>
        {data.facts?.map((fact: string) => (
          <p className="mt-2" key={fact}>
            {fact}
          </p>
        ))}
        {data.unknowns?.map((fact: string) => (
          <p className="mt-2 text-muted" key={fact}>
            待核验 · {fact}
          </p>
        ))}
      </details>
    </section>
  );
}

function LinkedDraft({ topicId }: { topicId: number }) {
  const analyses = useQuery({ queryKey: ["analyses"], queryFn: api.analyses });
  const drafts = useQuery({ queryKey: ["drafts"], queryFn: api.drafts });
  const analysis = analyses.data?.find((item) => item.hotspot_id === topicId);
  const draft = drafts.data?.find((item) => item.analysis_id === analysis?.id);
  return (
    <Link className="text-link" to={draft ? "/drafts?id=" + draft.id : "/drafts"}>
      {draft ? "查看稿件" : "稿件列表"}
    </Link>
  );
}

function Analyze({ topic }: { topic: Topic }) {
  const [show, set] = useState(false);
  return (
    <div className="tool-row">
      {topic.status === "analyzed" && <LinkedDraft topicId={topic.id} />}
      {["processing", "planning", "failed"].includes(topic.status) && (
        <Link className="text-link" to="/plans">
          查看任务
        </Link>
      )}
      <Button disabled={topic.status === "processing"} onClick={() => set(true)}>
        {topic.status === "analyzed" ? "再次策划" : "策划文章"}
      </Button>
      {show && <PlanStart topic={topic} close={() => set(false)} />}
    </div>
  );
}
function TopicRow({ topic, compact, rank }: { topic: Topic; compact: boolean; rank: number }) {
  const [show, setShow] = useState(false);
  return (
    <div className={cn("topic-row", !compact && "topic-full", compact && rank === 1 && "lead-story")}>
      <button className="topic-open" onClick={() => setShow(true)}>
        <TopicContent topic={topic} rank={rank} compact={compact} />
      </button>
      {!compact && <Analyze topic={topic} />}
      {show && (
        <Modal title="选题详情" onClose={() => setShow(false)}>
          <div className="meta mt-0">
            {topic.domain_name}
            <i />
            {topic.source_name}
            {!topic.published_at && <span>发布时间未知</span>}
            <i />
            {topic.published_at
              ? formatDate(topic.published_at)
              : "收录于 " + formatDate(topic.created_at)}
          </div>
          <h3 className="my-3 text-lg font-semibold leading-relaxed">{topic.title}</h3>
          <p className="whitespace-pre-line break-words text-sm leading-7 text-muted">
            {topic.summary || "暂无摘要"}
          </p>
          {/^https?:\/\//i.test(topic.url) && (
            <a href={topic.url} target="_blank" rel="noreferrer" className="text-link mt-2">
              查看原文
              <ArrowUpRight size={14} />
            </a>
          )}
          <Evidence topic={topic} />
          {topic.status === "analyzed" && <AnalysisDetails topicId={topic.id} />}
          <div className="mt-6 border-t border-line pt-4">
            <p className="mb-3 text-[13px] text-muted">按目标账号比较选题角度，或直接生成稿件。</p>
            <Analyze topic={topic} />
          </div>
        </Modal>
      )}
    </div>
  );
}

export function Topics({ compact = false }: { compact?: boolean }) {
  const [search, setSearch] = useSearchParams();
  const [domainId, setDomainId] = useState<number>();
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState("score");
  const domains = useQuery({ queryKey: ["domains"], queryFn: api.domains, enabled: !compact });
  const id = !compact && search.get("topic");
  const topics = useTopics(id ? undefined : domainId);
  const rows: Topic[] = (topics.data ?? []).filter((t) =>
    id
      ? String(t.id) === id
      : (t.title + " " + t.summary).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  if (sort === "time") rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  const empty = topics.data?.length === 0 && !id && !domainId;
  return (
    <Card className={cn("topics-panel", compact && "overview-topics")}>
      {!compact && (
        <div className="toolbar topic-filter">
          <div className="flex flex-wrap items-center gap-2">
            <ListFilter className="text-muted" size={16} />
            <select
              aria-label="筛选领域"
              className="control w-auto"
              value={id ? "" : domainId || ""}
              onChange={(e) => {
                setSearch({});
                setDomainId(Number(e.target.value) || undefined);
              }}
            >
              <option value="">全部领域</option>
              {domains.data?.map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              aria-label="排序"
              disabled={empty}
              className="control w-auto"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="score">评分优先</option>
              <option value="time">最新收录</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {id ? (
              <Button
                tone="link"
                onClick={() => {
                  setSearch({});
                  setDomainId(undefined);
                  setFilter("");
                }}
              >
                返回全部选题
              </Button>
            ) : (
              <label className="search-input">
                <Search size={15} />
                <input
                  type="search"
                  aria-label="筛选选题"
                  placeholder="搜索标题或摘要"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
            )}
            <Link to="/sources" className="text-link">
              管理来源
            </Link>
          </div>
        </div>
      )}
      <QueryState query={topics}>
        {empty ? (
          <>
            {compact && <CardHeader title="热点选题" action={<More to="/hotspots" />} />}
            <Empty
              icon={Radar}
              title="还没有选题"
              note="从已配置的来源采集，或手动添加选题。"
              action={<More to="/sources">管理来源</More>}
            />
          </>
        ) : (
          <>
            {compact && <CardHeader title="热点选题" action={<More to="/hotspots" />} />}
            {rows.length ? (
              <div className="topic-list">
                {(compact ? rows.slice(0, 3) : rows).map((topic, i) => (
                  <TopicRow key={topic.id} rank={i + 1} topic={topic} compact={compact} />
                ))}
              </div>
            ) : (
              <Empty
                icon={Radar}
                title="没有匹配的选题"
                note="可调整筛选条件或添加领域来源。"
                action={<More to="/sources">管理来源</More>}
              />
            )}
          </>
        )}
      </QueryState>
      {!compact && (
        <details className="panel-foot">
          <summary className="cursor-pointer font-medium">评分说明</summary>
          <p className="mt-2 leading-6">
            综合评分按领域相关性 40%、时效性 25%、证据完整度 20% 和来源权重 15%
            计算。时效分按收录时距发布的天数在 7
            天内线性递减。缺少发布时间时，仅显示收录时间，其余三项按比例计分。
          </p>
        </details>
      )}
    </Card>
  );
}
