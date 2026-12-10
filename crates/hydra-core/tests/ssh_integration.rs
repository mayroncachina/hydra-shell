// SPDX-License-Identifier: GPL-3.0-or-later
//! Precisa do servidor de `docker/sshd-test`: rode `scripts/test-ssh.sh`.

use hydra_core::config::HttpSettings;
use hydra_core::docker::Engine;
use hydra_core::hosts::{AuthKind, Host};
use hydra_core::http::{client, Request};
use hydra_core::ssh::sftp::Sftp;
use hydra_core::ssh::tunnel::{Tunnel, TunnelKind, TunnelSpec};
use hydra_core::ssh::{trust_host, Hop, SshError, SshSession};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn port() -> u16 {
    std::env::var("HYDRA_SSH_PORT")
        .expect("HYDRA_SSH_PORT")
        .parse()
        .unwrap()
}

fn host(auth: AuthKind) -> Host {
    Host {
        id: "t".into(),
        endereco: "127.0.0.1".into(),
        porta: port(),
        usuario: "hydra".into(),
        auth,
        chave: std::env::var("HYDRA_SSH_KEY").unwrap_or_default(),
        ..Default::default()
    }
}

fn password_hop() -> Hop {
    Hop {
        host: host(AuthKind::Senha),
        secret: Some("hydra-test-only".into()),
    }
}

async fn connect(known: &PathBuf, hop: Hop) -> SshSession {
    match SshSession::connect(&[hop_clone(&hop)], known).await {
        Err(SshError::UnknownHost {
            host, port, key, ..
        }) => {
            trust_host(&host, port, &key, known).unwrap();
            SshSession::connect(&[hop], known).await.expect("conexão")
        }
        Ok(s) => s,
        Err(e) => panic!("{e}"),
    }
}

fn hop_clone(h: &Hop) -> Hop {
    Hop {
        host: h.host.clone(),
        secret: h.secret.clone(),
    }
}

#[tokio::test]
#[ignore = "precisa do sshd de teste"]
async fn full_ssh_flow() {
    let dir = tempfile::tempdir().unwrap();
    let known = dir.path().join("known_hosts");

    // 1. servidor desconhecido é recusado até o usuário aceitar
    let first = SshSession::connect(&[password_hop()], &known).await;
    assert!(matches!(first, Err(SshError::UnknownHost { .. })));
    let session = Arc::new(connect(&known, password_hop()).await);

    // 2. senha errada
    let wrong = Hop {
        host: host(AuthKind::Senha),
        secret: Some("errada".into()),
    };
    assert!(matches!(
        SshSession::connect(&[wrong], &known).await,
        Err(SshError::AuthFailed { .. })
    ));

    // 3. chave privada
    let by_key = Hop {
        host: host(AuthKind::Chave),
        secret: None,
    };
    SshSession::connect(&[by_key], &known)
        .await
        .expect("login por chave");

    // 4. exec e detecção do sistema
    let (code, out) = session.exec("echo oi; exit 3").await.unwrap();
    assert_eq!((code, out.trim()), (3, "oi"));
    assert_eq!(session.detect_os().await.os, "alpinelinux");
    session.ping().await.unwrap();

    // 5. shell interativo com PTY
    let seen = Arc::new(Mutex::new(String::new()));
    let sink = seen.clone();
    let shell = session
        .open_shell(
            None,
            80,
            24,
            move |d| sink.lock().unwrap().push_str(&String::from_utf8_lossy(d)),
            |_| {},
        )
        .await
        .unwrap();
    shell.resize(100, 30);
    shell.write(b"echo shell-$((6*7)); stty size\n").unwrap();
    for _ in 0..50 {
        if seen.lock().unwrap().contains("30 100") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let text = seen.lock().unwrap().clone();
    assert!(
        text.contains("shell-42") && text.contains("30 100"),
        "{text}"
    );
    shell.close();

    // 6. SFTP: enviar, listar, baixar, renomear, apagar
    let sftp = Sftp::open(&session).await.unwrap();
    let local = dir.path().join("a.txt");
    std::fs::write(&local, "conteúdo").unwrap();
    sftp.upload(&local, "/tmp/enviado.txt").await.unwrap();
    assert!(sftp
        .list("/tmp")
        .await
        .unwrap()
        .iter()
        .any(|e| e.name == "enviado.txt"));
    sftp.rename("/tmp/enviado.txt", "/tmp/novo.txt")
        .await
        .unwrap();
    let back = dir.path().join("b.txt");
    sftp.download("/tmp/novo.txt", &back).await.unwrap();
    assert_eq!(std::fs::read_to_string(back).unwrap(), "conteúdo");
    assert_eq!(
        sftp.read_text("/tmp/novo.txt", 100).await.unwrap(),
        "conteúdo"
    );
    sftp.remove("/tmp/novo.txt", false).await.unwrap();

    // 7. túnel local até o HTTP interno
    let spec = TunnelSpec {
        kind: TunnelKind::Local,
        listen_port: 0,
        target_host: "127.0.0.1".into(),
        target_port: 8080,
    };
    let tunnel = Tunnel::open(session.clone(), &spec).await.unwrap();
    let mut socket = tokio::net::TcpStream::connect(("127.0.0.1", tunnel.port))
        .await
        .unwrap();
    socket.write_all(b"GET / HTTP/1.0\r\n\r\n").await.unwrap();
    let mut reply = String::new();
    socket.read_to_string(&mut reply).await.unwrap();
    assert!(reply.contains("interno"), "{reply}");
    tunnel.close().await;

    // 8. túnel remoto: o servidor alcança uma porta daqui
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let local_port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        let (mut s, _) = listener.accept().await.unwrap();
        s.write_all(b"daqui\n").await.unwrap();
    });
    let spec = TunnelSpec {
        kind: TunnelKind::Remoto,
        listen_port: 9099,
        target_host: "127.0.0.1".into(),
        target_port: local_port,
    };
    let tunnel = Tunnel::open(session.clone(), &spec).await.unwrap();
    let (_, out) = session
        .exec("nc 127.0.0.1 9099 </dev/null | head -n1")
        .await
        .unwrap();
    assert_eq!(out.trim(), "daqui");
    tunnel.close().await;

    // 9. requisição HTTP pela conexão SSH (SOCKS)
    let request = Request {
        method: "GET".into(),
        url: "http://127.0.0.1:8080/".into(),
        ..Default::default()
    };
    let response = client::send(&request, &HttpSettings::default(), Some(session.clone()))
        .await
        .unwrap();
    assert!(response.body.contains("interno"));

    // 10. Docker remoto pelo socket encaminhado
    let engine = Engine::remote(session.clone(), "/tmp/docker.sock").unwrap();
    let containers = engine.containers().await.unwrap();
    assert_eq!(containers[0].name, "remoto-web-1");

    // 11. salto (ProxyJump): destino alcançado de dentro do primeiro servidor
    let mut inner = host(AuthKind::Senha);
    inner.porta = 22;
    let chain = [
        password_hop(),
        Hop {
            host: inner.clone(),
            secret: Some("hydra-test-only".into()),
        },
    ];
    let jumped = match SshSession::connect(&chain, &known).await {
        Err(SshError::UnknownHost {
            host, port, key, ..
        }) => {
            trust_host(&host, port, &key, &known).unwrap();
            SshSession::connect(&chain, &known).await.expect("salto")
        }
        other => other.expect("salto"),
    };
    assert_eq!(jumped.exec("echo ok").await.unwrap().1.trim(), "ok");

    // 12. chave do servidor trocada é denunciada
    let other = russh::keys::PrivateKey::random(
        &mut russh::keys::key::safe_rng(),
        russh::keys::Algorithm::Ed25519,
    )
    .unwrap();
    let tampered = dir.path().join("tampered");
    let public = other.public_key().to_openssh().unwrap();
    std::fs::write(&tampered, format!("[127.0.0.1]:{} {public}\n", port())).unwrap();
    let changed = SshSession::connect(&[password_hop()], &tampered).await;
    assert!(
        matches!(changed, Err(SshError::HostKeyChanged { .. })),
        "{:?}",
        changed.err()
    );
    session.disconnect().await;
}
