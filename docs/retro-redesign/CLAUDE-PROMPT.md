# Prompt para o Claude Code

Você vai implementar o redesign Unix do desktop Electron do Gatewright, preservando todas as funcionalidades, telas e fluxos atuais.

Leia nesta ordem: docs/retro-redesign/CHECKPOINT.md, PRD.md, UI-SPEC.md, TRD.md, PHASES.md; depois docs/retro-home/README.md e os contratos existentes em docs/HANDOFF.md e docs/desktop-product-evolution. Confira AGENTS.md, git status e os commits posteriores à base 7a3b4e9 antes de editar. Não sobrescreva mudanças locais de terceiros.

Crie primeiro um SDD deste redesign com spec, design e tarefas pequenas por fases em docs/retro-redesign/sdd/. Use os critérios do PRD/TRD e as fases R0–R6. O usuário aprovou a home, a G original em ASCII 3D atravessada por caracteres e os gráficos animados em 28/11/2026. Leia docs/retro-redesign/APPROVAL.md; essa escolha está concluída. Inicie pelo inventário e pelo SDD usando os artefatos aprovados como referência. O monitor e a constelação foram descartados. Consulte o preview executável; não copie seus dados fictícios, timers de teste ou modais de demonstração para produção.

Aplique tokens, componentes e layout ao renderer existente. Preserve as seis áreas, subáreas de Projeto, criação/composição de agentes e skills, memória, mapa, histórico, perguntas/revisão/cancelamento, custos, CLIs por assinatura, API/proxy, MCP/harness, instalação e recuperação. Preserve especialmente os fixes recentes de PATH da GUI, seleção de CLI, controles link-project/Jev/Graphify e completação text-only da proposta. Não crie capacidades falsas para preencher gráficos. Sem dado real, mostre estado vazio/parcial/desconhecido.

Orquestre Sonnet e Haiku para economizar tokens: Sonnet fica com decisões, integração, mudanças de estado e revisão; Haiku recebe tarefas pequenas de inventário, documentação e alterações mecânicas delimitadas. Não permita escrita concorrente no mesmo arquivo. Valide o resultado de cada agente. Se não houver recurso de subagentes/modelos, execute sequencialmente e informe isso no checkpoint.

Trabalhe por fase até concluir o escopo, sem reabrir fases validadas. Ao terminar cada fase, atualize CHECKPOINT.md com arquivos, evidências, testes, riscos e próxima tarefa exata. Se o contexto estiver perto de acabar, conclua a tarefa pequena atual, salve o estado e deixe uma retomada objetiva. Não marque fase concluída só porque compilou.

Valide responsividade/scroll e teclado durante a implementação. No fechamento execute os checks e smokes aplicáveis do package.json, incluindo test:desktop:responsive. Use ambientes temporários e provedores de teste, preservando o registro real do usuário. Não cobre tokens de contas reais nem faça instalações não necessárias ao tema. Atualize README com capturas reais de todas as telas e banners do novo layout, somente após elas existirem no app.

Entregue o redesign de produção com evidência verificável e limites claros. Mantenha docs em docs; não inclua .specs, vault, segredos ou configurações pessoais em commits. Siga a autorização atual de publicação do usuário e não adicione Co-authored-by.
