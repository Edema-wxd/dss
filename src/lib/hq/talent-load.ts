import "server-only";
import type { DeskUser } from "../desk/auth";
import { canUse, seesMoney } from "./access";
import { loadWork } from "./load";
import { contactNoMoney, dealNoMoney, talentNoMoney } from "./money-filter";
import { listContactsFull } from "./sales";
import { listDeals, listTalents } from "./talent";

/** Everything the Talent pages share. */
export async function loadTalent(user: DeskUser) {
  const [w, talents, deals, contacts] = await Promise.all([loadWork(user), listTalents(), listDeals(), listContactsFull("talent")]);
  const money = seesMoney(user.roles);
  // invoices access: raise invoices from deals and see talent payout accounts (HQ's finOK)
  return {
    w,
    // amounts stay on the server for roles that don't see money
    talents: money ? talents : talents.map(talentNoMoney),
    deals: money ? deals : deals.map(dealNoMoney),
    contacts: money ? contacts : contacts.map(contactNoMoney),
    money,
    fin: canUse(user.roles, "invoices"),
  };
}
