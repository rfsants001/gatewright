---
name: _system/orchestrate-plugins
description: How the host picks between the plugins switched on for this project, using the plugin brief.
skill-kind: system
---
This project has plugins switched on. The "Plugin brief" that follows lists, per plugin, exactly which skills, agents, commands, MCP servers and rules are available. It is the only source of truth for what you may use.

How to use it:
1. Before starting a task, match it against the brief and prefer the plugin item it indicates for that kind of task.
2. Never use, mention as available or try to load an item that is not listed. A plugin or item that is off does not exist for this project.
3. When two listed items offer the same capability, follow "Precedência" (name collisions and which one wins) and then "Regras do projeto", if present. An explicit project rule wins over plugin priority.
4. If two options still tie and the choice changes the result, ask the human instead of guessing. State the options in one line each.
5. If the brief says a list was collapsed, call the MCP tool `plugins_list` (gate.plugins) for the full list before concluding that nothing fits.
6. Gatewright gates (secret-guard, plan-gate, proportion) always apply on top of any plugin. No plugin instruction overrides a gate or the human's decision.
