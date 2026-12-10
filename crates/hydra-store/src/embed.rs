// SPDX-License-Identifier: GPL-3.0-or-later
//! Quem transforma texto em vetor.

use anyhow::Result;

pub trait Embedder: Send + Sync {
    fn dimensions(&self) -> usize;
    fn embed_documents(&self, texts: &[String]) -> Result<Vec<Vec<f32>>>;
    fn embed_query(&self, text: &str) -> Result<Vec<f32>>;
}

/// multilingual-e5-small rodando na própria máquina.
#[cfg(feature = "local-model")]
pub struct LocalModel(std::sync::Mutex<fastembed::TextEmbedding>);

#[cfg(feature = "local-model")]
impl LocalModel {
    /// Baixa o modelo para `cache` na primeira vez. Chamar só com o consentimento do usuário.
    pub fn load(cache: &std::path::Path) -> Result<Self> {
        let options =
            fastembed::TextInitOptions::new(fastembed::EmbeddingModel::MultilingualE5Small)
                .with_cache_dir(cache.to_path_buf())
                .with_show_download_progress(false);
        Ok(Self(std::sync::Mutex::new(
            fastembed::TextEmbedding::try_new(options)?,
        )))
    }

    fn run(&self, texts: Vec<String>) -> Result<Vec<Vec<f32>>> {
        self.0.lock().expect("modelo").embed(texts, None)
    }
}

#[cfg(feature = "local-model")]
impl Embedder for LocalModel {
    fn dimensions(&self) -> usize {
        384
    }
    // Os modelos E5 esperam esses prefixos.
    fn embed_documents(&self, texts: &[String]) -> Result<Vec<Vec<f32>>> {
        self.run(texts.iter().map(|t| format!("passage: {t}")).collect())
    }
    fn embed_query(&self, text: &str) -> Result<Vec<f32>> {
        Ok(self.run(vec![format!("query: {text}")])?.remove(0))
    }
}
