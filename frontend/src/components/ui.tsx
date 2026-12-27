import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, RefObject } from "react";
import { Button as BaseButton } from "@base-ui/react/button";
import { Dialog } from "@base-ui/react/dialog";
import { ChevronRight, Inbox, LoaderCircle, X, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "../lib/utils";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: "primary" | "secondary" | "ghost" | "link";
  pending?: boolean;
};

export function Button({
  className,
  tone = "primary",
  children,
  pending,
  disabled,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <BaseButton
      {...props}
      type={type}
      disabled={disabled || pending}
      aria-busy={pending}
      className={cn("btn", "btn-" + tone, className)}
    >
      {pending && <LoaderCircle className="animate-spin" size={15} />}
      {children}
    </BaseButton>
  );
}

export function Card({
  id,
  className,
  children,
}: {
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={cn("panel", className)}>
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  note,
  action,
}: {
  title: ReactNode;
  note?: string;
  action?: ReactNode;
}) {
  return (
    <header className="panel-head">
      <div className="min-w-0">
        <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">{title}</h2>
        {note && <p className="mt-1 text-[13px] leading-relaxed text-muted">{note}</p>}
      </div>
      {action}
    </header>
  );
}

export function More({ to, children = "查看全部" }: { to: string; children?: ReactNode }) {
  return (
    <Link to={to} className="more">
      {children}
      <ChevronRight size={14} />
    </Link>
  );
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("field", className)}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn("control", className)} />;
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "success" | "orange" | "blue";
}) {
  return (
    <span className="tag" data-tone={tone}>
      {children}
    </span>
  );
}

export function Empty({
  title,
  note,
  action,
  icon: Icon = Inbox,
}: {
  title: string;
  note?: string;
  action?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon size={24} />
      </span>
      <h3 className="font-semibold">{title}</h3>
      {note && <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-muted">{note}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Notice({ error, children }: { error?: unknown; children?: ReactNode }) {
  if (!error && !children) return null;
  return error ? (
    <p role="alert" className="notice bg-red-50 text-red-800">
      {error instanceof Error ? error.message : "请求未完成，请重试"}
    </p>
  ) : (
    <p role="status" className="notice bg-tint text-brand">
      {children}
    </p>
  );
}

export function QueryState({
  query,
  children,
}: {
  query: { isPending: boolean; error: unknown; refetch: () => unknown };
  children: ReactNode;
}) {
  if (query.isPending)
    return (
      <div role="status" className="grid min-h-32 place-items-center text-muted">
        <LoaderCircle size={20} className="animate-spin" aria-label="加载中" />
      </div>
    );
  if (query.error)
    return (
      <Empty
        title="数据加载失败"
        action={
          <Button tone="secondary" onClick={() => query.refetch()}>
            重新加载
          </Button>
        }
      />
    );
  return <>{children}</>;
}

export function Modal({
  title,
  children,
  onClose,
  initialFocus,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-shade" />
        <Dialog.Popup className="dialog-panel" initialFocus={initialFocus}>
          <div className="mb-5 flex items-center justify-between gap-4">
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="关闭">
              <X size={18} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
