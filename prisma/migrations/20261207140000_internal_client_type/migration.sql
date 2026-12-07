-- the agency's own client (Management, OG Marketing...): every task now needs a client + project, internal work included
ALTER TYPE "ClientType" ADD VALUE IF NOT EXISTS 'INTERNAL';
