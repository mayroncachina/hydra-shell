// SPDX-License-Identifier: GPL-3.0-or-later
//! Cliente HTTP simples: coleções, ambientes, envio e geração de código.

pub mod client;
pub mod codegen;
pub mod env;
pub mod import;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Pair {
    pub name: String,
    pub value: String,
    pub disabled: bool,
}

impl Pair {
    pub fn new(name: impl Into<String>, value: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            value: value.into(),
            disabled: false,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Body {
    #[default]
    None,
    Json {
        content: String,
    },
    Text {
        content: String,
    },
    Form {
        fields: Vec<Pair>,
    },
    /// Campos cujo valor começa com `@` são arquivos.
    Multipart {
        fields: Vec<Pair>,
    },
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Auth {
    #[default]
    None,
    Bearer {
        token: String,
    },
    Basic {
        user: String,
        password: String,
    },
    ApiKey {
        name: String,
        value: String,
        in_query: bool,
    },
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Request {
    pub name: String,
    pub folder: String,
    pub method: String,
    pub url: String,
    pub headers: Vec<Pair>,
    pub params: Vec<Pair>,
    pub body: Body,
    pub auth: Auth,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Collection {
    pub name: String,
    pub source: String,
    pub requests: Vec<Request>,
}
