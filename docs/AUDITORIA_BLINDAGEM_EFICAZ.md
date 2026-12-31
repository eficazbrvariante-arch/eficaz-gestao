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
| E10 | O mesmo produto em dois expositores do mesmo representante, com repasse diferente, usava um valor só na conta do limite | O limite podia ficar maior ou menor que o certo |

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
| R9 | O cartão que o representante do expositor registra abate a conta dele sem ninguém conferir na maquininha. **Depende de decisão do dono** |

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

# Relatório final (31/12/2026)

## 1. Erros confirmados e corrigidos

Os 10 erros (E1 a E10) foram corrigidos.

| Nº | Como ficou |
|---|---|
| E1, E2 | Uma conta só (`partner-balance.ts`) para fichas, limites, portais e indicadores |
| E3, E4 | Não dá para aposentar, trocar de representante ou encerrar com mercadoria ou dinheiro em aberto |
| E5 | Quem está suspenso, em encerramento ou encerrado não recebe mercadoria |
| E6 | A forma de pagamento original fica guardada. Se o Pix aparecer depois, dá para corrigir sem cobrar duas vezes |
| E7 | Venda já conferida pela loja não pode ser cancelada pelo motoboy |
| E8 | Clique repetido em carga, recolhimento, perda e caixa grava uma vez só |
| E9 | Gravação com até 20 segundos, e até 10 segundos para começar |
| E10 | O limite usa o repasse de cada expositor |

## 2. Riscos

| Nº | Situação |
|---|---|
| R1, R2 | Resolvidos. Acerto do motoboy pode ser desfeito com motivo; ao desfazer o do expositor, uma cópia fica na auditoria |
| R3 | Resolvido. Número de referência do Pix ou cartão, sem repetir |
| R4 | Registrado. Estorno e contestação ficam anotados. **Quem paga é decisão do dono** |
| R5, R7 | Resolvidos. Falta no envio e conferência da mochila ficam rastreadas |
| R6 | Resolvido. A auditoria guarda antes, depois e motivo |
| R8 | Mantido. Custo antigo não foi preenchido, porque não há prova do valor da época |
| R9 | **Aberto.** Depende do dono |

## 3. Proteções acrescentadas

- Situações "suspenso" e "em encerramento".
- Patrimônio com cada pessoa, a preço de custo (só o administrador vê).
- Taxas da maquininha cadastradas pelo administrador, só para estimar o resultado.
- Portal com total vendido, ganho, o que já está com a loja, o que está com a pessoa e quanto repassar ou receber.
- Painel dos motoboys com avisos, atalhos, financeiro, ranking e 7 dias de vendas.
- Checagem de divergências antigas, que só lê: `scripts/divergencias-expositores.mts`.

Todas as ações e rotas de expositores, motoboys e portal conferem a permissão no servidor.

## 4. Contas usadas

- **Saldo** = o que está com a pessoa − ganho dela + perdas cobradas − repasses feitos + comissões pagas + saldo anterior. Positivo: ela repassa. Negativo: a loja paga.
- **Parte da Eficaz BR** = vendido − ganho de quem vendeu.
- **Margem antes das taxas** = parte da Eficaz BR − custo.
- **Resultado após custos conhecidos** = margem − taxa estimada da maquininha − perdas a custo + perdas cobradas. Nos expositores, sai também o custo dos móveis cadastrados no período.

Exemplo da balança: venda R$ 45,00, ganho R$ 10,00, custo R$ 14,00. Margem de R$ 21,00. Com taxa de 3% (R$ 1,35), sobram R$ 19,65.
Não é lucro líquido: aluguel, salários e impostos não entram.

## 5. Mapa Visual

A1 a A8 não mudaram. Os códigos novos não aparecem na tela.

| Código | Expositores (R) | Motoboys (M) |
|---|---|---|
| 1 | Cabeçalho | Cabeçalho |
| 2 | Indicadores | Indicadores |
| 3 | Acessos rápidos | Acessos rápidos |
| 4 | Quem mais vendeu | Quem mais vendeu |
| 5 | Avisos e pendências | Avisos e pendências |
| 6 | Situação dos expositores | Financeiro |
| 7 | Todos os expositores | Motoboys e mochilas |
| 8 | Revendedores | Vendas dos últimos 7 dias |
| 9 | Ficha do representante | Ficha do motoboy |

## 6. Testes

| Verificação | Resultado |
|---|---|
| TypeScript | Sem erros |
| Lint | 0 erros e 9 avisos, os mesmos de antes |
| Build | Concluído |
| Testes unitários | 420 de 420 |
| Testes de integração do sistema inteiro (31 arquivos) | 305 de 305 |

Na bateria final, 6 arquivos não passaram de primeira. Nenhum por erro nas contas:

- 4 precisavam da loja de teste, que já tinha sido apagada. Ela foi recriada e passaram.
- 1 esperou mais de 10 segundos pelo banco. O limite de preparo dos testes subiu para 30 segundos.
- 1 estava desatualizado: não contava um campo criado pelas notificações no celular, que já estavam no ar.

Os testes rodaram com a correção do crédito de loja na pasta. Ela continua fora dos commits.

Conferido também no navegador, com loja de teste, no computador e no tamanho de celular: painel dos
motoboys, resultados, patrimônio, indicadores, taxas, ficha, portal do expositor e fechamento do motoboy.

## 7. Divergências antigas

A checagem foi testada com erros colocados de propósito e encontrou os 9.
O script não rodou em produção. Em 31/12/2026, depois da publicação, os dados reais foram conferidos à mão,
pelas telas do sistema e só para leitura. São 2 expositores com movimento, 6 vendas válidas, 2 canceladas e 1 acerto de R$ 0,00.

| Expositor | Vendido | Parte da Eficaz BR | Já no cartão | A receber | Diferença |
|---|---|---|---|---|---|
| EXP-002 | R$ 235,00 | R$ 188,00 | R$ 145,00 | R$ 43,00 | Nenhuma |
| EXP-001 (teste) | R$ 80,00 | R$ 44,80 | R$ 0,00 | R$ 44,80 | Nenhuma |

- Estoque: 98 unidades no EXP-002 e 33 no EXP-001. Carga menos vendas e recolhimentos bate em todos os produtos.
- Vendas canceladas voltaram ao estoque e não entram na conta.
- Informativo: 3 unidades foram vendidas antes de o custo ser preenchido. O resultado usa o custo de hoje.
- A conferência não vê o dinheiro que está na mão da pessoa nem a contagem física.

Nada foi corrigido nem recalculado.

## 8. Limitações

- A taxa da maquininha é estimada. A taxa exata e a data em que o dinheiro cai dependem do extrato do banco.
- Venda antiga sem custo gravado usa o custo de hoje e aparece como estimada.
- Nenhum teste foi feito com motoboys de verdade.

## 9. Decisões do dono

1. Quem paga quando o cliente contesta uma compra no cartão.
2. Se o cartão do expositor também precisa ser conferido na maquininha antes de abater a conta.
3. Quais são as taxas de Pix, débito e crédito.

## 10. Para publicar

- Há 4 migrations que ainda não estão em produção, 3 dos motoboys e 1 da blindagem. A da blindagem só acrescenta tabelas e campos.
- Fazer o teste real com 2 ou 3 motoboys logo depois.
- Conferir antes os produtos em categoria trocada, porque o catálogo do motoboy usa as categorias.

## 11. Commits

| Etapa | Commit |
|---|---|
| Motoboys (etapas 1 a 3) | `7eb4fa3` |
| 1. Auditoria | `30ba4a1` |
| 2. Conta única e limite | `d8d0c65` |
| 3. Desfazer e repetição | `0ce10b8` |
| 4. Estoque, patrimônio e encerramento | `e8728e6` |
| 5. Resultado, portal e auditoria | `7914b0f` |
| 6. Mapa Visual | `47afbaa` |

Arquivos alterados: `git diff --stat 2fbe2f4..HEAD`.
