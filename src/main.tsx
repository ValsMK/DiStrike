import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AudioLines,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Headphones,
  HeadphoneOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  Mic,
  MicOff,
  Minus,
  Phone,
  PhoneOff,
  Plus,
  Radio,
  Search,
  Settings2,
  Settings as Gear,
  ShieldCheck,
  Signal,
  Unplug,
  UserRoundPlus,
  UsersRound,
  Volume2,
  X,
} from "lucide-react";
import "@fontsource-variable/inter";
import "./theme.css";
import { Avatar } from "./art";
import { Chat } from "./chat";
import { Settings } from "./settings";
import { Invitation } from "./invite";
import { Diagnostics } from "./diagnostics";
import { Icon, Modal, Identity, TitleBar, describe, statusLabel } from "./ui";
import { repo } from "./store";
import { Peer } from "./peer";
import { loadPrefs, type Address, type Line } from "./types";

type View = "chat" | "voice";
type Box = "create" | "enter" | "profile" | "audio" | "network" | "stats" | "identity" | "disconnect";
const compact = matchMedia("(max-width: 969px)");
const defaults = () => ({ open: !compact.matches, search: false });
function App() {
  const [peer, init] = useState<Peer>();
  const [, rerender] = useState(0);
  const [contacts, people] = useState<Address[]>([]),
    [lines, history] = useState<Line[]>([]);
  const [error, warn] = useState(""),
    [box, modal] = useState<Box>(),
    [person, inspect] = useState<Address>();
  const [pinned, pin] = useState<Address>(),
    [id, select] = useState(""),
    [view, switchView] = useState<View>("chat");
  const [filter, search] = useState(""),
    [ui, toggle] = useState(defaults),
    [menu, expand] = useState(false);
  const [collapsed, collapse] = useState(false),
    [unread, flag] = useState(false);
  const [context, contextAt] = useState<{ p: Address; x: number; y: number }>();
  const current = useRef(""),
    revision = useRef(0),
    limit = useRef(160);
  const [older, moreAvailable] = useState(false);
  const refresh = async (target = current.current) => {
    if (current.current !== target) {
      flag(true);
      return;
    }
    const version = ++revision.current;
    try {
      const all = await repo.history(target, false, limit.current + 1);
      if (current.current === target && version === revision.current) {
        moreAvailable(all.length > limit.current);
        history(all.slice(-limit.current));
      }
    } catch (e) {
      warn(describe(e));
    }
  };
  function navigate(target: string, page: View = "chat") {
    if (target !== current.current) {
      history([]);
      limit.current = 160;
      moreAvailable(false);
    }
    current.current = target;
    select(target);
    switchView(page);
    search("");
    toggle((prev) => ({ ...prev, search: false }));
    if (page === "chat") {
      refresh(target);
      flag(false);
    }
    expand(false);
  }
  function showError(e: unknown) {
    warn(describe(e));
  }
  useEffect(() => {
    if (!current.current) return;
    limit.current = ui.search ? 0x7ffffffe : 160;
    refresh();
  }, [ui.search]);
  useEffect(() => {
    let client: Peer | undefined;
    async function load() {
      const profile = await repo.identity();
      if (!profile.name) {
        const number = crypto.getRandomValues(new Uint16Array(1))[0];
        profile.name = "Пилот " + (1000 + (number % 9000));
        profile.avatar = number % 6;
        await repo.profile(profile);
      }
      const remember = (p: Address) => people((old) => [p, ...old.filter((a) => a.id !== p.id)]);
      client = new Peer(profile, loadPrefs(), {
        change: () => rerender((n) => n + 1),
        error: showError,
        refresh,
        contact: remember,
        online: (p) => {
          remember(p);
          modal((old) => (old === "create" || old === "enter" ? undefined : old));
          pin(undefined);
          warn("");
          navigate(p.id);
        },
      });
      people(await repo.contacts());
      init(client);
      navigate(profile.id);
    }
    load().catch(showError);
    const exit = () => client?.close();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        contextAt(undefined);
        expand(false);
        search("");
        toggle((prev) => ({ ...prev, search: false }));
      }
      if (e.ctrlKey && e.key.toLowerCase() === "f" && !document.querySelector("dialog")) {
        e.preventDefault();
        toggle((prev) => ({ ...prev, search: true }));
        switchView("chat");
      }
    };
    window.addEventListener("keydown", key);
    const resize = () => toggle((prev) => ({ ...prev, open: !compact.matches }));
    compact.addEventListener("change", resize);
    window.addEventListener("beforeunload", exit);
    return () => {
      exit();
      compact.removeEventListener("change", resize);
      window.removeEventListener("beforeunload", exit);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => warn(""), 8000);
    return () => clearTimeout(timer);
  }, [error]);
  if (!peer)
    return (
      <>
        <TitleBar />
        <div className="splash">
          {error ? (
            <>
              <h2>Ошибка открытия профиля</h2>
              {error}
              <button className="btn secondary" onClick={() => location.reload()}>
                Повторить
              </button>
            </>
          ) : (
            <LoaderCircle className="animate-spin" />
          )}
        </div>
      </>
    );
  const s = peer.state,
    me = peer.me,
    friend = contacts.find((p) => p.id === id) ?? me;
  const live = s.status === "online" ? s.peer : undefined;
  const notes = friend.id === me.id,
    here = friend.id === live?.id;
  const pending = !["online", "idle", "failed"].includes(s.status);
  const open = (b: Box) => {
    expand(false);
    modal(b);
  };
  function invite(enter = false, contact?: Address) {
    if (live) {
      navigate(live.id);
      return;
    }
    if (!pending) pin(contact);
    open(enter ? "enter" : "create");
  }
  function card(p: Address) {
    inspect(p);
    open("identity");
  }
  function voiceView() {
    navigate(live?.id ?? id, "voice");
  }
  function member(p: Address) {
    const self = p.id === me.id,
      voice = self ? s.voice : s.remoteVoice;
    return (
      <button
        className="person"
        key={p.id}
        onClick={() => card(p)}
        onContextMenu={(e) => {
          e.preventDefault();
          contextAt({ p, x: e.clientX, y: e.clientY });
        }}
      >
        <Avatar
          n={p.avatar}
          size={36}
          online
          talking={voice && (self ? s.stats?.localSpeech : s.stats?.remoteSpeech)}
        />
        <div>
          <b>
            {p.name}
            {self && <span className="hint"> (вы)</span>}
          </b>
          <small>{voice ? "В голосовом чате" : self && !live ? "Локальный профиль" : "В сети"}</small>
        </div>
        {voice && ((self ? s.mute : s.remoteMute) ? <MicOff /> : <Volume2 />)}
      </button>
    );
  }
  const msg = live ? statusLabel.online : statusLabel[s.status];
  const stats = s.stats;
  const joinLabel = s.joining
    ? "Подключение…"
    : s.voice
      ? "Выйти из голосового чата"
      : "Войти в голосовой чат";
  const joinButton = (
    <button
      className={"btn " + (s.voice ? "hang" : "primary")}
      disabled={s.joining}
      onClick={() => (s.voice ? peer.leave() : peer.join())}
    >
      {s.voice ? <PhoneOff /> : <Phone />}
      {joinLabel}
    </button>
  );
  const mic = (
    <Icon
      title={s.mute ? "Включить микрофон" : "Отключить микрофон"}
      danger={s.mute}
      action={() => peer.toggle("mute")}
    >
      {s.mute ? <MicOff /> : <Mic />}
    </Icon>
  );
  const sound = (
    <Icon
      title={s.deaf ? "Включить звук" : "Отключить звук"}
      danger={s.deaf}
      action={() => peer.toggle("deaf")}
    >
      {s.deaf ? <HeadphoneOff /> : <Headphones />}
    </Icon>
  );
  const exit = () => modal(undefined);
  return (
    <div
      className="shell"
      onClick={() => {
        contextAt(undefined);
        expand(false);
      }}
    >
      <TitleBar />
      <div className={"layout " + (ui.open ? "members-visible" : "")}>
        <nav className="rail">
          <button
            className={"space " + (notes ? "active" : "")}
            aria-label="Личное пространство"
            title="Личное пространство"
            onClick={() => navigate(me.id)}
          >
            <MessageCircle fill="currentColor" />
            <span className="dots">•••</span>
          </button>
          <div className="divider" />
          {contacts.map((p) => (
            <button
              key={p.id}
              title={p.name}
              aria-label={p.name}
              className={"space contact " + (id === p.id ? "active" : "")}
              onClick={() => navigate(p.id)}
            >
              <Avatar n={p.avatar} size={44} online={live?.id === p.id} />
            </button>
          ))}
          {!live && (
            <button
              className="space new"
              title="Добавить друга по коду"
              aria-label="Добавить друга по коду"
              onClick={() => invite(true)}
            >
              <Plus />
            </button>
          )}
          <div className="grow" />
          <Icon title="Диагностика подключения" action={() => open("stats")}>
            <Radio />
          </Icon>
        </nav>
        <aside className="sidebar">
          <button
            className="head between"
            onClick={(e) => {
              e.stopPropagation();
              expand(!menu);
            }}
          >
            <h2>Личное</h2>
            <ChevronDown />
          </button>
          {menu && (
            <div className="popup left-3 right-3 top-14">
              <button onClick={() => open("profile")}>
                <Gear />
                Профиль
              </button>
              <button onClick={() => open("network")}>
                <Radio />
                Настройки сети
              </button>
              <button onClick={() => card(me)}>
                <ShieldCheck />
                Мой ID
              </button>
            </div>
          )}
          <div className="channels">
            <div className="section">Каналы</div>
            <button
              className={"channel " + (notes && view === "chat" ? "selected" : "")}
              onClick={() => navigate(me.id)}
            >
              <Bookmark fill="currentColor" />
              Избранное
            </button>
            <button
              className={"channel " + (view === "voice" ? "selected" : "")}
              aria-label="Голосовой чат"
              onClick={voiceView}
            >
              <Volume2 />
              Голосовой чат
              {(s.voice || s.remoteVoice) && (
                <span className="livecount">{Number(s.voice) + Number(s.remoteVoice)}</span>
              )}
            </button>
            <div className="section between">
              <button onClick={() => collapse(!collapsed)}>
                {collapsed ? <ChevronRight /> : <ChevronDown />}Диалоги {contacts.length || ""}
              </button>
              {!live && (
                <Icon title="Новый диалог" action={() => invite()}>
                  <Plus />
                </Icon>
              )}
            </div>
            {!collapsed && (
              <>
                {contacts.map((p) => (
                  <button
                    className={"person " + (p.id === id && view === "chat" ? "selected" : "")}
                    key={p.id}
                    onClick={() => navigate(p.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      contextAt({ p, x: e.clientX, y: e.clientY });
                    }}
                  >
                    <Avatar n={p.avatar} size={32} online={p.id === live?.id} />
                    <div>
                      <b>{p.name}</b>
                      <small>
                        {p.id === live?.id ? (s.typing ? "печатает…" : "В сети") : "Не подключён"}
                      </small>
                    </div>
                    {p.id === live?.id && unread && <i className="unread" />}
                  </button>
                ))}
                {!live && (
                  <button className="channel subtle" onClick={() => invite()}>
                    <UserRoundPlus />
                    Добавить друга
                  </button>
                )}
              </>
            )}
          </div>
          {(live || pending) && (
            <div className="connection">
              <button className="link" onClick={() => (live ? open("stats") : invite())}>
                {live ? <Signal /> : <LoaderCircle className="animate-spin" />}
                {live ? (s.voice ? "Голос подключён" : msg) : msg}
              </button>
              {live && (
                <div className="between">
                  <button className="truncate hint" onClick={voiceView}>
                    {live.name} · {stats?.relay ? "TURN" : "WebRTC"}{" "}
                    {stats?.rtt != null && "· " + stats.rtt + " мс"}
                  </button>
                  <Icon
                    title={s.voice ? "Выйти из голосового чата" : "Завершить соединение"}
                    action={() => (s.voice ? peer.leave() : open("disconnect"))}
                  >
                    {s.voice ? <PhoneOff /> : <Unplug />}
                  </Icon>
                </div>
              )}
            </div>
          )}
          <div className="profile">
            <button
              className="who"
              onClick={() => open("profile")}
              title="Изменить профиль"
              aria-label="Изменить профиль"
            >
              <Avatar n={me.avatar} size={34} online />
              <div>
                <b>{me.name}</b>
                <small>{live ? "На связи" : "Мой профиль"}</small>
              </div>
            </button>
            {mic}
            {sound}
            <Icon title="Настройки" action={() => open("audio")}>
              <Gear />
            </Icon>
          </div>
        </aside>
        <main>
          <div className="head">
            <div className="row min-w-0">
              {view === "voice" ? <Volume2 /> : notes ? <Bookmark /> : <MessageCircle />}
              <h2 className="truncate">
                {view === "voice" ? "Голосовой чат" : notes ? "Избранное" : friend.name}
              </h2>
            </div>
            {view === "chat" && (
              <LockKeyhole className="lock">
                <title>{notes ? "Локальные заметки" : "Личный диалог"}</title>
              </LockKeyhole>
            )}
            <div className="grow" />
            {view === "chat" &&
              !notes &&
              (here ? (
                <Icon
                  title={joinLabel}
                  danger={s.voice}
                  action={() => (s.voice ? peer.leave() : peer.join())}
                >
                  {s.voice ? <PhoneOff /> : <Phone />}
                </Icon>
              ) : (
                !live && (
                  <button className="btn secondary" onClick={() => invite(false, friend)}>
                    Подключить
                  </button>
                )
              ))}
            {view === "chat" &&
              (ui.search ? (
                <div className="search">
                  <Search />
                  <input
                    type="text"
                    autoFocus
                    aria-label="Поиск по истории"
                    placeholder="Поиск по истории"
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                  />
                  <Icon
                    title="Закрыть поиск"
                    action={() => {
                      search("");
                      toggle({ ...ui, search: false });
                    }}
                  >
                    <X />
                  </Icon>
                </div>
              ) : (
                <Icon title="Поиск по истории · Ctrl+F" action={() => toggle({ ...ui, search: true })}>
                  <Search />
                </Icon>
              ))}
            <Icon title="Участники" action={() => toggle({ ...ui, open: !ui.open })} on={ui.open}>
              <UsersRound />
            </Icon>
            <Icon title="Настроить звук" action={() => open("audio")}>
              <Settings2 />
            </Icon>
          </div>
          {view === "chat" ? (
            <Chat
              key={friend.id}
              peer={peer}
              to={friend}
              lines={lines}
              filter={filter}
              error={showError}
              edit={() => open("profile")}
              invite={invite}
              refresh={() => refresh()}
              older={
                older
                  ? () => {
                      limit.current += 160;
                      refresh();
                    }
                  : undefined
              }
            />
          ) : (
            <div className="voice-view">
              <div className="soundmark">
                <AudioLines />
              </div>
              <h2>
                {live
                  ? s.voice && s.remoteVoice
                    ? "Идёт разговор"
                    : s.remoteVoice
                      ? "Друг ждёт вас"
                      : s.voice
                        ? "Ожидание друга"
                        : "Голосовой чат"
                  : "Разговор на двоих"}
              </h2>
              <p>
                {live
                  ? "Микрофон передаёт звук, когда оба участника вошли в чат."
                  : "Сначала установите связь с другом, затем включите голос."}
              </p>
              <div className="row justify-center my-7">
                {[me, ...(live ? [live] : [])].map((p, i) => (
                  <div className="speaker" key={p.id}>
                    <Avatar
                      size={78}
                      n={p.avatar}
                      talking={i === 0 ? !!s.stats?.localSpeech : !!s.stats?.remoteSpeech}
                    />
                    <b>{p.name}</b>
                    <small>
                      {(i === 0 ? s.voice : s.remoteVoice) ? "В голосовом чате" : "Вне голосового чата"}
                    </small>
                  </div>
                ))}
              </div>
              <div className="row justify-center">
                {live ? (
                  <>
                    {mic}
                    {joinButton}
                    {sound}
                  </>
                ) : (
                  <>
                    <button className="btn primary" onClick={() => invite()}>
                      <UserRoundPlus />
                      {pending ? "Открыть приглашение" : "Пригласить друга"}
                    </button>
                    <button className="btn secondary" onClick={() => open("audio")}>
                      <Mic />
                      Проверка звука
                    </button>
                  </>
                )}
              </div>
              {live && (
                <button className="link mt-6" onClick={() => navigate(live.id)}>
                  Открыть диалог <ChevronRight />
                </button>
              )}
            </div>
          )}
        </main>
        {ui.open && (
          <aside className="members">
            <div className="head">
              <h3>
                Участники <span>{live ? 2 : 1}</span>
              </h3>
            </div>
            <div className="members-list">
              {member(me)}
              {live && member(live)}
              {live ? (
                <>
                  <button className="channel subtle" onClick={() => open("stats")}>
                    <Signal />
                    Статистика
                  </button>
                  <button className="channel danger" onClick={() => open("disconnect")}>
                    <Unplug />
                    Отключиться
                  </button>
                </>
              ) : (
                <button className="add-user" onClick={() => invite(true)}>
                  <KeyRound />
                  Ввести код
                </button>
              )}
            </div>
            <div className="grow" />
            <button className="safety" onClick={() => open("stats")}>
              <ShieldCheck />
              {live ? "Защищено WebRTC" : "Локальное хранение"}
            </button>
          </aside>
        )}
      </div>
      {context && (
        <div
          className="popup fixed"
          style={{
            left: Math.min(innerWidth - 210, context.x),
            top: Math.min(innerHeight - 105, context.y),
          }}
        >
          <button onClick={() => card(context.p)}>
            <Check />
            Посмотреть ID
          </button>
          <button onClick={() => navigator.clipboard.writeText(context.p.id).catch(showError)}>
            <Copy />
            Скопировать ID
          </button>
        </div>
      )}
      {(box === "profile" || box === "audio" || box === "network") && (
        <Settings
          start={box === "profile" ? 0 : box === "audio" ? 1 : 2}
          peer={peer}
          close={exit}
          changed={() => rerender((n) => n + 1)}
        />
      )}
      {(box === "enter" || box === "create") && (
        <Invitation
          peer={peer}
          initial={box}
          close={exit}
          contact={pinned}
          openChat={(id) => {
            exit();
            navigate(id);
          }}
          network={() => open("stats")}
        />
      )}
      {box === "identity" && person && (
        <Modal title="Проверка профиля" close={exit}>
          <Identity p={person} />
        </Modal>
      )}
      {box === "disconnect" && (
        <Modal title="Завершить соединение?" close={exit}>
          <p className="my-5">
            История останется на компьютере. Для повторной связи потребуется новое приглашение.
          </p>
          <footer>
            <button className="btn secondary" onClick={exit}>
              Отмена
            </button>
            <button
              className="btn hang"
              onClick={() => {
                peer.close();
                exit();
              }}
            >
              Завершить
            </button>
          </footer>
        </Modal>
      )}
      {box === "stats" && (
        <Modal title="Подключение" close={exit}>
          <div className="stack mt-5">
            <div className="between">
              Состояние<b>{msg}</b>
            </div>
            {stats ? (
              <>
                <div className="between">
                  Маршрут<b>{stats.relay ? "Через TURN" : "Прямой WebRTC"}</b>
                </div>
                <div className="between">
                  Задержка RTT<b>{stats.rtt != null ? stats.rtt + " мс" : "Нет данных"}</b>
                </div>
                <div className="between">
                  Исходящий / входящий трафик
                  <b>
                    {(stats.sent / 1024).toFixed(1)} / {(stats.received / 1024).toFixed(1)} КБ
                  </b>
                </div>
                <div className="between">
                  Потери аудиопакетов
                  <b>{stats.loss == null ? "Нет данных" : stats.loss.toFixed(1) + "%"}</b>
                </div>
              </>
            ) : s.report ? (
              <Diagnostics report={s.report} />
            ) : (
              <p className="hint">
                Проверьте доступность STUN и разрешения брандмауэра. При строгом NAT попробуйте свой
                TURN. В одной локальной сети можно очистить поле STUN.
              </p>
            )}
            <button className="btn secondary" onClick={() => open("network")}>
              <Radio />
              Настройки сети
            </button>
          </div>
        </Modal>
      )}
      {error && (
        <div role="alert" className="toast">
          {error}
          <Icon title="Скрыть ошибку" action={() => warn("")}>
            <Minus />
          </Icon>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
