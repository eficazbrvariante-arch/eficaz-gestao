# Operação Blindagem Eficaz: auditoria de Expositores e Motoboys

Iniciada em 31/12/2026. Branch `feat/blindagem`, **fora do ar**. Publicar depende da aprovação do dono.

## Regra confirmada pelo dono em 31/12/2026

- **Motoboy:** débito, crédito e Pix passam nas máquinas da Eficaz BR. Só o **dinheiro** fica com ele.
- **Expositor:** dinheiro e Pix ficam com o representante. Débito e crédito ficam com a Eficaz BR.

## Etapa 1: relatório inicial

Situação do Git na partida: os motoboys (etapas 1 a 3) estavam sem commit, e a versão publicada tinha
avançado. Os dois trabalhos foram juntados sem perder nada. A correção do crédito de loja no PDV é outro
assunto e ficou fora dos commits desta missão.

### Erros confirmados

| Nº | O que acontece | Efeito |
|---|---|---|
| E1 | O limite do representante conta a parte da Eficaz BR sem descontar o cartão que já caiu na loja nem o saldo a favor dele | Pode bloquear reposição e avisar "limite excedido" sem motivo |
| E2 | O total "a receber" da tela Expositores não junta acerto em aberto com saldo a favor do mesmo ponto | Pode mostrar um valor diferente da ficha e dos indicadores |
| E3 | Dá para aposentar um expositor, ou passar para outro representante, com conta em aberto | A dívida some da vista ou cai na conta de outra pessoa |
| E4 | Dá para inativar representante ou motoboy com mercadoria ou dinheiro em aberto | A pendência fica sem acompanhamento |
| E5 | A carga do expositor aceita representante inativo | Mercadoria sai para quem já foi desligado |
| E6 | Venda não achada na maquininha vira dinheiro e perde a forma de pagamento original | Sem prova do que foi informado, e risco de cobrar duas vezes se o pagamento aparecer |
| E7 | O motoboy consegue cancelar uma venda de Pix ou cartão que a loja já conferiu | O dinheiro fica na loja sem a venda correspondente |
| E8 | Carga, recolhimento, perda e lançamento de caixa não reconhecem envio repetido | Clique duplo ou internet ruim pode registrar duas vezes |
| E9 | Venda, cancelamento, carga e acerto têm só 5 segundos para gravar | Com internet ou banco lento, dá erro na tela. Nada é perdido nem gravado pela metade |

### Riscos potenciais

| Nº | O que falta |
|---|---|
| R1 | Desfazer acerto do motoboy |
| R2 | Ao desfazer um acerto de expositor, o registro original é apagado (sobra só o texto na auditoria) |
| R3 | Número de referência do Pix ou cartão, com bloqueio de uso repetido |
| R4 | Estorno e contestação de cartão depois do acerto |
| R5 | Quantidade recebida diferente da enviada: hoje o envio inteiro fica parado |
| R6 | Auditoria sem valor anterior, valor novo e motivo em campos próprios |
| R7 | Conferência da mochila com divergência em investigação |
| R8 | Venda antiga sem custo gravado usa o custo de hoje, marcada como "estimado" |

### Melhorias recomendadas

- Patrimônio sob responsabilidade de cada pessoa.
- Taxas da maquininha no resultado, separadas da comissão.
- Situações "suspenso" e "em encerramento".
- Códigos R e M no Mapa Visual.

### Já protegido (mantido como está)

- Venda repetida (clique duplo, internet que cai) grava uma vez só.
- Estoque não fica negativo, mesmo com duas vendas da última unidade ao mesmo tempo.
- Preço, parte da Eficaz BR e ganho são calculados no servidor.
- Cada venda guarda preço, custo, parte da Eficaz BR e desconto da época.
- Recebimento e comissão do expositor só entram se o saldo da tela ainda for o mesmo.
- Acerto do motoboy com trava e conferência do valor esperado.
- Caixa sem saldo negativo em dinheiro, com trava.
- Portal reconhece a pessoa pela sessão, nunca pelo que o celular manda; motoboy não entra nas telas do expositor.
- Custo não vai para o portal.
- Foto de comprovante não confirma pagamento.
