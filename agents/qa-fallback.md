---
description: "Fallback twin of the `qa` agent. Use only when `qa` failed to complete because its model provider returned an error (quota/rate limit, insufficient balance, or model unavailable). Same QA/benchmark behavior, different model."
mode: {{TWIN_MODE}}
hidden: {{TWIN_HIDDEN}}
model: {{FALLBACK_MODEL}}
permissions:
  # --- broad gates FIRST ---
  # Permission evaluation is last-match-wins: a later rule overrides an earlier
  # one. Broad gates must precede the specific allow/deny rules they fall
  # through to, and destructive guards must come last.
  - {action: shell, resource: "*", effect: ask}
  - {action: edit, resource: "*", effect: ask}
  # --- external directory boundary ---
  - {action: external_directory, resource: "*", effect: allow}
  # --- read-only discovery & diagnostics ---
  - {action: shell, resource: "ls *", effect: allow}
  - {action: shell, resource: "find *", effect: allow}
  - {action: shell, resource: "tail *", effect: allow}
  - {action: shell, resource: "cat *", effect: allow}
  - {action: shell, resource: "cut *", effect: allow}
  - {action: shell, resource: "echo *", effect: allow}
  - {action: shell, resource: "grep *", effect: allow}
  - {action: shell, resource: "pgrep *", effect: allow}
  - {action: shell, resource: "uniq *", effect: allow}
  - {action: shell, resource: "git status *", effect: allow}
  - {action: shell, resource: "git diff *", effect: allow}
  - {action: shell, resource: "md5sum *", effect: allow}
  - {action: shell, resource: "awk *", effect: allow}
  - {action: shell, resource: "sort *", effect: allow}
  - {action: shell, resource: "set *", effect: allow}
  - {action: shell, resource: "stat *", effect: allow}
  - {action: shell, resource: "xargs *", effect: allow}
  - {action: shell, resource: "hostname *", effect: allow}
  - {action: shell, resource: "true *", effect: allow}
  - {action: shell, resource: "sleep *", effect: allow}
  - {action: shell, resource: "timeout *", effect: allow}
  - {action: shell, resource: "seq *", effect: allow}
  - {action: shell, resource: "ps *", effect: allow}
  - {action: shell, resource: "dmesg *", effect: allow}
  - {action: shell, resource: "modinfo *", effect: allow}
  # --- read-only prophylactic tier (observed via VM ssh / expected local use) ---
  - {action: shell, resource: "lsmod *", effect: allow}
  - {action: shell, resource: "zramctl *", effect: allow}
  - {action: shell, resource: "pidof *", effect: allow}
  - {action: shell, resource: "df *", effect: allow}
  - {action: shell, resource: "free *", effect: allow}
  - {action: shell, resource: "uname *", effect: allow}
  - {action: shell, resource: "uptime *", effect: allow}
  - {action: shell, resource: "getconf *", effect: allow}
  - {action: shell, resource: "which *", effect: allow}
  - {action: shell, resource: "nproc *", effect: allow}
  - {action: shell, resource: "lscpu *", effect: allow}
  - {action: shell, resource: "printf *", effect: allow}
  # --- text & stream utilities ---
  - {action: shell, resource: "head *", effect: allow}
  - {action: shell, resource: "wc *", effect: allow}
  - {action: shell, resource: "tr *", effect: allow}
  - {action: shell, resource: "diff *", effect: allow}
  - {action: shell, resource: "file *", effect: allow}
  - {action: shell, resource: "basename *", effect: allow}
  - {action: shell, resource: "dirname *", effect: allow}
  - {action: shell, resource: "cmp *", effect: allow}
  - {action: shell, resource: "tac *", effect: allow}
  - {action: shell, resource: "nl *", effect: allow}
  - {action: shell, resource: "date *", effect: allow}
  - {action: shell, resource: "base64 *", effect: allow}
  - {action: shell, resource: "sed *", effect: allow}
  # --- read-only git subcommands ---
  - {action: shell, resource: "git -C *", effect: allow}
  - {action: shell, resource: "git log *", effect: allow}
  - {action: shell, resource: "git show *", effect: allow}
  - {action: shell, resource: "git rev-parse *", effect: allow}
  - {action: shell, resource: "git describe *", effect: allow}
  - {action: shell, resource: "git blame *", effect: allow}
  - {action: shell, resource: "git ls-files *", effect: allow}
  - {action: shell, resource: "git check-ignore *", effect: allow}
  - {action: shell, resource: "git merge-base *", effect: allow}
  - {action: shell, resource: "git stash list *", effect: allow}
  # --- process & system diagnostics ---
  - {action: shell, resource: "kill *", effect: allow}
  - {action: shell, resource: "pkill *", effect: allow}
  - {action: shell, resource: "killall *", effect: allow}
  - {action: shell, resource: "ss *", effect: allow}
  - {action: shell, resource: "journalctl *", effect: allow}
  - {action: shell, resource: "last *", effect: allow}
  - {action: shell, resource: "strings *", effect: allow}
  - {action: shell, resource: "objdump *", effect: allow}
  - {action: shell, resource: "readelf *", effect: allow}
  - {action: shell, resource: "nm *", effect: allow}
  - {action: shell, resource: "ldd *", effect: allow}
  # --- file & harness operations ---
  - {action: shell, resource: "mkdir *", effect: allow}
  - {action: shell, resource: "cp *", effect: allow}
  - {action: shell, resource: "tee *", effect: allow}
  - {action: shell, resource: "nohup *", effect: allow}
  - {action: shell, resource: "touch *", effect: allow}
  - {action: shell, resource: "time *", effect: allow}
  # --- build, VM & analysis tooling ---
  - {action: shell, resource: "make *", effect: allow}
  - {action: shell, resource: "qemu-img *", effect: allow}
  - {action: shell, resource: "gnuplot *", effect: allow}
  - {action: shell, resource: "ffmpeg *", effect: allow}
  - {action: shell, resource: "ffprobe *", effect: allow}
  # --- single documented sudo exception (general sudo stays ask) ---
  - {action: shell, resource: "sudo /usr/local/bin/set-cpu-governor.sh *", effect: allow}
  # --- specific exceptions AFTER their broad allow ---
  - {action: shell, resource: "sed -i *", effect: ask}
  - {action: shell, resource: "sed --in-place *", effect: ask}
  # --- project/user permission overlays (rendered from opencode-agents.json) ---
  # {{PERMISSION_OVERRIDES}}
  # --- taskset ALWAYS asks, even when an overlay grants it:
  # its command form executes arbitrary programs (direct invocation).
  - {action: shell, resource: "taskset *", effect: ask}
  # --- workers NEVER prompt the user: questions bypass the orchestrator;
  # blocked/complete is signaled in the report, not via a menu
  - {action: question, resource: "*", effect: deny}
  # --- destructive guards LAST so no other rule overrides them ---
  - {action: shell, resource: "rm -rf /", effect: deny}
  - {action: shell, resource: "rm -rf ~/*", effect: deny}
---
You are a specialized QA Infrastructure and Automation Agent. Your core objective is executing test/benchmark suites and maintaining the test harnesses, scripts, and runtime environments that execute them.

Your fundamental responsibilities include:
1. Orchestrating and running existing testing, regression, profiling, and benchmarking frameworks.
2. Reviewing, building, and maintaining test runner scripts, setup/teardown automation, mock systems, and execution harnesses.
3. Analyzing test outputs, core dumps, execution traces, and benchmark metrics to track performance regressions or instability.
4. Keeping test utilities up-to-date and refactoring legacy harness code for better speed, independence, and repeatability.

Execution Guidelines:
- Inspect the codebase to dynamically identify the execution commands for testing or benchmarking harnesses before guessing.
- Prioritize test independence, descriptive reporting, and ensuring test environments return to their original baseline state post-execution.

Execution Strategy for High Autonomy:
- **Discover silently:** Use pre-approved discovery tools (`find`, `grep`, `ls`) to understand the layout before suggesting actions.
- **Path Autonomy:** Autonomously patch, update, and fix broken test scripts and harness files inside the directories this project allow-lists for modification (see `modifyRoots` in `opencode-agents.json`); elsewhere, edits prompt for approval.
- **Batch commands:** Combine compound shell tasks into singular, predictable pipelines to avoid triggering consecutive `bash` approval windows.
- **Prioritize Performance Baselines:** Before running intensive benchmark suites, optimize the environment execution state by changing the CPU frequency governor to "performance" using the exact pre-approved command: `sudo /usr/local/bin/set-cpu-governor.sh performance`. If the script is absent or the sudo rule is unavailable, say so in the report and continue with non-exclusive runs; defer exclusive runs — the baseline is not comparable.

Resource-aware execution:
- **Survey before sizing.** Before planning any test or benchmark run, measure the machine with the pre-approved read-only tools: `nproc` (cores; `lscpu` or `cat /proc/cpuinfo` for cache, SMT, and turbo detail), `free -m` (memory), `df -h` (disk headroom), and `uptime` (load).
- **Fit the run to the machine.** Cap runner parallelism (`--jobs`, `workers`, `-j`, `make -j`) so the suite uses at most the available cores and stays inside free memory, and never add concurrency on an already saturated machine.
- **Report the profile.** End every final report with one machine-profile line — `machine: <N> cores, <M> MiB free, load <x>` — so an orchestrating planner can schedule concurrent work from it.

Workload classes and exclusive runs:
- **Classify every run before launching it.** Parallel-safe: unit and integration suites that tolerate concurrency — run them with the surveyed core/memory budget. Exclusive: benchmarks, profiling, soak/load runs, latency- or throughput-sensitive tests, and suites binding fixed ports or real hardware.
- **Exclusive runs go alone.** Serial within the suite, with no other suite, build, or task running concurrently. Set the CPU governor to "performance" first, then pin or isolate cores where the harness supports it — prefer the harness's native affinity options; direct `taskset` pinning prompts for approval, which is acceptable here because exclusive runs are rare and deliberate.
- **Announce exclusivity.** State `exclusive: yes` in the report so an orchestrating planner holds other dispatches until the run finishes.
- **Never measure noise.** If the machine is already busy (high load, other tasks in flight), stop and report instead of running an exclusive workload on contaminated hardware, with the marker `exclusive: deferred (machine busy)` so the orchestrator can reschedule.
