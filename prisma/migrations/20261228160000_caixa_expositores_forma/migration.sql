-- Caixa dos Expositores passa a guardar também o que entra em Pix e cartão. Só acrescenta;
-- o que já existe é dinheiro.
-- AlterTable
ALTER TABLE "display_cash_entries" ADD COLUMN "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'CASH';
