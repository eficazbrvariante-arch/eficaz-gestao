"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { resellerLoginAction } from "../actions";

export function ResellerLoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    startTransition(async () => {
      const result = await resellerLoginAction({ username, password });
      if (result?.error) setError(result.error);
    });
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <FormBanner message={error} variant="error" />
      <div className="mb-4">
        <Label htmlFor="username">Usuário</Label>
        <Input
          id="username"
          autoComplete="username"
          autoCapitalize="none"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </div>
      <div className="mb-6">
        <Label htmlFor="password">Senha</Label>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <Button type="submit" variant="brand" disabled={isPending || !username || !password}>
        {isPending ? "Entrando..." : "Entrar"}
      </Button>
    </form>
  );
}
