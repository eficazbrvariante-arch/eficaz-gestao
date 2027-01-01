import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Registro das ações sensíveis do painel.
 *
 * Nunca deve derrubar a operação que está sendo auditada: se a gravação do log
 * falhar, a venda/cancelamento/alteração já aconteceu e o certo é seguir em
 * frente, não desfazer o trabalho do usuário por causa do histórico.
 */

export type AuditAction =
  | "sale.cancel"
  | "sale.restore"
  | "sale.edit"
  | "sale.revise"
  | "pdv_notice.reply_edit"
  | "pdv_notice.reply_delete"
  | "sale.payment_method_edit"
  | "sale.item_defect"
  | "product.initial_price"
  | "cash.count_correction"
  | "customer.merge"
  | "customer.credit_adjust"
  | "fiado.receive"
  | "fiado.revert"
  | "order.status_change"
  | "order.cancel"
  | "stock.adjust"
  | "stock.inventory"
  | "stock.recount_reset"
  | "user.create"
  | "user.role_change"
  | "user.deactivate"
  | "user.activate"
  | "user.password_reset"
  | "user.product_cost_permission_change"
  | "user.display_cash_permission_change"
  | "settings.company"
  | "settings.catalog"
  | "settings.delivery"
  | "settings.domain"
  | "product.delete"
  | "device.approve"
  | "device.reject"
  | "device.revoke"
  | "attendance.correct"
  | "attendance.add_missing"
  | "attendance.selfie_waived"
  | "repair.payment_received"
  | "repair.delivered"
  | "repair.courtesy_grant"
  | "repair.cancel_without_billing"
  | "repair.payment_method_edit"
  | "repair.payment_amount_edit"
  | "repair.service_create"
  | "repair.service_edit"
  | "repair.service_deactivate"
  | "repair.service_reactivate"
  | "employee_ledger.confirm_paid"
  | "employee.merge"
  | "employee_ledger.delete"
  | "employee_ledger.revert_to_pending"
  | "employee_ledger.self_service_create"
  | "commission.tiers_update"
  | "commission.pdv_ranking_toggle"
  | "commission.payment"
  | "commission.payment_undo"
  | "employee.settlement"
  | "employee.settlement_revert"
  | "commission.payment_adjust"
  | "credito_eficaz.approve"
  | "credito_eficaz.reject"
  | "credito_eficaz.info_request"
  | "credito_eficaz.limit_change"
  | "credito_eficaz.block"
  | "credito_eficaz.unblock"
  | "credito_eficaz.payment"
  | "credito_eficaz.pin_reset"
  | "credito_eficaz.exposure_limit_change"
  | "credito_eficaz.pause_toggle"
  | "credito_eficaz.max_installments_change"
  | "credito_eficaz.surcharge_change"
  | "credito_eficaz.convenio_policy_change"
  | "credito_eficaz.convenio_auto_grant"
  | "credito_eficaz.bulk_limit_change"
  | "credito_eficaz.campaign_apuracao"
  | "convenio.member_approve"
  | "convenio.member_reject"
  | "display.load"
  | "display.return"
  | "display.item_price"
  | "display.min_quantity"
  | "display.settlement"
  | "display.settlement_paid"
  | "display.commission_paid"
  | "display.undo"
  | "display_cash.entry"
  | "reseller.portal_access"
  | "restock.handle"
  | "cash_closing.review"
  | "cash_closing.unreview"
  | "reseller_sale.edit"
  | "reseller_sale.discount"
  | "reseller_customer.delete"
  | "reseller.finance"
  | "br_mobile.create"
  | "br_mobile.update"
  | "br_mobile.catalog"
  | "br_mobile.shipment"
  | "br_mobile.shipment_cancel"
  | "br_mobile.return"
  | "br_mobile.sale_cancel"
  | "br_mobile.restock_cancel"
  | "br_mobile.machine_check"
  | "br_mobile.machine_missing"
  | "br_mobile.loss"
  | "br_mobile.settlement"
  | "br_mobile.settlement_undo"
  | "br_mobile.payment_found"
  | "br_mobile.shipment_missing"
  | "br_mobile.stock_check"
  | "reseller.status"
  | "reseller_sale.dispute"
  | "reseller_sale.dispute_close"
  | "settings.machine_fees"
  | "br_mobile.cash_entry";

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  "br_mobile.create": "Motoboy cadastrado (BR Mobile)",
  "br_mobile.update": "Cadastro do motoboy alterado (BR Mobile)",
  "br_mobile.catalog": "Catálogo do BR Mobile alterado",
  "br_mobile.shipment": "Mercadoria enviada para mochila (BR Mobile)",
  "br_mobile.shipment_cancel": "Envio para mochila cancelado (BR Mobile)",
  "br_mobile.return": "Mercadoria devolvida da mochila à loja (BR Mobile)",
  "br_mobile.sale_cancel": "Venda cancelada pelo motoboy (BR Mobile)",
  "br_mobile.restock_cancel": "Pedido de reposição do motoboy cancelado (BR Mobile)",
  "br_mobile.machine_check": "Pix e cartão do motoboy conferidos na maquininha (BR Mobile)",
  "br_mobile.machine_missing": "Venda do motoboy não achada na maquininha (BR Mobile)",
  "br_mobile.loss": "Perda na mochila registrada (BR Mobile)",
  "br_mobile.settlement": "Acerto feito com o motoboy (BR Mobile)",
  "br_mobile.settlement_undo": "Acerto com o motoboy desfeito (BR Mobile)",
  "br_mobile.payment_found": "Pagamento do motoboy achado depois (BR Mobile)",
  "br_mobile.shipment_missing": "Mercadoria que faltou no envio resolvida (BR Mobile)",
  "br_mobile.stock_check": "Mochila conferida (BR Mobile)",
  "reseller.status": "Situação do representante ou motoboy alterada",
  "reseller_sale.dispute": "Estorno, contestação ou devolução registrada",
  "reseller_sale.dispute_close": "Estorno, contestação ou devolução encerrada",
  "settings.machine_fees": "Taxas da maquininha alteradas",
  "br_mobile.cash_entry": "Lançamento no Caixa dos Motoboys (BR Mobile)",
  "sale.cancel": "Venda cancelada",
  "sale.restore": "Cancelamento de venda desfeito",
  "sale.revise": "Venda editada no caixa aberto (pagamento ou produto)",
  "pdv_notice.reply_edit": "Resposta a mensagem do PDV editada",
  "pdv_notice.reply_delete": "Resposta a mensagem do PDV excluída",
  "sale.edit": "Preço/desconto (e, se for o caso, total e pagamento) corrigido em venda concluída",
  "sale.payment_method_edit": "Forma de pagamento corrigida em venda concluída",
  "sale.item_defect": "Troca por defeito registrada",
  "product.initial_price": "Primeiro preço de venda definido no PDV",
  "cash.count_correction": "Valor conferido de caixa corrigido pelo Admin (com justificativa)",
  "customer.merge": "Cadastros de cliente mesclados",
  "customer.credit_adjust": "Crédito de loja ajustado manualmente pelo Admin",
  "fiado.receive": "Fiado recebido",
  "fiado.revert": "Fiado voltou para pendente",
  "order.status_change": "Status de pedido alterado",
  "order.cancel": "Pedido cancelado",
  "stock.adjust": "Estoque ajustado",
  "stock.inventory": "Inventário aplicado",
  "stock.recount_reset": "Contagem de estoque reiniciada",
  "user.create": "Usuário criado",
  "user.role_change": "Papel de usuário alterado",
  "user.deactivate": "Usuário desativado",
  "user.activate": "Usuário reativado",
  "user.password_reset": "Senha redefinida",
  "user.product_cost_permission_change": "Permissão de lançar custo de produto alterada",
  "user.display_cash_permission_change": "Permissão do Caixa dos Expositores",
  "settings.company": "Dados da empresa alterados",
  "settings.catalog": "Catálogo configurado",
  "settings.delivery": "Entrega configurada",
  "settings.domain": "Domínio alterado",
  "product.delete": "Produto excluído",
  "device.approve": "Dispositivo aprovado",
  "device.reject": "Dispositivo recusado",
  "device.revoke": "Dispositivo revogado",
  "attendance.correct": "Marcação de ponto corrigida",
  "attendance.add_missing": "Marcação de ponto faltante lançada",
  "attendance.selfie_waived": "Marcação de ponto registrada sem selfie",
  "repair.payment_received": "Pagamento recebido em OS de assistência técnica",
  "repair.delivered": "OS de assistência técnica entregue",
  "repair.courtesy_grant": "Cortesia concedida em OS de assistência técnica",
  "repair.cancel_without_billing": "OS cancelada sem faturamento",
  "repair.payment_method_edit": "Forma de pagamento corrigida em OS",
  "repair.payment_amount_edit": "Valor de pagamento corrigido em OS",
  "repair.service_create": "Serviço de assistência cadastrado",
  "repair.service_edit": "Serviço de assistência editado",
  "repair.service_deactivate": "Serviço de assistência desativado",
  "repair.service_reactivate": "Serviço de assistência reativado",
  "employee_ledger.confirm_paid": "Pagamento confirmado por selfie pelo colaborador",
  "employee.merge": "Unificou cadastros de colaborador",
  "employee_ledger.delete": "Lançamento de colaborador excluído",
  "employee_ledger.revert_to_pending": "Lançamento de colaborador revertido de pago para pendente",
  "employee_ledger.self_service_create": "Lançamento feito pelo próprio colaborador com selfie",
  "commission.tiers_update": "Faixas de comissão progressiva alteradas",
  "commission.pdv_ranking_toggle": "Ranking de Comissão no PDV ligado/desligado",
  "commission.payment": "Comissão de venda paga",
  "commission.payment_undo": "Pagamento de comissão desfeito",
  "employee.settlement": "Pagamento de colaborador",
  "employee.settlement_revert": "Pagamento de colaborador revertido",
  "commission.payment_adjust": "Período de pagamento de comissão corrigido",
  "credito_eficaz.approve": "Solicitação de Crédito Eficaz aprovada",
  "credito_eficaz.reject": "Solicitação de Crédito Eficaz recusada",
  "credito_eficaz.info_request": "Informação adicional solicitada em pedido de Crédito Eficaz",
  "credito_eficaz.limit_change": "Limite de Crédito Eficaz alterado",
  "credito_eficaz.block": "Crédito Eficaz bloqueado",
  "credito_eficaz.unblock": "Crédito Eficaz desbloqueado",
  "credito_eficaz.payment": "Pagamento de Crédito Eficaz registrado",
  "credito_eficaz.pin_reset": "PIN de Crédito Eficaz redefinido pelo Admin",
  "credito_eficaz.exposure_limit_change": "Teto global do Crédito Eficaz alterado",
  "credito_eficaz.pause_toggle": "Crédito Eficaz pausado/despausado",
  "credito_eficaz.max_installments_change": "Máximo de parcelas do Crédito Eficaz alterado",
  "credito_eficaz.surcharge_change": "Acréscimo do Crédito Eficaz alterado",
  "credito_eficaz.convenio_policy_change": "Crédito automático de convênio configurado",
  "credito_eficaz.convenio_auto_grant": "Limite automático de convênio concedido",
  "credito_eficaz.bulk_limit_change": "Limite de Crédito Eficaz alterado em massa",
  "credito_eficaz.campaign_apuracao": "Campanha de pontualidade apurada",
  "convenio.member_approve": "Cadastro de colaborador de convênio aprovado",
  "convenio.member_reject": "Cadastro de colaborador de convênio recusado",
  "display.load": "Mercadoria enviada para expositor",
  "display.return": "Mercadoria recolhida de expositor",
  "display.item_price": "Preço de produto alterado no expositor",
  "display.min_quantity": "Estoque mínimo do expositor alterado",
  "display.settlement": "Acerto de expositor registrado",
  "display.settlement_paid": "Acerto de expositor recebido",
  "display.commission_paid": "Comissão paga ao expositor",
  "display.undo": "Ação desfeita no expositor",
  "display_cash.entry": "Movimentação no Caixa dos Expositores",
  "reseller.portal_access": "Acesso ao Portal do Representante alterado",
  "restock.handle": "Pedido de reposição de representante tratado",
  "cash_closing.review": "Fechamento de caixa de representante conferido",
  "cash_closing.unreview": "Conferência de fechamento de caixa desfeita",
  "reseller_sale.edit": "Venda do PDV do representante corrigida (pagamento ou preço)",
  "reseller_sale.discount": "Desconto ou brinde concedido no PDV do representante",
  "reseller_customer.delete": "Cliente do representante excluído (dados pessoais apagados)",
  "reseller.finance": "Limite, prazo ou bloqueio financeiro do revendedor alterado",
};

export type AuditEntry = {
  tenantId: string;
  /** `null` quando quem agiu não é um usuário do painel (ex.: representante no portal). */
  userId: string | null;
  userName: string;
  action: AuditAction;
  entity: string;
  entityId?: string | null;
  description: string;
  reason?: string | null;
  /** Valores antes e depois. Nunca senha, PIN ou dado pessoal. */
  before?: Prisma.InputJsonObject;
  after?: Prisma.InputJsonObject;
};

export async function recordAudit(entry: AuditEntry) {
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: entry.tenantId,
        userId: entry.userId,
        userName: entry.userName,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        description: entry.description,
        reason: entry.reason ?? null,
        before: entry.before,
        after: entry.after,
      },
    });
  } catch {
    // Log é histórico, não regra de negócio: falhar aqui não pode desfazer
    // a ação que o usuário acabou de concluir.
  }
}

export async function listAuditLogs(tenantId: string, take = 200, createdAt?: { gte: Date; lt: Date }) {
  return prisma.auditLog.findMany({
    where: { tenantId, createdAt },
    orderBy: { createdAt: "desc" },
    take,
  });
}
