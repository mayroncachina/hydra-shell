// SPDX-License-Identifier: GPL-3.0-or-later
//! "Ver certificado": abre uma conexão TLS só para ler o certificado que o servidor
//! mostra, sem confiar nele e sem mandar nenhuma requisição. Serve à tela de erro de
//! certificado, para a pessoa decidir antes de aceitar.

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use x509_cert::Certificate;
use x509_cert::der::{Decode, Encode};

const TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerCert {
    pub subject: String,
    pub issuer: String,
    /// Validade, em milissegundos desde 1970.
    pub not_before: u64,
    pub not_after: u64,
    /// Nomes que o certificado cobre (DNS e IP).
    pub names: Vec<String>,
    /// SHA-256 do certificado, em hexadecimal com dois-pontos.
    pub sha256: String,
    pub self_signed: bool,
    /// Certificados intermediários que vieram junto.
    pub intermediates: usize,
}

/// Aceita qualquer certificado e guarda o que veio. Só serve para ler: nada é enviado
/// por esta conexão.
#[derive(Debug)]
struct Capture {
    seen: Mutex<Option<(Vec<u8>, usize)>>,
    schemes: Vec<SignatureScheme>,
}

impl ServerCertVerifier for Capture {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        *self.seen.lock().unwrap() = Some((end_entity.to_vec(), intermediates.len()));
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.schemes.clone()
    }
}

/// Lê os campos que a tela mostra de um certificado em DER.
pub(crate) fn describe(der: &[u8], intermediates: usize) -> Result<PeerCert, String> {
    let cert = Certificate::from_der(der).map_err(|e| format!("Certificado ilegível: {e}"))?;
    let tbs = cert.tbs_certificate();
    let subject = tbs.subject().to_string();
    let issuer = tbs.issuer().to_string();
    let validity = tbs.validity();
    let ms = |t: &x509_cert::time::Time| t.to_unix_duration().as_millis() as u64;
    let mut names = Vec::new();
    if let Ok(Some(san)) = tbs.get_extension::<x509_cert::ext::pkix::SubjectAltName>() {
        for name in san.1.0 {
            match name {
                x509_cert::ext::pkix::name::GeneralName::DnsName(n) => names.push(n.to_string()),
                x509_cert::ext::pkix::name::GeneralName::IpAddress(ip) => {
                    let b = ip.as_bytes();
                    if b.len() == 4 {
                        names.push(format!("{}.{}.{}.{}", b[0], b[1], b[2], b[3]));
                    } else if b.len() == 16 {
                        let a: [u8; 16] = b.try_into().unwrap_or_default();
                        names.push(std::net::Ipv6Addr::from(a).to_string());
                    }
                }
                _ => {}
            }
        }
    }
    let digest = Sha256::digest(cert.to_der().map_err(|e| e.to_string())?);
    let sha256 = digest
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":");
    Ok(PeerCert {
        self_signed: subject == issuer,
        subject,
        issuer,
        not_before: ms(&validity.not_before),
        not_after: ms(&validity.not_after),
        names,
        sha256,
        intermediates,
    })
}

/// O certificado que o servidor de `url` (https) mostra.
#[tauri::command(async)]
pub fn http_peer_certificate(url: String) -> Result<PeerCert, String> {
    let url = reqwest::Url::parse(url.trim()).map_err(|_| "Endereço inválido.".to_string())?;
    if url.scheme() != "https" {
        return Err("Só endereços https têm certificado.".into());
    }
    let host = url
        .host_str()
        .ok_or("Endereço sem host.")?
        .trim_matches(['[', ']'])
        .to_string();
    let port = url.port().unwrap_or(443);
    let addr = (host.as_str(), port)
        .to_socket_addrs()
        .map_err(|e| format!("Não achou {host}: {e}"))?
        .next()
        .ok_or_else(|| format!("Não achou {host}."))?;
    let mut sock = TcpStream::connect_timeout(&addr, TIMEOUT)
        .map_err(|e| format!("Não conectou em {host}:{port}: {e}"))?;
    sock.set_read_timeout(Some(TIMEOUT)).ok();
    sock.set_write_timeout(Some(TIMEOUT)).ok();

    crate::requests::crypto();
    let provider = rustls::crypto::CryptoProvider::get_default()
        .cloned()
        .ok_or("Criptografia do TLS indisponível.")?;
    let capture = Arc::new(Capture {
        seen: Mutex::new(None),
        schemes: provider
            .signature_verification_algorithms
            .supported_schemes(),
    });
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(capture.clone())
        .with_no_client_auth();
    let name = ServerName::try_from(host.clone()).map_err(|_| format!("Host inválido: {host}"))?;
    let mut conn =
        rustls::ClientConnection::new(Arc::new(config), name).map_err(|e| e.to_string())?;
    // O aperto de mão pode falhar depois do certificado (ex.: o servidor pede mTLS):
    // o que importa é o certificado que já chegou.
    while conn.is_handshaking() {
        if conn.complete_io(&mut sock).is_err() {
            break;
        }
    }
    let seen = capture.seen.lock().unwrap().take();
    let (der, intermediates) = seen.ok_or("O servidor não mostrou certificado.")?;
    describe(&der, intermediates)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Certificado autoassinado de teste (gerado para isto; a chave foi descartada).
    const TEST_CERT: &[u8] = include_bytes!("../tests/fixtures/cert-teste.der");

    #[test]
    fn describes_a_certificate() {
        let c = describe(TEST_CERT, 0).unwrap();
        assert!(c.subject.contains("hydra-teste"), "{}", c.subject);
        assert!(c.self_signed);
        assert!(c.names.iter().any(|n| n == "localhost"), "{:?}", c.names);
        assert!(c.names.iter().any(|n| n == "127.0.0.1"), "{:?}", c.names);
        assert!(c.not_after > c.not_before);
        assert_eq!(c.sha256.len(), 32 * 3 - 1);
    }

    /// Precisa de `openssl s_server` em 127.0.0.1:8443 (HYDRA_PEER_CERT=1).
    #[test]
    #[ignore]
    fn reads_local_server_certificate() {
        if std::env::var("HYDRA_PEER_CERT").is_err() {
            return;
        }
        let c = http_peer_certificate("https://127.0.0.1:8443/".into()).unwrap();
        assert!(!c.sha256.is_empty());
        println!("{c:?}");
    }
}
