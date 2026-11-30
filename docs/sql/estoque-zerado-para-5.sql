-- =====================================================================
-- Estoque zerado → 5 unidades (loja eficazbr)
--
-- Regras combinadas com o dono em 29/11/2026:
--   * só produtos ATIVOS;
--   * estoque igual ou abaixo de zero passa a ser 5 (negativo também);
--   * produto com variantes: cada variante zerada/negativa passa a ser 5, e o
--     estoque do produto sobe a mesma quantidade somada;
--   * cada produto ajustado ganha uma movimentação ADJUST no histórico do
--     Estoque, em nome do primeiro Admin ativo da loja.
--
-- Como usar (console SQL do Neon, branch production):
--   0. Crie antes um branch de backup a partir da production.
--   1. Rode só o PASSO 1 e confira a lista e o total.
--   2. Rode o PASSO 2 inteiro, de uma vez (BEGIN até COMMIT).
--   3. Rode o PASSO 1 de novo: deve voltar vazio.
-- =====================================================================


-- ---------------------------------------------------------------------
-- PASSO 1 — conferência (só lê, não altera nada)
-- ---------------------------------------------------------------------
SELECT p.name AS produto,
       NULL::text AS variante,
       p."internalCode" AS codigo,
       p."stockQty" AS estoque_atual,
       5 - p."stockQty" AS vai_somar
FROM products p
JOIN tenants t ON t.id = p."tenantId"
WHERE t.subdomain = 'eficazbr'
  AND p.active
  AND p."stockQty" <= 0
  AND NOT EXISTS (SELECT 1 FROM product_variants v WHERE v."productId" = p.id)
UNION ALL
SELECT p.name, v.name, p."internalCode", v."stockQty", 5 - v."stockQty"
FROM product_variants v
JOIN products p ON p.id = v."productId"
JOIN tenants t ON t.id = p."tenantId"
WHERE t.subdomain = 'eficazbr'
  AND p.active
  AND v."stockQty" <= 0
ORDER BY 1, 2;


-- ---------------------------------------------------------------------
-- PASSO 2 — aplica (rodar tudo junto, de BEGIN até COMMIT)
-- ---------------------------------------------------------------------
BEGIN;

CREATE TEMP TABLE ajuste_estoque ON COMMIT DROP AS
SELECT p.id AS product_id, p."tenantId" AS tenant_id, 5 - p."stockQty" AS delta
FROM products p
JOIN tenants t ON t.id = p."tenantId"
WHERE t.subdomain = 'eficazbr'
  AND p.active
  AND p."stockQty" <= 0
  AND NOT EXISTS (SELECT 1 FROM product_variants v WHERE v."productId" = p.id)
UNION ALL
SELECT p.id, p."tenantId", SUM(5 - v."stockQty")
FROM product_variants v
JOIN products p ON p.id = v."productId"
JOIN tenants t ON t.id = p."tenantId"
WHERE t.subdomain = 'eficazbr'
  AND p.active
  AND v."stockQty" <= 0
GROUP BY p.id, p."tenantId";

UPDATE product_variants v
SET "stockQty" = 5
FROM products p
JOIN tenants t ON t.id = p."tenantId"
WHERE v."productId" = p.id
  AND t.subdomain = 'eficazbr'
  AND p.active
  AND v."stockQty" <= 0;

UPDATE products p
SET "stockQty" = p."stockQty" + a.delta,
    "updatedAt" = now()
FROM ajuste_estoque a
WHERE p.id = a.product_id;

INSERT INTO stock_movements (id, "tenantId", "productId", type, quantity, reason, "userId", "createdAt")
SELECT gen_random_uuid()::text,
       a.tenant_id,
       a.product_id,
       'ADJUST'::"StockMovementType",
       a.delta,
       'Ajuste em massa: estoque zerado passou para 5',
       (SELECT u.id FROM users u
         WHERE u."tenantId" = a.tenant_id AND u.role = 'ADMIN' AND u.active
         ORDER BY u."createdAt" LIMIT 1),
       now()
FROM ajuste_estoque a;

SELECT COUNT(*) AS produtos_ajustados, COALESCE(SUM(delta), 0) AS unidades_somadas
FROM ajuste_estoque;

COMMIT;
