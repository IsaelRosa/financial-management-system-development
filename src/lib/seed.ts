import { db } from "@/db";
import {
  users,
  entities,
  financialAccounts,
  chartGroups,
  chartAccounts,
  wallets,
  paymentMethods,
  contacts,
  systemSettings,
} from "@/db/schema";
import { hashPassword } from "./auth";
import { sql } from "drizzle-orm";

let seeding = false;

export async function ensureSeeded() {
  if (seeding) return;
  seeding = true;
  try {
    const count = await db.execute(sql`select count(*)::int as c from users`);
    // @ts-expect-error drizzle rows
    const c: number = count.rows?.[0]?.c ?? 0;
    if (c > 0) return;

    await db.insert(users).values([
      { name: "Administradora", username: "admin", passwordHash: hashPassword("admin123"), role: "admin" },
      { name: "Responsável Financeira", username: "financeiro", passwordHash: hashPassword("gratia123"), role: "financeiro" },
      { name: "Consulta", username: "consulta", passwordHash: hashPassword("consulta123"), role: "consulta" },
    ]);

    await db.insert(entities).values([
      { name: "Instituto Mater Eucharistica", shortName: "IME", cnpj: "" },
      { name: "Colégio Gratia Plena", shortName: "CGP", cnpj: "" },
    ]);

    await db.insert(paymentMethods).values([
      { name: "Dinheiro" },
      { name: "PIX" },
      { name: "Transferência Bancária" },
      { name: "Cartão de Crédito" },
      { name: "Cartão de Débito" },
      { name: "Boleto" },
      { name: "Outro" },
    ]);

    const gRec = await db.insert(chartGroups).values([
      { type: "receita", code: "1", name: "Receitas Colégio Gratia Plena" },
      { type: "receita", code: "2", name: "Receitas Instituto Mater Eucharistica" },
      { type: "receita", code: "3", name: "Receitas de Eventos e Vendas" },
      { type: "receita", code: "4", name: "Doações e Contribuições" },
      { type: "receita", code: "5", name: "Outras Receitas" },
    ]).returning();

    const gDes = await db.insert(chartGroups).values([
      { type: "despesa", code: "6", name: "Despesas Operacionais" },
      { type: "despesa", code: "7", name: "Despesas Administrativas" },
      { type: "despesa", code: "8", name: "Despesas Pedagógicas" },
      { type: "despesa", code: "9", name: "Infraestrutura e Manutenção" },
      { type: "despesa", code: "10", name: "Formação e Eventos" },
      { type: "despesa", code: "11", name: "Outras Despesas" },
    ]).returning();

    const gid = (name: string, arr: typeof gRec) => arr.find((g) => g.name === name)?.id ?? null;

    await db.insert(chartAccounts).values([
      { groupId: gid("Receitas Colégio Gratia Plena", gRec), type: "receita", code: "1.01", name: "Mensalidades" },
      { groupId: gid("Receitas Colégio Gratia Plena", gRec), type: "receita", code: "1.02", name: "Matrículas" },
      { groupId: gid("Receitas Colégio Gratia Plena", gRec), type: "receita", code: "1.03", name: "Material Didático" },
      { groupId: gid("Receitas Colégio Gratia Plena", gRec), type: "receita", code: "1.04", name: "Uniformes" },
      { groupId: gid("Receitas Instituto Mater Eucharistica", gRec), type: "receita", code: "2.01", name: "Contribuições de Membros" },
      { groupId: gid("Receitas Instituto Mater Eucharistica", gRec), type: "receita", code: "2.02", name: "Cursos e Formações" },
      { groupId: gid("Receitas de Eventos e Vendas", gRec), type: "receita", code: "3.01", name: "Vendas do Bazar" },
      { groupId: gid("Receitas de Eventos e Vendas", gRec), type: "receita", code: "3.02", name: "Venda de Pizzas" },
      { groupId: gid("Receitas de Eventos e Vendas", gRec), type: "receita", code: "3.03", name: "Venda de Rifas" },
      { groupId: gid("Receitas de Eventos e Vendas", gRec), type: "receita", code: "3.04", name: "Eventos" },
      { groupId: gid("Doações e Contribuições", gRec), type: "receita", code: "4.01", name: "Doações de Terceiros e Padrinhos" },
      { groupId: gid("Doações e Contribuições", gRec), type: "receita", code: "4.02", name: "Recebimentos de Terceiros (Repasses)" },
      { groupId: gid("Outras Receitas", gRec), type: "receita", code: "5.01", name: "Devoluções Financeiras a Receber" },
      { groupId: gid("Outras Receitas", gRec), type: "receita", code: "5.02", name: "Outras Receitas" },
      { groupId: gid("Despesas Operacionais", gDes), type: "despesa", code: "6.01", name: "Despesas Operacionais" },
      { groupId: gid("Despesas Operacionais", gDes), type: "despesa", code: "6.02", name: "Segurança" },
      { groupId: gid("Despesas Administrativas", gDes), type: "despesa", code: "7.01", name: "Despesas Administrativas" },
      { groupId: gid("Despesas Administrativas", gDes), type: "despesa", code: "7.02", name: "Material de Escritório" },
      { groupId: gid("Despesas Administrativas", gDes), type: "despesa", code: "7.03", name: "Serviços de Terceiros" },
      { groupId: gid("Despesas Administrativas", gDes), type: "despesa", code: "7.04", name: "Mão de Obra" },
      { groupId: gid("Despesas Pedagógicas", gDes), type: "despesa", code: "8.01", name: "Despesas Pedagógicas" },
      { groupId: gid("Despesas Pedagógicas", gDes), type: "despesa", code: "8.02", name: "Material Pedagógico" },
      { groupId: gid("Infraestrutura e Manutenção", gDes), type: "despesa", code: "9.01", name: "Infraestrutura" },
      { groupId: gid("Infraestrutura e Manutenção", gDes), type: "despesa", code: "9.02", name: "Manutenção e Limpeza" },
      { groupId: gid("Infraestrutura e Manutenção", gDes), type: "despesa", code: "9.03", name: "Obras e Infraestrutura" },
      { groupId: gid("Formação e Eventos", gDes), type: "despesa", code: "10.01", name: "Formação e Eventos" },
      { groupId: gid("Outras Despesas", gDes), type: "despesa", code: "11.01", name: "Despesas Gerais" },
      { groupId: gid("Outras Despesas", gDes), type: "despesa", code: "11.02", name: "Outras Despesas" },
    ]);

    await db.insert(financialAccounts).values([
      { name: "Caixa Físico — Secretaria", type: "caixa", bank: "Espécie", initialBalance: "0" },
      { name: "Conta Corrente — Banco Principal", type: "corrente", bank: "Banco", agency: "0001", accountNumber: "00000-0", initialBalance: "0" },
      { name: "Conta PIX", type: "pix", bank: "Banco", agency: "", accountNumber: "Chave PIX", initialBalance: "0" },
    ]);

    const walletColors = ["#0ea5e9", "#8b5cf6", "#f59e0b", "#10b981", "#ef4444", "#ec4899", "#14b8a6", "#6366f1", "#84cc16"];
    const walletNames: [string, string][] = [
      ["Manutenção do Colégio", "Recursos destinados à manutenção do colégio"],
      ["Material Pedagógico", "Recursos para materiais pedagógicos"],
      ["Uniformes", "Recursos recebidos para uniformes e materiais escolares"],
      ["Eventos", "Recursos destinados a eventos e formações"],
      ["Bazar", "Recursos provenientes de bazar"],
      ["Rifas", "Recursos provenientes de rifas"],
      ["Vendas de Pizzas", "Recursos provenientes de vendas de pizzas"],
      ["Doações", "Doações de terceiros e padrinhos"],
      ["Obras e Infraestrutura", "Recursos para obras e infraestrutura"],
    ];
    for (let i = 0; i < walletNames.length; i++) {
      await db.insert(wallets).values({
        name: walletNames[i][0],
        description: walletNames[i][1],
        color: walletColors[i % walletColors.length],
        initialBalance: "0",
      });
    }
    await db.insert(wallets).values({
      name: "Recursos Livres",
      description: "Recursos sem destinação específica, de livre utilização",
      color: "#64748b",
      initialBalance: "0",
    });

    await db.insert(contacts).values([
      { name: "Fornecedor Geral", kind: "fornecedor" },
      { name: "Papelaria Exemplo", kind: "fornecedor" },
    ]);

    await db.insert(systemSettings).values([
      { key: "org_name", value: "Instituto Mater Eucharistica — Colégio Gratia Plena" },
      { key: "allow_negative_wallet", value: "false" },
    ]);
  } catch (e) {
    console.error("seed error", e);
  } finally {
    seeding = false;
  }
}
