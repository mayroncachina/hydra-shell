# SPDX-License-Identifier: GPL-3.0-or-later
# Integração do Hydra Shell com o bash.
if [ -n "$HYDRA_LOGIN_SHELL" ]; then
  unset HYDRA_LOGIN_SHELL
  [ -f /etc/profile ] && . /etc/profile
  for __hydra_f in ~/.bash_profile ~/.bash_login ~/.profile; do
    [ -f "$__hydra_f" ] && { . "$__hydra_f"; break; }
  done
  unset __hydra_f
else
  [ -f ~/.bashrc ] && . ~/.bashrc
fi

__hydra_last=$(HISTTIMEFORMAT= builtin history 1 | { read -r n _; echo "$n"; })

__hydra_prompt() {
  local status=$? line number command
  line=$(HISTTIMEFORMAT= builtin history 1)
  read -r number command <<<"$line"
  if [ -n "$number" ] && [ "$number" != "$__hydra_last" ]; then
    __hydra_last=$number
    printf '\033]6973;%s\007' "$(printf '%s' "$command" | base64 | tr -d '\n')"
  fi
  printf '\033]133;D;%s\007\033]7;file://%s%s\007\033]133;A\007' "$status" "${HOSTNAME}" "$PWD"
  return $status
}
PROMPT_COMMAND="__hydra_prompt${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
PS0='\033]133;C\007'"${PS0}"
