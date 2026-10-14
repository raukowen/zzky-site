#!/bin/zsh
cd "$(dirname "$0")" || exit 1
task_python="$(command -v python3)"
task_bundled_python="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3"
if [[ -x "$task_bundled_python" ]]; then
  task_python="$task_bundled_python"
fi
if [[ -z "$task_python" ]]; then
  print "Python 3 bulunamadı. Python 3 kurulduktan sonra bu dosyayı yeniden açın."
else
  "$task_python" siteyi_hazirla.py
fi
print ""
read -k 1 "?Kapatmak için bir tuşa basın."
