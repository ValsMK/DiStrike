//! Resolve relay names via Windows' configured resolver, including its VPN
//! policies. Sending our own DNS packets to port 53 fails on some adapters.
use iroh::dns::{BoxIter, DnsError, Resolver, TxtRecordData};
use n0_error::e;
use n0_future::boxed::BoxFuture;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

#[derive(Debug)]
pub struct System;

fn resolve<T: Send + 'static>(
    name: String,
    select: fn(IpAddr) -> Option<T>,
) -> BoxFuture<Result<BoxIter<T>, DnsError>> {
    Box::pin(async move {
        let results = tokio::net::lookup_host((name.trim_end_matches('.'), 443))
            .await
            .map_err(|_| e!(DnsError::NoResponse))?;
        let addresses: Vec<_> = results.filter_map(|a| select(a.ip())).collect();
        if addresses.is_empty() {
            return Err(e!(DnsError::NoResponse));
        }
        let iter: BoxIter<T> = Box::new(addresses.into_iter());
        Ok(iter)
    })
}
impl Resolver for System {
    fn lookup_ipv4(&self, name: String) -> BoxFuture<Result<BoxIter<Ipv4Addr>, DnsError>> {
        resolve(name, |ip| match ip {
            IpAddr::V4(v) => Some(v),
            _ => None,
        })
    }
    fn lookup_ipv6(&self, name: String) -> BoxFuture<Result<BoxIter<Ipv6Addr>, DnsError>> {
        resolve(name, |ip| match ip {
            IpAddr::V6(v) => Some(v),
            _ => None,
        })
    }
    fn lookup_txt(&self, _: String) -> BoxFuture<Result<BoxIter<TxtRecordData>, DnsError>> {
        Box::pin(async { Err(e!(DnsError::NoResponse)) })
    }
    fn clear_cache(&self) {}
    fn reset(&self) -> Box<dyn Resolver> {
        Box::new(Self)
    }
}
