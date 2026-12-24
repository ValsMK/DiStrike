import { useEffect, useState } from "react";
import { ArrowRight, Link2, LoaderCircle, ShieldCheck, UserRoundPlus } from "lucide-react";
import type { Peer } from "./peer";
import { CopyText, describe, Modal, statusLabel } from "./ui";
import { readInvite, makeCard } from "./protocol";
import { keyId } from "./encoding";
import { Avatar } from "./art";
import type { Address } from "./types";
import { builtIn } from "./types";

export function Invitation({
  peer,
  initial,
  close,
  contact,
  openChat,
  network,
}: {
  peer: Peer;
  initial: "create" | "enter";
  close: () => void;
  contact?: Address;
  openChat: (id: string) => void;
  network: () => void;
}) {
  const [mode, set] = useState(initial),
    [input, edit] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [card, setCard] = useState(""),
    [added, setAdded] = useState<Address>();
  useEffect(() => {
    let active = true;
    makeCard(peer.me)
      .then((c) => {
        if (active) setCard(c);
      })
      .catch((e) => {
        if (active) fail(describe(e));
      });
    return () => {
      active = false;
    };
  }, [peer.me]);
  const s = peer.state;
  const active = !["idle", "failed"].includes(s.status);
  const response = s.code.startsWith("DS1.") && s.status === "waiting";
  const answer = s.code.startsWith("DS1.") && s.status === "connecting";
  let url = "";
  const code = input.replace(/\s/g, "");
  const isCard = code.startsWith("DSF1.");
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
      if (keyId(code))
        throw Error("Это ID профиля. Попросите друга скопировать «Мой код друга» в окне добавления.");
      if (isCard) {
        if (active)
          throw Error(
            "Здесь нужен ответ DS1. Для добавления по коду DSF1 сначала отмените подключение.",
          );
        const saved = await peer.addFriend(code, contact?.id);
        edit("");
        setAdded(saved);
        return;
      }
      await peer.accept(code, contact?.id);
      edit("");
    } catch (e) {
      fail(describe(e));
    } finally {
      wait(false);
    }
  }
  const myCard = card && (
    <div className="friend-card">
      <div className="row">
        <Avatar n={peer.me.avatar} size={36} />
        <div className="min-w-0 grow">
          <b className="block truncate">{peer.me.name}</b>
          <small>Мой код друга</small>
        </div>
        <CopyText value={card} title="Скопировать код" primary />
      </div>
      <input
        aria-label="Мой код друга"
        readOnly
        value={card}
        onClick={(e) => e.currentTarget.select()}
      />
    </div>
  );
  if (added && !active)
    return (
      <Modal title="Контакт сохранён" close={close}>
        <div className="stack mt-4">
          <div className="row">
            <Avatar n={added.avatar} size={44} />
            <div className="min-w-0">
              <h3 className="truncate">{added.name}</h3>
              <small>В списке диалогов · не подключён</small>
            </div>
          </div>
          <p>
            Отправьте свой код в ответ, чтобы друг тоже мог добавить вас. Для переписки и звонка создайте
            приглашение, когда оба будете за компьютером.
          </p>
          {myCard}
          <button className="btn primary" onClick={() => openChat(added.id)}>
            Открыть диалог <ArrowRight />
          </button>
          <button
            className="btn secondary"
            onClick={() => {
              setAdded(undefined);
              peer.begin(added.id);
            }}
          >
            <Link2 />
            Создать приглашение
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal
      close={close}
      title={active ? "Подключение" : contact ? "Связь с " + contact.name : "Добавить друга"}
    >
      {!active && (
        <div className="tabs">
          <button
            className={mode === "create" ? "selected" : ""}
            onClick={() => {
              fail("");
              set("create");
            }}
          >
            {contact ? "Пригласить" : "Мой код"}
          </button>
          <button
            className={mode === "enter" ? "selected" : ""}
            onClick={() => {
              fail("");
              set("enter");
            }}
          >
            Ввести код
          </button>
        </div>
      )}
      <div className="stack mt-4">
        {!active && s.status === "failed" && s.issue && (
          <div className="issue">
            <p role="alert">{s.issue}</p>
            <button className="link" onClick={network}>
              Проверить сеть <ArrowRight />
            </button>
          </div>
        )}
        {active && (
          <div className="row text-violet-300">
            <LoaderCircle className="animate-spin" />
            {answer ? "Ожидаем, пока друг введёт ответ" : statusLabel[s.status]}
          </div>
        )}
        {!active && mode === "create" && (
          <>
            {!contact && (
              <>
                {myCard}
                <p>
                  Обменяйтесь кодами DSF1 и вставьте код друга во вкладке «Ввести код». Добавление
                  работает даже без интернета.
                </p>
                <h3 className="call-heading">Сразу перейти к общению</h3>
              </>
            )}
            <p>
              {peer.prefs.ws
                ? "Отправьте другу одно приглашение. Оба приложения должны быть открыты."
                : "Создайте приглашение DS1, отправьте его другу и вставьте ответ в течение 10 минут. Оба приложения должны быть открыты."}
            </p>
            <button
              className={contact ? "btn primary" : "btn secondary"}
              onClick={() => peer.begin(contact?.id)}
            >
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
              {response ? "2. Вставьте ответ друга" : "Код друга или приглашение"}
              <textarea
                autoFocus
                aria-label="Входящий код"
                placeholder={response ? "Ответный код DS1…" : "DSF1, DS1 или DSW1…"}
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
              {isCard ? (
                <>
                  <UserRoundPlus />
                  Добавить друга
                </>
              ) : (
                <>
                  Подключиться
                  <ArrowRight />
                </>
              )}
            </button>
          </>
        )}
        {error && <p className="warning">{error}</p>}
        {!active && builtIn(peer.prefs) && !isCard && (
          <div className="hint">
            При подключении доступен встроенный TURN через iroh. Оба приложения должны быть версии 0.1.3
            или новее. Ретрансляторы видят IP.
          </div>
        )}
        {active && s.report?.bridge === "unavailable" && (
          <p className="warning">Встроенный TURN недоступен. Пробуем прямой путь.</p>
        )}
        {active && s.report?.iceState === "failed" ? (
          <div className="issue">
            <p>
              Пока нет маршрута. Если друг ещё не ввёл ответ, дождитесь его. Если ответ уже принят,
              проверьте сеть на обоих ПК.
            </p>
            <button className="link" onClick={network}>
              Диагностика подключения <ArrowRight />
            </button>
          </div>
        ) : (
          active &&
          s.localOnly && (
            <p className="hint">
              ICE собрал только адреса устройств. Если вы в разных сетях и связь не устанавливается,
              проверьте STUN или настройте TURN.
            </p>
          )
        )}
        <div className="hint flex gap-2">
          <ShieldCheck className="shrink-0" />
          {isCard
            ? "Код друга содержит имя, аватар и открытый ключ. Сверьте ID лично."
            : "Передавайте приглашение лично. При прямой связи друг может увидеть ваш IP. Сверьте ID."}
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
