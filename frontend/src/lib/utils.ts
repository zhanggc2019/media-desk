import { twMerge } from "tailwind-merge";

export function cn(...values: Array<string | undefined | false>) {
  return twMerge(values);
}
export function formatDate(value?: string) {
  if (!value) return "暂无";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parseTimestamp(value));
}

// SQLite returns UTC timestamps without a timezone suffix.
export function parseTimestamp(value: string) {
  return new Date(/T\d\d:\d\d:\d\d(\.\d+)?$/.test(value) ? value + "Z" : value);
}

export function dayKey(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-");
}

export const platformNames: Record<string, string> = {
  wechat: "微信公众号",
  xiaohongshu: "小红书",
  zhihu: "知乎",
  bilibili: "B 站",
};
export const goalLabels: Record<string, string> = {
  brand: "建立认知",
  traffic: "引流转化",
  comments: "引导评论",
  followers: "增长关注",
  conversion: "行动转化",
};
