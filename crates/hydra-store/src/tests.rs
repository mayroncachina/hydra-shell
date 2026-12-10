// SPDX-License-Identifier: GPL-3.0-or-later
use super::*;

/// Vetores previsíveis: cada dimensão é um "assunto" reconhecido por palavras.
struct Topics;

impl Topics {
    fn vector(text: &str) -> Vec<f32> {
        let t = text.to_lowercase();
        let has = |words: &[&str]| words.iter().any(|w| t.contains(w)) as u8 as f32;
        vec![
            has(&["timeout", "não respondeu"]),
            has(&["pagamento", "gateway"]),
            has(&["disco", "espaço"]),
            0.01,
        ]
    }
}

impl Embedder for Topics {
    fn dimensions(&self) -> usize {
        4
    }
    fn embed_documents(&self, texts: &[String]) -> anyhow::Result<Vec<Vec<f32>>> {
        Ok(texts.iter().map(|t| Self::vector(t)).collect())
    }
    fn embed_query(&self, text: &str) -> anyhow::Result<Vec<f32>> {
        Ok(Self::vector(text))
    }
}

fn item(source: &str, title: &str, text: &str, created: i64) -> Item {
    Item {
        source: source.into(),
        title: title.into(),
        text: text.into(),
        created,
        ..Default::default()
    }
}

#[test]
fn words_meaning_secrets_and_retention() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("hydra.db")).unwrap();
    store
        .add(item(
            "resposta",
            "POST /pagar",
            r#"{"erro":{"mensagem":"gateway não respondeu em 30s"},"token":"abc123xyz"}"#,
            100,
        ))
        .unwrap();
    store
        .add(item("historico", "df -h", "disco cheio, sem espaço", 200))
        .unwrap();
    store
        .add(item(
            "historico",
            "export API_TOKEN=zzz999",
            "export API_TOKEN=zzz999",
            300,
        ))
        .unwrap();

    let dump = serde_json::to_string(&store.export().unwrap()).unwrap();
    assert!(
        !dump.contains("abc123xyz") && !dump.contains("zzz999"),
        "{dump}"
    );

    let words = store
        .search_words("nao respondeu", &Filter::default(), 10)
        .unwrap();
    assert_eq!(words.len(), 1);
    // caracteres da sintaxe do FTS não quebram a busca
    assert!(store
        .search_words("\"( OR *", &Filter::default(), 10)
        .unwrap()
        .is_empty());

    assert_eq!(store.index_pending(&Topics, 100).unwrap(), 3);
    assert_eq!(store.index_pending(&Topics, 100).unwrap(), 0);
    let hits = store
        .search_meaning(
            &Topics,
            "erro de timeout no pagamento",
            &Filter::default(),
            2,
        )
        .unwrap();
    assert_eq!(hits[0].item.title, "POST /pagar");
    assert_eq!(hits[0].paths[0].path, "erro.mensagem");

    let only_history = Filter {
        sources: vec!["historico".into()],
        ..Default::default()
    };
    assert!(store
        .search_meaning(&Topics, "pagamento", &only_history, 5)
        .unwrap()
        .iter()
        .all(|h| h.item.source == "historico"));

    assert_eq!(store.recent("historico", "df", 10).unwrap().len(), 1);
    assert_eq!(store.purge_older_than(150).unwrap(), 1);
    store.trim("historico", 1).unwrap();
    assert_eq!(store.usage().unwrap().items, 1);
    store.clear().unwrap();
    assert_eq!(store.usage().unwrap().vectors, 0);
}

#[test]
fn json_chunks_skip_numbers_and_secrets() {
    let chunks = json_chunks(&serde_json::json!({
        "itens": [{"descricao": "Cadeira azul", "preco": 10}],
        "senha": "nunca indexar", "ok": true
    }));
    assert_eq!(
        chunks,
        [("itens[].descricao".to_string(), "Cadeira azul".to_string())]
    );
}

/// `HYDRA_MODEL_CACHE=… cargo test -p hydra-store --features local-model -- --ignored`
/// Só paráfrases em português: com inglês e comandos curtos o e5-small erra (docs/DECISOES.md).
#[cfg(feature = "local-model")]
#[test]
#[ignore = "baixa o modelo (~460 MB em cache)"]
fn real_model_finds_by_meaning() {
    let cache = std::env::var("HYDRA_MODEL_CACHE").expect("HYDRA_MODEL_CACHE");
    let model = LocalModel::load(std::path::Path::new(&cache)).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("hydra.db")).unwrap();
    for (title, text) in [
        ("disco", "disco sem espaço livre"),
        ("gato", "gato dormindo no sofá"),
        ("login", "usuário autenticado com sucesso"),
    ] {
        store.add(item("log", title, text, 1)).unwrap();
    }
    store.index_pending(&model, 10).unwrap();
    for (query, expected) in [
        ("disco cheio", "disco"),
        ("a pessoa entrou na conta", "login"),
    ] {
        let hits = store
            .search_meaning(&model, query, &Filter::default(), 3)
            .unwrap();
        assert_eq!(hits[0].item.title, expected, "{query}");
    }
}
