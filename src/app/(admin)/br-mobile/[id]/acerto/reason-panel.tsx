"use client";

import { ReasonPanel } from "@/components/admin/reason-panel";
import { restorePaymentAction, undoMobileSettlementAction } from "../../actions";

export function UndoSettlement({ resellerId, settlementId, warning }: { resellerId: string; settlementId: string; warning: string }) {
  return (
    <ReasonPanel
      label="Desfazer acerto"
      warning={warning}
      confirmLabel="Desfazer este acerto"
      action={({ reason }) => undoMobileSettlementAction(resellerId, settlementId, reason)}
    />
  );
}

export function PaymentFound({ resellerId, saleId, warning }: { resellerId: string; saleId: string; warning: string }) {
  return (
    <ReasonPanel
      label="O pagamento apareceu"
      warning={warning}
      confirmLabel="Confirmar pagamento achado"
      referenceLabel="Número do pagamento (NSU, autorização ou código do Pix)"
      action={(values) => restorePaymentAction(resellerId, saleId, values)}
    />
  );
}
