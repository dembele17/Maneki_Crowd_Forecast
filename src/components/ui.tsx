import {
  useEffect,
  useRef,
  useId,
  Children,
  cloneElement,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
import { AlertCircle, ArrowUpRight, X, Inbox } from "lucide-react";
export const yen = (v: number) => `¥${Math.round(v).toLocaleString("ja-JP")}`;
export const limitText = (v: number) =>
  v === -1 ? "受付不可" : v === 0 ? "制限なし" : `${v}分`;
export function Notice({
  children,
  tone = "amber",
}: {
  children: ReactNode;
  tone?: "amber" | "green" | "red";
}) {
  return (
    <div className={`notice ${tone}`}>
      <AlertCircle size={18} />
      <div>{children}</div>
    </div>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Inbox size={28} />
      </span>
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
    </div>
  );
}
export function Card({
  title,
  eyebrow,
  action,
  children,
  className = "",
}: {
  title?: string;
  eyebrow?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {title ? (
        <div className="card-head">
          <div>
            {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
            <h2>{title}</h2>
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}
export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
export function LinkButton({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button className="text-button" onClick={onClick}>
      {children}
      <ArrowUpRight size={16} />
    </button>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  const control = Children.map(children, (child) =>
    isValidElement(child) &&
    typeof child.type === "string" &&
    ["input", "select", "textarea"].includes(child.type)
      ? cloneElement(
          child as ReactElement<{ id?: string; "aria-describedby"?: string }>,
          { id, "aria-describedby": hint ? `${id}-hint` : undefined },
        )
      : child,
  );
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {control}
      {hint ? <small id={`${id}-hint`}>{hint}</small> : null}
    </div>
  );
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button aria-label="閉じる" className="icon-button" onClick={onClose}>
          <X size={22} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Candidates({
  items,
  extension = false,
}: {
  items: {
    minutes: number;
    revenue: number;
    loss: number;
    net: number;
    priceKnown: boolean;
    reason: string;
  }[];
  extension?: boolean;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>候補</th>
            <th>推定追加売上</th>
            <th>推定機会損失</th>
            <th>期待売上差</th>
          </tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.minutes}>
              <th>
                {extension
                  ? c.minutes === 0
                    ? "延長なし"
                    : `${c.minutes}分`
                  : limitText(c.minutes)}
              </th>
              <td>{c.priceKnown ? yen(c.revenue) : "要確認"}</td>
              <td>{c.priceKnown ? yen(c.loss) : "要確認"}</td>
              <td className={c.net >= 0 ? "green-text" : ""}>
                {c.priceKnown ? yen(c.net) : "計算保留"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function ErrorText({ error }: { error: string }) {
  return error ? (
    <p className="error-text" role="alert">
      {error}
    </p>
  ) : null;
}
export const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
