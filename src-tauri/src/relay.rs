//! An authenticated loopback TURN server with exactly one possible destination.
//! WebRTC owns ICE, SCTP, DTLS and Opus. Iroh carries the already protected
//! packets between two transient keys exchanged in the signed session.
//! The allocation has no outbound UDP socket, so it cannot proxy arbitrary IPs.
use async_trait::async_trait;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use iroh::{
    Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl,
    endpoint::{Connection, presets},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, OnceLock},
    time::Duration,
};
use tokio::{
    net::UdpSocket,
    sync::{Mutex, mpsc, oneshot},
    task::JoinHandle,
    time::timeout,
};
use turn::{
    auth::{AuthHandler, generate_auth_key},
    relay::RelayAddressGenerator,
    server::{
        Server,
        config::{ConnConfig, ServerConfig},
    },
};
use webrtc_util::Conn;
mod dns;

const ALPN: &[u8] = b"distrike/turn/1";
const REALM: &str = "distrike.local";
const MAX_PACKET: usize = 2048;
// A response to a recently closed local UDP port may cause WSAECONNRESET
// on the next receive. turn's server exits its read loop on any error.
#[cfg(windows)]
fn keep_listening(socket: &UdpSocket) -> std::io::Result<()> {
    use std::{os::windows::io::AsRawSocket, ptr};
    use windows_sys::Win32::Networking::WinSock::{SIO_UDP_CONNRESET, WSAIoctl};
    let enabled = 0u32;
    let mut written = 0u32;
    // SAFETY: this is a synchronous request on a live socket with a DWORD
    // input and no output buffer. Both variables outlive the call.
    let result = unsafe {
        WSAIoctl(
            socket.as_raw_socket() as _,
            SIO_UDP_CONNRESET,
            ptr::from_ref(&enabled).cast(),
            4,
            ptr::null_mut(),
            0,
            &mut written,
            ptr::null_mut(),
            None,
        )
    };
    if result != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
const UNAVAILABLE: &str = "Не удалось связаться с бесплатным ретранслятором iroh.";
const UNAVAILABLE_LOCAL: &str = "Не удалось запустить локальный TURN.";
const INVALID: &str = "Неверные параметры ретранслятора.";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Serialize, Deserialize, Clone)]
pub struct Route {
    key: String,
    relay: String,
    port: u16,
}

#[derive(Serialize)]
pub struct Local {
    route: Route,
    url: String,
    password: String,
}

struct Password(Vec<u8>);
impl AuthHandler for Password {
    fn auth_handle(
        &self,
        user: &str,
        realm: &str,
        src: SocketAddr,
    ) -> std::result::Result<Vec<u8>, turn::Error> {
        if src.ip().is_loopback() && user == "distrike" && realm == REALM {
            Ok(self.0.clone())
        } else {
            Err(turn::Error::ErrFakeErr)
        }
    }
}

type Packet = Vec<u8>;
struct Allocation {
    addr: SocketAddr,
    peer: OnceLock<SocketAddr>,
    rx: Mutex<mpsc::Receiver<Packet>>,
    tx: mpsc::Sender<Packet>,
}
struct Generator(Arc<Allocation>);

#[async_trait]
impl RelayAddressGenerator for Generator {
    fn validate(&self) -> std::result::Result<(), turn::Error> {
        Ok(())
    }
    fn supports_family(&self, ipv4: bool) -> bool {
        ipv4
    }
    async fn allocate_conn(
        &self,
        ipv4: bool,
        port: u16,
    ) -> std::result::Result<(Arc<dyn Conn + Send + Sync>, SocketAddr), turn::Error> {
        if !ipv4 || port != 0 {
            return Err(turn::Error::ErrInvalidRequestedFamilyValue);
        }
        Ok((self.0.clone(), self.0.addr))
    }
}

#[async_trait]
impl Conn for Allocation {
    async fn connect(&self, _addr: SocketAddr) -> webrtc_util::Result<()> {
        Err(webrtc_util::Error::ErrUseClosedNetworkConn)
    }
    async fn recv(&self, buf: &mut [u8]) -> webrtc_util::Result<usize> {
        Ok(self.recv_from(buf).await?.0)
    }
    async fn recv_from(&self, buf: &mut [u8]) -> webrtc_util::Result<(usize, SocketAddr)> {
        let mut rx = self.rx.lock().await;
        while let Some(data) = rx.recv().await {
            if let Some(&peer) = self.peer.get()
                && data.len() <= buf.len()
            {
                buf[..data.len()].copy_from_slice(&data);
                return Ok((data.len(), peer));
            }
        }
        Err(webrtc_util::Error::ErrUseClosedNetworkConn)
    }
    async fn send(&self, buf: &[u8]) -> webrtc_util::Result<usize> {
        let target = *self
            .peer
            .get()
            .ok_or(webrtc_util::Error::ErrUseClosedNetworkConn)?;
        self.send_to(buf, target).await
    }
    async fn send_to(&self, buf: &[u8], target: SocketAddr) -> webrtc_util::Result<usize> {
        // Other ICE checks, stale or oversized frames are discarded, like UDP loss.
        if self.peer.get() == Some(&target) && !buf.is_empty() && buf.len() <= MAX_PACKET {
            let _ = self.tx.try_send(buf.to_vec());
        }
        Ok(buf.len())
    }
    fn local_addr(&self) -> webrtc_util::Result<SocketAddr> {
        Ok(self.addr)
    }
    fn remote_addr(&self) -> Option<SocketAddr> {
        self.peer.get().copied()
    }
    async fn close(&self) -> webrtc_util::Result<()> {
        Ok(())
    }
    fn as_any(&self) -> &(dyn std::any::Any + Send + Sync) {
        self
    }
}

struct Pipes {
    tx: mpsc::Sender<Packet>,
    rx: mpsc::Receiver<Packet>,
}

struct Session {
    endpoint: Endpoint,
    server: Server,
    allocation: Arc<Allocation>,
    pipes: Option<Pipes>,
    task: Option<JoinHandle<()>>,
}

impl Session {
    async fn start() -> Result<(Self, Local)> {
        let endpoint = Endpoint::builder(presets::Minimal)
            .clear_ip_transports()
            .dns_resolver(iroh::dns::DnsResolver::custom(dns::System))
            .relay_mode(RelayMode::Default)
            .alpns(vec![ALPN.to_vec()])
            .bind()
            .await
            .map_err(|_| UNAVAILABLE)?;
        if timeout(Duration::from_secs(10), endpoint.online())
            .await
            .is_err()
        {
            endpoint.close().await;
            return Err(UNAVAILABLE);
        }
        let Some(relay) = endpoint.addr().relay_urls().next().map(ToString::to_string) else {
            endpoint.close().await;
            return Err(UNAVAILABLE);
        };
        let key = endpoint.id().to_string();
        let mut random = [0u8; 34];
        getrandom::fill(&mut random).map_err(|_| UNAVAILABLE_LOCAL)?;
        let password = URL_SAFE_NO_PAD.encode(&random[..32]);
        let port = 49152 + u16::from_be_bytes([random[32], random[33]]) % 16384;
        let conn = Arc::new(
            UdpSocket::bind((Ipv4Addr::LOCALHOST, 0))
                .await
                .map_err(|_| UNAVAILABLE_LOCAL)?,
        );
        #[cfg(windows)]
        keep_listening(&conn).map_err(|_| UNAVAILABLE_LOCAL)?;
        let url = format!(
            "turn:127.0.0.1:{}?transport=udp",
            conn.local_addr().map_err(|_| UNAVAILABLE_LOCAL)?.port()
        );
        let (to_ice, rx) = mpsc::channel(64);
        let (tx, from_ice) = mpsc::channel(64);
        let allocation = Arc::new(Allocation {
            addr: (Ipv4Addr::LOCALHOST, port).into(),
            peer: OnceLock::new(),
            rx: Mutex::new(rx),
            tx,
        });
        let server = Server::new(ServerConfig {
            conn_configs: vec![ConnConfig {
                conn,
                relay_addr_generator: Box::new(Generator(allocation.clone())),
            }],
            realm: REALM.into(),
            auth_handler: Arc::new(Password(generate_auth_key("distrike", REALM, &password))),
            alloc_close_notify: None,
            channel_bind_timeout: Duration::ZERO,
        })
        .await
        .map_err(|_| UNAVAILABLE_LOCAL)?;
        Ok((
            Self {
                endpoint,
                server,
                allocation,
                pipes: Some(Pipes {
                    tx: to_ice,
                    rx: from_ice,
                }),
                task: None,
            },
            Local {
                route: Route { key, relay, port },
                url,
                password,
            },
        ))
    }

    fn link(&mut self, remote: Route, dial: bool) -> Result<oneshot::Receiver<()>> {
        let peer: EndpointId = remote.key.parse().map_err(|_| INVALID)?;
        let relay: RelayUrl = remote.relay.parse().map_err(|_| INVALID)?;
        if remote.port < 49152
            || self.endpoint.id() == peer
            || !iroh::defaults::prod::default_relay_map().contains(&relay)
        {
            return Err(INVALID);
        }
        let mut pipes = self.pipes.take().ok_or(INVALID)?;
        self.allocation
            .peer
            .set((Ipv4Addr::LOCALHOST, remote.port).into())
            .map_err(|_| INVALID)?;
        let ep = self.endpoint.clone();
        let (ready, rx) = oneshot::channel();
        self.task = Some(tokio::spawn(async move {
            let mut ready = Some(ready);
            loop {
                let conn = if dial {
                    let addr = EndpointAddr::new(peer).with_relay_url(relay.clone());
                    let Ok(Ok(conn)) =
                        timeout(Duration::from_secs(6), ep.connect(addr, ALPN)).await
                    else {
                        tokio::time::sleep(Duration::from_millis(650)).await;
                        continue;
                    };
                    conn
                } else {
                    loop {
                        let Some(incoming) = ep.accept().await else {
                            return;
                        };
                        let Ok(Ok(conn)) =
                            timeout(Duration::from_secs(8), async { incoming.await }).await
                        else {
                            continue;
                        };
                        if conn.remote_id() == peer {
                            break conn;
                        }
                        conn.close(0u32.into(), b"unexpected peer");
                    }
                };
                if conn.remote_id() != peer {
                    return;
                }
                if let Some(notify) = ready.take() {
                    let _ = notify.send(());
                }
                forward(conn, &mut pipes).await;
                // Preserve the local TURN allocation across a transient relay loss.
                tokio::time::sleep(Duration::from_millis(350)).await;
            }
        }));
        Ok(rx)
    }

    async fn stop(self) {
        if let Some(task) = self.task {
            task.abort()
        }
        drop(self.pipes);
        let _ = self.server.close().await;
        self.endpoint.close().await;
    }
}

// QUIC datagrams avoid blocking audio on a lost packet. Larger DTLS/SCTP
// packets that exceed QUIC's path MTU use one bounded unidirectional stream.
async fn forward(conn: Connection, pipes: &mut Pipes) {
    let transmit = async {
        while let Some(buf) = pipes.rx.recv().await {
            if buf.len() <= conn.max_datagram_size().unwrap_or(0) {
                if conn.send_datagram(buf.into()).is_err() && conn.close_reason().is_some() {
                    break;
                }
            } else {
                let Ok(mut stream) = conn.open_uni().await else {
                    break;
                };
                if stream.write_all(&buf).await.is_err() || stream.finish().is_err() {
                    break;
                }
            }
        }
    };
    let datagrams = async {
        while let Ok(buf) = conn.read_datagram().await {
            if buf.len() <= MAX_PACKET {
                let _ = pipes.tx.try_send(buf.to_vec());
            }
        }
    };
    let streams = async {
        while let Ok(mut stream) = conn.accept_uni().await {
            let Ok(Ok(buf)) = timeout(Duration::from_secs(5), stream.read_to_end(MAX_PACKET)).await
            else {
                continue;
            };
            let _ = pipes.tx.try_send(buf);
        }
    };
    tokio::select! {_=transmit=>{},_=datagrams=>{},_=streams=>{}}
    conn.close(0u32.into(), b"closed");
}

#[derive(Default)]
pub struct Relays(Mutex<HashMap<String, Session>>);

#[tauri::command]
pub async fn turn_open(state: tauri::State<'_, Relays>) -> Result<Local> {
    let (session, local) = Session::start().await?;
    let mut sessions = state.0.lock().await;
    if sessions.len() >= 3 {
        drop(sessions);
        session.stop().await;
        return Err(UNAVAILABLE_LOCAL);
    }
    sessions.insert(local.route.key.clone(), session);
    Ok(local)
}

#[tauri::command]
pub async fn turn_link(
    state: tauri::State<'_, Relays>,
    key: String,
    remote: Route,
    dial: bool,
) -> Result<()> {
    let ready = state
        .0
        .lock()
        .await
        .get_mut(&key)
        .ok_or(INVALID)?
        .link(remote, dial)?;
    ready.await.map_err(|_| UNAVAILABLE)
}

#[tauri::command]
pub async fn turn_close(state: tauri::State<'_, Relays>, key: String) -> Result<()> {
    let session = state.0.lock().await.remove(&key);
    if let Some(session) = session {
        session.stop().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "Uses the public iroh test relays over HTTPS"]
    async fn relay_roundtrip() {
        if std::env::var_os("DISTRIKE_TEST_TRACE").is_some() {
            let _ = tracing_subscriber::fmt()
                .with_max_level(tracing_subscriber::filter::LevelFilter::DEBUG)
                .without_time()
                .with_ansi(false)
                .try_init();
        }
        let (a, b) = tokio::join!(Session::start(), Session::start());
        let (mut a, local_a) = a.expect("first relay");
        let (mut b, local_b) = b.expect("second relay");
        assert_ne!(local_a.password, local_b.password);
        assert!(
            a.link(
                Route {
                    relay: "https://example.org/".into(),
                    ..local_b.route.clone()
                },
                true
            )
            .is_err()
        );
        let guest = b.link(local_a.route, false).unwrap();
        let host = a.link(local_b.route, true).unwrap();
        timeout(Duration::from_secs(25), async {
            guest.await.unwrap();
            host.await.unwrap();
        })
        .await
        .unwrap();
        for (src, dst) in [(&a, &b), (&b, &a)] {
            for size in [96, 1450] {
                let mut buf = [0; MAX_PACKET];
                src.allocation.send(&vec![42; size]).await.unwrap();
                let (n, from) = timeout(Duration::from_secs(8), dst.allocation.recv_from(&mut buf))
                    .await
                    .unwrap()
                    .unwrap();
                assert_eq!(from, src.allocation.addr);
                assert_eq!(&buf[..n], vec![42; size]);
            }
        }
        tokio::join!(a.stop(), b.stop());
    }
}
