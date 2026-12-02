"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { changeResellerPasswordAction } from "../../../actions";

export function ChangePasswordForm() {
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [feedback, setFeedback] = useState<{ error?: string; success?: string }>({});
  const [isPending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFeedback({});
    startTransition(async () => {
      const result = await changeResellerPasswordAction(form);
      setFeedback(result);
      if (result.success) setForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    });
  }

  const field = (key: keyof typeof form, label: string, autoComplete: string) => (
    <div className="mb-4">
      <Label htmlFor={key}>{label}</Label>
      <Input
        id={key}
        type="password"
        autoComplete={autoComplete}
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
      />
    </div>
  );

  return (
    <form onSubmit={onSubmit} noValidate>
      <FormBanner message={feedback.error} variant="error" />
      <FormBanner message={feedback.success} variant="success" />
      {field("currentPassword", "Senha atual", "current-password")}
      {field("newPassword", "Nova senha (mínimo 8 caracteres)", "new-password")}
      {field("confirmPassword", "Repita a nova senha", "new-password")}
      <Button type="submit" variant="brand" disabled={isPending}>
        {isPending ? "Salvando..." : "Trocar senha"}
      </Button>
    </form>
  );
}
