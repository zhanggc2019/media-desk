import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { request } from "./api";

export function useDesk<T = any>(path: string, interval?: number) {
  return useQuery({
    queryKey: [path],
    queryFn: () => request<T>("/api" + path),
    refetchInterval: interval || false,
    enabled: !!path,
  });
}
export function change(path: string, body: unknown = {}, method = "POST") {
  return request<any>("/api" + path, { method, body: JSON.stringify(body) });
}
export function useAction<T = void>(action: (value: T) => Promise<any>, done?: (result: any) => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: done,
    onSettled: () => client.invalidateQueries(),
  });
}
export function dateField(date: Date) {
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
