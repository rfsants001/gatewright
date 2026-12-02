# SDD · Ambientes, capacidades e autoconfiguração — Spec

> Criada em 01/12/2026. Status: **proposta, aguardando aprovação**. Nenhum código desta spec foi implementado.
> Contexto: uso diário no Windows e, principalmente, no WSL2, trocando de ambiente quando quiser. Análise que originou a spec: Windows nativo abre o app (CI de desktop verde no `windows-latest`), mas as features assumem git/hosts presentes, o provisionamento usa `sh -c` e não existe nenhuma noção de WSL.
> Visual: seguir o [pacote retro aprovado](../../retro-redesign/README.md). Contratos funcionais existentes continuam em [desktop-product-evolution](../../desktop-product-evolution/README.md).
> Princípios que esta spec aplica (README e North Star): **fail-open**, **nenhuma peça obrigatória**, **caminho mínimo sem Jev/rede**, **humano no loop**, **hosts preservam o próprio login**.

## 1. Objetivo

1. **Capacidades:** o app funciona com o que existir na máquina. Cada feature declara de que capacidade depende (git, host CLI, Python, Docker…). Quando ela falta, a feature fica **indisponível com o motivo e a ação "como liberar"**, nunca quebra no uso.
2. **Autoconfiguração:** um botão **"Configurar automaticamente"** baixa, instala e configura o que falta. Mostra o plano antes, executa com log ao vivo e verifica no final. Quando precisar de privilégio ou interação, pede **na hora**: um campo de senha, o diálogo nativo do SO (UAC) ou uma linha de comando pronta para rodar.
3. **WSL como ambiente:** o app instalado no Windows descobre as distros WSL, detecta as capacidades **dentro** de cada uma e abre projetos nelas com o núcleo rodando no Linux (modelo Docker Desktop). Trocar de ambiente é trocar o alvo do projeto.

Nada disso pode regredir o uso atual no Linux/macOS, o MCP com a janela fechada nem os hooks já gravados.

## 2. Conceitos

| Conceito | Definição |
| --- | --- |
| **Ambiente** | Onde o núcleo (`gate bridge`, hooks, MCP) roda para um projeto: `local` (o mesmo SO do app) ou `wsl:<distro>`. Um app Windows pode ter vários. |
| **Capacidade** | Algo detectável em um ambiente: `git`, `host.claude-code`, `host.codex`, `host.gemini`, `host.opencode`, `python`, `docker`, `ollama`, `graphify`, `gate-runtime` (só WSL), `wsl` (só Windows). Estado: `ok` · `missing` · `outdated` · `unknown` (falha de detecção ≠ ausente). |
| **Feature** | Uma ação ou tela do produto. Declara `requires: Capability[]` e, opcionalmente, `enhancedBy`. |
| **Receita de instalação** | Plano versionado para levar uma capacidade de `missing` a `ok` em um SO/gerenciador específico. Reusa `ProvisionTool`/`ProvisionStep` (`src/core/provision/`). |
| **Elevação** | Qualquer passo que precise de privilégio (sudo/UAC/admin) ou de interação humana (login, aceite de licença, reinício). |

## 3. Requisitos

### 3.1 Capacidades (CAP)

- **CAP-01** A detecção roda por ambiente e devolve um `CapabilityReport` (`{env, checkedAt, items: {id, status, version?, path?, detail?, fix?}}`), cacheado e invalidável por "Verificar de novo". Estende `src/core/env/detect.ts`, sem duplicar.
- **CAP-02** Registro estático `feature → requires/enhancedBy`. Mínimo:

  | Feature | Requer | Sem a capacidade |
  | --- | --- | --- |
  | Skills, Agentes, Memória, Custos, Integrações MCP | nada | sempre disponível |
  | Tarefa via provider HTTP (Ollama/API/proxy) | nada (ou `ollama` se local) | disponível |
  | Servidor MCP (`gate serve`) | nada | disponível |
  | Tarefa/Flow via host | `host.<id>` | host some do seletor com "Instalar" |
  | Conectar hooks/gates num host | `host.<id>` | card do host mostra "Instalar" |
  | Revisão de diff, proportion-gate, worktree por run, diff no Mapa | `git` + projeto ser repositório | botão desabilitado com motivo; **tarefa roda** e o diff vira "indisponível sem git" |
  | Mapa (Graphify) | `graphify` (+ `python`) | estado vazio com "Instalar Graphify" (já existe) |
  | Jev via scripts | `python` + `ollama`/LM Studio | `configure_jev` pelo MCP segue disponível |
  | Integrações Docker | `docker` | receita Docker desabilitada com motivo |
- **CAP-03** Nenhuma chamada de bridge que dependa de capacidade pode lançar erro cru (`spawn git ENOENT`). Retorna `{error: {code: "CAPABILITY_MISSING", capability, fix}}` e a UI mostra a ação de liberar. Primeiro alvo: `review()` em `src/desktop/bridge.ts`.
- **CAP-04** Gates que só dependem do payload (secret-guard, verify-on-edit, error-classifier) continuam ativos sem git. Gates que precisam de git (proportion) fazem **fail-open** e nunca bloqueiam por falta de ferramenta. O aviso aparece **uma vez**, na tela Ambiente (feature `gate.proportion` indisponível), e não em cada hook, pra não poluir o agente nem o journal. *(Ajuste de 01/12 na implementação: a versão original pedia aviso no journal a cada hook.)*
- **CAP-05** Tela **Ambiente** (dentro de Integrações): lista de capacidades do ambiente atual com estado, versão e caminho, mais o botão "Configurar automaticamente" (AUTO) e "Configurar" por item.
- **CAP-06** Abrir um projeto **nunca** é bloqueado por capacidade ausente.

### 3.2 Autoconfiguração (AUTO)

- **AUTO-01** Botão **"Configurar automaticamente"** em dois lugares: na tela Ambiente ("tudo que falta") e em cada feature indisponível ("só o que esta feature precisa"). O usuário marca e desmarca itens antes de seguir.
- **AUTO-02** **Plano antes de executar.** Para cada capacidade escolhida, o app monta o plano a partir de receitas e mostra: passos, comando exato, origem do download (URL oficial), versão, onde instala, se precisa de elevação, se precisa de reinício e o tempo estimado. Nada executa sem "Aplicar" explícito. Reusa o fluxo **propor → revisar → aplicar** das Integrações (revisão vinculada a `revision`).
- **AUTO-03** **Receitas por SO e gerenciador**, escolhidas na ordem: gerenciador oficial do SO, depois instalador oficial da ferramenta e, por último, npm/pipx. Nunca `curl | sh` sem mostrar a URL e o script no plano.

  | Capacidade | Windows | Linux/WSL (apt · dnf) | macOS |
  | --- | --- | --- | --- |
  | git | `winget install --id Git.Git -e` | `apt install git` · `dnf install git` | `xcode-select --install` ou `brew install git` |
  | host.claude-code | instalador nativo oficial (PowerShell) | instalador nativo oficial | instalador nativo oficial |
  | host.codex / gemini / opencode | npm global (escopo usuário) ou binário oficial | idem | idem |
  | python | `winget install Python.Python.3.12` | `apt install python3 python3-venv` · `dnf install python3` | `brew install python` |
  | docker | Docker Desktop via winget (exige reinício) | pacote da distro ou script oficial | Docker Desktop via brew cask |
  | ollama | `winget install Ollama.Ollama` | script oficial (mostrado no plano) | `brew install ollama` |
  | graphify | receita atual (venv do projeto) | idem | idem |
  | wsl | `wsl --install -d Ubuntu` (admin + reinício) | — | — |
  | gate-runtime (WSL) | — | cópia do runtime Linux embutido no instalador (WSL-04) | — |

  A tabela é o ponto de partida. Cada receita tem ID, versão e teste com executor falso, e as URLs e IDs exatos são conferidos na implementação.
- **AUTO-04** **Sem privilégio primeiro.** Quando existir variante em escopo de usuário (`winget --scope user`, npm com prefixo do usuário, pipx, `~/.local`), ela é a padrão, e a variante com admin fica como alternativa no plano.
- **AUTO-05** **Elevação na hora, em três formas**, decididas por passo:
  1. **Diálogo nativo do SO.** Windows: processo elevado via UAC (`Start-Process -Verb RunAs`), em que o diálogo é do Windows e o app só aguarda o código de saída. macOS: `osascript … with administrator privileges`. Linux com sessão gráfica: `pkexec`, quando disponível.
  2. **Campo de senha no app** (Linux/WSL sem `pkexec`): input mascarado em modal. A senha vai pelo IPC direto pro stdin de `sudo -S -k` daquele passo. **Nunca** é gravada em disco, no journal, em log ou no renderer depois do envio, e não é reaproveitada entre operações. Três falhas cancelam o passo.
  3. **Linha de comando** (fallback ou escolha do usuário): o app mostra o comando exato, com botões **Copiar** e **Abrir terminal** (terminal do SO já no ambiente certo; no WSL, `wsl.exe -d <distro>`). Depois de rodar, o usuário clica em **"Já rodei, verificar"** e o app re-detecta a capacidade.
- **AUTO-06** **Interação que não é senha** (login do host, aceite de licença, OAuth) **nunca é automatizada.** O passo vira "Ação sua": o botão abre o login nativo do CLI (`claude` / `codex login` / `gh auth login`) num terminal e o app espera o "Verificar". Hosts preservam o próprio login, e o app não lê nem guarda credencial.
- **AUTO-07** **Log ao vivo e cancelamento.** Cada passo mostra stdout/stderr em streaming, com estado (pendente · rodando · ok · falhou · esperando você). Cancelar encerra a árvore de processos do passo (reusar `terminate` com `taskkill /t` no Windows) e marca a operação como interrompida.
- **AUTO-08** **Verificação obrigatória.** Ao fim de cada capacidade, roda a detecção de novo. Instalou mas não detecta (PATH antigo, por exemplo)? O resultado é "instalado, requer reabrir o terminal/app", nunca "ok" falso.
- **AUTO-09** **Reinício.** Passos que exigem reinício (WSL, Docker Desktop) ficam por último, avisam antes de aplicar e deixam a operação em `aguardando-reinicio`. A operação é retomada e verificada na próxima abertura do app.
- **AUTO-10** **Idempotência e auditoria.** Detecta antes de cada passo e pula o que já está `ok`. Cada operação grava evidência por passo (comando, saída truncada, código de saída, versão final), sem segredos, no journal de operações já existente (`IntegrationOperation`), e aparece em **Pendências** se falhar ou ficar pela metade.
- **AUTO-11** **Remoção** só do que a operação comprovadamente instalou, reusando a regra de posse das Integrações. Ferramenta que já existia antes nunca é desinstalada pelo app.
- **AUTO-12** **Executor por ambiente.** O `defaultExecutor` deixa de assumir `sh`: POSIX usa `sh -c`, Windows usa `powershell.exe -NoProfile -NonInteractive -Command` e WSL usa `wsl.exe -d <distro> -- sh -c`. As receitas declaram o shell, e o executor recusa receita incompatível com o ambiente.
- **AUTO-13** Disponível também pela CLI e pelo MCP: `gate env` (relatório), `gate env setup [--only git,claude] [--yes]` e a ferramenta MCP `environment_setup` em duas fases (proposta → `confirm` com revisão), seguindo o padrão do `integrate_tool`. Passos com elevação via MCP **sempre** caem no modo linha de comando (AUTO-05.3): o MCP nunca recebe senha.

### 3.3 WSL como ambiente (WSL)

- **WSL-01** No Windows, o app lista as distros (`wsl.exe -l -q`, tratando a saída UTF-16) e o estado de cada uma. Sem WSL instalado, a capacidade `wsl` fica `missing`, com a receita AUTO.
- **WSL-02** Cada projeto do registro (`~/.gatewright/projects.json` do lado Windows) ganha `env: "local" | "wsl:<distro>"`. Projeto antigo sem o campo vale `local`.
- **WSL-03** **Abrir projeto no WSL:** o seletor de pasta aceita `\\wsl.localhost\<distro>\…` / `\\wsl$\…` e converte para o caminho Linux. Dá também pra digitar `/home/...` com a distro escolhida. Caminhos Linux voltam para UNC só para ações do Windows (mostrar na pasta, abrir arquivo).
- **WSL-04** **Runtime no WSL (modelo Docker Desktop):** o instalador Windows embute o runtime Linux (Node/Electron-as-node + `dist/` + `skills/`). No primeiro uso de uma distro, a capacidade `gate-runtime` faz a autoconfiguração copiar o runtime para `~/.gatewright/runtime/<versão>` dentro dela e criar um `gate` em `~/.local/bin`. Não precisa de Node na distro. Usar o Node da distro fica como alternativa no plano.
- **WSL-05** **Bridge remoto:** para projetos `wsl:*`, o `Bridge` de `desktop/main.mjs` faz o spawn de `wsl.exe -d <distro> -- ~/.gatewright/runtime/<versão>/gate bridge` em vez do runtime local. O protocolo JSON-lines por stdio não muda. Encerrar o app encerra o processo remoto.
- **WSL-06** **Configs gravadas com caminhos do ambiente do projeto:** hooks, `.mcp.json`, `.codex/config.toml` e o plugin do OpenCode de um projeto WSL apontam para o runtime **dentro da distro** (caminho Linux). Como `gateHookCommand`/`gateServeInvocation` rodam no bridge remoto, isso sai naturalmente, e a regra é testada.
- **WSL-07** Detecção de capacidades, autoconfiguração e execução de host/git de projeto WSL acontecem **dentro da distro**. O lado Windows não precisa de git, node nem hosts para trabalhar em projeto WSL.
- **WSL-08** Versão do runtime da distro diferente da do app → capacidade `gate-runtime` como `outdated`, com atualização em um clique (AUTO).
- **WSL-09** Troca de ambiente: o seletor de projetos mostra o ambiente de cada projeto (chip `WSL · Ubuntu` / `Windows`). Abrir um projeto de outro ambiente encerra o bridge atual (respeitando o guard de trabalho em andamento) e inicia o do novo.

### 3.4 Windows nativo (WIN)

- **WIN-01** Resolver hosts instalados via npm no Windows (`.cmd`): localizar o entry JS do pacote e executar com o runtime do app, como `codexExecutable` já faz. Se não achar, usar `cmd.exe /d /s /c` com quoting seguro. Vale para detecção (`defaultCommandProbe`), runner e `cli-completion`.
- **WIN-02** Hook gerado no app empacotado no Windows funciona tanto no shell do Claude Code no Windows (Git Bash) quanto no cmd. Validar o prefixo `set "ELECTRON_RUN_AS_NODE=1" &&` e trocar por um launcher `.cmd`/`.exe` próprio se falhar no Git Bash.
- **WIN-03** Detecção de GPU no Windows sem `lspci` (`nvidia-smi` já cobre NVIDIA; demais via PowerShell `Get-CimInstance Win32_VideoController`).
- **WIN-04** Instalador NSIS aceito em Windows real: instala, abre projeto local, abre projeto WSL, roda autoconfiguração de git e desinstala de forma limpa.

## 4. Design (resumo)

```
Electron (Windows) ─ IPC ─► EnvironmentManager (main)
                              ├─ local  → spawn(runtime local, gate bridge)
                              └─ wsl:X  → spawn(wsl.exe -d X -- gate bridge)
gate bridge (no ambiente) ─► capabilities.detect · environment.plan · environment.apply
                              └─ provision/ (receitas + executor por ambiente)
                                 └─ elevação: native | password-stdin | manual-command
```

- **Novos contratos de bridge:** `environment.report`, `environment.plan {capabilities[]}` → `{revision, steps[]}`, `environment.apply {revision}` (eventos `environment.step` em streaming), `environment.answer {stepId, kind:"password"|"done"|"cancel", value?}`, `environment.cancel`.
- **Main process:** `environments.list` (local + distros) e `environments.open {env, path}`. A tradução de caminhos UNC ↔ Linux fica na borda (main), nunca no núcleo.
- **Senha:** trafega renderer → main → bridge → stdin do `sudo` numa única mensagem. Ela não entra em `pending`/journal, e o campo é limpo ao enviar.
- **Reuso:** `ProvisionTool`/`provision()` (receitas), `IntegrationOperation` (journal/posse/Pendências), `terminate()` (cancelamento), `detect()`/`probes` (capacidades).

## 5. Segurança

- Nada instala sem plano revisado e "Aplicar" explícito (também via MCP, com revisão).
- Downloads só de origem oficial listada na receita. Quando a fonte publica checksum ou assinatura, o app verifica antes de executar.
- Senha nunca persiste, nunca vai pro MCP e nunca aparece em log. O modo linha de comando é sempre oferecido como alternativa.
- Login de host e credenciais ficam com o próprio CLI. O app só abre o terminal.
- O sandbox do Electron e a allowlist de IPC continuam como estão. Abrir terminal é ação explícita do usuário.

## 6. Matriz REQ → teste → evidência

| REQ | Teste automatizado | Aceite manual |
| --- | --- | --- |
| CAP-01..04 | unit do registro feature→capacidade; bridge `review` sem git retorna `CAPABILITY_MISSING` (PATH sem git) | abrir projeto sem git: tarefa roda, diff mostra "indisponível sem git" |
| CAP-05/06 | smoke desktop: tela Ambiente renderiza com capacidades falsas | Windows limpo abre o app e um projeto |
| AUTO-01..04 | plano por SO com executor falso; ordem de preferência; escopo usuário padrão | plano mostrado bate com o executado |
| AUTO-05/06 | elevação: modo senha manda stdin e não grava nada (inspeção do journal); modo manual re-detecta | Linux/WSL: instalar git com senha; Windows: UAC para git; login do Claude via terminal |
| AUTO-07..11 | cancelamento mata árvore; verificação pós-instalação; idempotência; posse na remoção | instalar, cancelar no meio, retomar via Pendências |
| AUTO-12/13 | executor escolhe shell por ambiente; `gate env setup --only git` com executor falso; MCP em duas fases | — |
| WSL-01..03 | parse UTF-16 de `wsl -l -q`; conversão UNC ↔ Linux (com espaços e acentos) | listar Ubuntu e abrir `~/dev/gatewright` pelo seletor |
| WSL-04..08 | runtime copiado e versionado (fake fs); configs com caminho Linux | projeto WSL: hooks do Claude Code dentro do WSL disparam gates |
| WSL-09 | troca de ambiente respeita guard de trabalho em andamento | alternar projeto Windows ↔ WSL sem fechar o app |
| WIN-01..04 | resolução de `.cmd`; prefixo de hook | instalador NSIS no Windows real (WIN-04) |

Validação pela entrada normal do produto, com registro isolado (`GATEWRIGHT_PROJECTS`/`GATEWRIGHT_HOME` temporários). Quando o ambiente impedir um ensaio real (sem Windows, sem sudo), o aceite fica **pendente** e não é marcado.

## 7. Fora de escopo

- Gerenciar distros WSL (criar, remover ou exportar). O app só instala o WSL com a distro padrão via receita.
- Ambientes remotos por SSH ou containers como alvo de projeto. O desenho de `env` permite, mas não entra agora.
- Atualização automática do app e assinatura de código.
- Instalar dependências do **projeto** do usuário (npm install, pip install do repo). Esta spec cuida só das capacidades do Gatewright.

## 8. Decisões em aberto

- [x] Runtime no WSL: **Node Linux standalone** (aprovado 01/12; implementar na E3).
- [x] Campo de senha (AUTO-05.2): **ativo por padrão**, com "Prefiro rodar no terminal" sempre ao lado (aprovado 01/12).
- [x] Receita de host via npm sem Node: **mudou na implementação.** O runtime do app não traz npm, então rodar npm por ele exigiria embutir o npm no instalador. O plano agora adiciona "Node.js e npm" como pré-requisito pelo gerenciador do SO (winget/apt/dnf/brew). Para o Claude Code, o instalador oficial (sem npm) é a opção padrão. Embutir npm pode voltar na E3, junto com o runtime do WSL.
