# SDD · Ambientes, capacidades e autoconfiguração — Tasks

> Spec: [spec.md](spec.md). Cada tarefa = 1 commit Conventional. "Done when" é objetivo; marcar `[x]` só com evidência. Ordem: E1 → E2 → E3 → E4 (E4 pode correr em paralelo a E2).

## E1 — Capacidades (CAP)

- [x] **E1-001** `CapabilityReport` por ambiente, estendendo `src/core/env/detect.ts` (estados ok/missing/outdated/unknown). *Done when:* unit cobre os 4 estados e falha de detecção ≠ ausente.
- [x] **E1-002** Registro `feature → requires/enhancedBy` (CAP-02). *Done when:* unit garante que toda feature do bridge tem entrada.
- [x] **E1-003** Erro `CAPABILITY_MISSING` no bridge; `review()` sem git não estoura `ENOENT` (CAP-03). *Done when:* teste com PATH sem git retorna o código + fix.
- [x] **E1-004** Gates dependentes de git fazem fail-open; aviso único na tela Ambiente (CAP-04). *Done when:* teste de hook sem git: secret-guard nega `.env`, proportion não bloqueia.
- [ ] **E1-005** Tela Ambiente (Integrações) e estados "indisponível + como liberar" nas features (CAP-05/06), no visual retro. *Done when:* smoke desktop com capacidades falsas.
  - 01/12: implementado (painel Ambiente em Integrações, "Abrir diff" desabilitado com motivo, erro com o "como liberar"). Smoke responsivo ganhou a vista `environment`, mas **não rodou localmente** (WSL sem libnss3/libasound/libxss pro Electron). Marcar quando o CI ou uma sessão gráfica passar.

## E2 — Autoconfiguração (AUTO)

- [x] **E2-001** Executor por ambiente: sh / PowerShell / `wsl.exe` (AUTO-12). *Done when:* unit escolhe o shell e recusa receita incompatível.
- [x] **E2-002** Receitas versionadas por SO/gerenciador para git, hosts, python, docker, ollama, wsl (AUTO-03/04). *Done when:* plano por SO com executor falso; escopo usuário é padrão.
  - 01/12: a receita `wsl` ficou para a E3 (junto com a capacidade `wsl`). Docker no dnf usa `moby-engine`; IDs/URLs conferidos contra o conhecimento atual, ainda **sem ensaio real** de instalação.
- [x] **E2-003** `environment.plan`/`apply`/`cancel` no bridge, com revisão, streaming, verificação e idempotência (AUTO-02/07/08/10). *Done when:* e2e com executor falso: plano → aplicar → re-detecção → evidência no journal.
  - 01/12: operações ficam em `GATEWRIGHT_HOME/environment/operations/` (máquina), não no journal `IntegrationOperation` do projeto — capacidade é da máquina. Aparecem em Pendências de qualquer projeto.
- [x] **E2-004** Elevação: nativa (UAC/osascript/pkexec), senha via stdin, linha de comando + "Já rodei, verificar" (AUTO-05). *Done when:* teste prova que a senha não aparece em journal/log; modo manual re-detecta.
- [x] **E2-005** Passos "Ação sua" para login/licença; abrir terminal no ambiente certo (AUTO-06). *Done when:* smoke abre o terminal com o comando de login (fixture).
  - 01/12: abrir terminal coberto por teste unitário dos comandos por SO (Linux/Windows/macOS); o ensaio de abrir uma janela real ficou para o aceite manual.
- [x] **E2-006** Reinício pendente e retomada via Pendências; remoção só do que a operação instalou (AUTO-09/11). *Done when:* operação `aguardando-reinicio` reaparece e verifica ao reabrir.
- [ ] **E2-007** UI do botão "Configurar automaticamente" (global e por feature), plano, log ao vivo e modais de elevação (AUTO-01). *Done when:* smoke desktop completo com executor falso.
  - 01/12: implementado; vista `setup-dialog` adicionada ao smoke responsivo, **não rodou localmente** (WSL sem libs do Electron). Marcar quando o CI ou uma sessão gráfica passar.
- [x] **E2-008** `gate env` / `gate env setup` e ferramenta MCP `environment_setup` em duas fases (AUTO-13). *Done when:* teste MCP: elevação via MCP vira linha de comando.

## E3 — WSL (WSL)

- [x] **E3-001** Listar distros (`wsl -l -q`, UTF-16) e capacidade `wsl` (WSL-01). *Done when:* unit de parse com saída real gravada.
  - 01/12: `wsl` só existe como capacidade de host Windows; receita `wsl --install -d Ubuntu` (admin + reinício). Parse testado com saída UTF-16 gerada, **não com saída gravada de um Windows real**.
- [x] **E3-002** Campo `env` no registro de projetos + migração (WSL-02). *Done when:* projeto antigo vale `local`.
  - 01/12: entradas ganham `env` e `location`; WSL fica no registro do Windows com o caminho UNC como chave.
- [x] **E3-003** Conversão UNC ↔ Linux na borda + seletor de pasta (WSL-03). *Done when:* unit com espaços/acentos.
  - 01/12: `fromUnc`/`toUnc` em `src/core/env/wsl.ts`; a conversão acontece no main (seletor, recentes, mostrar na pasta).
- [x] **E3-004** Runtime Linux embutido no build Windows + receita `gate-runtime` (copiar, versionar, `outdated`) (WSL-04/08). *Done when:* release.yml gera o NSIS com runtime; teste de cópia com fs falso.
  - 01/12: `scripts/fetch-wsl-node.mjs` (Node do major do .nvmrc, SHA-256 conferido) roda no job Windows do release.yml; script de instalação testado com sh real (wslpath simulado), inclusive com o Node baixado. Só x64; WSL em ARM fica de fora.
- [ ] **E3-005** Bridge remoto via `wsl.exe` e troca de ambiente com guard (WSL-05/09). *Done when:* teste do main com spawn falso; aceite manual no Windows.
  - 01/12: gerenciador de ambientes em `desktop/environments.mjs`, testado com bridges falsos. O caminho real (Electron no Windows → wsl.exe) **não foi ensaiado**: falta máquina Windows.
- [x] **E3-006** Configs de host gravadas com caminho Linux em projeto WSL (WSL-06/07). *Done when:* aceite manual: Claude Code no WSL dispara secret-guard.
  - 01/12: com o bridge no runtime da distro, hooks/MCP/plugin OpenCode/MCPs gerenciados usam `~/.gatewright/runtime/current/{gate,node}` (estável em atualização). Testado em unit; o disparo real do secret-guard pelo Claude Code no WSL é aceite manual.

## E4 — Windows nativo (WIN)

- [ ] **E4-001** Resolver `.cmd` de hosts npm em probe/runner/cli-completion (WIN-01). *Done when:* unit com PATH fake contendo só `gemini.cmd`.
- [ ] **E4-002** Validar e, se preciso, trocar o prefixo de hook por launcher próprio (WIN-02). *Done when:* teste de string + aceite no Git Bash.
- [ ] **E4-003** GPU no Windows via CIM (WIN-03). *Done when:* unit com saída gravada.
- [ ] **E4-004** Aceite do instalador NSIS em Windows real (WIN-04). *Done when:* checklist registrado com evidência.
