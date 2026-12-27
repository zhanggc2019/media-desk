import { Clapperboard, Image, MessageSquareText, Server } from "lucide-react";

export const modelCategories = [
  { kind: "llm", name: "文本模型", usage: "选题分析、文章仿写与润色", icon: MessageSquareText },
  { kind: "image", name: "图片模型", usage: "公众号封面与正文配图", icon: Image },
  { kind: "video", name: "视频模型", usage: "生成正文短视频", icon: Clapperboard },
];

export const otherCategory = { kind: "other", name: "其他模型", usage: "扩展供应商", icon: Server };

export function modelCategory(kind: string) {
  return modelCategories.find((item) => item.kind === kind) ?? otherCategory;
}
