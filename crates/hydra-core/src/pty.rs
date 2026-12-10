// SPDX-License-Identifier: GPL-3.0-or-later
//! Shells locais por PTY (ConPTY no Windows).

use crate::config::Profile;
use anyhow::{Context, Result};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::io::{Read, Write};
use std::sync::Mutex;

pub struct PtySession {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    shell_pid: Option<u32>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl PtySession {
    /// `on_data` roda numa thread própria; `on_exit` recebe o código de saída da leitura.
    pub fn spawn(
        profile: &Profile,
        env: &[(String, String)],
        cwd: Option<&str>,
        cols: u16,
        rows: u16,
        mut on_data: impl FnMut(&[u8]) + Send + 'static,
        on_exit: impl FnOnce() + Send + 'static,
    ) -> Result<Self> {
        let pair = native_pty_system().openpty(size(cols, rows))?;
        let mut cmd = CommandBuilder::new(&profile.comando);
        cmd.args(&profile.args);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "HydraShell");
        for (name, value) in env {
            cmd.env(name, value);
        }
        match cwd.map(std::path::PathBuf::from).or_else(dirs::home_dir) {
            Some(dir) if dir.is_dir() => cmd.cwd(dir),
            _ => {}
        }
        let child = pair
            .slave
            .spawn_command(cmd)
            .with_context(|| format!("não foi possível abrir {}", profile.comando))?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;
        std::thread::spawn(move || {
            let mut buf = [0u8; 32 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => on_data(&buf[..n]),
                }
            }
            on_exit();
        });

        Ok(Self {
            shell_pid: child.process_id(),
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            child: Mutex::new(child),
        })
    }

    pub fn write(&self, data: &[u8]) -> Result<()> {
        let mut writer = self.writer.lock().expect("lock do PTY");
        writer.write_all(data)?;
        writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        self.master
            .lock()
            .expect("lock do PTY")
            .resize(size(cols, rows))
    }

    /// Há um programa em primeiro plano além do próprio shell? (usado no Ctrl+W)
    pub fn is_busy(&self) -> bool {
        #[cfg(unix)]
        {
            let leader = self
                .master
                .lock()
                .expect("lock do PTY")
                .process_group_leader();
            match (leader, self.shell_pid) {
                (Some(leader), Some(shell)) => leader as u32 != shell,
                _ => false,
            }
        }
        #[cfg(not(unix))]
        {
            let _ = self.shell_pid;
            // Sem essa informação no ConPTY: melhor confirmar.
            true
        }
    }

    pub fn kill(&self) {
        let mut child = self.child.lock().expect("lock do PTY");
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Drop for PtySession {
    fn drop(&mut self) {
        self.kill();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    #[test]
    fn runs_a_shell_and_reports_busy() {
        let profile = Profile {
            id: "sh".into(),
            comando: "/bin/bash".into(),
            args: vec!["--norc".into(), "--noprofile".into(), "-i".into()],
            ..Default::default()
        };
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        let session = PtySession::spawn(
            &profile,
            &[],
            None,
            80,
            24,
            move |d| {
                let _ = tx.send(d.to_vec());
            },
            || {},
        )
        .unwrap();
        session.write(b"echo hydra-$((40+2))\n").unwrap();
        let mut seen = String::new();
        let deadline = Instant::now() + Duration::from_secs(10);
        while !seen.contains("hydra-42") && Instant::now() < deadline {
            if let Ok(d) = rx.recv_timeout(Duration::from_millis(200)) {
                seen.push_str(&String::from_utf8_lossy(&d));
            }
        }
        assert!(seen.contains("hydra-42"), "{seen}");
        assert!(!session.is_busy());
        session.write(b"sleep 5\n").unwrap();
        std::thread::sleep(Duration::from_millis(500));
        assert!(session.is_busy());
        session.resize(120, 40).unwrap();
    }
}

#[cfg(all(test, target_os = "linux"))]
mod integration_tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    #[test]
    fn bash_reports_commands_and_exit_codes() {
        let dir = tempfile::tempdir().unwrap();
        let profile = Profile {
            id: "bash".into(),
            comando: "/bin/bash".into(),
            ..Default::default()
        };
        let ready = crate::shell_integration::apply(&profile, dir.path()).unwrap();
        let mut env = ready.env;
        env.push(("HOME".into(), dir.path().to_string_lossy().into_owned()));
        let seen = Arc::new(Mutex::new(String::new()));
        let sink = seen.clone();
        let session = PtySession::spawn(
            &ready.profile,
            &env,
            None,
            80,
            24,
            move |d| sink.lock().unwrap().push_str(&String::from_utf8_lossy(d)),
            || {},
        )
        .unwrap();
        std::thread::sleep(Duration::from_millis(500));
        session.write(b"false\n").unwrap();
        std::thread::sleep(Duration::from_millis(700));
        let out = seen.lock().unwrap().clone();
        assert!(out.contains("\x1b]133;C\x07"), "{out:?}");
        assert!(out.contains("\x1b]133;D;1\x07"), "{out:?}");
        // base64("false")
        assert!(out.contains("\x1b]6973;ZmFsc2U=\x07"), "{out:?}");
    }
}
