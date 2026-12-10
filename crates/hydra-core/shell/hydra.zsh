# SPDX-License-Identifier: GPL-3.0-or-later
# Integração do Hydra Shell com o zsh.
ZDOTDIR=${HYDRA_USER_ZDOTDIR:-$HOME}
unset HYDRA_USER_ZDOTDIR
[[ -f $ZDOTDIR/.zshrc ]] && source $ZDOTDIR/.zshrc

__hydra_preexec() {
  # comandos iniciados por espaço ficam fora do histórico
  [[ $1 == ' '* ]] || printf '\033]6973;%s\007' "$(printf '%s' "$1" | base64 | tr -d '\n')"
  printf '\033]133;C\007'
}
__hydra_precmd() {
  local code=$?
  printf '\033]133;D;%s\007\033]7;file://%s%s\007\033]133;A\007' $code $HOST $PWD
}
autoload -Uz add-zsh-hook
add-zsh-hook preexec __hydra_preexec
add-zsh-hook precmd __hydra_precmd
