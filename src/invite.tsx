import { useState } from "react";
import { ArrowRight, Link2, LoaderCircle, ShieldCheck } from "lucide-react";
import type { Peer } from "./peer";
import { CopyText, describe, Modal, statusLabel } from "./ui";
import { readInvite } from "./protocol";
import type { Address } from "./types";

export function Invitation({
  peer,
  initial,
  close,
  contact,
}: {
  peer: Peer;
  initial: "create" | "enter";
  close: () => void;
  contact?: Address;
}) {
  const [mode, set] = useState(initial),
    [input, edit] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const s = peer.state;
  const active = !["idle", "failed"].includes(s.status);
  const response = s.code.startsWith("DS1.") && s.status === "waiting";
  const answer = s.code.startsWith("DS1.") && s.status === "connecting";
  let url = "";
  const code = input.replace(/\s/g, "");
  if (code.startsWith("DSW1."))
    try {
      url = readInvite(code).url;
    } catch {
      url = "";
    }
  async function submit() {
    fail("");
    wait(true);
    try {
      await peer.accept(code, contact?.id);
      edit("");
    } catch (e) {
      fail(describe(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      close={close}
      title={active ? "Подключение" : contact ? "Связь с " + contact.name : "Личный диалог"}
    >
      {!active && (
        <div className="tabs">
          <button className={mode === "create" ? "selected" : ""} onClick={() => set("create")}>
            Пригласить друга
          </button>
          <button className={mode === "enter" ? "selected" : ""} onClick={() => set("enter")}>
            Ввести код
          </button>
        </div>
      )}
      <div className="stack mt-4">
        {active && (
          <div className="row text-violet-300">
            <LoaderCircle className="animate-spin" />
            {answer ? "Ожидаем, пока друг введёт ответ" : statusLabel[s.status]}
          </div>
        )}
        {!active && mode === "create" && (
          <>
            <p>
              {peer.prefs.ws
                ? "Отправьте другу одно приглашение. Оба приложения должны быть открыты."
                : "Создайте код и отправьте его другу. В ответ друг пришлёт свой код. Вставьте его в этом окне в течение 10 минут."}
            </p>
            <button className="btn primary" onClick={() => peer.begin(contact?.id)}>
              <Link2 />
              Создать приглашение
            </button>
          </>
        )}
        {s.code && (
          <>
            <label>
              {answer
                ? "Отправьте ответный код создателю"
                : response
                  ? "1. Передайте этот код другу"
                  : "Приглашение для друга"}
              <textarea
                aria-label="Исходящий код"
                rows={3}
                readOnly
                onClick={(e) => e.currentTarget.select()}
                value={s.code}
              />
            </label>
            <CopyText value={s.code} title={answer ? "Скопировать ответ" : "Скопировать приглашение"} />
            {answer && (
              <p className="hint">
                Контакт сохранён. Отправьте ответ другу и оставьте приложение открытым до подключения.
              </p>
            )}
          </>
        )}
        {((!active && mode === "enter") || response) && (
          <>
            <label>
              {response ? "2. Вставьте ответ друга" : "Приглашение от друга"}
              <textarea
                autoFocus
                aria-label="Входящий код"
                placeholder={response ? "Ответный код…" : "Вставьте код DiStrike…"}
                maxLength={51000}
                rows={3}
                value={input}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            {url && (
              <p className="hint break-all">
                Сервер сигнализации — {url}. Подключайтесь только к знакомому серверу.
              </p>
            )}
            <button className="btn primary" disabled={!code || busy} onClick={submit}>
              Подключиться
              <ArrowRight />
            </button>
          </>
        )}
        {error && <p className="warning">{error}</p>}
        {active && s.localOnly && (
          <p className="hint">
            ICE собрал только адреса устройств. Если вы в разных сетях и связь не устанавливается,
            проверьте STUN или настройте TURN.
          </p>
        )}
        <div className="hint flex gap-2">
          <ShieldCheck className="shrink-0" />
          Передавайте код лично. При прямом соединении друг может увидеть ваш IP. После подключения
          сверьте ID.
        </div>
        {active && (
          <button
            className="btn secondary danger"
            onClick={() => {
              peer.close();
              edit("");
              fail("");
            }}
          >
            Отменить подключение
          </button>
        )}
      </div>
    </Modal>
  );
}
