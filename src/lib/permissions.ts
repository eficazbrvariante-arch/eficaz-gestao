import type { UserRole } from "@/generated/prisma/enums";

/**
 * Regras de permissão por papel.
 *
 * No MVP as permissões são derivadas diretamente do papel do usuário.
 * A tabela de permissões customizadas por usuário está prevista para a Fase 8;
 * quando existir, estas funções passam a consultá-la antes de cair no papel.
 */

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: "Administrador",
  MANAGER: "Gerente",
  SELLER: "Vendedor",
  STOCKIST: "Estoquista",
  STOCK_COLLABORATOR: "Colaborador de Estoque",
};

/** Vender no PDV. */
export function canSell(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER" || role === "SELLER";
}

/**
 * Ver o Dashboard (resumo do dia, indicadores, produtos a repor).
 * Vendedor não vê — o trabalho dele começa e termina no PDV/Troca, sem
 * precisar dos números gerais da empresa.
 */
export function canViewDashboard(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER" || role === "STOCKIST";
}

/**
 * Conceder desconto numa venda.
 * Vendedores não podem — evita desconto sem autorização no balcão.
 */
export function canApplyDiscount(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Desconto livre na película 3D, sem depender de capinha no carrinho.
 * Diferente de `canApplyDiscount` (Admin e Gerente descontam qualquer outro
 * item livremente): a trava de capinha (`seller-discount-rules.ts`) vale
 * também pro Gerente, só ADMIN é dispensado dela.
 */
export function canDiscountFreely(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Cancelar uma venda já concluída (devolve o estoque).
 * Vendedor também pode — é o caminho pra processar uma troca (cancela a
 * venda original e lança uma nova no PDV). Fica rastreado no registro de
 * atividades, então dá pra auditar sem travar o balcão numa aprovação.
 */
export function canCancelSale(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER" || role === "SELLER";
}

/**
 * Corrigir preço/desconto de um item de uma venda já concluída (sem trocar
 * produto, sem mudar o total cobrado). Só ADMIN — diferente de cancelar
 * (que Vendedor/Gerente também fazem), editar reescreve um fato já
 * registrado, então fica restrito a quem responde pela empresa.
 */
export function canEditSale(role: UserRole) {
  return role === "ADMIN";
}

/** Desfazer o cancelamento de uma venda. Mexe em estoque e crédito de um fato já registrado: só ADMIN. */
export function canRestoreSale(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Editar uma venda do caixa aberto: forma de pagamento e substituição de
 * produto, sempre com foto de quem edita (ver `reviseSale`). Vendedor também
 * pode (pedido do dono, 28/12/2026); preço e desconto continuam em `canEditSale`.
 */
export function canReviseSale(role: UserRole) {
  return canSell(role);
}

/**
 * Ver a listagem geral de vendas (histórico completo, qualquer data).
 * Vendedor não tem esse acesso — pra achar uma venda antiga (ex.: pra
 * trocar um produto) ele usa a busca por número do cupom em /vendas/buscar.
 */
export function canViewAllSales(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/** Abrir e fechar o caixa. */
export function canManageCashRegister(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER" || role === "SELLER";
}

/**
 * Fecha o caixa direto (vê o valor esperado e a diferença na hora, define
 * o status como fechado imediatamente) — Vendedor não passa por aqui: só
 * envia a contagem às cegas pra revisão (ver `canFinalizeCashRegisterReview`).
 */
export function canCloseCashRegisterDirectly(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Finaliza de vez um caixa que o Vendedor enviou pra revisão (contagem às
 * cegas + fotos da maquininha) — só ADMIN, mesmo Gerente não finaliza
 * (pedido explícito: "vou fechar com o administrador no meu escritório").
 */
export function canFinalizeCashRegisterReview(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Corrigir os valores conferidos de um caixa já fechado (dinheiro, débito,
 * crédito, Pix e observações) — mesmo raciocínio de `canEditSale`: reescrever
 * um fato já fechado fica restrito a quem responde pela empresa.
 */
export function canEditClosedCashRegister(role: UserRole) {
  return role === "ADMIN";
}

/** Formulário de sangria/suprimento na tela do Caixa (`/caixa`). */
export function canMoveCash(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Lista de caixas "aguardando revisão do Administrador" na tela do Caixa —
 * só Admin e Gerente; o Vendedor não vê (pedido do dono, 05/10/2026).
 */
export function canViewPendingCashReviews(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Registrar sangria/suprimento — pelo PDV, qualquer um que vende (pedido do
 * dono, 14/09/2026), sempre com "quem está fazendo" e, na sangria, cupom ou
 * selfie (ver `cashMovementSchema`). A tela `/caixa` continua em `canMoveCash`.
 */
export function canRecordCashMovement(role: UserRole) {
  return canSell(role);
}

/** Cadastrar e editar produtos. */
export function canManageProducts(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER" || role === "STOCKIST";
}

/**
 * Definir no PDV o primeiro preço de venda de um produto cadastrado sem preço
 * (R$ 0,00) — uma vez só; depois o preço muda apenas pela tela do produto.
 * O vendedor não define: vê "chame o Gerente ou o Administrador".
 */
export function canSetInitialPriceAtPdv(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Área Estoque (movimentações, inventário, ajuste rápido). Gerente ficou de
 * fora por decisão do dono (11/09/2026) — continua vendo a quantidade na
 * lista de produtos e no PDV, que é o que precisa pra vender.
 */
export function canManageStock(role: UserRole) {
  return role === "ADMIN" || role === "STOCKIST";
}

/**
 * Ver o preço de custo de produto já cadastrado (formulário, exportação,
 * importação que atualiza). Gerente nunca vê (decisão do dono, 11/09/2026);
 * no máximo digita o custo ao cadastrar, se liberado — ver
 * `canEnterProductCostOnCreate`.
 */
export function canViewProductCost(role: UserRole) {
  return role === "ADMIN" || role === "STOCKIST";
}

/**
 * Digitar o custo ao CADASTRAR um produto novo. Gerente só quando o Admin
 * liga `User.canEnterProductCost` pra aquela pessoa (depende de quem está de
 * plantão) — mesmo espírito de `canEnterRepairOrderCostOnCreate`: lança na
 * criação, mas depois de salvo não vê mais.
 */
export function canEnterProductCostOnCreate(role: UserRole, userCanEnterProductCost: boolean) {
  return canViewProductCost(role) || (role === "MANAGER" && userCanEnterProductCost);
}

/**
 * Caixa dos Expositores, separado do caixa da loja. Gerente só quando o Admin
 * liga `User.canAccessDisplayCash` pra aquela pessoa (pedido do dono, 28/12/2026).
 */
export function canAccessDisplayCash(role: UserRole, userCanAccessDisplayCash: boolean) {
  return role === "ADMIN" || (role === "MANAGER" && userCanAccessDisplayCash);
}

/**
 * Ver faturamento: Relatórios, Analytics, números financeiros do dashboard e
 * total consolidado do caixa. Só ADMIN — Gerente saiu por decisão do dono
 * (11/09/2026); abre e fecha caixa como o vendedor, sem ver o faturamento.
 */
export function canViewReports(role: UserRole) {
  return role === "ADMIN";
}

/** Gerenciar usuários e configurações da empresa. */
export function canManageSettings(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Configurar a Oferta Relâmpago (dia, produto, preço, ativação). Gerente
 * também pode, diferente do restante de "Configurações" — é uma decisão
 * comercial do dia a dia, não uma configuração estrutural da empresa.
 */
export function canManageFlashDeals(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/** Registrar e acompanhar ordens de serviço de assistência técnica. */
export function canManageRepairOrders(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER" || role === "SELLER";
}

/**
 * Ver e editar o preço de custo (e o lucro) de uma OS a qualquer momento,
 * inclusive depois de criada e em relatórios. Só o administrador.
 */
export function canManageRepairOrderCostAnytime(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Catálogo de serviços da assistência: ver/gravar custo e fornecedor, editar
 * preço e desativar serviço. Só o administrador — os outros perfis que abrem
 * OS só buscam e cadastram serviço novo com nome e preço.
 */
export function canManageRepairServiceCatalog(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Informar o preço de custo no instante em que a OS é criada.
 * Gerente tem esse acesso só na criação — depois de salva, só ADMIN vê/edita
 * (ver canManageRepairOrderCostAnytime).
 */
export function canEnterRepairOrderCostOnCreate(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Dispensar o saldo pendente de uma OS sem cobrança (cortesia), na entrega.
 * Mesmo nível de restrição de `canManageFiado`: nem Gerente decide sozinho
 * abrir mão de um valor a receber — sempre exige justificativa (ver
 * `grantRepairOrderCourtesy`).
 */
export function canGrantRepairOrderCourtesy(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Cancelar uma OS sem faturamento (cliente não autorizou o serviço, aparelho
 * devolvido sem cobrança). Mesmo nível de `canGrantRepairOrderCourtesy`: é um
 * write-off maior que a cortesia (a OS inteira, não só o saldo), então nem
 * Gerente decide sozinho.
 */
export function canCancelRepairOrderWithoutBilling(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Corrigir a forma de pagamento — e, desde 30/09/2026, também o valor — de um
 * pagamento já registrado numa OS — só ADMIN, em qualquer OS (pedido do dono,
 * 14/09/2026). Mesmo espírito de `canEditSale` pras vendas.
 */
export function canEditRepairOrderPaymentMethod(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Acesso restrito à tela de ajuste rápido de estoque (foto + quantidade,
 * sem preço nem qualquer outra informação do produto).
 */
export function isStockCollaborator(role: UserRole) {
  return role === "STOCK_COLLABORATOR";
}

/** Quem pode usar a tela de ajuste rápido de estoque — o colaborador dedicado, ou quem já gerencia estoque. */
export function canQuickEditStockQty(role: UserRole) {
  return isStockCollaborator(role) || canManageStock(role);
}

/**
 * Reiniciar o ciclo de contagem do Colaborador de Estoque (zera a marcação de
 * "já conferido" de todos os produtos, enchendo a fila dele de novo).
 */
export function canResetStockCheckQueue(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Corrigir manualmente uma marcação de ponto de outro colaborador. O próprio
 * colaborador nunca pode alterar o que já registrou — só quem tem este papel.
 * Só ADMIN: a correção vive dentro do painel de ponto, que o Gerente não vê
 * mais (ver `canViewAttendancePanel`).
 */
export function canCorrectAttendance(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Registrar o próprio ponto sem selfie (câmera indisponível/sem permissão),
 * mediante motivo obrigatório. Bater ponto em si é universal a qualquer
 * usuário autenticado — esta função só libera a exceção da foto.
 */
export function canWaiveAttendanceSelfie(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Ver o painel de ponto de todos os colaboradores (presença, atrasos, horas).
 * Só ADMIN desde 11/09/2026 (decisão do dono). Bater o próprio ponto continua
 * liberado pra todo mundo.
 */
export function canViewAttendancePanel(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Lançar, listar e marcar como pago um fiado (venda "na confiança", cliente
 * paga depois) — inclusive escolher "Fiado" como forma de pagamento no PDV, e
 * conceder crédito de loja manualmente. Só ADMIN, diferente da maioria das
 * outras permissões: nem Gerente pode conceder crédito por conta própria.
 */
export function canManageFiado(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Painel de Colaboradores — lançar e quitar adiantamento de salário e
 * compra de mercadoria descontada em folha. Admin e Gerente, diferente do
 * Fiado (só ADMIN): aqui é controle interno da equipe, não crédito
 * concedido a cliente externo.
 */
export function canManageEmployeeLedger(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Editar a porcentagem de comissão de venda — a geral (painel de
 * Colaboradores) e a individual por produto. Diferente do resto de
 * `canManageEmployeeLedger`: Gerente continua lançando/quitando adiantamento
 * e compra normalmente, mas só visualiza a comissão, sem poder alterá-la —
 * só ADMIN decide quanto cada um ganha.
 */
export function canEditCommission(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Registrar o pagamento da comissão de venda de um período (e excluir um
 * pagamento já registrado, que libera as vendas de novo). Só ADMIN —
 * decisão do dono (11/09/2026); Gerente continua vendo a comissão.
 */
export function canPayCommission(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Mesclar dois cadastros de cliente duplicados (ex.: um criado no PDV e outro
 * pelo próprio cliente no catálogo online). Reatribui vendas, pedidos, fiado,
 * crédito de loja e login de um cadastro pro outro, e apaga o absorvido —
 * irreversível, por isso só ADMIN.
 */
export function canMergeCustomers(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Cadastrar convênios corporativos (empresa parceira), gerar/gerenciar o
 * link de convite, e aprovar, suspender, bloquear ou cancelar colaboradores
 * vinculados. Admin e Gerente — nenhum acesso separado pra empresa parceira
 * nesta fase (ver decisão registrada no plano do módulo).
 */
export function canManageConvenios(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Pelo PDV: aprovar/recusar cadastro PENDENTE de colaborador de convênio e
 * ver/copiar o link de cadastro ativo. Qualquer um que vende (pedido do dono,
 * 11/09/2026) — mas só a revisão do pendente, nunca o resto de
 * `canManageConvenios` (gerar link, suspender, reativar, editar convênio).
 */
export function canReviewConvenioSignups(role: UserRole) {
  return canSell(role);
}

/**
 * Validar manualmente os cadastros de Proteção Eficaz (comparar a foto da
 * nota do cliente com o rascunho da venda, aprovar/rejeitar, marcar como
 * trocado). Só ADMIN — é o próprio dono quem faz essa conferência.
 */
export function canManageProtecaoEficaz(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Crédito Eficaz (Protótipo 1) — aprovar/recusar/pedir informação numa
 * solicitação, definir ou alterar limite, bloquear/desbloquear o uso,
 * registrar pagamento manual e resetar o PIN de confirmação. Só ADMIN, mesmo
 * critério de `canManageFiado`/`canManageProtecaoEficaz`: é concessão de
 * crédito/dinheiro da empresa, nunca decisão de Gerente sozinho.
 */
export function canManageCreditoEficaz(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Ver os documentos sensíveis de uma solicitação de Crédito Eficaz
 * (documento de identificação, comprovante de residência, selfie) —
 * permissão própria (mesma regra de `canManageCreditoEficaz` hoje, ADMIN
 * só) pra deixar explícito no código o princípio do menor privilégio: o
 * colaborador do balcão nunca precisa ver isso, só quem decide o crédito.
 */
export function canViewCreditoEficazDocuments(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Expositores em consignação (revendedores, carga, acerto). Admin e Gerente:
 * mexe no estoque da loja e gera recebimento, então fica com quem responde
 * pela operação — o Vendedor não vê o módulo.
 */
export function canManageDisplays(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/** BR Mobile (motoboys): ver, enviar mercadoria e cancelar envio. Mesmo motivo dos Expositores. */
export function canManageBrMobile(role: UserRole) {
  return role === "ADMIN" || role === "MANAGER";
}

/**
 * Cadastrar e editar motoboy, ver CPF e chave Pix inteiros, mudar o limite e o
 * catálogo. Só Admin: são dados pessoais e quanto a loja arrisca com cada um.
 */
export function canEditBrMobile(role: UserRole) {
  return role === "ADMIN";
}

/**
 * Dinheiro do BR Mobile: acerto, conferência da maquininha, perdas, Caixa dos
 * Motoboys, custo e lucro. Só Admin (mesma regra do faturamento da loja).
 */
export function canManageBrMobileMoney(role: UserRole) {
  return role === "ADMIN";
}

/** Ler e marcar como vistos os avisos do PDV no Dashboard: são recados para o dono. */
export function canReviewPdvNotices(role: UserRole) {
  return role === "ADMIN";
}

/** Ativar notificações de pedido e aviso no próprio aparelho. */
export function canReceivePushNotifications(role: UserRole) {
  return role === "ADMIN";
}
