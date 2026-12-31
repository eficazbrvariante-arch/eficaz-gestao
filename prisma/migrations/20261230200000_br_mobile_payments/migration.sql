-- Formas de pagamento que cada motoboy pode usar (BR Mobile). Só acrescenta.
ALTER TABLE "resellers" ADD COLUMN "mobilePayments" "PaymentMethod"[] NOT NULL DEFAULT ARRAY['PIX', 'CASH', 'DEBIT', 'CREDIT']::"PaymentMethod"[];
