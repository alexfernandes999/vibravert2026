-- Rótulos das conversões de contato do Google Ads (clique em WhatsApp e em telefone).
-- Só acrescenta duas colunas opcionais · não mexe em nenhum dado existente.
-- Aplicar ANTES de publicar o código que as lê:
--   npx prisma db execute --file prisma/sql/marketing-contato.sql --schema prisma/schema.prisma
-- Desfazer: ALTER TABLE vibravert.marketing DROP COLUMN "rotuloWhatsapp", DROP COLUMN "rotuloTelefone";
ALTER TABLE vibravert.marketing
  ADD COLUMN IF NOT EXISTS "rotuloWhatsapp" text,
  ADD COLUMN IF NOT EXISTS "rotuloTelefone" text;
