const API_BASE = import.meta.env.VITE_API_BASE ?? "";

export type MediaTarget = "cover" | "image" | "video";
export type ModelProvider = {
  id: number;
  kind: string;
  name: string;
  slug: string;
  base_url: string;
  has_api_key: boolean;
  default_model: string;
  model_options: string[];
  enabled: boolean;
  config: { endpoint?: string; status_endpoint?: string; [key: string]: unknown };
};
export type MediaJob = {
  id: number;
  draft_id: number;
  asset_type: "image" | "video";
  prompt: string;
  status: "running" | "submitted" | "completed" | "failed";
  result: { placement: "cover" | "body"; upload?: boolean; provider: string };
  result_url: string;
  error: string;
  created_at: string;
};

function authHeader(): Record<string, string> {
  const token = localStorage.getItem("media_desk_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...authHeader(),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    if (response.status === 401 && path !== "/api/auth/login")
      window.dispatchEvent(new Event("desk-login"));
    const detail = (await response.json().catch(() => null))?.detail;
    throw new Error(
      typeof detail === "string"
        ? detail
        : Array.isArray(detail) && detail.length
          ? "请检查输入 · " + detail[0].loc.slice(1).join(".") + " " + detail[0].msg
          : "请求失败 " + response.status,
    );
  }
  return response.json();
}

export const api = {
  me: () => request<{ name: string; role: string; email: string }>("/api/auth/me"),
  dashboard: () => request<any>("/api/dashboard"),
  domains: () => request<any[]>("/api/domains"),
  sources: (domainId?: number) =>
    request<any[]>(`/api/sources${domainId ? `?domain_id=${domainId}` : ""}`),
  addSource: (payload: any) =>
    request<any>("/api/sources", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  fetchSource: (id: number) => request<any>(`/api/sources/${id}/fetch`, { method: "POST" }),
  hotspots: (domainId?: number) =>
    request<any[]>(`/api/hotspots${domainId ? `?domain_id=${domainId}` : ""}`),
  addHotspot: (payload: { domain_id: number; title: string; url: string; summary: string }) =>
    request<any>("/api/hotspots/manual", { method: "POST", body: JSON.stringify(payload) }),
  analyze: (id: number, contentGoal: string, generateCover = false) =>
    request<any>(`/api/hotspots/${id}/analyze`, {
      method: "POST",
      body: JSON.stringify({ content_goal: contentGoal, generate_cover: generateCover }),
    }),
  analyses: () => request<any[]>("/api/analyses"),
  drafts: () => request<any[]>("/api/drafts"),
  updateDraft: (id: number, payload: any) =>
    request<any>(`/api/drafts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  wechatDraft: (id: number, accountId: number) =>
    request<{ status: string }>(`/api/drafts/${id}/wechat-draft?account_id=${accountId}`, {
      method: "POST",
    }),
  runs: () => request<any[]>("/api/runs"),
  automations: () => request<any[]>("/api/automations"),
  addAutomation: (payload: {
    name: string;
    domain_id: number;
    cron: string;
    min_score: number;
    max_daily: number;
    account_id: number | null;
    content_goal: string;
    require_review: boolean;
    generate_cover: boolean;
  }) => request<any>("/api/automations", { method: "POST", body: JSON.stringify(payload) }),
  accounts: () => request<any[]>("/api/accounts"),
  addAccount: (payload: any) =>
    request<any>("/api/accounts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  monitors: () => request<any[]>("/api/monitors"),
  addMonitor: (payload: any) =>
    request<any>("/api/monitors", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  checkMonitor: (id: number) => request<any>(`/api/monitors/${id}/check`, { method: "POST" }),
  providers: () => request<ModelProvider[]>("/api/providers"),
  providerModels: (id: number, key: string) =>
    request<{ models: string[] }>(`/api/providers/${id}/models`, {
      method: "POST",
      body: JSON.stringify({ api_key: key }),
    }),
  updateProvider: (id: number, payload: any) =>
    request<any>(`/api/providers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  mediaJobs: (draftId: number) => request<MediaJob[]>("/api/media/jobs?draft_id=" + draftId),
  mediaContent: async (jobId: number, signal: AbortSignal) => {
    const response = await fetch(`${API_BASE}/api/media/jobs/${jobId}/content`, {
      headers: authHeader(),
      signal,
    });
    if (!response.ok) throw new Error("无法读取素材");
    return response.blob();
  },
  uploadMedia: (draftId: number, target: MediaTarget, file: File) => {
    const data = new FormData();
    data.append("file", file);
    return request<MediaJob>(
      `/api/drafts/${draftId}/media/upload?asset_type=${target === "video" ? "video" : "image"}&placement=${target === "cover" ? "cover" : "body"}`,
      { method: "POST", body: data },
    );
  },
  refreshMedia: (id: number) =>
    request<MediaJob>("/api/media/jobs/" + id + "/refresh", { method: "POST" }),
  generateMedia: (payload: {
    draft_id: number;
    asset_type: "image" | "video";
    placement: "cover" | "body";
    prompt: string;
    provider_id?: number;
  }) =>
    request<MediaJob>("/api/media/generate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};
