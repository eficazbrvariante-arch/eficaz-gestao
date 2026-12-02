"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LockKeyhole } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { FormBanner } from "@/components/ui/form-banner";
import { changePinAction, unlockAdminAction } from "../../actions";

/** Tela de PIN do administrativo. Sem PIN ainda: cria um, confirmando com a senha do portal. */
export function PinGate({ hasPin }: { hasPin: boolean }) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    startTransition(async () => {
      const result = hasPin
        ? await unlockAdminAction(pin)
        : await changePinAction({ password, newPin: pin, confirmPin });
      if (result.error) {
        setError(result.error);
        setPin("");
        setConfirmPin("");
        return;
      }
      router.refresh();
    });
  }

  const pinInput = (id: string, value: string, onChange: (v: string) => void, label: string) => (
    <div className="mb-4">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
        className="text-center text-2xl tracking-[0.5em]"
      />
    </div>
  );

  return (
    <div className="mx-auto mt-6 max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-sm md:mt-16">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-green-100 text-green-700">
        <LockKeyhole className="h-6 w-6" />
      </div>
      <h1 className="text-xl font-bold text-neutral-900">Área administrativa</h1>
      <p className="mb-5 mt-1 text-sm text-neutral-600">
        {hasPin
          ? "Digite seu PIN para ver ganhos, repasses, vendas e acertos. Ela fecha sozinha depois de 15 minutos parada."
          : "Crie um PIN de 4 a 6 números para proteger ganhos, repasses e acertos. Quem só atende no balcão usa o PDV, sem o PIN."}
      </p>
      <form onSubmit={onSubmit} noValidate>
        <FormBanner message={error} variant="error" />
        {!hasPin && (
          <div className="mb-4">
            <Label htmlFor="portal-password">Senha do portal</Label>
            <Input
              id="portal-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        )}
        {pinInput("pin", pin, setPin, hasPin ? "PIN" : "Novo PIN")}
        {!hasPin && pinInput("confirm-pin", confirmPin, setConfirmPin, "Repita o PIN")}
        <Button type="submit" variant="brand" disabled={isPending || pin.length < 4}>
          {isPending ? "Conferindo..." : hasPin ? "Entrar" : "Criar PIN e entrar"}
        </Button>
      </form>
      {hasPin && (
        <p className="mt-4 text-xs text-neutral-500">Esqueceu o PIN? Peça para a Eficaz BR criar um novo.</p>
      )}
    </div>
  );
}
