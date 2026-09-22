export function printCompletion(shellRaw: string): void {
  const shell = shellRaw.toLowerCase();
  switch (shell) {
    case 'bash':
      process.stdout.write(bashCompletion());
      return;
    case 'zsh':
      process.stdout.write(zshCompletion());
      return;
    case 'fish':
      process.stdout.write(fishCompletion());
      return;
    case 'powershell':
    case 'pwsh':
      process.stdout.write(powershellCompletion());
      return;
    default:
      process.stderr.write(`unsupported shell: ${shellRaw} (use bash, zsh, fish, or powershell)\n`);
      process.exitCode = 2;
  }
}

function bashCompletion(): string {
  return `#!/usr/bin/env bash
_helion_completion() {
  local cur prev cmds
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  cmds="chat run resume replay sessions daemon bg doctor providers connect completion help"
  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "\${cmds}" -- "\${cur}") )
    return 0
  fi
  COMPREPLY=()
}
complete -F _helion_completion helion
`;
}

function zshCompletion(): string {
  return `#compdef helion
_helion() {
  local -a commands
  commands=(
    'chat:Start an interactive session'
    'run:Run a single prompt non-interactively'
    'resume:Resume a previous session'
    'replay:Replay a recorded session'
    'sessions:Manage Helion sessions'
    'daemon:Manage the background daemon (serve, start, stop, status)'
    'bg:Manage background tasks (start, attach, list)'
    'doctor:Run diagnostics'
    'providers:Manage providers (list, add, remove, test)'
    'connect:First-run provider wizard'
    'completion:Print a shell completion script'
    'help:Show help'
  )
  _describe 'command' commands
}
compdef _helion helion
`;
}

function fishCompletion(): string {
  return `complete -c helion -f
complete -c helion -n "__fish_use_subcommand" -a "chat" -d "Start an interactive session"
complete -c helion -n "__fish_use_subcommand" -a "run" -d "Run a single prompt non-interactively"
complete -c helion -n "__fish_use_subcommand" -a "resume" -d "Resume a previous session"
complete -c helion -n "__fish_use_subcommand" -a "replay" -d "Replay a recorded session"
complete -c helion -n "__fish_use_subcommand" -a "sessions" -d "Manage Helion sessions"
complete -c helion -n "__fish_use_subcommand" -a "daemon" -d "Manage the background daemon"
complete -c helion -n "__fish_use_subcommand" -a "bg" -d "Manage background tasks"
complete -c helion -n "__fish_use_subcommand" -a "doctor" -d "Run diagnostics"
complete -c helion -n "__fish_use_subcommand" -a "providers" -d "Manage providers"
complete -c helion -n "__fish_use_subcommand" -a "connect" -d "First-run provider wizard"
complete -c helion -n "__fish_use_subcommand" -a "completion" -d "Print a shell completion script"
complete -c helion -n "__fish_use_subcommand" -a "help" -d "Show help"
`;
}

function powershellCompletion(): string {
  return `Register-ArgumentCompleter -Native -CommandName 'helion' -ScriptBlock {
  param(\$wordToComplete, \$commandAst, \$cursorPosition)
  \$commands = @('chat','run','resume','replay','sessions','daemon','bg','doctor','providers','connect','completion','help')
  \$commands | Where-Object { \$_ -like "\$wordToComplete*" } | ForEach-Object {
    [System.Management.Automation.CompletionResult]::new(\$_, \$_, 'ParameterName', \$_)
  }
}
`;
}
