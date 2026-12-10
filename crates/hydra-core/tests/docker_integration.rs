// SPDX-License-Identifier: GPL-3.0-or-later
//! Só mexe no container criado por `scripts/test-docker.sh`.

use hydra_core::docker::Engine;

#[tokio::test]
#[ignore = "precisa do container de teste"]
async fn container_flow() {
    let name = std::env::var("HYDRA_TEST_CONTAINER").expect("HYDRA_TEST_CONTAINER");
    let engine = Engine::local().unwrap();
    assert!(!engine.version().await.unwrap().is_empty());
    let found = engine
        .containers()
        .await
        .unwrap()
        .into_iter()
        .find(|c| c.name == name)
        .expect("container");
    assert_eq!(found.state, "running");

    let mut logs = String::new();
    engine
        .logs(&found.id, false, |l| {
            logs.push_str(&l);
            true
        })
        .await
        .unwrap();
    assert!(logs.contains("hydra-log"), "{logs}");

    assert!(engine.stats(&found.id).await.unwrap().memory > 0);
    let inspect = engine.inspect(&found.id).await.unwrap().to_string();
    assert!(inspect.contains("API_TOKEN=••••••") && !inspect.contains("nao-mostrar"));
    assert!(engine
        .list_files(&found.id, "/etc")
        .await
        .unwrap()
        .contains("hostname"));

    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("enviado.txt");
    std::fs::write(&file, "x").unwrap();
    engine.upload(&found.id, &file, "/tmp").await.unwrap();
    let out = dir.path().join("saida");
    engine
        .download(&found.id, "/tmp/enviado.txt", &out)
        .await
        .unwrap();
    assert_eq!(
        std::fs::read_to_string(out.join("enviado.txt")).unwrap(),
        "x"
    );

    engine.images().await.unwrap();
    engine.volumes().await.unwrap();
    engine.networks().await.unwrap();
    engine.action(&found.id, "stop").await.unwrap();
    engine.action(&found.id, "start").await.unwrap();
}
