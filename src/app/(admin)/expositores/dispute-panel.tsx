"use client";

import { useState, useTransition } from "react";
import { Undo2 } from "lucide-react";
import { formatBRL } from "@/lib/format";
import { useRequestKey } from "@/lib/use-request-key";
import { ReasonPanel } from "@/components/admin/reason-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormBanner } from "@/components/ui/form-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { parseMoneyInput } from "@/modules/displays/transfer";
import { closeDisputeAction, openDisputeAction } from "./dispute-actions";
import { EditPanel, useEditPanel } from "./edit-panel";
import { SectionHeader } from "./section-ui";

const TYPES = { REFUND: "Estorno ao cliente", CHARGEBACK: "Contestação do cartão", RETURN: "Devolução do produto" } as const;
type Type = keyof typeof TYPES;
type Row = { id: string; number: number; type: string; amount: number; reason: string; when: string; by: string; resolution: string | null; resolvedBy: string | null };

/** Estornos e contestações de quem vende: registro e decisão, sem descontar nada sozinho. */
export function DisputePanel({ resellerId, rows }: { resellerId: string; rows: Row[] }) {
  return (
    <Card>
      <SectionHeader
        icon={Undo2}
        title="Estornos e contestações"
        action={
          <EditPanel title="Registrar estorno ou contestação" description="Só registra. Não mexe no estoque nem desconta de quem vendeu." label="Registrar">
            <DisputeForm resellerId={resellerId} />
          </EditPanel>
        }
      />
      {rows.length === 0 ? (
        <p className="text-sm text-text-secondary">Nenhum registro.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {rows.map((d) => (
            <li key={d.id} className="space-y-1 py-3">
              <p className="flex flex-wrap items-center gap-2 text-foreground">
                <strong>{formatBRL(d.amount)}</strong> · venda nº {d.number} · {TYPES[d.type as Type] ?? d.type}
                <Badge variant={d.resolution ? "neutral" : "warning"}>{d.resolution ? "Encerrado" : "Falta decidir"}</Badge>
              </p>
              <p className="text-foreground">{d.reason}</p>
              <p className="text-xs text-text-secondary">
                {d.when} · {d.by}
              </p>
              {d.resolution ? (
                <p className="text-foreground">
                  Decisão de {d.resolvedBy}: {d.resolution}
                </p>
              ) : (
                <ReasonPanel
                  label="Encerrar"
                  warning="Escreva o que foi decidido e quem ficou com o prejuízo."
                  confirmLabel="Encerrar registro"
                  action={({ reason }) => closeDisputeAction(d.id, reason)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function DisputeForm({ resellerId }: { resellerId: string }) {
  const panelSaved = useEditPanel();
  const { key } = useRequestKey();
  const [number, setNumber] = useState("");
  const [type, setType] = useState<Type>("REFUND");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function submit() {
    const value = parseMoneyInput(amount);
    if (!value) return setError("Informe o valor.");
    setError(undefined);
    startTransition(async () => {
      const result = await openDisputeAction(resellerId, { number, type, amount: value, reason }, key);
      setError(result.error);
      if (result.success) panelSaved?.({ message: result.success });
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="dispute-number">Número da venda</Label>
          <Input id="dispute-number" inputMode="numeric" value={number} onChange={(e) => setNumber(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="dispute-type">O que aconteceu</Label>
          <Select id="dispute-type" value={type} onChange={(e) => setType(e.target.value as Type)}>
            {Object.entries(TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="dispute-amount">Valor</Label>
          <Input id="dispute-amount" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
      </div>
      <div>
        <Label htmlFor="dispute-reason">Explique o que aconteceu</Label>
        <Input id="dispute-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <FormBanner message={error} variant="error" />
      <Button type="button" variant="brand" className="min-h-12" disabled={isPending} onClick={submit}>
        {isPending ? "Gravando..." : "Registrar"}
      </Button>
    </div>
  );
}
