"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { changePinAction } from "../../../actions";

export function ChangePinForm() {
  const [form, setForm] = useState({ currentPin: "", newPin: "", confirmPin: "" });
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback({});
    startTransition(async () => {
      const result = await changePinAction(form);
      setFeedback(result);
      if (result.success) setForm({ currentPin: "", newPin: "", confirmPin: "" });
    });
  }

  const field = (key: keyof typeof form, label: string) => (
    <div className="mb-4">
      <Label htmlFor={key}>{label}</Label>
      <Input
        id={key}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value.replace(/\D/g, "") }))}
      />
    </div>
  );

  return (
    <form onSubmit={onSubmit} noValidate>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      {field("currentPin", "PIN atual")}
      {field("newPin", "Novo PIN (4 a 6 números)")}
      {field("confirmPin", "Repita o novo PIN")}
      <Button type="submit" variant="brand" disabled={isPending}>
        {isPending ? "Salvando..." : "Trocar PIN"}
      </Button>
    </form>
  );
}
