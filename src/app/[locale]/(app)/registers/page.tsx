import { redirect } from "next/navigation";

/**
 * The register books are gone (register removal, stage 2). Old /registers
 * links - bookmarks, the audit log, a shared URL - land on the agent list,
 * which is where the week used to live.
 */
export default function RegistersIndexRedirect() {
  redirect("/agents");
}
