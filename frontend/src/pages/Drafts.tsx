import Editorial from "../components/Editorial";
import { createElement, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Code2,
  Eye,
  FileCheck2,
  FileText,
  ImagePlus,
  List,
  Save,
  Search,
  Video,
} from "lucide-react";
import { api, type MediaJob } from "../lib/api";
import {
  ArticleCover,
  InlineMedia,
  MediaDialog,
  removeInline,
  useDraftMedia,
  type DraftFields as Edits,
  type MediaSelection,
} from "../components/ArticleMedia";
import { cn, formatDate, goalLabels } from "../lib/utils";
import { Button, Card, CardHeader, Empty, Field, Notice, QueryState } from "../components/ui";
import { DraftStatus } from "./Overview";

// Rebuild only basic typography. Never insert model HTML, attributes or embeds into the live document.
const allowed = new Set([
  "p",
  "br",
  "strong",
  "b",
  "i",
  "em",
  "u",
  "h1",
  "h2",
  "h3",
  "h4",
  "blockquote",
  "ul",
  "ol",
  "li",
  "code",
  "pre",
  "section",
  "div",
  "hr",
]);
const skipped = new Set(["script", "style", "object", "iframe", "svg", "math", "noscript", "template"]);

function previewNode(node: Node, key: number, inline: (node: Element) => ReactNode): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (!(node instanceof Element)) return null;
  const tag = node.tagName.toLowerCase();
  if (skipped.has(tag)) return null;
  if (node.matches("img[data-media-job],video[data-media-job]")) return inline(node);
  if (tag === "img")
    return (
      <span key={key} className="image-description">
        {node.getAttribute("alt") || "文中配图"}
      </span>
    );
  if (tag === "br" || tag === "hr") return createElement(tag, { key });
  return createElement(
    allowed.has(tag) ? tag : "span",
    { key },
    Array.from(node.childNodes, (child, index) => previewNode(child, index, inline)),
  );
}

function ArticleBody({
  value,
  disabled,
  onChange,
  jobs,
  onOpen,
}: {
  value: string;
  disabled: boolean;
  onChange: (content: string) => void;
  jobs: MediaJob[];
  onOpen: (selection: MediaSelection) => void;
}) {
  const [editing, setEditing] = useState(false);
  const content = useMemo(() => {
    if (editing) return null;
    const template = document.createElement("template");
    template.innerHTML = value;
    const media = Array.from(
      template.content.querySelectorAll("img[data-media-job],video[data-media-job]"),
    );
    const inline = (node: Element) => {
      const index = media.indexOf(node);
      const job = jobs.find((j) => j.id === Number(node.getAttribute("data-media-job")));
      return (
        <InlineMedia
          key={"media-" + index}
          job={job}
          disabled={disabled}
          index={index}
          publicUrl={node.getAttribute("data-public-url") ?? ""}
          onOpen={onOpen}
          onRemove={() => onChange(removeInline(value, index))}
        />
      );
    };
    return Array.from(template.content.childNodes, (node, index) => previewNode(node, index, inline));
  }, [value, editing, jobs, disabled, onOpen, onChange]);
  return (
    <div>
      <div className="body-toolbar">
        <div className="body-actions">
          <span>公众号正文</span>
          <Button tone="link" disabled={disabled} onClick={() => onOpen({ target: "image" })}>
            <ImagePlus size={15} />
            插入配图
          </Button>
          <Button tone="link" disabled={disabled} onClick={() => onOpen({ target: "video" })}>
            <Video size={15} />
            插入视频
          </Button>
        </div>
        <div className="segmented editor-tabs">
          <button aria-pressed={!editing} onClick={() => setEditing(false)}>
            <Eye size={14} />
            预览
          </button>
          <button aria-pressed={editing} onClick={() => setEditing(true)}>
            <Code2 size={14} />
            编辑 HTML
          </button>
        </div>
      </div>
      {editing ? (
        <textarea
          aria-label="公众号正文（HTML）"
          className="control font-mono"
          rows={16}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <article className="article-preview" aria-label="正文预览">
          {value.trim() ? content : "暂无正文"}
        </article>
      )}
    </div>
  );
}

function Editor({
  draft,
  edits,
  setForm,
}: {
  draft: any;
  edits?: Edits;
  setForm: (next?: Edits) => void;
}) {
  const client = useQueryClient();
  const media = useDraftMedia(draft.id);
  const [selection, setSelection] = useState<MediaSelection>();
  const form = edits ?? {
    title: draft.title,
    digest: draft.digest,
    content_html: draft.content_html,
    cover_job_id: draft.cover_job_id ?? null,
  };
  const dirty =
    form.cover_job_id !== (draft.cover_job_id ?? null) ||
    form.title !== draft.title ||
    form.digest !== draft.digest ||
    form.content_html !== draft.content_html;
  const saved = draft.status === "wechat_draft_created" && draft.has_wechat_copy;
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: api.accounts });
  const candidates =
    accounts.data?.filter(
      (a) =>
        a.platform === "wechat" &&
        a.owner_id === draft.owner_id &&
        (!draft.account_id || a.id === draft.account_id),
    ) ?? [];
  const [targetId, setTargetId] = useState<number>();
  const target =
    candidates.find((a) => a.id === targetId) ?? (candidates.length === 1 ? candidates[0] : undefined);
  const refresh = async () => {
    await Promise.all(
      ["drafts", "dashboard", "/drafts/" + draft.id + "/history", "/calendar"].map((key) =>
        client.invalidateQueries({ queryKey: [key] }),
      ),
    );
  };
  const save = useMutation({
    mutationFn: (fields: Edits) => api.updateDraft(draft.id, fields),
    onSuccess: async () => {
      await refresh();
      setForm();
    },
  });
  const create = useMutation({
    mutationFn: () => api.wechatDraft(draft.id, target.id),
    onSettled: refresh,
  });
  const pending = save.isPending || create.isPending;
  const checks = [
    ["标题长度", draft.validation?.title_ok],
    ["正文长度", draft.validation?.content_ok],
    ["段落结构", draft.validation?.has_h2],
    ["风险词", !draft.validation?.risk_flags?.length],
  ] as const;
  return (
    <Card className="draft-editor">
      <div className="toolbar editor-toolbar">
        <div className="flex flex-wrap items-center gap-2">
          <DraftStatus status={draft.status} />
          <span className="text-[13px] text-muted">
            {goalLabels[draft.content_goal]} · {draft.style_template}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            tone="secondary"
            onClick={() => save.mutate(form)}
            disabled={!dirty || pending || !form.title.trim()}
            pending={save.isPending}
          >
            <Save size={15} />
            {save.isSuccess && !dirty ? "已保存" : "保存修改"}
          </Button>
          {!saved && candidates.length > 1 && (
            <select
              className="control w-auto"
              aria-label="目标公众号"
              value={target?.id ?? ""}
              onChange={(e) => setTargetId(Number(e.target.value))}
            >
              <option value="">选择公众号</option>
              {candidates.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.handle || a.name}
                </option>
              ))}
            </select>
          )}
          <Button
            onClick={() => create.mutate()}
            disabled={saved || dirty || pending || !target}
            pending={create.isPending}
          >
            <FileCheck2 size={15} />
            {saved ? "已创建草稿" : draft.has_wechat_copy ? "创建新版公众号草稿" : "创建公众号草稿"}
          </Button>
        </div>
      </div>
      <div className="panel-body">
        {!saved &&
          !accounts.isPending &&
          (!candidates.length || (target && !target.config.has_app_secret)) && (
            <p className="mb-3 text-sm text-muted">
              提交前请
              <Link className="text-link" to="/accounts">
                接入微信公众号
              </Link>
              ，并为文章设置封面。
            </p>
          )}
        <Notice error={save.error || create.error || media.error || accounts.error}>
          {dirty
            ? "有未保存的修改，请先保存再创建公众号草稿。"
            : draft.has_wechat_copy && !saved
              ? "已在本地修改。再次提交将创建一份新草稿，保留原稿。"
              : create.isSuccess && saved
                ? "已创建公众号草稿，尚未发布。"
                : null}
        </Notice>
        <Editorial key={draft.id} draft={draft} disabled={pending || dirty} />
        <div className="editor-layout">
          <div className="editor-content">
            <Field label="标题" className="headline-field">
              <textarea
                className="draft-headline"
                rows={2}
                placeholder="请输入文章标题"
                value={form.title}
                disabled={pending}
                onChange={(e) => setForm({ ...form, title: e.target.value.replace(/[\r\n]+/g, "") })}
              />
            </Field>
            <div className="cover-digest">
              <ArticleCover
                coverId={form.cover_job_id}
                job={media.data?.find((item) => item.id === form.cover_job_id)}
                disabled={pending}
                onOpen={() =>
                  setSelection({ target: "cover", currentId: form.cover_job_id ?? undefined })
                }
                onRemove={() => setForm({ ...form, cover_job_id: null })}
              />
              <Field label="摘要" className="draft-digest">
                <textarea
                  className="control"
                  rows={3}
                  value={form.digest}
                  disabled={pending}
                  onChange={(e) => setForm({ ...form, digest: e.target.value })}
                />
              </Field>
            </div>
            <ArticleBody
              value={form.content_html}
              disabled={pending}
              jobs={media.data ?? []}
              onOpen={setSelection}
              onChange={(content_html) => setForm({ ...form, content_html })}
            />
          </div>
          <aside className="editor-aside">
            <h3>稿件检查</h3>
            {draft.validation?.model && (
              <p className="break-all text-xs text-muted">
                {draft.validation.model} · {draft.validation.total_tokens?.toLocaleString()} tokens
              </p>
            )}
            {checks.map(([label, ok]) => (
              <div key={label} className="flex items-center justify-between gap-2">
                <span>{label}</span>
                <span className={ok ? "text-brand" : "text-amber-700"}>{ok ? "通过" : "需检查"}</span>
              </div>
            ))}
            {!!draft.deai_notes?.length && (
              <>
                <h3>润色记录</h3>
                {draft.deai_notes.map((note: string, i: number) => (
                  <p key={i} className="flex gap-1.5">
                    <Check size={14} className="mt-1 text-brand" />
                    {note}
                  </p>
                ))}
              </>
            )}
          </aside>
        </div>
      </div>
      {selection && (
        <MediaDialog
          selection={selection}
          form={form}
          draftId={draft.id}
          dirty={dirty}
          close={() => setSelection(undefined)}
          onApply={async (fields) => {
            await save.mutateAsync(fields);
          }}
        />
      )}
    </Card>
  );
}

export default function Drafts() {
  const drafts = useQuery({ queryKey: ["drafts"], queryFn: api.drafts, refetchOnMount: "always" });
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const switcher = useRef<HTMLButtonElement>(null);
  const [edits, setEdits] = useState<Record<number, Edits | undefined>>({});
  const status = params.get("status") ?? "";
  const rows = (drafts.data ?? []).filter(
    (d) =>
      (!status || d.status === status) && d.title.toLowerCase().includes(text.trim().toLowerCase()),
  );
  const selected = rows.find((d) => String(d.id) === params.get("id")) ?? rows[0];
  return (
    <QueryState query={drafts}>
      <div className={cn("drafts-page", selected && "with-drafts")}>
        <Card className={cn("draft-browser", !!selected && !listOpen && "queue-collapsed")}>
          {selected && (
            <button
              type="button"
              className="queue-toggle"
              ref={switcher}
              aria-expanded={listOpen}
              aria-controls="draft-selector"
              onClick={() => setListOpen(!listOpen)}
            >
              <List size={17} />
              <span>{listOpen ? "收起稿件列表" : "切换稿件"}</span>
              <span className="ml-auto text-muted">{rows.length} 篇</span>
              <ChevronDown size={16} />
            </button>
          )}
          <div id="draft-selector">
            <CardHeader
              title={
                <>
                  稿件列表 <span className="list-count numeric">{rows.length}</span>
                </>
              }
              action={
                <select
                  aria-label="稿件状态"
                  className="control w-auto"
                  value={status}
                  onChange={(e) => setParams(e.target.value ? { status: e.target.value } : {})}
                >
                  <option value="">全部状态</option>
                  <option value="review">待审核</option>
                  <option value="wechat_draft_created">已存公众号</option>
                </select>
              }
            />
            {!!drafts.data?.length && (
              <div className="panel-body pt-0 pb-3">
                <label className="search-input w-full">
                  <Search size={15} />
                  <input
                    type="search"
                    placeholder="搜索稿件"
                    aria-label="搜索稿件"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                  />
                </label>
              </div>
            )}
            {rows.length ? (
              <div className="draft-queue">
                {rows.map((d) => (
                  <button
                    key={d.id}
                    aria-pressed={selected?.id === d.id}
                    onClick={() => {
                      setParams(status ? { id: d.id, status } : { id: d.id }, { replace: true });
                      setListOpen(false);
                      switcher.current?.focus({ preventScroll: true });
                    }}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                      <DraftStatus status={d.status} />
                      {formatDate(d.updated_at)}
                    </span>
                    <strong className="mt-2 line-clamp-2 font-semibold leading-relaxed">
                      {d.title}
                    </strong>
                    <span className="mt-1 block text-xs text-muted">
                      {goalLabels[d.content_goal] ?? d.content_goal} · {d.style_template}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <Empty
                icon={FileText}
                title={drafts.data?.length ? "没有匹配的稿件" : "暂无文章草稿"}
                note={
                  drafts.data?.length
                    ? "换个关键词或调整稿件状态。"
                    : "选择热点生成文章后，可在稿件中制作公众号封面、插入配图或视频。"
                }
                action={
                  drafts.data?.length ? (
                    <Button
                      tone="secondary"
                      onClick={() => {
                        setText("");
                        setParams({});
                      }}
                    >
                      清除筛选
                    </Button>
                  ) : (
                    <Link className="btn btn-primary" to="/hotspots">
                      选择热点
                    </Link>
                  )
                }
              />
            )}
          </div>
        </Card>
        {selected && (
          <Editor
            key={selected.id}
            draft={selected}
            edits={edits[selected.id]}
            setForm={(next) => setEdits((previous) => ({ ...previous, [selected.id]: next }))}
          />
        )}
      </div>
    </QueryState>
  );
}
