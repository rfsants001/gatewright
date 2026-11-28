# PRD — interface Unix do Gatewright

> Direção visual aprovada em 28/11/2026: home Unix, G original em ASCII 3D e gráficos animados. Ver [APPROVAL.md](APPROVAL.md). O escopo abaixo passa a orientar a implementação; a aprovação do design não representa migração já entregue.

## Objetivo

Dar ao desktop Electron uma identidade própria de ferramenta de trabalho: escuro, compacto, preciso, com gráficos quadrados, metadados mono e movimento pontual. Preservar o controle de projetos, tarefas, agentes compostos por skills, provedores/assinaturas/APIs/proxies, MCP, harness, custos, memória e integrações.

O Gatewright continua sendo um centro de operação de IA independente de editor. A estética de terminal não transforma o produto em uma CLI nem exige comandos do usuário para ações que hoje têm interface.

## Escopo

Aplicar a linguagem da home de referência às seis áreas atuais: Projeto, Tarefas, Custos, Integrações, Agentes e Skills. Projeto conserva Resumo, Pendências, Memória e Mapa. Formulários, drawers, detalhes, recuperação, ajuda e estados de erro também recebem o tema. Preservar hierarquia e destinos de navegação atuais; não copiar menus, textos ou papéis fixos de produtos de referência.

O preview usa “Visão geral” e “Conexões” como experimentos de texto. Na migração, manter Projeto e Integrações, pois incluem subáreas e instalação de projetos completos. Textos novos devem descrever ações reais com palavras claras: “Nova tarefa”, “Revisar alterações”, “Instalar integração”, “Criar agente”, “Criar skill”, “Ver histórico”. Não renomear métodos, IDs ou rotas para acompanhar um rótulo.

## Fluxos que devem sobreviver

| Área | Resultado preservado |
| --- | --- |
| Projeto | Abrir/escolher projeto, recentes e remover dos recentes; resumo contextual; trocar projeto sem dados da seleção anterior |
| Tarefas | Selecionar host/provedor, modelo, agente e memória; executar, responder perguntas, cancelar, revisar e consultar histórico/contexto original |
| Custos | Período único, série diária, tokens/cache, origem e estimativa; agrupamentos por agente/provedor/tarefa/integração e acesso à tarefa |
| Integrações | Detectar e conectar CLIs/MCP/harness; testar hooks; configurar API/proxy; instalar projetos/MCPs/receitas como Jev e Graphify; proposta, revisão, aplicação e recuperação reais |
| Agentes | Criar/editar nome e instruções, selecionar e compor skills, conferir contexto resultante e usar na tarefa |
| Skills | Criar/editar/importar capacidades; validar e salvar; inspecionar conteúdo e relação com agentes |
| Memória/Mapa/Pendências | CRUD e snapshots versionados, isolamento e opt-in; mapa/lista/busca/relações/arquivo/diff; decisões pendentes e recuperação com ownership |

## Home

Cabeçalho com projeto atual; navegação principal; introdução breve com G ASCII decorativo; indicadores úteis derivados de dados existentes; tarefas e decisões recentes; consumo do período; estado dos hosts e contexto. Não inventar métricas para preencher cartões. Sem projeto ou sem dados: orientar a próxima ação disponível. A animação não representa conexões reais.

## Gráficos

Matriz de blocos representa proporção de consumo medido/estimado por ferramenta no período, com legenda selecionável. Série diária continua acessível. O total do período permanece fixo durante hover; o detalhe do dia é separado. Desconhecido, parcial, sem registro e zero são estados distintos. Mostrar moeda, intervalo e origem da estimativa. Não tratar tokens como dinheiro ou blocos como saldo de assinatura.

Segmentos por arquivo/etapa podem representar resultados reais já disponíveis. A simulação “80 testes” do estudo não cria uma funcionalidade de test runner. Sem telemetria granular, mostrar etapas reais ou resumo sem inventar contagens. Falha precisa ser textual e acionável, além da cor.

## Fora desta migração

Novos provedores, coleta universal de terminais externos, preços em tempo real, assinatura/updater de pacotes, novo motor de testes e mudanças no core não são requisitos do tema. Registrar lacunas encontradas separadamente, sem mascará-las com um estado visual de sucesso.

## Aceite do produto

- Todos os fluxos acima permanecem acessíveis e funcionam com seus contratos atuais.
- Conteúdo principal e diálogos têm scroll; ações continuam alcançáveis em 600 × 480 e com zoom.
- Teclado permite navegar, selecionar gráficos, salvar e fechar diálogos com retorno de foco.
- Números reconciliam entre resumo, gráfico e detalhe; ausência de preço não vira R$ 0.
- Pausar movimento não interrompe tarefas reais nem coleta de dados.
- README recebe capturas reais de todas as telas ao final da migração, com banners coerentes. Preview é identificado como estudo enquanto produção não mudar.
