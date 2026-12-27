import { change, useAction, useDesk } from "../lib/studio";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, LoaderCircle, RefreshCw, Upload, Video, X } from "lucide-react";
import { api, type MediaJob, type MediaTarget } from "../lib/api";
import { modelCategory } from "../lib/modelCategories";
import { formatDate } from "../lib/utils";
import { Badge, Button, Field, Input, Modal, Notice } from "./ui";

export type DraftFields = {
  title: string;
  digest: string;
  content_html: string;
  cover_job_id: number | null;
};
export type MediaSelection = {
  target: MediaTarget;
  replaceIndex?: number;
  currentId?: number;
  publicUrl?: string;
};

const targets = { cover: "公众号封面", image: "正文配图", video: "正文视频" };
const mediaSelector = "img[data-media-job],video[data-media-job]";

export function useDraftMedia(draftId: number) {
  return useQuery({
    queryKey: ["draft-media", draftId],
    queryFn: () => api.mediaJobs(draftId),
    refetchInterval: (query) => (query.state.data?.some((j) => j.status === "running") ? 2500 : false),
  });
}

function parse(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template;
}

function paragraphs(template: HTMLTemplateElement) {
  return [...template.content.querySelectorAll("p")].filter((p) => p.textContent?.trim());
}

export function removeInline(html: string, index: number) {
  const template = parse(html);
  template.content.querySelectorAll(mediaSelector)[index]?.remove();
  return template.innerHTML;
}

function placeMedia(
  form: DraftFields,
  selection: MediaSelection,
  job: MediaJob,
  position: string,
  publicUrl: string,
): DraftFields {
  if (selection.target === "cover") return { ...form, cover_job_id: job.id };
  const template = parse(form.content_html);
  const isVideo = selection.target === "video";
  const element = document.createElement(isVideo ? "video" : "img");
  element.dataset.mediaJob = String(job.id);
  if (isVideo) {
    element.setAttribute("controls", "");
    if (publicUrl.trim()) element.dataset.publicUrl = publicUrl.trim();
  } else {
    element.setAttribute("alt", "文章配图");
  }
  if (selection.replaceIndex !== undefined) {
    const previous = template.content.querySelectorAll(mediaSelector)[selection.replaceIndex];
    if (!previous) throw new Error("正文已变化，请重新选择插入位置");
    previous.replaceWith(element);
  } else if (position === "start") {
    template.content.prepend(element);
  } else if (position === "end") {
    template.content.append(element);
  } else {
    const paragraph = paragraphs(template)[Number(position)];
    if (!paragraph) throw new Error("正文段落已变化，请重新选择位置");
    paragraph.after(element);
  }
  return { ...form, content_html: template.innerHTML };
}

function StoredMedia({ job, thumbnail }: { job: MediaJob; thumbnail: boolean }) {
  const blob = useQuery({
    queryKey: ["media-file", job.draft_id, job.id],
    queryFn: ({ signal }) => api.mediaContent(job.id, signal),
    staleTime: Infinity,
    gcTime: 15000,
  });
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob.data) return;
    const next = URL.createObjectURL(blob.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob.data]);
  if (blob.error)
    return (
      <span className="media-info">
        素材加载失败
        {!thumbnail && (
          <Button tone="link" onClick={() => blob.refetch()}>
            重试
          </Button>
        )}
      </span>
    );
  if (!url)
    return (
      <span className="media-info">
        <LoaderCircle className="animate-spin" size={18} />
        读取素材
      </span>
    );
  return job.asset_type === "image" ? (
    <img src={url} alt={targets[job.result.placement === "cover" ? "cover" : "image"]} />
  ) : (
    <video playsInline controls preload="metadata" src={url} aria-label="正文视频" />
  );
}

function MediaPreview({ job, thumbnail = false }: { job?: MediaJob; thumbnail?: boolean }) {
  if (!job) return <span className="media-info">暂时无法读取该素材</span>;
  if (job.status === "running")
    return (
      <span className="media-info" role="status">
        <LoaderCircle size={18} className="animate-spin" />
        正在生成，可关闭窗口稍后查看
      </span>
    );
  if (job.status === "submitted")
    return <span className="media-info">供应商已接收任务，请稍后查询进度</span>;
  if (job.status === "failed")
    return <span className="media-info text-red-700">{job.error || "生成失败"}</span>;
  return <StoredMedia key={job.id} job={job} thumbnail={thumbnail} />;
}

export function ArticleCover({
  job,
  coverId,
  onOpen,
  onRemove,
  disabled,
}: {
  job?: MediaJob;
  coverId: number | null;
  onOpen: () => void;
  onRemove: () => void;
  disabled: boolean;
}) {
  return (
    <div className="article-cover">
      <div className="cover-label">
        <span>公众号封面</span>
        {coverId ? (
          <button type="button" disabled={disabled} aria-label="移除封面" onClick={onRemove}>
            移除
          </button>
        ) : (
          <span>2.35 : 1</span>
        )}
      </div>
      <button
        type="button"
        className="cover-view"
        disabled={disabled}
        onClick={onOpen}
        aria-label={coverId ? "更换公众号封面" : "生成公众号封面"}
      >
        {coverId ? (
          <>
            <MediaPreview job={job} thumbnail />
            <span className="cover-change">更换封面</span>
          </>
        ) : (
          <>
            <ImagePlus size={20} />
            <span>生成封面图</span>
            <small>或上传图片</small>
          </>
        )}
      </button>
    </div>
  );
}

export function InlineMedia({
  job,
  index,
  onOpen,
  onRemove,
  disabled,
  publicUrl,
}: {
  job?: MediaJob;
  index: number;
  disabled: boolean;
  publicUrl?: string;
  onOpen: (selection: MediaSelection) => void;
  onRemove: () => void;
}) {
  const isVideo = job?.asset_type === "video";
  return (
    <span className="inline-media">
      <span className="media-preview">
        <MediaPreview job={job} />
      </span>
      <span className="media-caption">
        <span>
          {isVideo ? (publicUrl ? "公众号草稿使用视频链接" : "公众号草稿需要公开视频链接") : "正文配图"}
        </span>
        {job && (
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onOpen({ target: job.asset_type, currentId: job.id, replaceIndex: index, publicUrl })
            }
          >
            {isVideo ? "编辑视频" : "更换配图"}
          </button>
        )}
        <button type="button" disabled={disabled} onClick={onRemove}>
          <X size={13} />
          移除
        </button>
      </span>
    </span>
  );
}

function promptFor(target: MediaTarget, form: DraftFields, paragraph?: string) {
  const instructions = {
    cover:
      "为微信公众号文章设计横版封面，宽高比 2.35:1。核心主体居中，关键元素避开裁切区域。用真实场景表达主题，构图简洁，不添加文字或水印。",
    image:
      "为下文绘制一张横版配图。表现文中的关键场景或概念，自然光，简洁的编辑摄影风格，不添加文字或水印。",
    video:
      "为下文制作一段横版短视频，镜头缓慢推进，用连贯的场景展示文章中的具体情境，无字幕、无水印、无配乐。",
  };
  return [
    instructions[target],
    "文章标题：" + form.title,
    form.digest && "摘要：" + form.digest.slice(0, 350),
    paragraph && "相关段落：" + paragraph.slice(0, 400),
  ]
    .filter(Boolean)
    .join("\n");
}

export function MediaDialog({
  selection,
  draftId,
  form,
  dirty,
  onApply,
  close,
}: {
  selection: MediaSelection;
  draftId: number;
  form: DraftFields;
  dirty: boolean;
  onApply: (fields: DraftFields) => Promise<void>;
  close: () => void;
}) {
  const { target } = selection;
  const video = target === "video";
  const cover = target === "cover";
  const kind = video ? "video" : "image";
  const placement = cover ? "cover" : "body";
  const client = useQueryClient();
  const jobs = useDraftMedia(draftId);
  const editorial = useDesk("/drafts/" + draftId + "/history");
  const history = (jobs.data ?? []).filter(
    (job) => job.asset_type === kind && job.result.placement === placement,
  );
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const available = (providers.data ?? [])
    .filter((p) => p.kind === kind && p.enabled)
    .sort((a, b) => Number(b.has_api_key) - Number(a.has_api_key) || a.id - b.id);
  const [providerId, setProviderId] = useState<number>();
  const provider = available.find((p) => p.id === providerId) ?? available[0];
  const [current, setCurrent] = useState(selection.currentId);
  const selected = history.find((j) => j.id === current) ?? history[0];
  const [publicUrl, setPublicUrl] = useState(selection.publicUrl ?? "");
  const upload = useRef<HTMLInputElement>(null);
  const parts = useMemo(
    () => paragraphs(parse(form.content_html)).map((p) => p.textContent?.trim() ?? ""),
    [form.content_html],
  );
  const [position, setPosition] = useState(() => {
    if (selection.replaceIndex !== undefined) {
      const template = parse(form.content_html);
      const previous = template.content.querySelectorAll(mediaSelector)[selection.replaceIndex];
      if (previous) {
        const before = paragraphs(template).filter(
          (p) => p.compareDocumentPosition(previous) & Node.DOCUMENT_POSITION_FOLLOWING,
        );
        return before.length ? String(before.length - 1) : "start";
      }
    }
    return parts.length ? "0" : "end";
  });
  const context = cover
    ? undefined
    : (parts[Number(position)] ?? (position === "end" ? parts[parts.length - 1] : parts[0]));
  const [customPrompt, setPrompt] = useState<string>();
  const prompt =
    customPrompt ??
    [promptFor(target, form, context), cover ? editorial.data?.cover_guide : ""]
      .filter(Boolean)
      .join("\n");
  const request = useMutation({
    mutationFn: ({ file, refreshId }: { file?: File; refreshId?: number }) => {
      if (refreshId) return api.refreshMedia(refreshId);
      if (file) return api.uploadMedia(draftId, target, file);
      return api.generateMedia({
        draft_id: draftId,
        asset_type: kind,
        placement,
        prompt: prompt.trim(),
        provider_id: provider?.id,
      });
    },
    onSuccess: async (job) => {
      setCurrent(job.id);
      if (job.id !== selected?.id) setPublicUrl("");
      await client.invalidateQueries({ queryKey: ["draft-media", draftId] });
    },
  });
  const apply = useMutation({
    mutationFn: async () => {
      if (!selected || selected.status !== "completed") return;
      await onApply(placeMedia(form, selection, selected, position, publicUrl));
    },
    onSuccess: close,
  });
  const busy = request.isPending || apply.isPending;
  const button = cover ? "生成封面图" : video ? "生成视频" : "生成配图";
  const applyText = cover
    ? "设为封面并保存"
    : selection.replaceIndex !== undefined
      ? "更新并保存"
      : "插入正文并保存";
  return (
    <Modal title={targets[target]} onClose={close}>
      <form
        className="media-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && selected?.status === "completed") apply.mutate();
        }}
      >
        <p className="truncate text-[13px] text-muted" title={form.title}>
          {form.title}
        </p>
        {!cover && selection.replaceIndex === undefined && (
          <Field label="插入位置">
            <select className="control" value={position} onChange={(e) => setPosition(e.target.value)}>
              <option value="start">正文开头</option>
              {parts.map((text, index) => (
                <option key={index} value={index}>
                  第 {index + 1} 段后 · {text.slice(0, 22)}
                </option>
              ))}
              <option value="end">正文末尾</option>
            </select>
          </Field>
        )}
        <Library
          draftId={draftId}
          kind={kind}
          placement={placement}
          choose={(id) => {
            setCurrent(id);
            setPublicUrl("");
          }}
        />
        {video && editorial.data?.editions[0]?.script && (
          <Button
            tone="link"
            onClick={() => setPrompt(editorial.data.editions[0].script.slice(0, 4000))}
          >
            用已保存脚本填写画面描述（最多 4000 字）
          </Button>
        )}
        <Field label="画面描述">
          <textarea
            className="control"
            maxLength={4000}
            value={prompt}
            rows={4}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </Field>
        <div className="media-options">
          <Field label={modelCategory(kind).name}>
            <select
              title={provider?.default_model}
              className="control"
              disabled={busy || !available.length}
              value={provider?.id ?? ""}
              onChange={(e) => setProviderId(Number(e.target.value))}
            >
              {!available.length && <option value="">暂无可用模型</option>}
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.default_model ? " · " + p.default_model : ""}
                  {!p.has_api_key ? " · 未配置" : ""}
                </option>
              ))}
            </select>
          </Field>
          <input
            ref={upload}
            hidden
            type="file"
            accept={video ? "video/mp4,video/webm" : "image/jpeg,image/webp,image/png"}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) request.mutate({ file });
              e.target.value = "";
            }}
          />
          <Button tone="secondary" disabled={busy} onClick={() => upload.current?.click()}>
            <Upload size={14} />
            上传{video ? "视频" : "图片"}
          </Button>
          <Button
            pending={request.isPending}
            disabled={
              !provider?.has_api_key ||
              !provider.default_model ||
              !provider.base_url ||
              !prompt.trim() ||
              busy ||
              providers.isPending ||
              !!providers.error ||
              history.some((j) => j.status === "running")
            }
            onClick={() => request.mutate({})}
          >
            {button}
          </Button>
        </div>
        <p className="media-hint">
          {!provider?.has_api_key && !providers.isPending && (
            <>
              请先
              <a className="text-link" href={"/settings?model=" + kind}>
                配置{modelCategory(kind).name}
              </a>
              ，或直接上传文件。
            </>
          )}
          {cover ? "封面将居中裁切为 2.35:1。" : ""}
          {video ? "支持 MP4、WebM，最大 32 MB。" : "支持 JPG、PNG、WebP，最大 12 MB。"}
        </p>
        <Notice error={request.error || providers.error || jobs.error || apply.error} />
        {selected && (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="shrink-0 text-[13px] font-medium">本篇记录</span>
              <select
                className="control"
                aria-label="本篇素材记录"
                disabled={busy}
                value={selected.id}
                onChange={(e) => {
                  setCurrent(Number(e.target.value));
                  setPublicUrl("");
                }}
              >
                {history.map((j) => (
                  <option value={j.id} key={j.id}>
                    #{j.id} · {j.result.provider} · {formatDate(j.created_at)}
                  </option>
                ))}
              </select>
            </div>
            <div className={"media-preview dialog-preview" + (cover ? " cover-crop" : "")}>
              <MediaPreview job={selected} />
            </div>
            {selected.status === "submitted" && (
              <Button
                disabled={busy}
                tone="secondary"
                onClick={() => request.mutate({ refreshId: selected.id })}
              >
                <RefreshCw size={14} />
                查询进度
              </Button>
            )}
            {video && selected.status === "completed" && (
              <>
                <Field label="视频公开链接（选填）">
                  <Input
                    type="url"
                    pattern="https://.+"
                    value={publicUrl}
                    onChange={(e) => setPublicUrl(e.target.value)}
                    placeholder="https://"
                  />
                </Field>
                <p className="media-hint">
                  工作台内可播放原视频。提交真实公众号草稿时会使用此链接，未填写时将暂停提交。
                </p>
              </>
            )}
          </>
        )}
        {dirty && <p className="media-hint">采用素材时将一并保存当前文章的修改。</p>}
        <div className="form-actions">
          <Button tone="secondary" disabled={apply.isPending} onClick={close}>
            关闭
          </Button>
          <Button
            type="submit"
            pending={apply.isPending}
            disabled={busy || selected?.status !== "completed" || !form.title.trim()}
          >
            {applyText}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function Rights({ job }: { job: any }) {
  const [origin, setOrigin] = useState<string>(job.result.origin || "");
  const [share, setShare] = useState(job.result.rights === "account");
  const save = useAction(() =>
    change(
      "/media/jobs/" + job.id + "/rights",
      { origin, rights: share ? "account" : "draft" },
      "PATCH",
    ),
  );
  return (
    <details className="fold">
      <summary>
        来源与使用范围 · {job.result.rights === "account" ? "同账号可用" : "仅当前稿件"}
      </summary>
      <Input
        value={origin}
        placeholder="素材来源与授权说明"
        maxLength={300}
        onChange={(e) => setOrigin(e.target.value)}
      />
      {!job.result.source_job_id && (
        <label className="check-row">
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
          允许本账号的其他稿件复用
        </label>
      )}
      <Button tone="secondary" pending={save.isPending} onClick={() => save.mutate()}>
        保存范围
      </Button>
      <Notice error={save.error}>{save.isSuccess && "已保存"}</Notice>
    </details>
  );
}
function Library({
  draftId,
  kind,
  placement,
  choose,
}: {
  draftId: number;
  kind: string;
  placement: string;
  choose: (id: number) => void;
}) {
  const [open, toggle] = useState(false),
    [search, setSearch] = useState(""),
    [q, setQ] = useState("");
  const [id, pick] = useState(0),
    [ratio, setRatio] = useState("");
  const [x, setX] = useState(0.5),
    [y, setY] = useState(0.5);
  const path = "/drafts/" + draftId;
  const list = useDesk<any[]>(
    open ? path + "/library?kind=" + kind + "&q=" + encodeURIComponent(q) : "",
  );
  const item = list.data?.find((i) => i.id === id) || list.data?.[0];
  const apply = useAction(
    () => change(path + "/reuse", { job_id: item.id, placement, ratio, x, y }),
    (job) => {
      choose(job.id);
      toggle(false);
    },
  );
  const ratios: Record<string, string> = {
    wide: "公众号横版 2.35∶1",
    landscape: "横屏 16∶9",
    square: "方图 1∶1",
    portrait: "竖版 3∶4",
    story: "竖屏 9∶16",
  };
  return (
    <details open={open} onToggle={(e) => toggle(e.currentTarget.open)} className="fold">
      <summary>检索与复用素材{kind === "image" ? " · 裁切" : ""}</summary>
      {open && (
        <>
          <div className="line-item">
            <Input
              placeholder="标题、来源或画面描述"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  setQ(search);
                }
              }}
            />
            <Button tone="secondary" onClick={() => setQ(search)}>
              搜索
            </Button>
          </div>
          <Notice error={list.error || apply.error} />
          {!list.isPending && !item && (
            <p className="hint">没有可用素材。可上传文件或从同账号稿件授权复用。</p>
          )}
          {item && (
            <>
              <select
                className="control"
                aria-label="选择可用素材"
                value={item.id}
                onChange={(e) => pick(+e.target.value)}
              >
                {list.data?.map((m) => (
                  <option key={m.id} value={m.id}>
                    #{m.id} · {m.title} · {m.result.origin || m.result.provider}
                  </option>
                ))}
              </select>
              <div className="library-preview">
                <MediaPreview job={item} />
              </div>
              {item.draft_id === draftId ? (
                <Rights key={item.id} job={item} />
              ) : (
                <p className="hint">来源 · {item.result.origin || item.result.provider}</p>
              )}
              {kind === "image" && (
                <Field label="裁切比例">
                  <select className="control" value={ratio} onChange={(e) => setRatio(e.target.value)}>
                    <option value="">
                      {placement === "cover" && item.result.placement !== "cover"
                        ? "自动适配封面"
                        : "引用原图"}
                    </option>
                    {Object.entries(ratios).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {ratio && (
                <div className="form-grid">
                  <Field label="水平取景">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={x}
                      onChange={(e) => setX(+e.target.value)}
                    />
                  </Field>
                  <Field label="垂直取景">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={y}
                      onChange={(e) => setY(+e.target.value)}
                    />
                  </Field>
                </div>
              )}
              <Button pending={apply.isPending} tone="secondary" onClick={() => apply.mutate()}>
                {ratio ? "生成裁切版本" : "选用素材"}并预览
              </Button>
            </>
          )}
        </>
      )}
    </details>
  );
}
