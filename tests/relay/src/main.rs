//! Loopback fixture for the two-browser test only. No public listener.
use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use tokio::net::UdpSocket;
use turn::{
    Error,
    auth::{AuthHandler, generate_auth_key},
    relay::relay_static::RelayAddressGeneratorStatic,
    server::{
        Server,
        config::{ConnConfig, ServerConfig},
    },
};
use webrtc_util::vnet::net::Net;

const REALM: &str = "distrike.test";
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
struct LocalUser(Vec<u8>);
impl AuthHandler for LocalUser {
    fn auth_handle(&self, user: &str, realm: &str, src: SocketAddr) -> Result<Vec<u8>, Error> {
        if src.ip().is_loopback() && user == "pair" && realm == REALM {
            Ok(self.0.clone())
        } else {
            Err(Error::ErrFakeErr)
        }
    }
}
#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Error> {
    let password = std::env::var("DISTRIKE_RELAY_TEST_SECRET").expect("Run through tests/pair.mjs");
    let conn = Arc::new(UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).await?);
    #[cfg(windows)]
    keep_listening(&conn)?;
    let port = conn.local_addr()?.port();
    let generator = RelayAddressGeneratorStatic {
        address: Ipv4Addr::LOCALHOST.to_string(),
        relay_address: Ipv4Addr::LOCALHOST.into(),
        net: Arc::new(Net::new(None)),
    };
    let server = Server::new(ServerConfig {
        conn_configs: vec![ConnConfig {
            conn,
            relay_addr_generator: Box::new(generator),
        }],
        realm: REALM.into(),
        auth_handler: Arc::new(LocalUser(generate_auth_key("pair", REALM, &password))),
        alloc_close_notify: None,
        channel_bind_timeout: Duration::ZERO,
    })
    .await?;
    println!("{port}");
    tokio::time::sleep(Duration::from_secs(120)).await;
    server.close().await
}
