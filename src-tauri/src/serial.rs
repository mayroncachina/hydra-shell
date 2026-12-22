// SPDX-License-Identifier: GPL-3.0-or-later
//! Conexão serial: liga uma aba a uma porta (COM3, /dev/ttyUSB0) para falar com
//! roteadores, placas e outros aparelhos pelo console.
//!
//! Comandos: `serial_ports`, `open_serial_session`.

use crate::pty::{self, Session, Sessions};
use serde::{Deserialize, Serialize};
use serialport::{DataBits, FlowControl, Parity, SerialPort, SerialPortType, StopBits};
use std::io::{ErrorKind, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, State};

/// Velocidades aceitas (as de sempre dos aparelhos).
const BAUDS: [u32; 12] = [
    300, 1200, 2400, 4800, 9600, 19_200, 38_400, 57_600, 115_200, 230_400, 460_800, 921_600,
];

/// Como a aba fala com a porta.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialOptions {
    pub port: String,
    pub baud: u32,
    /// 5 a 8.
    pub data_bits: u8,
    /// "nenhuma", "par" ou "impar".
    pub parity: String,
    /// 1 ou 2.
    pub stop_bits: u8,
    /// "nenhum", "hardware" (RTS/CTS) ou "software" (XON/XOFF).
    pub flow: String,
    /// O que o Enter manda: "cr", "crlf" ou "lf".
    pub enter: String,
    /// Mostrar na tela o que se digita (aparelhos que não devolvem o eco).
    pub echo: bool,
}

/// Porta aberta numa aba.
pub struct SerialHandle {
    port: Box<dyn SerialPort>,
    pub label: String,
    /// O nome da porta (COM3), para não abrir a mesma em duas abas.
    name: String,
    enter: &'static str,
    echo: bool,
    /// Para mostrar o eco local junto com a saída.
    out: mpsc::Sender<Vec<u8>>,
    stop: Arc<AtomicBool>,
}

impl SerialHandle {
    pub fn write(&mut self, data: &[u8]) -> Result<(), String> {
        let mut bytes = Vec::with_capacity(data.len() + 4);
        for &b in data {
            if b == b'\r' {
                bytes.extend_from_slice(self.enter.as_bytes());
            } else {
                bytes.push(b);
            }
        }
        self.port.write_all(&bytes).map_err(|e| e.to_string())?;
        if self.echo {
            let mut shown = Vec::with_capacity(bytes.len() + 4);
            for &b in data {
                match b {
                    b'\r' => shown.extend_from_slice(b"\r\n"),
                    // Backspace/Delete: apaga o caractere na tela.
                    0x7f | 0x08 => shown.extend_from_slice(b"\x08 \x08"),
                    _ => shown.push(b),
                }
            }
            let _ = self.out.send(shown);
        }
        Ok(())
    }

    /// Para a leitura e solta a porta.
    pub fn close(self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub name: String,
    /// "USB-SERIAL CH340 (1a86:7523)", "Bluetooth", ou vazio.
    pub description: String,
}

/// Portas seriais deste computador.
#[tauri::command]
pub fn serial_ports() -> Result<Vec<PortInfo>, String> {
    let mut ports: Vec<PortInfo> = serialport::available_ports()
        .map_err(|e| format!("não foi possível listar as portas: {e}"))?
        .into_iter()
        .map(|p| {
            let description = match p.port_type {
                SerialPortType::UsbPort(usb) => {
                    let name = usb
                        .product
                        .or(usb.manufacturer)
                        .unwrap_or_else(|| "USB".into());
                    format!("{name} ({:04x}:{:04x})", usb.vid, usb.pid)
                }
                SerialPortType::BluetoothPort => "Bluetooth".into(),
                SerialPortType::PciPort => "PCI".into(),
                SerialPortType::Unknown => String::new(),
            };
            PortInfo {
                name: p.port_name,
                description,
            }
        })
        .collect();
    ports.sort_by_key(|p| natural_key(&p.name));
    ports.dedup_by(|a, b| a.name == b.name);
    Ok(ports)
}

/// COM2 antes de COM10.
fn natural_key(name: &str) -> (String, u32) {
    let digits: String = name
        .chars()
        .rev()
        .take_while(char::is_ascii_digit)
        .collect();
    let number = digits
        .chars()
        .rev()
        .collect::<String>()
        .parse()
        .unwrap_or(0);
    (name[..name.len() - digits.len()].to_string(), number)
}

fn valid_port(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.contains(['\n', '\r', '\0'])
        && (name.to_ascii_uppercase().starts_with("COM")
            || name.starts_with("\\\\.\\")
            || name.starts_with("/dev/"))
}

fn settings(
    o: &SerialOptions,
) -> Result<(DataBits, Parity, StopBits, FlowControl, &'static str), String> {
    if !BAUDS.contains(&o.baud) {
        return Err(format!("velocidade inválida: {}", o.baud));
    }
    let data = match o.data_bits {
        5 => DataBits::Five,
        6 => DataBits::Six,
        7 => DataBits::Seven,
        8 => DataBits::Eight,
        n => return Err(format!("bits de dados inválidos: {n}")),
    };
    let parity = match o.parity.as_str() {
        "nenhuma" => Parity::None,
        "par" => Parity::Even,
        "impar" => Parity::Odd,
        p => return Err(format!("paridade inválida: {p}")),
    };
    let stop = match o.stop_bits {
        1 => StopBits::One,
        2 => StopBits::Two,
        n => return Err(format!("bits de parada inválidos: {n}")),
    };
    let flow = match o.flow.as_str() {
        "nenhum" => FlowControl::None,
        "hardware" => FlowControl::Hardware,
        "software" => FlowControl::Software,
        f => return Err(format!("controle de fluxo inválido: {f}")),
    };
    let enter = match o.enter.as_str() {
        "cr" => "\r",
        "crlf" => "\r\n",
        "lf" => "\n",
        e => return Err(format!("Enter inválido: {e}")),
    };
    Ok((data, parity, stop, flow, enter))
}

/// Mensagem que a pessoa entende para o erro de abrir a porta.
fn explain(port: &str, e: &serialport::Error) -> String {
    match e.kind() {
        // No Windows, "acesso negado" (porta presa a outro programa) também vem como NoDevice:
        // se a porta ainda aparece na lista do sistema, ela existe e está em uso.
        serialport::ErrorKind::NoDevice
            if serialport::available_ports().is_ok_and(|ports| {
                ports.iter().any(|p| p.port_name.eq_ignore_ascii_case(port))
            }) =>
        {
            format!("{port} está em uso por outro programa")
        }
        serialport::ErrorKind::NoDevice => format!("{port} não existe ou foi desconectada"),
        serialport::ErrorKind::Io(ErrorKind::PermissionDenied) => {
            format!("{port} está em uso por outro programa ou sem permissão")
        }
        serialport::ErrorKind::Io(ErrorKind::NotFound) => format!("{port} não encontrada"),
        _ if e.description.contains("Access is denied")
            || e.description.contains("Acesso negado") =>
        {
            format!("{port} está em uso por outro programa")
        }
        _ => format!("não foi possível abrir {port}: {}", e.description),
    }
}

#[tauri::command]
pub fn open_serial_session(
    app: AppHandle,
    sessions: State<'_, Sessions>,
    id: String,
    options: SerialOptions,
    on_data: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if !pty::valid_id(&id) {
        return Err("Id de sessão inválido".into());
    }
    if !valid_port(&options.port) {
        return Err("Porta inválida".into());
    }
    let (data, parity, stop_bits, flow, enter) = settings(&options)?;
    {
        let map = sessions.map.lock().unwrap();
        if map.contains_key(&id) {
            return Err("Essa sessão já existe".into());
        }
        let taken = map.values().any(
            |s| matches!(s, pty::Session::Serial(h) if h.name.eq_ignore_ascii_case(&options.port)),
        );
        if taken {
            return Err(format!("{} já está aberta em outra aba", options.port));
        }
    }
    let port = serialport::new(&options.port, options.baud)
        .data_bits(data)
        .parity(parity)
        .stop_bits(stop_bits)
        .flow_control(flow)
        .timeout(Duration::from_millis(100))
        .open()
        .map_err(|e| explain(&options.port, &e))?;
    let mut reader = port.try_clone().map_err(|e| e.to_string())?;

    let out = pty::output_pump(id.clone(), on_data);
    let stop = Arc::new(AtomicBool::new(false));
    let label = format!("{} · {}", options.port, options.baud);
    let _ = out.send(
        format!(
            "\x1b[2mConectado a {label} ({}{}{}).\x1b[0m\r\n",
            options.data_bits,
            parity_letter(&options.parity),
            options.stop_bits
        )
        .into_bytes(),
    );
    sessions.map.lock().unwrap().insert(
        id.clone(),
        Session::Serial(SerialHandle {
            port,
            label,
            name: options.port.clone(),
            enter,
            echo: options.echo,
            out: out.clone(),
            stop: Arc::clone(&stop),
        }),
    );

    let map = Arc::clone(&sessions.map);
    let name = options.port.clone();
    std::thread::spawn(move || {
        let mut buf = vec![0u8; 16 * 1024];
        let code = loop {
            if stop.load(Ordering::Relaxed) {
                break Some(0);
            }
            match reader.read(&mut buf) {
                Ok(0) => {}
                Ok(n) => {
                    if out.send(buf[..n].to_vec()).is_err() {
                        break Some(0);
                    }
                }
                Err(e)
                    if matches!(
                        e.kind(),
                        ErrorKind::TimedOut | ErrorKind::WouldBlock | ErrorKind::Interrupted
                    ) => {}
                Err(e) => {
                    let _ = out.send(
                        format!("\r\n\x1b[31m{name} desconectada: {e}\x1b[0m\r\n").into_bytes(),
                    );
                    break Some(1);
                }
            }
        };
        drop(reader);
        pty::finish(&app, &map, &id, code);
    });
    Ok(())
}

fn parity_letter(parity: &str) -> char {
    match parity {
        "par" => 'E',
        "impar" => 'O',
        _ => 'N',
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options() -> SerialOptions {
        SerialOptions {
            port: "COM3".into(),
            baud: 115_200,
            data_bits: 8,
            parity: "nenhuma".into(),
            stop_bits: 1,
            flow: "nenhum".into(),
            enter: "crlf".into(),
            echo: false,
        }
    }

    #[test]
    fn validates_settings() {
        assert!(settings(&options()).is_ok());
        assert!(
            settings(&SerialOptions {
                baud: 12345,
                ..options()
            })
            .is_err()
        );
        assert!(
            settings(&SerialOptions {
                data_bits: 9,
                ..options()
            })
            .is_err()
        );
        assert!(
            settings(&SerialOptions {
                parity: "x".into(),
                ..options()
            })
            .is_err()
        );
        assert_eq!(settings(&options()).unwrap().4, "\r\n");
    }

    #[test]
    fn validates_ports_and_sorts() {
        assert!(valid_port("COM3"));
        assert!(valid_port("/dev/ttyUSB0"));
        assert!(!valid_port("C:\\Windows\\x"));
        assert!(!valid_port(""));
        let mut names = vec!["COM10", "COM2", "COM1"];
        names.sort_by_key(|n| natural_key(n));
        assert_eq!(names, ["COM1", "COM2", "COM10"]);
    }
}

/// Precisa de um par de portas virtuais (no Linux: `socat -d -d pty,raw,echo=0 pty,raw,echo=0`).
/// `HYDRA_SERIAL_A=/dev/pts/3 HYDRA_SERIAL_B=/dev/pts/4 cargo test -- --ignored serial_live --nocapture`
#[cfg(test)]
mod live {
    use std::io::{Read, Write};
    use std::time::Duration;

    #[test]
    #[ignore]
    fn serial_live_roundtrip() {
        let a = std::env::var("HYDRA_SERIAL_A").expect("HYDRA_SERIAL_A");
        let b = std::env::var("HYDRA_SERIAL_B").expect("HYDRA_SERIAL_B");
        let mut pa = serialport::new(&a, 115_200)
            .timeout(Duration::from_millis(500))
            .open()
            .unwrap();
        let mut pb = serialport::new(&b, 115_200)
            .timeout(Duration::from_millis(500))
            .open()
            .unwrap();
        pa.write_all(b"oi serial\r\n").unwrap();
        let mut buf = [0u8; 64];
        let n = pb.read(&mut buf).unwrap();
        assert_eq!(&buf[..n], b"oi serial\r\n");
    }
}
