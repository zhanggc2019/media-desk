import { useState, useEffect, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api, request } from "../lib/api";
import { useAction, useDesk, change } from "../lib/studio";
import { Badge, Button, Card, CardHeader, Field, Input, Modal, Notice, QueryState } from "./ui";

const tokenKey = "media_desk_token";
function switchSession(token?: string) {
  if (token) localStorage.setItem(tokenKey, token);
  else localStorage.removeItem(tokenKey);
  window.location.replace("/");
}
function Login({ close }: { close?: () => void }) {
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: () =>
      request<{ token: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password }),
      }),
    onSuccess: (r) => switchSession(r.token),
  });
  return (
    <form
      className="flow-stack"
      onSubmit={(e) => {
        e.preventDefault();
        login.mutate();
      }}
    >
      <Field label="邮箱">
        <Input
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="密码">
        <Input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <Notice error={login.error} />
      <div className="form-actions">
        {close && (
          <Button tone="secondary" onClick={close}>
            取消
          </Button>
        )}
        <Button type="submit" pending={login.isPending}>
          登录工作台
        </Button>
      </div>
    </form>
  );
}
export function Session({ children }: { children: ReactNode }) {
  const [expired, set] = useState(false);
  const user = useQuery({ queryKey: ["me"], queryFn: api.me, retry: false });
  useEffect(() => {
    const expire = () => set(true);
    const storage = (ev: StorageEvent) => {
      if (ev.key === tokenKey) window.location.reload();
    };
    window.addEventListener("desk-login", expire);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("desk-login", expire);
      window.removeEventListener("storage", storage);
    };
  }, []);
  if (expired || user.error?.message === "请先登录" || user.error?.message === "登录已失效")
    return (
      <div className="login-layout">
        <Card>
          <CardHeader title="登录 Media Desk" note="使用工作区成员邮箱和密码登录。" />
          <div className="panel-body pt-0">
            <Login />
          </div>
        </Card>
      </div>
    );
  return <QueryState query={user}>{children}</QueryState>;
}
function Join({ close }: { close: () => void }) {
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState("");
  const add = useAction(
    () => change("/members", { name: name.trim(), email: email.trim(), password }),
    close,
  );
  return (
    <Modal title="添加普通成员" onClose={close}>
      <form
        className="flow-stack"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="成员姓名">
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="登录邮箱">
          <Input
            type="email"
            autoComplete="off"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="登录密码">
          <Input
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <p className="hint">
          创建后所有人都需要登录。共享领域与模型配置，账号、选题、素材、任务和复盘按成员隔离。
        </p>
        <Notice error={add.error} />
        <div className="form-actions">
          <Button pending={add.isPending} type="submit">
            创建成员
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function DomainForm({ close }: { close: () => void }) {
  const [name, setName] = useState(""),
    [terms, setTerms] = useState(""),
    [excluded, setExcluded] = useState(""),
    [audience, setAudience] = useState("");
  const split = (v: string) =>
    v
      .split(/[,，\n]/)
      .map((x) => x.trim())
      .filter(Boolean);
  const add = useAction(
    () =>
      change("/domains", {
        name: name.trim(),
        slug: "domain-" + Date.now(),
        keywords: split(terms),
        exclude_keywords: split(excluded),
        audience,
      }),
    close,
  );
  return (
    <Modal title="添加选题领域" onClose={close}>
      <form
        className="flow-stack"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="领域名称">
          <Input maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="核心读者">
          <Input value={audience} onChange={(e) => setAudience(e.target.value)} />
        </Field>
        <Field label="相关关键词（逗号分隔）">
          <Input required value={terms} onChange={(e) => setTerms(e.target.value)} />
        </Field>
        <Field label="排除词（逗号分隔）">
          <Input value={excluded} onChange={(e) => setExcluded(e.target.value)} />
        </Field>
        <p className="hint">
          每个来源绑定一个领域，相关词用于计算热度，包含排除词的报道会被过滤。需限定命中关键词时，可在来源监控中设置。
        </p>
        <Notice error={add.error} />
        <div className="form-actions">
          <Button pending={add.isPending} type="submit" disabled={!name.trim() || !split(terms).length}>
            添加领域
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function WorkspaceControls({ admin }: { admin: boolean }) {
  const members = useDesk<any[]>(admin ? "/members" : "");
  const domains = useQuery({ queryKey: ["domains"], queryFn: api.domains });
  const [view, set] = useState("");
  const close = () => set("");
  const signed = !!localStorage.getItem(tokenKey);
  return (
    <>
      <Card>
        <CardHeader
          title={admin ? "工作区成员" : "登录管理"}
          action={
            admin && (
              <Button tone="link" onClick={() => set(signed ? "add" : "login")}>
                {signed ? "添加成员" : "登录后添加成员"}
              </Button>
            )
          }
        />
        {admin && (
          <QueryState query={members}>
            {members.data?.map((m) => (
              <div key={m.id} className="list-row">
                <div className="min-w-0 flex-1">
                  <h3>
                    {m.name}
                    <Badge>{m.role === "admin" ? "管理员" : "成员"}</Badge>
                  </h3>
                  <p className="truncate">{m.email}</p>
                </div>
              </div>
            ))}
          </QueryState>
        )}
        <div className="panel-foot tool-row">
          {signed ? (
            <Button tone="link" onClick={() => switchSession()}>
              退出登录
            </Button>
          ) : (
            <span>当前为单人本地模式</span>
          )}
          <Button tone="link" onClick={() => set("login")}>
            切换登录
          </Button>
        </div>
      </Card>
      <Card>
        <CardHeader
          title="选题领域"
          action={
            admin && (
              <Button tone="link" onClick={() => set("domain")}>
                添加领域
              </Button>
            )
          }
        />
        <QueryState query={domains}>
          {domains.data?.map((d) => (
            <div key={d.id} className="list-row">
              <div className="min-w-0">
                <h3>{d.name}</h3>
                <p>{d.keywords.join("、")}</p>
              </div>
            </div>
          ))}
        </QueryState>
      </Card>
      {view === "login" && (
        <Modal title="登录工作区" onClose={close}>
          <Login close={close} />
        </Modal>
      )}
      {view === "add" && <Join close={close} />}
      {view === "domain" && <DomainForm close={close} />}
    </>
  );
}
