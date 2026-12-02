/**
 * Portal do Representante: acesso liberado pela loja, login (com bloqueio por
 * tentativas), catálogo só com o preço combinado e pedidos de reposição.
 * Banco `dev-local`, fixture própria. A sessão por cookie (`portal-session.ts`)
 * depende de `next/headers` e fica fora deste teste.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { setDefaultResellerPrice, setResellerProductPrice } from "@/modules/displays/display-service";
import {
  authenticateReseller,
  changeResellerPassword,
  createRestockRequest,
  getPortalCatalog,
  listRestockRequests,
  setResellerPortalAccess,
  setRestockRequestStatus,
} from "./portal-service";
import { getResellerAdminOverview } from "./pdv-service";

const SUBDOMAIN = "qa-reseller-portal-test";
const USERNAME = `qa_portal_${Date.now().toString(36)}`.slice(0, 20);

let tenantId: string;
let adminId: string;
let resellerId: string;
let otherResellerId: string;
let displayId: string;
let fone: string;
let cabo: string;

beforeAll(async () => {
  const previous = await prisma.tenant.findUnique({ where: { subdomain: SUBDOMAIN }, select: { id: true } });
  if (previous) await prisma.tenant.delete({ where: { id: previous.id } });
  await prisma.resellerLoginAttempt.deleteMany({ where: { username: { startsWith: "qa_portal_" } } });

  tenantId = (
    await prisma.tenant.create({ data: { name: "QA Portal", subdomain: SUBDOMAIN, email: `admin@${SUBDOMAIN}.qa.test` } })
  ).id;
  adminId = (
    await prisma.user.create({
      data: { tenantId, name: "Admin QA", email: `admin2@${SUBDOMAIN}.qa.test`, passwordHash: "qa", role: "ADMIN" },
    })
  ).id;
  fone = (await prisma.product.create({ data: { tenantId, name: "Fone QA", salePrice: 19.9, costPrice: 8, stockQty: 10 } })).id;
  cabo = (await prisma.product.create({ data: { tenantId, name: "Cabo QA", salePrice: 24.9, costPrice: 9, stockQty: 0 } })).id;
  resellerId = (await prisma.reseller.create({ data: { tenantId, name: "Mercado QA", status: "ACTIVE" } })).id;
  otherResellerId = (await prisma.reseller.create({ data: { tenantId, name: "Mercado B", status: "ACTIVE" } })).id;
  displayId = (
    await prisma.display.create({ data: { tenantId, code: "EXP-001", resellerId, status: "INSTALLED" } })
  ).id;
});

afterAll(async () => {
  await prisma.tenant.delete({ where: { id: tenantId } });
  await prisma.resellerLoginAttempt.deleteMany({ where: { username: { startsWith: "qa_portal_" } } });
});

describe("Portal do Representante", () => {
  it("1) primeiro acesso exige senha; usuário é único", async () => {
    expect((await setResellerPortalAccess(tenantId, resellerId, { username: USERNAME, enabled: true })).ok).toBe(false);
    const ok = await setResellerPortalAccess(tenantId, resellerId, {
      username: `@${USERNAME.toUpperCase()}`,
      password: "senha-forte-1",
      enabled: true,
    });
    expect(ok.ok).toBe(true);
    const dup = await setResellerPortalAccess(tenantId, otherResellerId, {
      username: USERNAME,
      password: "outra-senha-1",
      enabled: true,
    });
    expect(dup.ok).toBe(false);
  });

  it("2) login certo entra; errado, desligado ou inativo não", async () => {
    const ok = await authenticateReseller(USERNAME, "senha-forte-1", "10.0.0.1");
    expect(ok?.resellerId).toBe(resellerId);
    expect(await authenticateReseller(USERNAME, "errada", "10.0.0.1")).toBeNull();

    await setResellerPortalAccess(tenantId, resellerId, { username: USERNAME, enabled: false });
    expect(await authenticateReseller(USERNAME, "senha-forte-1", "10.0.0.1")).toBeNull();
    await setResellerPortalAccess(tenantId, resellerId, { username: USERNAME, enabled: true });

    await prisma.reseller.update({ where: { id: resellerId }, data: { status: "INACTIVE" } });
    expect(await authenticateReseller(USERNAME, "senha-forte-1", "10.0.0.1")).toBeNull();
    await prisma.reseller.update({ where: { id: resellerId }, data: { status: "ACTIVE" } });
  });

  it("3) troca de senha exige a atual", async () => {
    expect((await changeResellerPassword(resellerId, "errada", "nova-senha-123")).ok).toBe(false);
    expect((await changeResellerPassword(resellerId, "senha-forte-1", "nova-senha-123")).ok).toBe(true);
    expect(await authenticateReseller(USERNAME, "nova-senha-123", "10.0.0.2")).not.toBeNull();
  });

  it("4) catálogo mostra preço, repasse e ganho combinados com este revendedor, nunca custo", async () => {
    await setDefaultResellerPrice(tenantId, fone, { price: 15, transferPrice: 8 });
    await setResellerProductPrice(tenantId, resellerId, fone, { price: 14 });
    const mine = await getPortalCatalog(tenantId, resellerId);
    const other = await getPortalCatalog(tenantId, otherResellerId);
    expect(mine.find((p) => p.id === fone)).toMatchObject({ price: 14, transferPrice: 8, gain: 6 });
    expect(other.find((p) => p.id === fone)?.price).toBe(15);
    expect(mine.find((p) => p.id === cabo)).toMatchObject({ price: 24.9, available: false });
    expect(Object.keys(mine[0])).not.toContain("costPrice");
  });

  it("5) pedido de reposição: criado pelo representante, tratado pela loja uma vez só", async () => {
    const otherDisplay = await prisma.display.create({
      data: { tenantId, code: "EXP-002", resellerId: otherResellerId, status: "INSTALLED" },
    });
    // Não pode pedir para expositor de outro revendedor.
    expect(
      (await createRestockRequest(tenantId, resellerId, { displayId: otherDisplay.id, items: [{ productId: fone, quantity: 1 }] })).ok
    ).toBe(false);
    expect((await createRestockRequest(tenantId, resellerId, { displayId, items: [] })).ok).toBe(false);

    const created = await createRestockRequest(tenantId, resellerId, {
      displayId,
      notes: "acabou o fone",
      items: [{ productId: fone, quantity: 3 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const [request] = await listRestockRequests(tenantId, { status: "OPEN" });
    expect(request.items[0]).toMatchObject({ quantity: 3, unitPrice: 14 });
    expect((await getResellerAdminOverview(tenantId, resellerId)).requests[0].status).toBe("OPEN");

    expect((await setRestockRequestStatus(tenantId, created.requestId, "DONE", adminId)).ok).toBe(true);
    expect((await setRestockRequestStatus(tenantId, created.requestId, "CANCELED", adminId)).ok).toBe(false);
  });

  it("6) 5 senhas erradas bloqueiam até a certa", async () => {
    for (let i = 0; i < 5; i++) await authenticateReseller(USERNAME, "errada", "10.0.0.3");
    expect(await authenticateReseller(USERNAME, "nova-senha-123", "10.0.0.4")).toBeNull();
  });
});
