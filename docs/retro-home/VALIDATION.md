# Validação do estudo — 28/11/2026

> Design aprovado pelo usuário em 28/11/2026, após a apresentação das prévias. Ver [APPROVAL.md](../retro-redesign/APPROVAL.md). A aprovação não amplia o escopo dos ensaios descritos abaixo.

Escopo: apenas docs/retro-home. Build dos três entry points com esbuild concluído. Conferência real no navegador, usando fixtures e sem serviços externos.

| Verificação | Resultado observado |
| --- | --- |
| G ASCII | Marca renderizada com profundidade e fluxos; frame avança em movimento ativo; botão pausa gera data-frame=paused, permanece pausado e retoma |
| Consumo | 7d R$ 12,84; 30d R$ 48,36; 300 blocos; seleção Codex destaca sua parcela sem alterar o total; categorias somam o total |
| Troca de gráfico | 30d → diário mantém R$ 48,36; alterar para 7d no diário e voltar mantém R$ 12,84 e 7d |
| Série diária | Valores da fixture reconciliam com o total; seleção e setas/foco conferidos na revisão anterior do mesmo componente |
| Verificações | Chega a 79/80 com uma falha simulada; reexecutar chega a 80/80; pausa mantém contagem estável |
| Janela 1280 × 900 | Home sem overflow horizontal; documento tem scroll vertical |
| Janela 600 × 480 | Home sem overflow horizontal; diálogo cabe em 520 × 448 e tem scroll interno; Escape fecha e retorna foco para Nova tarefa |
| Janela 390 × 844 | Home em uma coluna, documento com scroll vertical e sem overflow horizontal; teste adicional abaixo do mínimo nativo do app |
| Console | Sem erros capturados nas três páginas |

Corrigidos durante a revisão: período compartilhado entre diário/blocos, âncora Consumo após trocar o gráfico, índice do painel na home, nome acessível da busca em largura estreita e timer da simulação encerrado ao completar.

Prefers-reduced-motion e cleanup de observers/RAF foram inspecionados no código; não houve emulação do sistema operacional nesta rodada. Contraste completo, zoom 200%, todos os fluxos de produção e instaladores multiplataforma pertencem à migração futura. Os smokes Electron/npm run check não foram executados nesta etapa isolada; não houve alterações no renderer/core de produção.

Capturas reais: home-preview.jpg, gate-preview.jpg, charts-preview.jpg. Os 80 testes exibidos na captura são uma simulação visual, não resultado dos testes do repositório.
