"use client";

import { useState, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { mobileResellerSchema, type MobileResellerInput } from "@/lib/validations/br-mobile";
import { PDV_PAYMENT_METHODS } from "@/lib/validations/display";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { FormBanner } from "@/components/ui/form-banner";
import { ImageUploadField } from "@/components/ui/image-upload-field";
import { useEditPanel } from "../expositores/edit-panel";
import { createMobileResellerAction, updateMobileResellerAction } from "./actions";
import { CATEGORY_LABELS, PAYMENT_LABELS } from "./labels";

export function PersonForm({ id, defaultValues }: { id?: string; defaultValues?: MobileResellerInput }) {
  const panelSaved = useEditPanel();
  const [serverError, setServerError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const {
    register,
    control,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm<MobileResellerInput, unknown, z.output<typeof mobileResellerSchema>>({
    resolver: zodResolver(mobileResellerSchema),
    defaultValues: defaultValues ?? { mobilePayments: [...PDV_PAYMENT_METHODS], mobileCategory: "MOTOBOY", status: "ACTIVE", photoUrl: "" },
  });

  const onSubmit = () => {
    setServerError(undefined);
    startTransition(async () => {
      const data = getValues();
      const result = id ? await updateMobileResellerAction(id, data) : await createMobileResellerAction(data);
      if (result?.error) setServerError(result.error);
      if (result?.success) panelSaved?.({ message: result.success });
    });
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <FormBanner message={serverError} variant="error" />
      <div>
        <Label>Foto de identificação</Label>
        <Controller
          control={control}
          name="photoUrl"
          render={({ field }) => (
            <ImageUploadField
              value={field.value || undefined}
              onChange={field.onChange}
              uploadUrl="/api/br-mobile/upload"
              maxSizeBytes={10 * 1024 * 1024}
              alt="Foto do motoboy"
            />
          )}
        />
        <FieldError message={errors.photoUrl?.message} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="mb-name">Nome completo</Label>
          <Input id="mb-name" autoComplete="off" {...register("name")} />
          <FieldError message={errors.name?.message} />
        </div>
        <div>
          <Label htmlFor="mb-document">CPF</Label>
          <Input id="mb-document" inputMode="numeric" autoComplete="off" {...register("document")} />
          <FieldError message={errors.document?.message} />
        </div>
        <div>
          <Label htmlFor="mb-phone">WhatsApp com DDD</Label>
          <Input id="mb-phone" inputMode="tel" autoComplete="off" placeholder="(11) 98765-4321" {...register("phone")} />
          <FieldError message={errors.phone?.message} />
        </div>
        <div>
          <Label htmlFor="mb-city">Cidade onde ele roda</Label>
          <Input id="mb-city" {...register("addressCity")} />
          <FieldError message={errors.addressCity?.message} />
        </div>
        <div>
          <Label htmlFor="mb-pix">Chave Pix dele</Label>
          <Input id="mb-pix" autoComplete="off" {...register("pixKey")} />
          <p className="mt-1 text-xs text-text-secondary">Para a loja pagar o ganho dele.</p>
          <FieldError message={errors.pixKey?.message} />
        </div>
        <div>
          <Label htmlFor="mb-limit">Limite de mercadoria (R$)</Label>
          <Input id="mb-limit" type="number" inputMode="decimal" min="0" step="0.01" {...register("creditLimit")} />
          <p className="mt-1 text-xs text-text-secondary">
            Máximo que pode ficar com ele, contado pelo repasse à loja. Comece baixo.
          </p>
          <FieldError message={errors.creditLimit?.message} />
        </div>
        <div>
          <Label htmlFor="mb-category">Tipo</Label>
          <Select id="mb-category" {...register("mobileCategory")}>
            {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <fieldset className="grid grid-cols-1 gap-4 sm:col-span-2 sm:grid-cols-3">
          <legend className="mb-1 text-sm font-medium text-text-secondary">Moto</legend>
          <div>
            <Label htmlFor="mb-moto-model">Modelo da moto</Label>
            <Input id="mb-moto-model" autoComplete="off" placeholder="Ex.: Honda CG 160" {...register("motoModel")} />
            <FieldError message={errors.motoModel?.message} />
          </div>
          <div>
            <Label htmlFor="mb-moto-color">Cor da moto</Label>
            <Input id="mb-moto-color" autoComplete="off" placeholder="Ex.: Preta" {...register("motoColor")} />
            <FieldError message={errors.motoColor?.message} />
          </div>
          <div>
            <Label htmlFor="mb-moto-plate">Placa da moto</Label>
            <Input id="mb-moto-plate" autoComplete="off" autoCapitalize="characters" maxLength={8} placeholder="Ex.: ABC1D23" className="uppercase placeholder:normal-case" {...register("motoPlate")} />
            <FieldError message={errors.motoPlate?.message} />
          </div>
        </fieldset>
        <div>
          <Label htmlFor="mb-status">Situação</Label>
          <Select id="mb-status" {...register("status")}>
            <option value="ACTIVE">Ativo</option>
            <option value="SUSPENDED">Suspenso (não recebe mercadoria)</option>
            <option value="CLOSING">Em encerramento (só devolve e acerta)</option>
            <option value="INACTIVE">Encerrado (não entra no sistema)</option>
          </Select>
        </div>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium text-text-secondary">Como ele pode receber</legend>
          <div className="flex flex-wrap gap-2">
            {PDV_PAYMENT_METHODS.map((method) => (
              <label key={method} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface-elevated px-4 text-sm font-semibold text-foreground">
                <input type="checkbox" value={method} className="h-5 w-5 accent-brand" {...register("mobilePayments")} />
                {PAYMENT_LABELS[method]}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-text-secondary">Pix e cartão passam na maquininha da Eficaz BR. Só o dinheiro fica com ele.</p>
          <FieldError message={errors.mobilePayments?.message} />
        </fieldset>
        <div className="sm:col-span-2">
          <Label htmlFor="mb-notes">Observações</Label>
          <Textarea id="mb-notes" rows={2} {...register("notes")} />
          <FieldError message={errors.notes?.message} />
        </div>
      </div>
      <Button type="submit" variant="brand" fullWidth={false} disabled={isPending} className="min-h-11">
        {isPending ? "Salvando..." : id ? "Salvar cadastro" : "Cadastrar motoboy"}
      </Button>
    </form>
  );
}
