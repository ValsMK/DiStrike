import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, X, Minus, Square } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Avatar } from "./art";
import type { Address } from "./types";
import { version } from "../package.json";

export const statusLabel = {
  idle: "Нет соединения",
  creating: "Сбор сетевых адресов…",
  waiting: "Ожидание друга",
  connecting: "Подключение…",
  online: "На связи",
  reconnecting: "Повторное подключение…",
  failed: "Нет соединения",
};
export function describe(e: unknown) {
  if (e instanceof SyntaxError || e instanceof DOMException || e instanceof TypeError)
    return "Не удалось обработать данные. Проверьте код, адрес и разрешения приложения.";
  return e instanceof Error ? e.message : String(e);
}
export function Icon({
  title,
  action,
  children,
  on = false,
  danger = false,
}: {
  title: string;
  action: () => void;
  children: ReactNode;
  on?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      className={"icon " + (on ? "on " : "") + (danger ? "danger" : "")}
      aria-label={title}
      title={title}
      onClick={action}
    >
      {children}
    </button>
  );
}
export function TitleBar() {
  const win = isTauri() ? getCurrentWindow() : null;
  return (
    <header className="titlebar" data-tauri-drag-region>
      <span data-tauri-drag-region>
        <img src="/logo.svg" alt="" />
        DiStrike <small data-tauri-drag-region>v{version}</small>
      </span>
      {win && (
        <div className="flex">
          <Icon title="Свернуть" action={() => win.minimize()}>
            <Minus />
          </Icon>
          <Icon title="Развернуть или восстановить" action={() => win.toggleMaximize()}>
            <Square />
          </Icon>
          <Icon title="Закрыть" action={() => win.close()}>
            <X />
          </Icon>
        </div>
      )}
    </header>
  );
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section className="sheet">
        <div className="between">
          <h2>{title}</h2>
          <Icon title="Закрыть окно" action={close}>
            <X />
          </Icon>
        </div>
        {children}
      </section>
    </dialog>
  );
}
export function CopyText({
  value,
  title = "Скопировать",
  primary = false,
}: {
  value: string;
  title?: string;
  primary?: boolean;
}) {
  const [state, set] = useState(0);
  return (
    <button
      type="button"
      className={primary ? "btn primary" : "btn secondary"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          set(1);
        } catch {
          set(2);
        }
        window.setTimeout(() => set(0), 2000);
      }}
    >
      {state === 1 ? <Check /> : <Copy />}
      {[title, "Скопировано", "Скопируйте вручную"][state]}
    </button>
  );
}
export function Identity({ p }: { p: Address }) {
  return (
    <>
      <div className="row mt-4">
        <Avatar n={p.avatar} size={48} />
        <div className="min-w-0">
          <h3 className="truncate">{p.name}</h3>
          <span className="hint">Открытый ключ Ed25519</span>
        </div>
      </div>
      <code className="key">{p.id}</code>
      <CopyText value={p.id} title="Скопировать ID" />
      <p className="hint mt-4">Сверьте полный ID с другом по другому каналу. Имена могут совпадать.</p>
    </>
  );
}
