import { redirect } from "next/navigation";

/**
 * The sheet moved onto the agent page. A record id could be resolved to its
 * agent, but the register data is wiped with the books, so old deep links go
 * to the list where every week now lives.
 */
export default function RecordRedirect() {
  redirect("/agents");
}
