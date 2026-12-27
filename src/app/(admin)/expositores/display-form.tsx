"use client";

import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { displaySchema, type DisplayInput } from "@/lib/validations/display";
import { createDisplayAction, updateDisplayAction } from "./actions";
import { useEditPanel } from "./edit-panel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { FormBanner } from "@/components/ui/form-banner";

export function DisplayForm({
  displayId,
  defaultValues,
  resellers,
  showCost = false,
}: {
  displayId?: string;
  defaultValues?: Partial<DisplayInput>;
  resellers: { id: string; name: string }[];
  /** Mostra o custo do expositor (só perfis que veem custo). */
  showCost?: boolean;
}) {
  const panelSaved = useEditPanel();
  const [serverError, setServerError] = useState<string>();
  const [success, setSuccess] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<DisplayInput>({
    resolver: zodResolver(displaySchema),
    defaultValues,
  });

  const onSubmit = (data: DisplayInput) => {
    setServerError(undefined);
    setSuccess(undefined);
    startTransition(async () => {
      const result = displayId
        ? await updateDisplayAction(displayId, data)
        : await createDisplayAction(data);
      if (result?.error) setServerError(result.error);
      if (result?.success) {
        setSuccess(result.success);
        panelSaved?.({ message: result.success });
      }
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <FormBanner message={serverError} variant="error" />
      <FormBanner message={success} variant="success" />

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="code">Código</Label>
          <Input id="code" placeholder="EXP-001" {...register("code")} />
          <FieldError message={errors.code?.message} />
        </div>
        <div>
          <Label htmlFor="name">Apelido (opcional)</Label>
          <Input id="name" placeholder="Ex.: Grade grande 1,80 m" {...register("name")} />
        </div>
      </div>

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="resellerId">Instalado em</Label>
          <Select id="resellerId" {...register("resellerId")}>
            <option value="">Ainda na loja (sem ponto)</option>
            {resellers.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="location">Posição no ponto</Label>
          <Input id="location" placeholder="Ex.: ao lado do caixa 2" {...register("location")} />
        </div>
      </div>

      {showCost && (
        <div className="mb-4 sm:w-1/2">
          <Label htmlFor="acquisitionCost">Custo do expositor (opcional)</Label>
          <Input id="acquisitionCost" inputMode="decimal" placeholder="Ex.: 350,00" {...register("acquisitionCost")} />
          <p className="mt-1 text-xs text-text-secondary">Entra no capital investido e no retorno dos indicadores.</p>
        </div>
      )}

      <div className="mb-6">
        <Label htmlFor="notes">Observações</Label>
        <Textarea id="notes" rows={2} {...register("notes")} />
      </div>

      <Button type="submit" variant="brand" fullWidth={false} disabled={isPending}>
        {isPending ? "Salvando..." : displayId ? "Salvar alterações" : "Cadastrar expositor"}
      </Button>
    </form>
  );
}
