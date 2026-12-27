import { useState } from "react";
import { Link } from "react-router-dom";
import { change, useAction, useDesk } from "../lib/studio";
import { formatDate } from "../lib/utils";
import { Remember } from "./Profiles";
import { Badge, Button, Field, Input, Modal, Notice } from "./ui";
import { ConfirmRelease } from "../pages/Reviews";

function paragraphs(v: any) {
  const fragment = document.createElement("template");
  fragment.innerHTML = v.content_html;
  for (const el of fragment.content.querySelectorAll("img,video"))
    el.replaceWith("【素材 #" + el.getAttribute("data-media-job") + "】");
  return [
    v.title,
    v.digest,
    ...Array.from(fragment.content.childNodes)
      .map((el) => el.textContent?.trim())
      .filter(Boolean),
    v.cover_job_id ? "封面 #" + v.cover_job_id : "未设置封面",
    v.script,
  ].filter(Boolean);
}
const deliveryLabel: Record<string, string> = {
  created: "已创建微信草稿",
  sending: "提交中",
  unknown: "需核对",
  failed: "失败",
};
const structureLabels: Record<string, string> = {
  question: "读者问题",
  hook: "开场",
  proof: "举证顺序",
  turn: "转折",
  ending: "结尾",
};
function Versions({ path, data, close }: { path: string; data: any; close: () => void }) {
  const [index, set] = useState(data.initial ? -1 : Math.min(1, data.editions.length - 1));
  const old = index === -1 ? data.initial : data.editions[index],
    v = data.editions[0];
  const restore = useAction(() => change(path + "/restore/" + old.id), close);
  const previous = paragraphs(old),
    current = paragraphs(v);
  return (
    <Modal title="版本对照" onClose={close}>
      <div className="work-wide flow-stack">
        {data.structure && (
          <details className="fold">
            <summary>范文结构拆解</summary>
            {Object.entries(structureLabels).map(([k, label]) => (
              <p key={k}>
                <strong>{label} · </strong>
                {data.structure[k]}
              </p>
            ))}
          </details>
        )}
        {index === 0 ? (
          <p className="hint">当前仅有版本 V{v.number}。保存修改后，可在这里对照两个版本。</p>
        ) : (
          <>
            <Field label="与当前版本比较">
              <select className="control" value={index} onChange={(e) => set(+e.target.value)}>
                {data.initial && <option value={-1}>润色前初稿</option>}
                {data.editions.map(
                  (e: any, i: number) =>
                    i > 0 && (
                      <option key={i} value={i}>
                        V{e.number} · {e.label} · {formatDate(e.created_at)}
                      </option>
                    ),
                )}
              </select>
            </Field>
            <div className="revision-columns">
              {[previous, current].map((lines, i) => (
                <div key={i}>
                  <strong>
                    {i ? "当前稿 V" + v.number : index === -1 ? "润色前初稿" : "历史稿 V" + old.number}
                  </strong>
                  {lines.map((s, j) => (
                    <p key={j} data-changed={!(i ? previous : current).includes(s)}>
                      {s}
                    </p>
                  ))}
                </div>
              ))}
            </div>
            <p className="hint">底色标记另一版本中没有的段落。恢复会新建本地版本，保留已有微信草稿。</p>
          </>
        )}
        {data.deliveries.map((d: any) => (
          <p key={d.id}>
            V{data.editions.find((e: any) => e.id === d.edition_id)?.number} · {deliveryLabel[d.status]}{" "}
            · {formatDate(d.updated_at)} {d.error}
          </p>
        ))}
        <Notice error={restore.error} />
        <div className="form-actions">
          <Button tone="secondary" onClick={close}>
            关闭
          </Button>
          {index > 0 && (
            <Button pending={restore.isPending} onClick={() => restore.mutate()}>
              恢复为新版本
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
function Script({ draft, path, close }: { draft: any; path: string; close: () => void }) {
  const [text, set] = useState<string>(draft.script || "");
  const generate = useAction(
    () => change(path + "/script"),
    (r) => set(r.script),
  );
  const save = useAction(() => change(path, { script: text }, "PATCH"), close);
  return (
    <Modal title="短视频脚本" onClose={close}>
      <div className="flow-stack">
        <p className="hint">根据当前稿件拟定镜头、时长、画面与口播。保存后可在正文视频中引用。</p>
        <textarea
          className="control"
          aria-label="视频脚本"
          rows={13}
          maxLength={12000}
          value={text}
          onChange={(e) => set(e.target.value)}
        />
        <Notice error={generate.error || save.error} />
        <div className="form-actions">
          <Button
            tone="secondary"
            pending={generate.isPending}
            disabled={save.isPending}
            onClick={() => generate.mutate()}
          >
            {text ? "重新生成并替换" : "从文章生成"}
          </Button>
          <Button
            pending={save.isPending}
            disabled={generate.isPending || text === (draft.script || "")}
            onClick={() => save.mutate()}
          >
            保存脚本
          </Button>
        </div>
      </div>
    </Modal>
  );
}
function Reconcile({ path }: { path: string }) {
  const [id, set] = useState(""),
    [absent, confirm] = useState(false);
  const verify = useAction(() =>
    change(path + "/reconcile", { media_id: id.trim(), confirm_absent: absent && !id }),
  );
  return (
    <div className="warning-list flow-stack">
      <strong>微信提交结果不明确，请先核对，避免产生重复稿件。</strong>
      <Input
        value={id}
        placeholder="可选，输入微信草稿 media_id 精确核对"
        onChange={(e) => {
          set(e.target.value);
          confirm(false);
        }}
      />
      {!id && verify.data?.status === "unknown" && (
        <label className="check-row">
          <input type="checkbox" checked={absent} onChange={(e) => confirm(e.target.checked)} />
          已检查微信完整草稿箱，确认没有该稿件
        </label>
      )}
      <Button tone="secondary" pending={verify.isPending} onClick={() => verify.mutate()}>
        {absent ? "再次核对，未找到时允许重试" : "核对微信草稿"}
      </Button>
      <Notice error={verify.error}>{verify.data?.message}</Notice>
    </div>
  );
}
export default function Editorial({ draft, disabled }: { draft: any; disabled: boolean }) {
  const path = "/drafts/" + draft.id;
  const [view, set] = useState("");
  const history = useDesk(path + "/history");
  const data = history.data;
  const close = () => set("");
  const unknown = data?.deliveries.some(
    (d: any) => d.status === "unknown" || (d.status === "sending" && d.stale),
  );
  return (
    <div className="editor-tools flow-stack">
      <div className="tool-row">
        {data?.editions.length > 0 && <Badge>V{data.editions[0].number}</Badge>}
        {data?.run_id && (
          <Link className="text-link" to={"/plans?task=" + data.run_id}>
            策划记录
          </Link>
        )}
        <Button tone="ghost" disabled={!data || disabled} onClick={() => set("versions")}>
          版本对照
        </Button>
        <Button tone="ghost" disabled={disabled} onClick={() => set("script")}>
          短视频脚本
        </Button>
        {draft.account_id && (
          <Button tone="ghost" disabled={disabled} onClick={() => set("remember")}>
            写作偏好
          </Button>
        )}
        <Button tone="secondary" disabled={!data || disabled} onClick={() => set("published")}>
          登记发布
        </Button>
      </div>
      <Notice error={history.error} />
      {!!draft.validation?.risk_flags?.length && (
        <div className="warning-list">
          {draft.validation.risk_flags.map((v: string, i: number) => (
            <p key={i}>{v}</p>
          ))}
        </div>
      )}
      {unknown && <Reconcile path={path} />}
      {view === "versions" && <Versions path={path} data={data} close={close} />}
      {view === "script" && <Script draft={draft} path={path} close={close} />}
      {view === "remember" && (
        <Modal title="从这篇稿件提取写作偏好" onClose={close}>
          <Remember id={draft.account_id} draft={draft.id} />
        </Modal>
      )}
      {view === "published" && <ConfirmRelease draft={draft} versions={data.editions} close={close} />}
    </div>
  );
}
