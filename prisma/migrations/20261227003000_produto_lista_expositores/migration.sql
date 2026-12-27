-- Marca feita à mão para o produto aparecer em "Produtos dos Expositores".
-- Coluna nova com padrão falso: nenhum produto existente muda e nada é apagado.
ALTER TABLE "products" ADD COLUMN "inDisplayList" BOOLEAN NOT NULL DEFAULT false;
