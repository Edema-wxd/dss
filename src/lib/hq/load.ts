import "server-only";
import { connection } from "next/server";
import type { DeskUser } from "../desk/auth";
import { ownTasksOnly, seesClientNames } from "./access";
import { listClients, listPeople } from "./data";
import { lagosToday } from "./work";

/**
 * What every work page needs to render tasks: the team, live clients, today in Lagos, and who's
 * looking. Pass `today` when the page has already read the clock, so both agree, and `clients`
 * when the page reads the full client list anyway, so hq_clients is read once.
 */
export async function loadWork(user: DeskUser, today?: string, clientList?: Promise<readonly { id: string; name: string; status: string }[]>) {
  // today's date depends on the clock, so the page renders per request
  await connection();
  const [people, clients] = await Promise.all([listPeople(), clientList ?? listClients()]);
  return {
    people: people.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })),
    clients: (seesClientNames(user.roles) ? clients : []).filter((c) => c.status !== "ended").map((c) => ({ id: c.id, name: c.name })),
    me: { id: user.id, name: user.name },
    today: today ?? lagosToday(),
    ownOnly: ownTasksOnly(user.roles),
  };
}
