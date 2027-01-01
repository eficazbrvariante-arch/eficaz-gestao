import { redirect } from "next/navigation";

/** Endereço antigo: horas agora são pagas junto com a comissão. */
export default async function HorasColaboradorPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ de?: string; ate?: string }>;
}) {
  const { userId } = await params;
  const { de, ate } = await searchParams;
  const query = new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}) }).toString();
  redirect(`/colaboradores/${userId}/pagamento${query ? `?${query}` : ""}`);
}
