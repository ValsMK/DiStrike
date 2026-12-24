import { useEffect, useRef, useState } from "react";
import {
  BadgeCheck,
  CheckCheck,
  Clock3,
  Copy,
  KeyRound,
  LockKeyhole,
  SendHorizontal,
  Smile,
  UserRoundPlus,
} from "lucide-react";
import { Avatar, Cover } from "./art";
import { Icon } from "./ui";
import { utf } from "./encoding";
import type { Address, Line } from "./types";
import type { Peer } from "./peer";
import { repo } from "./store";

type ChatProps = {
  peer: Peer;
  to: Address;
  lines: Line[];
  filter: string;
  refresh: () => void;
  error: (e: unknown) => void;
  invite: (enter: boolean) => void;
  edit: () => void;
  older?: () => void;
};
const time = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
const emojis =
  "🙂 😃 😂 🤣 😊 😎 🤔 🙃 😅 🥰 😍 😭 😮 😴 😈 💀 👍 👎 👏 🙌 🤝 👋 💪 🙏 🔥 💜 ❤️ 💯 🎮 🎧 🚀 ✨".split(
    " ",
  );
const today = (t: number) => (date.format(t) === date.format(new Date()) ? "Сегодня" : date.format(t));
export function Chat({ peer, to, lines, filter, refresh, error, invite, edit, older }: ChatProps) {
  const me = peer.me,
    s = peer.state,
    notes = me.id === to.id,
    online = s.status === "online" && s.peer?.id === to.id;
  const [value, setValue] = useState(""),
    [picker, show] = useState(false),
    [reply, quote] = useState("");
  const log = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null),
    locked = useRef(false);
  const atEnd = useRef(true);
  const list = filter
    ? lines.filter((m) => m.body.toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
    : lines;
  useEffect(() => {
    if (log.current && atEnd.current && !filter) log.current.scrollTop = log.current.scrollHeight;
  }, [lines.length, filter]);
  useEffect(() => {
    const el = input.current!;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 128) + "px";
  }, [value]);
  async function send() {
    if (!value.trim() || locked.current) return;
    const body = (reply ? "> " + reply + "\n" : "") + value.trim();
    if (utf.encode(body).length > 8192) return error(Error("Лимит сообщения — 8192 байта"));
    locked.current = true;
    try {
      await repo.save({
        id: crypto.randomUUID(),
        mine: true,
        body,
        time: Date.now(),
        peer: to.id,
        delivered: notes,
      });
      setValue("");
      quote("");
      show(false);
      atEnd.current = true;
      refresh();
      if (online) peer.flush();
      input.current?.focus();
    } catch (e) {
      error(e);
    } finally {
      locked.current = false;
    }
  }
  return (
    <div
      className="chat"
      onClick={() => {
        if (picker) show(false);
      }}
    >
      <div
        className="log"
        ref={log}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
        }}
      >
        {notes && !filter && (
          <div className="intro">
            <div className="banner">
              <Cover />
              <div>
                <h1>
                  Добро пожаловать
                  <br />в <strong>DiStrike</strong>
                </h1>
                <span>
                  <LockKeyhole />
                  Личное пространство
                </span>
              </div>
            </div>
            <div className="system">
              <img src="/logo.svg" alt="" width="40" height="40" />
              <div>
                <div className="by">
                  <b>DiStrike</b>
                  <BadgeCheck className="badge" />
                  <span>Система</span>
                </div>
                <p>
                  Привет,{" "}
                  <button className="mention" onClick={edit}>
                    @{me.name}
                  </button>
                  ! Здесь можно сохранять заметки и ссылки. Они останутся только на этом компьютере.
                </p>
                {s.status === "online" ? (
                  <button className="btn primary mt-4" onClick={() => invite(false)}>
                    Вернуться к диалогу
                  </button>
                ) : (
                  <>
                    <p>Обменяйтесь кодами друга или создайте приглашение для разговора.</p>
                    <div className="row flex-wrap mt-4">
                      <button className="btn primary" onClick={() => invite(false)}>
                        <UserRoundPlus />
                        Добавить друга
                      </button>
                      <button className="btn secondary" onClick={() => invite(true)}>
                        <KeyRound />
                        Ввести код
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
        {!notes && !filter && (
          <div className="thread">
            <Avatar n={to.avatar} size={62} online={online} />
            <h2>{to.name}</h2>
            <p className="hint">
              <LockKeyhole />
              Личный диалог · история на этом компьютере
            </p>
            {!online && (
              <p className="hint mt-2">
                Сообщения будут доставлены при следующем подключении этого друга.
              </p>
            )}
          </div>
        )}
        {older && (
          <button className="btn secondary mx-6" onClick={older}>
            Ранние сообщения
          </button>
        )}
        {filter && !list.length && <p className="hint p-6">Совпадений нет</p>}
        {list.map((m, i) => {
          const from = m.mine ? me : to;
          const day = !i || today(m.time) !== today(list[i - 1].time);
          const grouped = !day && m.mine === list[i - 1].mine && m.time - list[i - 1].time < 120000;
          return (
            <div key={Number(m.mine) + m.id}>
              {day && <div className="day">{today(m.time)}</div>}
              <article className={grouped ? "grouped" : ""}>
                {grouped ? (
                  <span className="stamp">{time.format(m.time)}</span>
                ) : (
                  <Avatar n={from.avatar} size={38} />
                )}
                <div className="grow min-w-0">
                  {!grouped && (
                    <div className="by">
                      <b>{from.name}</b>
                      <time>{time.format(m.time)}</time>
                    </div>
                  )}
                  <div className="body">
                    {m.body}
                    {m.mine && !notes && (
                      <span className="mark" title={m.delivered ? "Доставлено" : "В очереди"}>
                        {m.delivered ? <CheckCheck /> : <Clock3 />}
                      </span>
                    )}
                  </div>
                </div>
                <div className="msgtools">
                  <Icon
                    title="Цитировать"
                    action={() => {
                      quote(from.name + ": " + m.body.slice(0, 120).replaceAll("\n", " "));
                      input.current?.focus();
                    }}
                  >
                    ↩
                  </Icon>
                  <Icon
                    title="Копировать текст"
                    action={() => navigator.clipboard.writeText(m.body).catch(error)}
                  >
                    <Copy />
                  </Icon>
                </div>
              </article>
            </div>
          );
        })}
      </div>
      <div className="composer">
        {reply && (
          <button className="quote" title="Убрать цитату" onClick={() => quote("")}>
            ×　{reply}
          </button>
        )}
        {picker && (
          <div className="emoji">
            {emojis.map((item) => (
              <button
                key={item}
                onClick={() => {
                  setValue(value + item);
                  input.current?.focus();
                }}
              >
                {item}
              </button>
            ))}
          </div>
        )}
        <div className="compose">
          <textarea
            ref={input}
            value={value}
            rows={1}
            placeholder={notes ? "Написать в Избранное…" : "Написать сообщение…"}
            aria-label="Сообщение"
            maxLength={8192}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            onChange={(e) => {
              setValue(e.target.value);
              if (online) peer.typing();
            }}
          />
          <Icon title="Эмодзи" action={() => show(!picker)}>
            <Smile />
          </Icon>
          <button
            aria-label="Отправить"
            title="Отправить · Enter"
            className="send"
            disabled={!value.trim()}
            onClick={send}
          >
            <SendHorizontal />
          </button>
        </div>
        <div className="typing">{online && s.typing ? to.name + " печатает…" : ""}</div>
      </div>
    </div>
  );
}
