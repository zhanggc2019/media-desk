import { WorkspaceControls } from "../components/Workspace";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Tabs } from "@base-ui/react/tabs";
import { useSearchParams } from "react-router-dom";
import { Pencil, UsersRound, CircleUserRound, RefreshCw } from "lucide-react";
import { api, type ModelProvider } from "../lib/api";
import { modelCategories, modelCategory, otherCategory } from "../lib/modelCategories";
import { platformNames } from "../lib/utils";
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

function EditProvider({ provider, close }: { provider: ModelProvider; close: () => void }) {
  const client = useQueryClient();
  const [url, setUrl] = useState(provider.base_url);
  const [model, setModel] = useState(provider.default_model);
  const [key, setKey] = useState("");
  const [enabled, setEnabled] = useState(provider.enabled);
  const [endpoint, setEndpoint] = useState(provider.config?.endpoint ?? "");
  const [statusPath, setStatusPath] = useState(provider.config?.status_endpoint ?? "");
  const media = provider.kind === "video" || provider.kind === "image";
  const [preferred, setPreferred] = useState(provider.config.preferred === true);
  const [custom, setCustom] = useState(false);
  const changedUrl = url.trim().replace(/\/+$/, "") !== provider.base_url.replace(/\/+$/, "");
  const hasKey = !!key.trim() || (provider.has_api_key && !changedUrl);
  const discover = useMutation({
    mutationFn: () => api.providerModels(provider.id, key.trim()),
    onSuccess: ({ models }) => {
      setCustom(false);
      if (!model) setModel(models[0]);
    },
  });
  const options = changedUrl ? [] : (discover.data?.models ?? provider.model_options ?? []);
  const fromAccount = !!discover.data || Array.isArray(provider.config.model_options);
  const manual = custom || !options.length || !options.includes(model);
  const save = useMutation({
    mutationFn: () =>
      api.updateProvider(provider.id, {
        base_url: url.trim(),
        default_model: model.trim(),
        enabled,
        ...(!media ? { preferred: preferred && enabled && hasKey } : {}),
        ...(discover.data && !changedUrl ? { model_options: discover.data.models } : {}),
        ...(media
          ? {
              config: {
                ...provider.config,
                endpoint: endpoint.trim(),
                status_endpoint: statusPath.trim(),
              },
            }
          : {}),
        ...(key.trim() ? { api_key: key.trim() } : {}),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["providers"] });
      close();
    },
  });
  return (
    <Modal title={"编辑" + modelCategory(provider.kind).name + " · " + provider.name} onClose={close}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="接口地址（Base URL）">
          <Input
            value={url}
            disabled={discover.isPending}
            onChange={(e) => {
              setUrl(e.target.value);
              discover.reset();
            }}
            placeholder="https://"
            type="url"
          />
        </Field>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <label htmlFor="provider-model" className="text-[13px] font-medium">
              {modelCategory(provider.kind).name}{" "}
              {options.length ? (
                <span className="font-normal text-muted">
                  · {fromAccount ? "接口列表" : "官方预设"} {options.length}
                </span>
              ) : null}
            </label>
            <Button
              tone="link"
              disabled={!hasKey || changedUrl || !url.trim() || save.isPending}
              pending={discover.isPending}
              onClick={() => discover.mutate()}
            >
              <RefreshCw size={13} />
              从接口刷新
            </Button>
          </div>
          {options.length > 0 && (
            <select
              id="provider-model"
              className="control"
              value={manual ? "" : model}
              disabled={discover.isPending}
              onChange={(e) => {
                setCustom(!e.target.value);
                if (e.target.value) setModel(e.target.value);
              }}
            >
              {options.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
              <option value="">手动填写模型 ID</option>
            </select>
          )}
          {manual && (
            <Input
              id={options.length ? "custom-model" : "provider-model"}
              aria-label="自定义模型 ID"
              placeholder="输入完整模型 ID"
              required
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          )}
          <p className="text-xs leading-5 text-muted" role="status">
            {changedUrl
              ? "修改接口地址后，请先保存配置，再刷新模型列表。"
              : !hasKey
                ? "填写该供应商的 API Key，即可获取账号可用的模型。"
                : discover.isSuccess
                  ? "模型列表已刷新，保存后生效。"
                  : "按当前密钥查询，若接口不支持列表查询，可手动填写模型 ID。"}
          </p>
          <Notice error={discover.error} />
        </div>
        {media && (
          <>
            <Field label="生成接口路径">
              <Input
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                placeholder={provider.kind === "image" ? "/images/generations" : "/videos/generations"}
              />
            </Field>
            <Field label="异步查询路径（选填，{id} 代表任务编号）">
              <Input
                value={statusPath}
                onChange={(e) => setStatusPath(e.target.value)}
                placeholder={endpoint + "/{id}"}
              />
            </Field>
          </>
        )}
        <Field label="API Key">
          <Input
            type="password"
            autoComplete="new-password"
            value={key}
            disabled={discover.isPending}
            onChange={(e) => {
              setKey(e.target.value);
              discover.reset();
            }}
            placeholder="留空保留现有密钥"
          />
        </Field>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          启用供应商
        </label>
        {!media && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              disabled={!enabled || !hasKey}
              checked={enabled && hasKey && preferred}
              onChange={(e) => setPreferred(e.target.checked)}
            />
            设为默认文本模型
          </label>
        )}
        <Notice error={save.error} />
        <div className="form-actions">
          <Button tone="secondary" onClick={close}>
            取消
          </Button>
          <Button
            type="submit"
            pending={save.isPending}
            disabled={
              discover.isPending || !model.trim() || (changedUrl && provider.has_api_key && !key.trim())
            }
          >
            保存配置
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ProviderState({ provider }: { provider: ModelProvider }) {
  if (!provider.enabled) return <Badge>已停用</Badge>;
  if (!provider.has_api_key) return <Badge tone="orange">未配置密钥</Badge>;
  if (!provider.base_url || !provider.default_model) return <Badge tone="orange">配置不完整</Badge>;
  return <Badge tone="success">已配置</Badge>;
}

function ProviderGroups({
  items,
  edit,
}: {
  items: ModelProvider[];
  edit?: (provider: ModelProvider) => void;
}) {
  const [params, setParams] = useSearchParams();
  const groups = [...modelCategories, otherCategory]
    .map((category) => ({
      ...category,
      providers: items.filter((p) => modelCategory(p.kind) === category),
    }))
    .filter((group) => group.kind !== otherCategory.kind || group.providers.length > 0);
  const tabs = [
    { kind: "all", name: "全部", count: items.length },
    ...groups.map(({ kind, name, providers }) => ({ kind, name, count: providers.length })),
  ];
  const current = tabs.find((tab) => tab.kind === params.get("model"))?.kind ?? "all";
  return (
    <Tabs.Root
      value={current}
      onValueChange={(value) => {
        if (typeof value !== "string") return;
        const next = new URLSearchParams(params);
        if (value === "all") next.delete("model");
        else next.set("model", value);
        setParams(next, { replace: true });
      }}
    >
      <Tabs.List className="model-tabs" aria-label="模型分类">
        {tabs.map(({ kind, name, count }) => (
          <Tabs.Tab key={kind} value={kind}>
            {name}
            <span className="numeric">{count}</span>
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {tabs.map((tab) => (
        <Tabs.Panel key={tab.kind} value={tab.kind} className="model-panel">
          {groups
            .filter((group) => tab.kind === "all" || tab.kind === group.kind)
            .map(({ kind, name, icon: Icon, usage, providers }) => (
              <section key={kind} className="model-group" data-kind={kind} aria-label={name}>
                <header>
                  <span className="model-icon">
                    <Icon size={18} />
                  </span>
                  <h3>{name}</h3>
                  <p>{usage}</p>
                </header>
                {providers.length === 0 && <p className="model-empty">暂无{name}供应商</p>}
                {providers.map((p) => (
                  <div key={p.id} className="provider-row">
                    <div className="min-w-0">
                      <div className="provider-name">
                        <h4>{p.name}</h4>
                        <ProviderState provider={p} />
                        {p.config.preferred === true && p.enabled && p.has_api_key && (
                          <Badge tone="blue">默认使用</Badge>
                        )}
                      </div>
                      <div className="provider-meta">
                        <span>{p.default_model || "未指定模型"}</span>
                        <span className="truncate" title={p.base_url}>
                          {p.base_url || "未配置接口地址"}
                        </span>
                      </div>
                    </div>
                    {edit && (
                      <Button tone="secondary" aria-label={"编辑 " + p.name} onClick={() => edit(p)}>
                        <Pencil size={13} />
                        编辑
                      </Button>
                    )}
                  </div>
                ))}
              </section>
            ))}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

export function SettingsPage() {
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const user = useQuery({ queryKey: ["me"], queryFn: api.me });
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: api.accounts });
  const [editing, setEditing] = useState<ModelProvider>();
  return (
    <div className="settings-grid">
      <Card className="provider-panel">
        <CardHeader
          title="模型供应商"
          note={
            user.data?.role === "admin"
              ? "保存后，下一次生成将使用新配置。"
              : "由工作区管理员统一配置。"
          }
        />
        <QueryState query={providers}>
          <ProviderGroups
            items={providers.data ?? []}
            edit={user.data?.role === "admin" ? setEditing : undefined}
          />
        </QueryState>
      </Card>
      <div className="stack">
        <Card>
          <CardHeader title="当前成员" />
          <div className="panel-body flex min-w-0 gap-3 pt-0">
            <CircleUserRound size={21} className="text-muted" />
            <div className="min-w-0">
              <p className="mb-1 flex items-center gap-2 font-medium">
                {user.data?.name}
                {user.data && (
                  <Badge tone="blue">{user.data.role === "admin" ? "管理员" : "普通成员"}</Badge>
                )}
              </p>
              <p className="break-all text-[13px] text-muted">{user.data?.email}</p>
            </div>
          </div>
        </Card>
        <WorkspaceControls admin={user.data?.role === "admin"} />
        <Card>
          <CardHeader title="平台账号" action={<More to="/accounts">管理</More>} />
          <QueryState query={accounts}>
            {!!accounts.data?.length ? (
              accounts.data.map((a) => (
                <div className="list-row" key={a.id}>
                  <UsersRound className="text-muted" size={16} />
                  <div className="min-w-0 flex-1">
                    <h3>{a.name}</h3>
                    <p>{platformNames[a.platform] ?? a.platform}</p>
                  </div>
                </div>
              ))
            ) : (
              <Empty title="暂无接入账号" />
            )}
          </QueryState>
        </Card>
      </div>
      {editing && <EditProvider provider={editing} close={() => setEditing(undefined)} />}
    </div>
  );
}
